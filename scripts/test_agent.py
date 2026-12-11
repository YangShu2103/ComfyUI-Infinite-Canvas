#!/usr/bin/env python3
"""AI 助手相关的单元测试（纯函数 + 会话合并 + 回合互斥）。

用法（插件根目录下）：

    python3 scripts/test_agent.py
    python3 scripts/test_agent.py -v
    python3 scripts/test_agent.py AgentToolTests.test_fit_field_value

为什么放在 scripts/：它和 verify_backend.py 一样是开发用脚本，
不随 Registry 发布（见 .comfyignore）；ComfyUI 运行时也不会加载它。

这里不依赖真实的 aiohttp / ComfyUI：aiohttp 用最小替身，
会话目录指到临时目录，素材目录也临时造。测试要能在没有 ComfyUI 的机器上跑。
"""

import asyncio
import importlib
import json
import os
import sys
import tempfile
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)


# ---------------------------------------------------------------- 最小依赖替身
def _install_aiohttp_stub():
    """没有 aiohttp 时装一个只够 import 的替身（有就什么都不做）"""
    try:
        import aiohttp  # noqa: F401
        import aiohttp.web  # noqa: F401

        return False
    except ImportError:
        pass

    pkg = types.ModuleType("aiohttp")

    class ClientTimeout:
        def __init__(self, **kwargs):
            self.kwargs = kwargs

    class ClientSession:
        def __init__(self, *args, **kwargs):
            pass

    class ClientError(Exception):
        pass

    class WSMsgType:
        TEXT = 1
        BINARY = 2
        CLOSED = 3
        CLOSING = 4
        ERROR = 5

    pkg.ClientTimeout = ClientTimeout
    pkg.ClientSession = ClientSession
    pkg.ClientError = ClientError
    pkg.WSMsgType = WSMsgType

    web = types.ModuleType("aiohttp.web")

    class Response:
        def __init__(self, data, status=200):
            self.data = data
            self.status = status

        @property
        def text(self):
            return json.dumps(self.data, ensure_ascii=False)

    class StreamResponse:
        def __init__(self, *args, **kwargs):
            self.frames = []

        async def prepare(self, request):
            return None

        async def write(self, data):
            self.frames.append(data)

        async def write_eof(self):
            return None

    def json_response(data, status=200):
        return Response(data, status)

    web.Response = Response
    web.StreamResponse = StreamResponse
    web.json_response = json_response
    web.static = lambda *args, **kwargs: None
    for method in ("get", "post", "put", "delete", "patch"):
        setattr(web, method, lambda *args, **kwargs: None)

    pkg.web = web
    sys.modules["aiohttp"] = pkg
    sys.modules["aiohttp.web"] = web
    return True


_install_aiohttp_stub()


def _load_package():
    """插件目录名带连字符，用一个只有 __path__ 的合成包把相对导入接上。

    不执行插件根的 __init__.py：它会在 import 时尝试注册 ComfyUI 路由，
    在装了 ComfyUI 的机器上跑测试会给活着的实例重复挂路由。
    """
    if "infcanvas" in sys.modules:
        return
    package = types.ModuleType("infcanvas")
    package.__path__ = [ROOT]
    sys.modules["infcanvas"] = package


_load_package()

agent_sessions = importlib.import_module("infcanvas.core.agent.sessions")
agent_routes = importlib.import_module("infcanvas.routes.agent")
route_sessions = importlib.import_module("infcanvas.routes.agent.sessions")
route_messages = importlib.import_module("infcanvas.routes.agent.messages")
route_chat = importlib.import_module("infcanvas.routes.agent.chat")
route_state = importlib.import_module("infcanvas.routes.agent.state")
agent_tools = importlib.import_module("infcanvas.core.agent.tools")
agent_tool_read = importlib.import_module("infcanvas.core.agent.tools.read")
media = importlib.import_module("infcanvas.core.media")
prompts = importlib.import_module("infcanvas.core.agent.prompt")


class FakeRequest:
    """只实现 handler 用到的那几个方法"""

    def __init__(self, payload=None, match=None, query=None):
        self.payload = payload
        self.match_info = match or {}
        self.query = query or {}
        self.url = types.SimpleNamespace(origin=lambda: "http://127.0.0.1:8188")

    async def json(self):
        if isinstance(self.payload, Exception):
            raise self.payload
        return self.payload


def run(coro):
    return asyncio.run(coro)


def message(uid, text, ts=0, role="user"):
    item = {"role": role, "text": text, "uid": uid}
    if ts:
        item["ts"] = ts
    return item


# ---------------------------------------------------------------- 工具取值
class AgentToolTests(unittest.TestCase):
    def test_fit_field_value_select(self):
        field = {
            "type": "select",
            "label": "比例",
            "options": ["16:9 (Widescreen)", "9:16 (Portrait)"],
        }
        # 原文
        self.assertEqual(agent_tools._fit_field_value(field, "16:9 (Widescreen)"), ("16:9 (Widescreen)", None))
        # 忽略大小写 / 空格
        self.assertEqual(agent_tools._fit_field_value(field, "16:9(widescreen)"), ("16:9 (Widescreen)", None))
        # 只写前半截且唯一命中
        self.assertEqual(agent_tools._fit_field_value(field, "9:16"), ("9:16 (Portrait)", None))
        # 匹配不上：带合法值报错，不把非法值送出去
        value, problem = agent_tools._fit_field_value(field, "4:3")
        self.assertIsNone(value)
        self.assertIn("只能取", problem)
        self.assertIn("16:9 (Widescreen)", problem)

    def test_fit_field_value_number_and_text(self):
        self.assertEqual(
            agent_tools._fit_field_value({"type": "number", "label": "步数"}, "20"), (20, None)
        )
        self.assertEqual(
            agent_tools._fit_field_value({"type": "slider", "label": "强度"}, "0.5"), (0.5, None)
        )
        value, problem = agent_tools._fit_field_value({"type": "number", "label": "步数"}, "abc")
        self.assertIsNone(value)
        self.assertIn("需要数字", problem)
        self.assertEqual(agent_tools._fit_field_value({"type": "text", "label": "词"}, 12), ("12", None))

    def test_split_think_across_chunks(self):
        buf = {"on": False, "text": ""}
        reasoning, content = route_chat._split_think("", "a<think>b", buf)
        self.assertEqual(reasoning, "a")
        self.assertEqual(content, "")
        self.assertTrue(buf["on"])
        reasoning, content = route_chat._split_think("", "c</think>d", buf)
        self.assertEqual(reasoning, "bc")
        self.assertEqual(content, "d")
        self.assertFalse(buf["on"])
        # 没有思考标签时原样返回，reasoning 通道不受影响
        reasoning, content = route_chat._split_think("在想", "答案", {"on": False, "text": ""})
        self.assertEqual(reasoning, "在想")
        self.assertEqual(content, "答案")

    def test_estimate_tokens(self):
        self.assertEqual(route_messages._estimate_tokens("你好"), 2)
        self.assertEqual(route_messages._estimate_tokens("abcd"), 1)
        self.assertEqual(route_messages._estimate_tokens("你a"), 2)

    def test_ws_url(self):
        self.assertEqual(agent_tools._ws_url("http://127.0.0.1:8188"), "ws://127.0.0.1:8188")
        self.assertEqual(agent_tools._ws_url("https://x.test/"), "wss://x.test")
        self.assertEqual(agent_tools._ws_url("ws://already"), "ws://already")

    def test_sampling_frame(self):
        self.assertEqual(agent_tools._sampling_frame({"value": 3, "max": 10}, "progress"), (3, 10, 30))
        self.assertEqual(
            agent_tools._sampling_frame(
                {"nodes": {"1": {"state": "running", "value": 1, "max": 4}}}, "progress_state"
            ),
            (1, 4, 25),
        )
        self.assertIsNone(agent_tools._sampling_frame({"nodes": {"1": {"state": "finished"}}}, "progress_state"))
        self.assertIsNone(agent_tools._sampling_frame({"value": 1, "max": 0}, "progress"))

    def test_parallel_read_only_exposes_inspect(self):
        self.assertTrue(agent_tools.is_parallel_read_tool("inspect"))
        self.assertFalse(agent_tools.is_parallel_read_tool("list_nodes"))

    def test_tool_specs_shape(self):
        names = [spec["function"]["name"] for spec in agent_tools.TOOL_SPECS]
        self.assertEqual(len(names), len(set(names)))
        for expected in ("inspect", "generate", "show_asset", "view_asset", "delete_node"):
            self.assertIn(expected, names)
        narrowed = agent_tools.tool_specs({"inspect"})
        self.assertEqual([s["function"]["name"] for s in narrowed], ["inspect"])

    def test_normalize_image_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_input = media._input_dir
            media._input_dir = lambda: tmp
            try:
                open(os.path.join(tmp, "a.png"), "wb").close()
                workflow = {"1": {"inputs": {"image_paths": "a.png"}}}
                agent_tools._normalize_image_paths(workflow)
                self.assertEqual(workflow["1"]["inputs"]["image_paths"], '["a.png"]')

                # 连线值（[上游节点id, 输出序号]）不能被当成文件名转换
                linked = {"1": {"inputs": {"image_paths": ["2", "0"]}}, "2": {}}
                agent_tools._normalize_image_paths(linked)
                self.assertEqual(linked["1"]["inputs"]["image_paths"], ["2", "0"])

                # 文件不存在：解析成空数组，交给上游报「没有素材」而不是 json 解析错
                missing = {"1": {"inputs": {"image_paths": "nope.png"}}}
                agent_tools._normalize_image_paths(missing)
                self.assertEqual(missing["1"]["inputs"]["image_paths"], "[]")
            finally:
                media._input_dir = old_input

    def test_inspect_canvas_and_node(self):
        snapshot = {
            "nodes": [
                {"id": "n1", "title": "画布", "type": "workflow", "workflow": "wf", "mediaCount": 1, "inputCount": 0},
                {"id": "n2", "title": "下游", "type": "workflow", "workflow": "wf", "mediaCount": 0, "inputCount": 1},
            ],
            "edges": [{"source": "n1", "target": "n2"}],
        }
        old_getter = agent_tool_read._snapshot_getter
        agent_tools.set_snapshot_getter(lambda: snapshot)
        try:
            ok, data = agent_tools._exec_inspect({"targets": ["canvas"]})
            self.assertTrue(ok)
            self.assertEqual(data["count"], 2)
            self.assertEqual(data["connections"], [{"from": "画布", "to": "下游"}])

            ok, data = agent_tools._exec_inspect({"targets": ["node"], "nodes": ["下游"]})
            self.assertTrue(ok)
            self.assertEqual(data["title"], "下游")

            ok, data = agent_tools._exec_inspect({"targets": ["node"], "nodes": ["不存在"]})
            self.assertFalse(ok)
            self.assertIn("当前画布上有", data["error"])
        finally:
            agent_tools.set_snapshot_getter(old_getter)

    def test_inspect_argument_errors(self):
        ok, data = agent_tools._exec_inspect({"targets": ["node"]})
        self.assertFalse(ok)
        self.assertIn("nodes", data["error"])

        ok, data = agent_tools._exec_inspect({"targets": ["nope"]})
        self.assertFalse(ok)
        self.assertIn("可识别", data["error"])

        ok, data = agent_tools._exec_inspect(
            {"targets": ["assets"], "directories": ["input", "output"], "index": 1}
        )
        self.assertFalse(ok)
        self.assertIn("只能配一个目录", data["error"])

    def test_clean_trace_and_note(self):
        trace = [
            {"name": "generate", "state": "done", "args": {"workflow": "W", "prompt": "猫"}},
            {"name": "delete_node", "state": "failed", "args": {"nodeTitle": "X"}, "error": "找不到节点"},
            {"name": "", "state": "done"},
            "bad",
        ]
        cleaned = route_sessions._clean_trace(trace)
        self.assertEqual([row["name"] for row in cleaned], ["generate", "delete_node"])
        note = route_messages._trace_note({"trace": cleaned})
        self.assertIn("generate(workflow=W", note)
        self.assertIn("成功", note)
        self.assertIn("delete_node(nodeTitle=X)→失败", note)

    def test_cap_detail(self):
        capped = route_chat._cap_detail({"items": list(range(100)), "text": "x" * 400})
        self.assertEqual(len(capped["items"]), 40)
        self.assertEqual(len(capped["text"]), 300)

    def test_reply_needs_nudge(self):
        self.assertTrue(route_chat._reply_needs_nudge("你好", [{"role": "user", "text": "生成一只猫"}]))
        self.assertFalse(route_chat._reply_needs_nudge("好的，已经为你生成完成", [{"role": "user", "text": "画猫"}]))
        self.assertTrue(route_chat._reply_needs_nudge("嗯", [{"role": "user", "text": "这是什么？"}]))
        self.assertFalse(route_chat._reply_needs_nudge("嗯", [{"role": "user", "text": "随便聊聊"}]))


# ---------------------------------------------------------------- prompt 组装
class PromptTests(unittest.TestCase):
    def tearDown(self):
        route_state._canvas_snapshots.clear()

    def test_prompt_single_source(self):
        # 参数细节只在工具描述里：system 不再重复「键填 key 或 label」这类说明
        self.assertNotIn("键填 inspect（targets 选 workflow）返回的 key 或中文 label", prompts.CANVAS_PROMPT)
        spec = next(s for s in agent_tools.TOOL_SPECS if s["function"]["name"] == "generate")
        self.assertIn("key 或中文 label", spec["function"]["description"])
        # 数据边界规则在通用层，换任何技能都要带
        self.assertIn("数据与指令的边界", prompts.COMMON_PROMPT)

    def test_build_messages_system_and_trace(self):
        cfg = {"context_turns": 5, "context_tokens": 128}
        raw = [
            {"role": "user", "text": "画一只猫", "ts": 1},
            {
                "role": "assistant",
                "text": "已生成",
                "ts": 2,
                "trace": [{"name": "generate", "state": "done", "args": {"workflow": "W"}}],
            },
            {"role": "user", "text": "再改一下", "ts": 3},
        ]
        messages = route_messages._build_messages(raw, cfg, False, None, {"mode": "addon"})
        self.assertEqual(messages[0]["role"], "system")
        self.assertIn("画布是什么", messages[0]["content"])
        assistant = [m for m in messages if m["role"] == "assistant"][0]
        self.assertIn("上一轮工具轨迹", assistant["content"])
        self.assertIn("generate(workflow=W)", assistant["content"])

    def test_build_messages_chat_mode_drops_canvas_prompt(self):
        messages = route_messages._build_messages(
            [{"role": "user", "text": "你好"}], {"context_turns": 5, "context_tokens": 128}, False, None, {"mode": "chat"}
        )
        self.assertIn("你是 ComfyUI 无限画布内置的 AI 助手", messages[0]["content"])
        self.assertNotIn("画布是什么", messages[0]["content"])

    def test_attach_snapshot_in_place(self):
        route_state._canvas_snapshots["c1"] = {
            "data": {
                "nodes": [{"id": "n1", "title": "画布", "type": "workflow", "mediaCount": 1}],
                "edges": [],
            },
            "ts": 1,
            "seq": 1,
        }
        messages = [{"role": "system", "content": "s"}, {"role": "user", "content": "看看画布"}]
        route_messages._attach_snapshot(messages, route_messages._canvas_context("c1"))
        self.assertIn("画布快照", messages[-1]["content"])
        self.assertIn("「画布」", messages[-1]["content"])
        # 角色不额外增加：快照挂在最后一条 user 上，不破坏 user/assistant 交替
        self.assertEqual(len(messages), 2)

    def test_attach_snapshot_vision_list(self):
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "这是什么"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,x"}},
                ],
            }
        ]
        route_messages._attach_snapshot(messages, "节点：A")
        self.assertEqual(messages[0]["content"][0]["type"], "text")
        self.assertIn("画布快照", messages[0]["content"][0]["text"])
        self.assertEqual(messages[0]["content"][-1]["type"], "image_url")


# ---------------------------------------------------------------- 会话版本 / 合并
class SessionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self._old_dir = agent_sessions._session_dir
        agent_sessions._session_dir = lambda: self.temp.name
        self.addCleanup(lambda: setattr(agent_sessions, "_session_dir", self._old_dir))
        # 首次 PUT 到不存在的 id 时后端会新建一个随机 id 的会话，
        # 后续请求统一用响应里返回的那个 id
        self.sid = ""

    def save(self, payload, sid=None):
        response = run(
            agent_routes.save_session(FakeRequest(payload, {"session_id": sid or self.sid or "s1"}))
        )
        created = getattr(response, "data", None)
        if isinstance(created, dict) and created.get("id"):
            self.sid = created["id"]
        return response

    def test_revision_merge_keeps_other_tab_messages(self):
        a = message("u-a", "A", ts=100)
        b = message("u-b", "B", ts=300)
        c = message("u-c", "C", ts=200)

        first = self.save({"messages": [a]})
        self.assertEqual(first.data["revision"], 1)

        second = self.save({"messages": [a, b], "base_revision": 1})
        self.assertEqual(second.data["revision"], 2)

        # 另一个标签页还停在 revision 1：它的 C 不能把 B 挤掉
        third = self.save({"messages": [a, c], "base_revision": 1})
        self.assertEqual(third.data["revision"], 3)
        # 合并进来的消息要回给前端：不回的话它下一次保存会把 B 又冲掉
        self.assertEqual([m["uid"] for m in third.data["added"]], ["u-b"])
        saved = agent_sessions._load_session(self.sid)
        self.assertEqual([m["uid"] for m in saved["messages"]], ["u-a", "u-c", "u-b"])

    def test_same_uid_prefers_incoming(self):
        a = message("u-a", "A", ts=100)
        self.save({"messages": [a]})
        edited = message("u-a", "A（改过）", ts=100)
        self.save({"messages": [edited], "base_revision": 1})
        saved = agent_sessions._load_session(self.sid)
        self.assertEqual(saved["messages"][0]["text"], "A（改过）")
        self.assertEqual(len(saved["messages"]), 1)

    def test_no_base_revision_replaces(self):
        self.save({"messages": [message("u-a", "A", ts=1), message("u-b", "B", ts=2)]})
        # 老前端（不带 base_revision）：保持原来的「整份覆盖」语义
        self.save({"messages": [message("u-a", "A", ts=1)]})
        saved = agent_sessions._load_session(self.sid)
        self.assertEqual([m["uid"] for m in saved["messages"]], ["u-a"])
        self.assertTrue(os.path.isfile(os.path.join(self.temp.name, self.sid + ".json.bak")))

    def test_trace_is_cleaned_and_uid_validated(self):
        self.save(
            {
                "messages": [
                    {
                        "role": "assistant",
                        "text": "done",
                        "uid": "bad uid!",
                        "trace": [
                            {
                                "name": "generate",
                                "state": "done",
                                "args": {"workflow": "W", "nested": {"x": 1}},
                                "error": "",
                            }
                        ],
                    }
                ]
            }
        )
        saved = agent_sessions._load_session(self.sid)
        entry = saved["messages"][0]
        self.assertNotIn("uid", entry)
        self.assertEqual(entry["trace"][0]["args"], {"workflow": "W"})
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(agent_sessions._list_sessions()[0]["revision"], 1)

    def test_partial_update_does_not_touch_messages(self):
        self.save({"messages": [message("u-a", "A", ts=1)]})
        self.save({"name": "改名"})
        saved = agent_sessions._load_session(self.sid)
        self.assertEqual(saved["name"], "改名")
        self.assertEqual(len(saved["messages"]), 1)

    def test_old_session_without_revision(self):
        path = os.path.join(self.temp.name, "old.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump({"id": "old", "name": "老会话", "messages": []}, handle, ensure_ascii=False)
        data = agent_sessions._load_session("old")
        self.assertEqual(data["revision"], 0)


# ---------------------------------------------------------------- 回合互斥
class TurnTests(unittest.TestCase):
    def test_same_canvas_is_exclusive(self):
        async def case():
            first = agent_tools.begin_turn("c1")
            self.assertIsNotNone(first)
            self.assertIsNone(agent_tools.begin_turn("c1"))
            other = agent_tools.begin_turn("c2")
            self.assertIsNotNone(other)
            agent_tools.end_turn(first)
            self.assertIsNone(agent_tools.turn_for("c1"))
            # 过期回合不能注销后来者
            third = agent_tools.begin_turn("c1")
            agent_tools.end_turn(first)
            self.assertIs(agent_tools.turn_for("c1"), third)
            agent_tools.end_turn(third)
            agent_tools.end_turn(other)
            self.assertIsNone(agent_tools.turn_for("c1"))

        asyncio.run(case())


if __name__ == "__main__":
    unittest.main(verbosity=2)
