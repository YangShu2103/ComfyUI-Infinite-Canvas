"""AI 助手接口：会话 CRUD、服务配置、SSE 流式对话（支持图片附件的多模态消息）。"""

import asyncio
import contextvars
import json
import os
import re
import aiohttp
from aiohttp import web
from ..core.settings import _load_settings, _save_settings
from ..core import secret as _secret
from ..core import agent_tools as _agent_tools
from ..core import skills as _skills
from ..core.comfy import _abort_prompt, _comfy_base
from ..core.agent import (
    _list_sessions,
    _load_session,
    _save_session,
    _delete_session,
    _ensure_session,
    _new_session,
    _backup_session,
)


# ---------------------------------------------------------------- 会话

def _clean_results(results):
    """生成产物只存引用（filename / subfolder / type）。

    url 和 thumbUrl 由前端按 refs 拼：存完整地址的话，换端口、换机器、走反代之后
    历史对话里的图就全 404 了。
    """
    cleaned = []
    for res in (results or [])[:10]:
        if not isinstance(res, dict):
            continue
        refs = []
        for ref in (res.get("refs") or [])[:24]:
            if not isinstance(ref, dict) or not ref.get("filename"):
                continue
            refs.append(
                {
                    "name": str(ref.get("name") or ref["filename"])[:200],
                    "filename": str(ref["filename"])[:400],
                    "subfolder": str(ref.get("subfolder") or "")[:400],
                    "type": str(ref.get("type") or "output")[:20],
                    "kind": str(ref.get("kind") or "image")[:16],
                }
            )
        texts = [str(text)[:20000] for text in (res.get("texts") or [])[:8] if isinstance(text, str)]
        if not refs and not texts:
            continue
        cleaned.append(
            {
                "label": str(res.get("label") or res.get("workflow") or "")[:200],
                "workflow": str(res.get("workflow") or "")[:200],
                "refs": refs,
                "texts": texts,
            }
        )
    return cleaned


def _cap_detail(value, depth=0):
    """给「点开看返回内容」用的瘦身版：列表最多 40 条、字符串最多 300 字。

    list_assets 一次能列几十个文件，原样塞进 SSE 帧会把流撑大，
    而用户点开只是想确认「它到底看见了什么」，不需要全量。
    """
    if depth > 4:
        return "…"
    if isinstance(value, dict):
        return {k: _cap_detail(v, depth + 1) for k, v in list(value.items())[:30]}
    if isinstance(value, list):
        return [_cap_detail(item, depth + 1) for item in value[:40]]
    if isinstance(value, str):
        return value[:300]
    return value


async def list_sessions(request):
    return web.json_response({"sessions": _list_sessions()})


async def create_session(request):
    """新建会话：允许带上名字（弹窗里填的），没带就按默认。

    弹窗建出来的对话会立刻落盘，否则刷新后名字就回默认了。
    """
    session = _new_session()
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    if isinstance(payload, dict):
        name = str(payload.get("name") or "").strip()
        if name:
            session["name"] = name[:60]
    _save_session(session["id"], session)
    return web.json_response(session)


async def get_session(request):
    session = _load_session(request.match_info["session_id"])
    if session is None:
        return web.json_response({"error": "会话不存在"}, status=404)
    return web.json_response(session)


async def save_session(request):
    """保存整个会话（消息列表由前端全量传来）"""
    session_id = request.match_info["session_id"]
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    messages = payload.get("messages")
    # 不带 messages 就是局部更新（比如只改名），带了就必须是数组
    if messages is not None and not isinstance(messages, list):
        return web.json_response({"error": "messages 必须是数组"}, status=400)
    # 消息体可能带大图 data URL，限制单条长度防止失控
    cleaned = []
    for item in (messages or [])[-200:]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "user")
        if role not in ("user", "assistant"):
            role = "user"
        text = str(item.get("text") or "")[:50000]
        entry = {"role": role, "text": text}
        images = item.get("images")
        if isinstance(images, list):
            kept = [str(url)[:2_000_000] for url in images[:8] if isinstance(url, str)]
            # 图片已经落盘（files 里有引用）时不再存 base64 副本：
            # 一张 2MB 的 data URL 落一次盘，会话文件很快就几十兆。
            # 气泡展示和模型看图都按文件名重新取，data URL 只留给上传失败的图
            if any(
                isinstance(f, dict)
                and f.get("kind") == "image"
                and isinstance(f.get("ref"), dict)
                and f["ref"].get("filename")
                for f in (item.get("files") or [])
            ):
                kept = [url for url in kept if not url.startswith("data:")]
            if kept:
                entry["images"] = kept
        # 视频 / 音频附件只存引用：文件本体在 ComfyUI 的 input 目录里，这里留个指针
        files = item.get("files")
        if isinstance(files, list):
            kept = []
            for f in files[:8]:
                if not isinstance(f, dict):
                    continue
                kind = str(f.get("kind") or "")[:20]
                # 粘贴进来的长文本没有文件实体，正文直接存在这里，
                # 否则刷新一次卡片还在、内容没了
                if kind == "text":
                    text = f.get("text")
                    if not isinstance(text, str) or not text:
                        continue
                    kept.append(
                        {
                            "name": str(f.get("name") or "粘贴文本.txt")[:200],
                            "kind": "text",
                            "size": int(f.get("size") or len(text.encode("utf-8"))),
                            "text": text[:400_000],
                        }
                    )
                    continue
                ref = f.get("ref") if isinstance(f.get("ref"), dict) else {}
                filename = str(ref.get("filename") or "")[:200]
                # 没有文件名的（上传失败 / 老数据）不落盘，免得历史里留一个空壳
                if not filename:
                    continue
                kept.append(
                    {
                        "name": str(f.get("name") or filename)[:200],
                        "kind": kind,
                        "ref": {
                            "filename": filename,
                            "subfolder": str(ref.get("subfolder") or "")[:200],
                            "type": str(ref.get("type") or "input")[:20],
                        },
                    }
                )
            if kept:
                entry["files"] = kept
        if item.get("error"):
            entry["error"] = True
        # 消息时间（毫秒时间戳，前端悬停气泡时显示）。老消息没有这个字段就跳过，
        # 界面上按「没有时间」处理，不拿会话的 updated 冒充。
        # 布尔是 int 的子类，得单独排掉，否则 True 会变成一个 1970 年的时间
        ts = item.get("ts")
        if isinstance(ts, (int, float)) and not isinstance(ts, bool) and ts > 0:
            entry["ts"] = int(ts)
        # 助手这条回复是哪个模型答的：切换模型后历史上仍要标出当时的模型
        if item.get("model"):
            entry["model"] = str(item.get("model"))[:120]
        # 这条回复用的是哪个技能：脚注上「技能名 · 模型」要能还原
        if item.get("skill"):
            entry["skill"] = str(item.get("skill"))[:60]
        # 生成产物：只有引用，不存图本身
        if item.get("results"):
            cleaned_results = _clean_results(item.get("results"))
            if cleaned_results:
                entry["results"] = cleaned_results
        cleaned.append(entry)
    session_id, session = _ensure_session(session_id)
    if isinstance(messages, list):
        previous = session.get("messages") or []
        # 新列表比已存的短：多半是前端没读回历史就落盘了，先备份旧版本再覆盖
        if previous and len(cleaned) < len(previous):
            _backup_session(session_id, session)
        session["messages"] = cleaned
    name = str(payload.get("name") or "").strip()
    if name:
        session["name"] = name[:60]
    # 这条会话上次用的连接 / 模型：切换会话时前端据此恢复对话框下方的选择
    if "provider" in payload:
        session["provider"] = str(payload.get("provider") or "")[:40]
    if "model" in payload:
        session["model"] = str(payload.get("model") or "")[:120]
    if "thinking" in payload:
        session["thinking"] = str(payload.get("thinking") or "")[:120]
    # 这条会话当前用哪个技能：切回来时前端据此恢复
    if "skill" in payload:
        session["skill"] = str(payload.get("skill") or "")[:60]
    _save_session(session_id, session)
    return web.json_response({"ok": True, "id": session_id, "name": session["name"]})


async def delete_session(request):
    ok = _delete_session(request.match_info["session_id"])
    return web.json_response({"ok": ok})


# ---------------------------------------------------------------- 画布快照
# 前端把画布结构（节点/连线概要）POST 上来存内存，agent 提问时注入提示词。
# 只读阶段：agent 只能看，不能操作。

# 每张画布各存一份快照：多标签页 / 多画布同时开着时，谁上报都不会盖掉别人。
# 键是画布的 id（前端 localStorage 里的 infinite-canvas:last），没有就落到 _DEFAULT_CANVAS
_canvas_snapshots = {}
_DEFAULT_CANVAS = "_default"
# 本次请求正在操作哪张画布：工具函数里读快照时用它，避免读到别的画布
_current_canvas = contextvars.ContextVar("infinite_canvas_agent_canvas", default=_DEFAULT_CANVAS)


def _snapshot_of(canvas_id):
    return _canvas_snapshots.setdefault(
        canvas_id or _DEFAULT_CANVAS, {"data": None, "ts": 0, "seq": 0}
    )


def _count_of(value):
    """快照里的数量字段：前端还没升级、字段缺失或类型不对时都当成 0"""
    return int(value) if isinstance(value, (int, float)) else 0


def _canvas_snapshot_get(canvas_id=None):
    """供 core.agent_tools 读画布快照。

    工具函数拿不到请求参数，用 contextvar 记住「本次请求是哪张画布」；
    没有上下文时退回默认画布，避免拿到别的画布的数据
    """
    return _snapshot_of(canvas_id or _current_canvas.get()).get("data")


# 把快照访问器注入工具模块，避免 core 反向依赖 routes
_agent_tools.set_snapshot_getter(_canvas_snapshot_get)


async def save_canvas_snapshot(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    nodes = payload.get("nodes")
    if not isinstance(nodes, list):
        return web.json_response({"error": "缺少 nodes"}, status=400)
    # 只保留 agent 需要的字段，防止把整个画布数据塞进来
    cleaned = []
    for node in nodes[:200]:
        if not isinstance(node, dict):
            continue
        data = node.get("data") if isinstance(node.get("data"), dict) else {}
        cleaned.append(
            {
                "id": str(node.get("id") or ""),
                "type": str(node.get("type") or ""),
                "title": str(data.get("title") or ""),
                "workflow": str(data.get("workflow") or ""),
                "params": {
                    str(k): str(v)[:200]
                    for k, v in (data.get("params") or {}).items()
                    if not isinstance(v, (dict, list))
                }
                if isinstance(data.get("params"), dict)
                else {},
                # 产物 / 输入素材数量：助手要知道节点有没有图，才能判断该跑谁、
                # 会不会因为「已有产物」而派出多余的下游节点
                "mediaCount": _count_of(data.get("mediaCount")),
                "inputCount": _count_of(data.get("inputCount")),
            }
        )
    edges = payload.get("edges") if isinstance(payload.get("edges"), list) else []
    canvas_id = str(payload.get("canvas") or _DEFAULT_CANVAS)[:120]
    slot = _snapshot_of(canvas_id)
    # 上报有防抖、定时、工具执行后三种来源，并发时可能乱序到达：
    # 旧快照晚到会把新数据盖回去，表现就是「刚说有节点，下一问又说画布是空的」。
    # seq 用前端时间戳，只接受不比当前旧的
    seq = payload.get("seq")
    seq = int(seq) if isinstance(seq, (int, float)) else 0
    if seq and seq < slot.get("seq", 0):
        return web.json_response({"ok": True, "stale": True})
    slot["data"] = {
        "nodes": cleaned,
        "edges": [
            {"source": str(e.get("source") or ""), "target": str(e.get("target") or "")}
            for e in edges[:400]
            if isinstance(e, dict)
        ],
    }
    slot["ts"] = int(asyncio.get_running_loop().time())
    slot["seq"] = seq or slot.get("seq", 0) + 1
    return web.json_response({"ok": True, "count": len(cleaned), "canvas": canvas_id})


async def get_canvas_snapshot(request):
    canvas_id = str(request.query.get("canvas") or _DEFAULT_CANVAS)
    slot = _snapshot_of(canvas_id)
    return web.json_response({"snapshot": slot["data"], "ts": slot["ts"]})


# ---------------------------------------------------------------- 服务配置

def _merge_api_key(incoming, old):
    """api_key 三种情况，别搞混：

    1. 空串        -> 用户没动这个框，保留原来的 key
    2. enc:v1: 开头 -> 前端把我们发下去的密文又传回来了（用户没改），保留原值：
                      既不能当新 key 存，也不能再加密一层
    3. 其它        -> 用户手输了新 key，加密后覆盖
    """
    typed = str(incoming or "").strip()
    old_key = str(old or "")
    if not typed:
        return old_key
    if _secret.is_secret(typed):
        return old_key or typed
    return _secret.encrypt_secret(typed)


def _config_payload():
    """所有连接 + 默认模型。

    api_key 发的是密文：前端把它放回输入框（圆点显示），二次保存时原样回传，
    后端凭 enc:v1: 前缀认出「这是自己的密文」而保持原样。前端手里永远没有明文 key。
    """
    agent = _load_settings().get("agent", {})
    return {
        "providers": [
            {
                "id": provider["id"],
                "name": provider.get("name", ""),
                "base_url": provider.get("base_url", ""),
                "api_key": provider.get("api_key", ""),
                "models": list(provider.get("models") or []),
                # 思考模式是模型级的：这里面列出的模型才发 enable_thinking
                "thinking_models": list(provider.get("thinking_models") or []),
                "vision": bool(provider.get("vision")),
                "context_turns": int(provider.get("context_turns", 10)),
                "context_tokens": int(provider.get("context_tokens", 128)),
                # 高级参数：0 / null 表示不传，前端按「留空」显示
                "max_tokens": int(provider.get("max_tokens") or 0),
                "tool_rounds": int(provider.get("tool_rounds") or 8),
                "temperature": provider.get("temperature"),
                "top_p": provider.get("top_p"),
                "top_k": int(provider.get("top_k") or 0),
                "thinking_param": provider.get("thinking_param", "enable_thinking"),
                "thinking_values": list(provider.get("thinking_values") or []),
                "thinking_default": provider.get("thinking_default", ""),
                "has_key": bool(provider.get("api_key")),
            }
            for provider in (agent.get("providers") or [])
        ],
        "default": dict(agent.get("default") or {}),
    }


async def get_agent_config(request):
    return web.json_response(_config_payload())


async def save_agent_config(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    if not isinstance(payload, dict):
        return web.json_response({"error": "请求体不是对象"}, status=400)
    agent = _load_settings().get("agent", {})
    stored = {provider["id"]: provider for provider in agent.get("providers") or []}
    items = payload.get("providers")
    if not isinstance(items, list):
        return web.json_response({"error": "缺少 providers"}, status=400)
    default = payload.get("default") if isinstance(payload.get("default"), dict) else {}
    providers = []
    for index, item in enumerate(items[:20]):
        if not isinstance(item, dict):
            continue
        provider_id = str(item.get("id") or f"p{index + 1}").strip()[:40]
        provider = dict(item)
        provider["id"] = provider_id
        # key 只按 id 对旧值合并：用户没动就保留原密文，动了才加密覆盖
        provider["api_key"] = _merge_api_key(item.get("api_key"), stored.get(provider_id, {}).get("api_key"))
        providers.append(provider)
    if not providers:
        return web.json_response({"error": "至少保留一个连接"}, status=400)
    _save_settings(agent={"providers": providers, "default": default})
    return web.json_response(_config_payload())


async def list_models(request):
    """拉取某个连接下的模型列表（OpenAI 兼容的 GET {base}/models）。

    DeepSeek、通义兼容模式、OpenAI、vLLM、llama.cpp、Ollama 的 /v1 都实现了这个接口；
    base_url 带不带 /v1 两种写法都试一遍，省得用户还要猜。
    请求体里的 provider / base_url / api_key 优先级高于已保存的值：
    设置面板里常常是「刚改完地址还没保存」就点了拉取。
    """
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    agent = _load_settings().get("agent", {})
    providers = {provider["id"]: provider for provider in agent.get("providers") or []}
    provider = providers.get(str(payload.get("provider") or "")) or {}
    base_url = str(provider.get("base_url") or "").strip().rstrip("/")
    api_key = _secret.decrypt_secret(str(provider.get("api_key") or ""))
    base_url = str(payload.get("base_url") or base_url).strip().rstrip("/")
    typed = str(payload.get("api_key") or "").strip()
    # 空串 = 用已存的；密文 = 前端把已存的那份原样回传了，同样用已存的明文
    if typed and not _secret.is_secret(typed):
        api_key = typed
    if not base_url:
        return web.json_response({"error": "先填 Base URL"}, status=400)
    if not api_key:
        return web.json_response({"error": "先填 API Key"}, status=400)

    candidates = [f"{base_url}/models"]
    if not base_url.endswith("/v1"):
        candidates.append(f"{base_url}/v1/models")
    errors = []
    timeout = aiohttp.ClientTimeout(total=10)
    async with aiohttp.ClientSession(timeout=timeout) as http:
        for url in candidates:
            try:
                async with http.get(url, headers={"Authorization": f"Bearer {api_key}"}) as upstream:
                    if upstream.status != 200:
                        errors.append(str(upstream.status))
                        continue
                    data = await upstream.json(content_type=None)
            except Exception as exc:
                errors.append(type(exc).__name__)
                continue
            # OpenAI 风格是 data[]；Ollama 原生 /api/tags 是 models[]，一并兼容
            raw = data.get("data") if isinstance(data, dict) else None
            if raw is None and isinstance(data, dict):
                raw = data.get("models")
            names = []
            for item in raw or []:
                name = item.get("id") if isinstance(item, dict) else item
                name = str(name or "").strip()
                if name:
                    names.append(name)
            if names:
                # 去重 + 排序：各家返回顺序不稳定，下拉里乱序很难找
                return web.json_response(
                    {"models": sorted(set(names), key=str.lower)[:300], "base_url": base_url}
                )
    detail = "、".join(dict.fromkeys(errors)) or "没有返回模型"
    return web.json_response({"error": f"拉不到模型列表（{detail}）"}, status=502)


# ---------------------------------------------------------------- 对话

# 通用层：身份与表达规范。任何技能都要发，chat 模式只发这一层
_AGENT_COMMON_PROMPT = (
    "你是 ComfyUI 无限画布内置的 AI 助手。用简体中文回答，简洁、务实、直接给可执行的做法。\n"
    "不确定的事实直说不确定，不要编造。"
)

# 画布层：只有带工具的技能（addon / replace）才拼进 system。
# chat 模式没有 tools，这段整块不发——既省约 1.9k token，
# 也避免「用函数工具操作画布」和「本次没有任何工具」自相矛盾
_AGENT_CANVAS_PROMPT = (
    # ---------------------------------------------------------------- 画布能力规范
    "## 先判断：直接生成还是操作画布\n"
    "用户这句话要的是「一个产物」，还是「画布上的东西变了」——按这个判断，不要默认先建节点：\n"
    "- 要产物（跑一段、续写、延长、改成、换个风格、用某个工作流出图/出视频）→ 用 generate，"
    "工作流名填进它的 workflow，提示词填 prompt，开关 / 时长 / 分辨率 / 参考视频等一起放进 params。"
    "「用 X 工作流续写这个视频，打开续写开关，提示词填跳舞，5 秒，0.2 分辨率」"
    "就是一个 generate 调用，不建节点、不 set_param、不 attach_media。\n"
    "- 要画布变化（点名画布上已有的节点、要连线、要摆位置、要留着节点之后反复用）→ "
    "才用 add_node / connect_nodes / set_param / attach_media / run_node。\n"
    "- 用户提到「工作流名称」不等于要建节点：工作流名是 generate 的参数，不是画布上的对象。\n"
    "纯问答、纯咨询也不要动画布。\n\n"
    "## 画布是什么\n"
    "这个画布不是 ComfyUI 原生界面，而是一个工作流编排器。画布上的每个「节点」是一个容器，"
    "里面装着一整个 ComfyUI 工作流（可能包含几十上百个底层节点，如 CLIP Text Encode、KSampler、VAE）。"
    "用户看不到、也不直接操作这些底层节点——他们操作的是画布节点本身、节点暴露出来的参数、"
    "以及节点的输入素材。所以不要建议「接 KSampler 的 positive 输入」这类底层操作，画布里不存在。\n\n"
    "## 画布上的对象\n"
    "- 工作流节点：核心对象，绑定一个工作流，有提示词/种子/步数等暴露参数，可放入输入素材，可运行\n"
    "- 文本节点：纯提示词文本容器\n"
    "- 时间线节点：多轨时间线，用于视频/序列编排\n"
    "- 预处理节点：批量派发容器，把素材分镜后批量跑\n"
    "- 连线：节点之间的有向连线，上游节点的产物（图片）会自动成为下游节点的输入素材\n\n"
    "## 生成内容\n"
    "用 generate，一次调用跑完，产物直接显示在对话里。用户要「画一张」「生成一段视频」"
    "「续写 / 延长这个视频」「帮我改这张图」「用某个工作流跑一段」这类**要产出东西**的请求都走它，"
    "不要建节点再 run_node——那样用户还得自己去节点上翻结果。\n"
    "工作流的其它字段（开关 / 时长 / 分辨率 / 参考视频 / 图片素材）都能用 params 一起传，"
    "键填 inspect（targets 选 workflow）返回的 key 或中文 label 都行；"
    "不确定字段名就先 inspect 一次，但**只 inspect、不要建节点**。\n"
    "工作流的图片字段（image_list / image）可以直接填素材库里看到的文件名，"
    "包括刚生成、还在 output 目录里的产物：提交时会自动接进 input 目录，"
    "**不需要先复制到 input，也不要回答「我做不到」**。"
    "image_list 填单个文件名或数组都行，后端会转成节点要的 JSON 数组。\n"
    "生成要几十秒到几分钟，一次请求只调用一次，不要为了「多试几张」连着调。\n\n"
    "## 怎么操作画布（只在确定要改画布时）\n"
    "用函数工具操作，不要用文字描述操作步骤。工具已经通过 tools 参数提供，"
    "每个工具的参数结构以工具定义为准，不要再自己发明字段名。\n"
    "顺序：inspect 看清现状（targets 一次列全 canvas / workflow / assets，"
    "具体名字塞进 nodes / workflows / prompts / directories 列表，一次填完）→ "
    "确实要新节点才 add_node → 需要才 connect_nodes → "
    "set_prompt / set_param / attach_media 填内容 → run_node 运行。\n"
    "只有用户明确要「在画布上摆节点 / 连流程 / 跑某个已有节点」时才走这条，"
    "只是想要一个产物就直接 generate，别建节点。\n\n"
    "## 把已有文件发给用户\n"
    "用户说「发给我」「贴出来看看」「把刚才那张给我」「直接发在对话框里」时，用 show_asset——"
    "它会把素材库里已有的文件直接显示在对话里，不需要重新生成。\n"
    "**你有这个能力，不要回答「我做不到」或让用户自己去素材库找。**\n"
    "但 generate 已经显示过的内容（尤其是反推这类文本产物）不要再 show_asset 贴一遍，"
    "同一段文字会在对话里出现两张卡；只有用户明确要看素材库里的某个**旧文件**时才用它。"
    "文件名先用 inspect 确认（targets 选 assets、directories 填 output 看工作流产物）。\n"
    "用户指的是「刚才那张」「上一张」但你不知道文件名时，先用 inspect 列最近几个 assets 再挑，别猜。\n\n"
    "## 看图片内容\n"
    "inspect 的 assets 对图片只给文件名，看不到画面。用户问「这张画的是什么」「哪张是 xx」「这张风格对不对」时，"
    "用 view_asset 看实际画面，一次一张，每轮最多 4 张。\n"
    "只是要把图交给工作流当输入，或者要发给用户看，直接用文件名，不要调用 view_asset。\n"
    "用户自己在对话里发的图，内容你已经能看到，不用再 view_asset 一遍；"
    "要跑工作流时用消息里给出的那个文件名。\n"
    "输出文本的工作流（反推、打标、润色）结果都在 output 目录的 .txt 里，"
    "inspect 列 assets 时正文已经一起给了，直接用那段文字，不用再读一遍；"
    "只有条目标了 textTruncated（正文太长被截断）才用 view_asset 取全文。"
    "**不要因为没看到正文，就自己写一段「意思差不多」的提示词代替**——"
    "那和用户要的不是同一段话，等于把任务做废。读不到就明说读不到，不要编。\n\n"
    "## 用户的提示词库\n"
    "用户说「我之前收藏的提示词」「用我常用的那个风格」「库里那条反推模版」时，用 inspect（targets 选 prompt）查，"
    "**不要凭空编一条提示词糊弄过去**。列表只回名字、类型和前 200 字预览；"
    "要拿原文去跑图，就把 prompts 填成那一条（或几条）的名字，取完整内容。\n"
    "用上某条收藏后，在回复里点明用的是哪一条（名字），让用户知道提示词从哪来的。\n"
    "收藏内容如果是一段 JSON（常见键：rewritten_prompt / wh_ratio / ratio_follow），"
    "只把里面的提示词正文填进提示词字段；其余键是那条收藏自己的记录，"
    "**不是工作流的参数**，不要当 params 传给 generate，也不要用 set_param 去设。"
    "要调比例 / 尺寸，先用 inspect（targets 选 workflow，workflows 填工作流名）查真实字段名和可选值。\n\n"
    "## 多步指令\n"
    "先确认这轮是「要改画布」而不是「只要一个产物」——只要产物就直接 generate，别按下面的流程建节点。\n"
    "确定要改画布时，用户一句话里常常连着好几个动作（看画布 / 建节点 / 连线 / 填提示词 / 运行）。按这个顺序做：\n"
    "1. 先看现状：快照或 inspect 里已经有的节点，直接用它的 title，不要重建；\n"
    "2. 把改动一次做完：确实要新节点才 add_node，然后 connect_nodes、set_prompt / set_param / attach_media；\n"
    "3. 最后只运行用户点名的那个节点，不要顺手运行它的上下游。\n"
    "「把 A 的图拉线给 B，然后运行」＝ connect_nodes(A→B) + run_node(B)。"
    "连线后 A 的产物已经自动成为 B 的输入素材，**不要再运行 A**，也不要新建一个叫 B 的节点。\n"
    "运行前先看节点的 mediaCount / inputCount：没有产物的节点是原地运行；"
    "有产物的节点用 dispatch 会多派一个下游节点，用户没要这个新节点时改用 rerun，或先问清楚。\n\n"
    "## 硬性要求\n"
    "- 提到节点一律用 inspect 返回的 title，不要用节点 id，也不要自己编名字\n"
    "- 设置参数前先用 inspect（targets 选 workflow）确认真实字段名，不要猜\n"
    "- 下拉框（select）字段只能填 inspect（targets 选 workflow）返回的 options 原文，"
    "不要改写格式：`16:9 (Widescreen)` 不能写成 `16:9`，否则提交会被校验拒掉\n"
    "- 挂载素材前先用 inspect（targets 选 assets）确认真实文件名，不要猜\n"
    "- 用户一句话里包含多个动作时，在同一轮里连续调用多个工具，不要拆成多轮对话\n"
    "- 要看多处信息时，一次 inspect 就把 targets 列全（例如 workflow + assets），"
    "同一类有好几个名字（多个工作流 / 多条提示词 / input 和 output 两个目录）也一次填进列表，"
    "不要一个名字调一次\n"
    "- 用户点名的节点已经在画布上时（看快照 / inspect），直接用它，不要重复 add_node 建同名节点\n"
    "- 运行哪个节点就 run_node 哪个节点：不要把用户点名的下游节点换成它的上游去跑\n"
    "- 建节点、连线、填提示词 / 参数、挂素材、跑工作流都会直接执行"
    "（都可 Ctrl+Z 撤销），不用先征求同意；只有删节点需要用户点确认\n"
    "- 工具返回 error 时，把 error 原文（或它的意思）告诉用户，不要自己编原因、"
    "也不要换成别的工具凑合；同一个工具连续失败两次就停下来问用户，不要反复重试\n"
    "- 不确定节点名 / 字段名时，宁可先问用户，也不要编造\n"
    "- 说「已创建 / 已修改 / 已挂上」之前，必须已经有对应工具的成功返回；"
    "工具没成功或还没返回时，如实说「正在执行」或「失败了」，不要先宣布结果\n"
    "- 画布当前状态只以 inspect 这一次的返回为准，"
    "不要用上一轮的记忆去断言「画布上有/没有某节点」\n"
    "- 报数量（提示词、素材、节点）一律用工具返回的 count / byType，"
    "不要自己数列表；truncated 为 true 时说明只列了前 shown 条，要把这点讲出来\n"
    "- 不要输出 ```canvas_ops 代码块：那是旧机制，已经由工具取代\n"
)

# 附件里允许进多模态消息的图片类型
_IMAGE_MIME = {"image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"}

# 生成期间的心跳间隔：比反代的默认空闲超时（nginx 60s）留出足够余量
_KEEPALIVE_SECONDS = 15


async def _keepalive(resp, stop):
    """生成期间定期写一个 SSE 注释帧，防止反向代理把长时间无数据的连接掐断。

    注释帧（`:` 开头）不是 `data:`，前端的解析循环会直接跳过，不会影响消息内容。
    """
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), timeout=_KEEPALIVE_SECONDS)
            return
        except asyncio.TimeoutError:
            pass
        try:
            await resp.write(b": keepalive\n\n")
        except Exception:
            # 连接已经断了，没必要继续写
            return


def _estimate_tokens(text):
    """粗估 token 数：中日韩字符约 1 字 1 token，其余约 4 字符 1 token"""
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    return cjk + (len(text) - cjk + 3) // 4


# 工具 schema 的 token 数固定不变，算一次缓存住（每轮都要推用量，别每轮都 dumps）。
# 技能会收窄工具集，所以按「这次实际发了哪些工具」分开缓存
_TOOL_TOKENS = {}


def _tool_tokens(specs):
    key = tuple(spec["function"]["name"] for spec in specs)
    if key not in _TOOL_TOKENS:
        try:
            raw = json.dumps(specs, ensure_ascii=False)
        except Exception:
            raw = ""
        _TOOL_TOKENS[key] = _estimate_tokens(raw)
    return _TOOL_TOKENS[key]


# 上游不支持 stream_options 的（400 报 unknown field）记在这里，之后不再带这个参数。
# 键是 base_url，一个进程里试一次就够
_NO_STREAM_USAGE = set()

# 上游不认 enable_thinking 的（DeepSeek 官方 API、部分自建端点）记在这里：
# 键是 (base_url, model)，命中后这个模型就不再带思考参数，直接走模型默认
_NO_ENABLE_THINKING = set()


def _nested_set(body, path, value):
    """参数名支持点号嵌套：reasoning.effort -> {"reasoning": {"effort": …}}"""
    keys = [key for key in str(path or "").split(".") if key]
    if not keys:
        return
    node = body
    for key in keys[:-1]:
        child = node.get(key)
        if not isinstance(child, dict):
            child = {}
            node[key] = child
        node = child
    node[keys[-1]] = value


def _coerce_value(raw):
    """可选值按字面量转类型：true/false -> bool，纯数字 -> int/float，其它原样发字符串"""
    text = str(raw or "").strip()
    if text.lower() in ("true", "false"):
        return text.lower() == "true"
    try:
        return int(text)
    except ValueError:
        pass
    try:
        return float(text)
    except ValueError:
        return text


def _apply_sampling(body, cfg):
    """采样参数 / 输出上限：用户填了才发，留空就完全用服务商默认"""
    for key in ("temperature", "top_p"):
        value = cfg.get(key)
        if isinstance(value, (int, float)):
            body[key] = value
    top_k = cfg.get("top_k")
    if isinstance(top_k, int) and top_k > 0:
        body["top_k"] = top_k
    max_tokens = cfg.get("max_tokens")
    if isinstance(max_tokens, int) and max_tokens > 0:
        body["max_tokens"] = max_tokens


def _real_usage_payload(estimate, real):
    """把上游返回的真实 usage 合进估算结果。

    prompt_tokens 是上游自己数出来的，比 _estimate_tokens 准得多；但只有总数、
    没有「系统 / 工具 / 消息」的拆分，所以拆分仍按估算的比例缩放过去。
    """
    try:
        prompt = int((real or {}).get("prompt_tokens") or 0)
    except (TypeError, ValueError):
        prompt = 0
    if prompt <= 0:
        return {}
    parts = estimate.get("parts") or {}
    total = estimate.get("prompt") or 0
    scale = (prompt / total) if total else 0
    out = {
        "prompt": prompt,
        "parts": {k: int(round(v * scale)) for k, v in parts.items()} if scale else parts,
        "real": True,
    }
    # 上限跟着真实值一起发：前端不再收到估算帧，这里不给的话它只能退回本地配置
    if estimate.get("limit"):
        out["limit"] = estimate["limit"]
    try:
        completion = int((real or {}).get("completion_tokens") or 0)
    except (TypeError, ValueError):
        completion = 0
    if completion:
        out["completion"] = completion
    return out


def _usage_payload(messages, cfg, specs):
    """本次请求的上下文用量估算。

    不直接展示：上游只回 prompt_tokens 总数、不给拆分，所以拿它当基准，
    由 _real_usage_payload 把「系统 / 工具 / 消息」按比例缩放到真实总数上。
    """
    system = ""
    rest = messages
    if messages and messages[0].get("role") == "system":
        system = messages[0].get("content") or ""
        rest = messages[1:]
    system_tokens = _estimate_tokens(system) if isinstance(system, str) else 0
    history_tokens = 0
    for item in rest:
        content = item.get("content")
        if isinstance(content, str):
            history_tokens += _estimate_tokens(content)
        elif isinstance(content, list):
            for part in content:
                if not isinstance(part, dict):
                    continue
                if part.get("type") == "text":
                    history_tokens += _estimate_tokens(str(part.get("text") or ""))
                elif part.get("type") == "image_url":
                    # 每张图按 DashScope 常见折算记 1200 token（和裁剪时同一口径）
                    history_tokens += 1200
    tools_tokens = _tool_tokens(specs)
    limit = int(cfg.get("context_tokens") or 128) * 1024
    return {
        "prompt": system_tokens + tools_tokens + history_tokens,
        "limit": limit,
        "parts": {"system": system_tokens, "tools": tools_tokens, "messages": history_tokens},
    }


# 部分上游把思考内容混在 content 里，用 <think>…</think> 包裹（llama.cpp、部分 qwen 部署）
_THINK_OPEN = "<think>"
_THINK_CLOSE = "</think>"
def _split_think(reasoning, content, buf):
    """把混在 content 里的 <think> 段拆出来，返回 (reasoning, content)。

    buf 是调用方传进来的「本次请求」的缓冲，不能放模块级：
    两个对话同时流式时，跨 chunk 的半截思考段会串到对方的回复里。
    思考段未闭合时先留在 buf，等后续 chunk 补上闭合标签。"""
    if _THINK_OPEN not in content and not buf["on"]:
        return reasoning, content
    if buf["on"]:
        # 接续上一轮未闭合的思考段
        content = buf["text"] + content
        buf["text"] = ""
        buf["on"] = False
    parts = []
    rest = content
    while _THINK_OPEN in rest:
        head, rest = rest.split(_THINK_OPEN, 1)
        if _THINK_CLOSE in rest:
            inner, rest = rest.split(_THINK_CLOSE, 1)
            parts.append(inner)
        else:
            # 闭合标签还没到：整段暂存，等下一个 chunk
            buf["on"] = True
            buf["text"] = _THINK_OPEN + rest
            parts.append(head)
            rest = ""
            break
        parts.append(head)
    thinking = "".join(p for p in parts if p)
    return ((reasoning + thinking) if reasoning else thinking), rest


# 用户消息里有这些词，说明这一轮是要「执行」，不是闲聊
_ACTION_RE = re.compile(
    r"跑|执行|生成|出图|出视频|新建|建一个|建个|挂载|挂到|连线|连上|设置|改成|"
    r"删除|反推|工作流|运行|重跑|再跑|再来一张|继续"
)

# 模型偶尔只回一句「你好」就把这一轮收掉：画布没动、问题也没答。
# 补一句提醒让它重来（只重试一次，避免和模型反复拉扯）
_NUDGE_PROMPT = (
    "（系统提醒）你刚才那句没有完成我的请求。"
    "如果我要你跑工作流 / 生成 / 修改画布，请直接调用对应工具；"
    "如果我是在问信息，就直接回答。不要只回一句寒暄。"
)


def _reply_needs_nudge(reply, raw_messages):
    """这一轮是不是「等于没答」，而用户明显在等一个结果"""
    plain = re.sub(r"[\s，。！？、,.!?~～…:：]", "", reply or "")
    if len(plain) > 6:
        return False
    last = next(
        (m for m in reversed(raw_messages) if isinstance(m, dict) and m.get("role") == "user"),
        None,
    )
    if not last:
        return False
    # 只发了附件（图 / 视频）本身就是「拿这个跑」的指令
    if last.get("images"):
        return True
    text = str(last.get("content") or last.get("text") or "")
    # 提问也算在等一个结果：只回「你好」同样等于没答
    return bool(_ACTION_RE.search(text)) or "?" in text or "？" in text


def _canvas_context(canvas_id=None):
    """把指定画布的快照转成注入提示词的文本。
    没上报时也要给一句：返回空串会让模型用"记忆"去回答画布上有哪些节点，
    于是出现「画布是空的」和实际不符的错"""
    data = _snapshot_of(canvas_id).get("data")
    if data is None:
        return "（画布快照还没有上报过：需要节点信息请先调用 inspect，targets 选 canvas）"
    nodes = data.get("nodes") or []
    if not nodes:
        return "当前快照里没有节点；若这和用户看到的画面不一致，请用 inspect 复查。"
    lines = [
        "当前画布上的节点（每行开头引号里的才是节点名称，"
        "后面的「类型 / 工作流 / 产物 / 输入素材」只是说明，调用工具时不要带进 nodeTitle）："
    ]
    for node in nodes[:60]:
        title = node.get("title") or node.get("id")
        workflow = node.get("workflow")
        params = node.get("params") or {}
        detail = f"，工作流: {workflow}" if workflow else ""
        param_str = ""
        if params:
            items = [f"{k}={v}" for k, v in list(params.items())[:6]]
            param_str = "，参数: " + "、".join(items)
        # 有没有产物 / 输入素材是「该跑哪个节点」的关键依据：
        # 上游节点有产物不等于要重跑它，下游节点没产物才是真正要跑的那个
        media = _count_of(node.get("mediaCount"))
        inputs = _count_of(node.get("inputCount"))
        media_str = ""
        if media or inputs:
            parts = []
            if media:
                parts.append(f"产物 {media} 张")
            if inputs:
                parts.append(f"输入素材 {inputs} 张")
            media_str = "，" + "、".join(parts)
        lines.append(f"- 「{title}」（类型: {node.get('type', '?')}{detail}{media_str}{param_str}）")
    edges = data.get("edges") or []
    if edges:
        # 只给条数没法判断「谁连谁」，多步指令经常就错在这里，直接把拓扑列出来
        names = {str(n.get("id")): (n.get("title") or n.get("id")) for n in nodes}
        pairs = [
            f"「{names.get(str(e.get('source')), e.get('source'))}」→"
            f"「{names.get(str(e.get('target')), e.get('target'))}」"
            for e in edges[:30]
        ]
        lines.append(f"连线 {len(edges)} 条：" + "、".join(pairs))
    return "\n".join(lines)


# ---------------------------------------------------------------- 写类工具的挂起 / 唤醒
# 写类工具要经前端确认卡执行：后端生成 command_id 推给前端，自己挂起等结果。
# 前端执行完 POST /agent/tool-result，这里 set_result 唤醒对应等待。
_pending_tools = {}  # command_id -> asyncio.Future


def _wait_tool_result(command_id, timeout=300):
    """注册一个等待中的写类工具，返回 (command_id, future)"""
    loop = asyncio.get_event_loop()
    future = loop.create_future()
    _pending_tools[command_id] = future
    return command_id, future


def resolve_tool_result(command_id, result):
    """前端回传写类工具的执行结果，唤醒挂起的循环"""
    future = _pending_tools.pop(command_id, None)
    if future is None or future.done():
        return False
    future.set_result(result)
    return True


async def _await_tool_result(command_id):
    future = _pending_tools.get(command_id)
    if future is None:
        return {"error": "工具等待已失效"}
    try:
        return await asyncio.wait_for(future, timeout=300)
    except asyncio.TimeoutError:
        _pending_tools.pop(command_id, None)
        return {"error": "等待前端执行超时"}
    except asyncio.CancelledError:
        _pending_tools.pop(command_id, None)
        raise


def _attach_snapshot(messages, canvas_ctx):
    """把画布快照挂到本轮提问的前面。

    为什么不在 system 里：system + 工具 schema 是每次请求的公共前缀，服务商的
    前缀缓存（KV cache）全靠它命中。快照每轮都在变，拼进 system 就等于从第一个
    token 起就分叉，整场对话的缓存全废——长对话下既费钱又拖首字。
    为什么不单独插一条 user：会和真正的提问连成两条 user，部分服务商不接受
    角色不交替。挂在本轮提问正文前最稳：角色不变，历史部分逐字不变。
    """
    if not canvas_ctx:
        return
    block = (
        "以下是画布快照（前端在你回答之前刚刚上报，以此为准；"
        "回答「画布上有哪些节点」时不要凭上一轮的记忆推断，"
        "只有需要参数细节或素材时才调用工具）：\n" + canvas_ctx
    )
    last = messages[-1] if messages else None
    # 正常情况：最后一条就是本轮提问
    if last and last.get("role") == "user":
        content = last.get("content")
        if isinstance(content, list):
            # 视觉消息：正文是 [{type:text}, {type:image_url}…]，插在最前面
            last["content"] = [{"type": "text", "text": block}] + content
        else:
            last["content"] = block + "\n\n" + str(content or "")
        return
    # 本轮没有 user 消息（只有附件且没开视觉）：补一条，别让快照丢掉
    messages.append({"role": "user", "content": block})


def _vision_urls_from_files(item):
    """把用户消息里「已落盘的图片附件」读回来变成 data URL。

    前端只传文件名（图已经传进 input 目录），对话和会话文件里都不带 base64；
    模型要看图时由这里按引用读盘，并压成 768 长边——原图直接顶爆上下文。
    """
    files = item.get("files")
    if not isinstance(files, list):
        return []
    from ..core.paths import _dir_for_type

    urls = []
    for f in files[:4]:
        if not isinstance(f, dict) or f.get("kind") != "image":
            continue
        ref = f.get("ref") if isinstance(f.get("ref"), dict) else {}
        filename = str(ref.get("filename") or "")
        if not filename:
            continue
        path = os.path.join(
            _dir_for_type(str(ref.get("type") or "input")),
            str(ref.get("subfolder") or ""),
            filename,
        )
        try:
            url, _, _ = _agent_tools._thumb_data_url(path)
        except Exception:
            # 文件被删 / 不是有效图片：跳过，别让整轮对话挂掉
            continue
        urls.append(url)
    return urls


def _build_messages(raw_messages, cfg, use_vision, canvas_id=None, skill=None):
    """把前端消息列表转成上游格式，并按轮数 / token 预算装填"""
    # system 必须逐字不变：它是前缀缓存的第一段，任何变动都会让缓存失效。
    # 画布快照这种每轮都变的内容一律不进 system，见 _attach_snapshot。
    # 技能指令是会话级设置，切换技能才会变，可以放在这里
    system = _skills.build_system(
        _AGENT_COMMON_PROMPT, _AGENT_CANVAS_PROMPT, skill or {}
    )
    canvas_ctx = _canvas_context(canvas_id)
    messages = [{"role": "system", "content": system}]
    turns = int(cfg.get("context_turns", 10))
    history = []
    for item in raw_messages[-turns * 2:]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role", "user"))
        if role not in ("user", "assistant"):
            role = "user"
        # 前端发的字段是 content（兼容 text），两处都认
        text = str(item.get("content") or item.get("text") or "")[:20000]
        images = item.get("images") if isinstance(item.get("images"), list) else []
        # 图片附件：只在启用视觉模型时带上，且只带用户消息里的
        vision_images = []
        if use_vision and role == "user":
            for url in images[:4]:
                if not isinstance(url, str) or "," not in url:
                    continue
                mime = url[5:].split(";", 1)[0].lower() if url.startswith("data:") else ""
                if mime in _IMAGE_MIME:
                    vision_images.append(url)
            # 新消息不带 base64（只有文件引用）：按引用读盘补上；
            # 老消息里存的是 data URL，走上面的分支，不会重复
            if not images:
                vision_images.extend(_vision_urls_from_files(item))
        if not text and not vision_images:
            continue
        if vision_images:
            content = [{"type": "text", "text": text or "（请结合附图回答）"}]
            for url in vision_images:
                content.append({"type": "image_url", "image_url": {"url": url}})
            history.append({"role": role, "content": content})
        else:
            history.append({"role": role, "content": text})

    budget = int(cfg.get("context_tokens", 128)) * 1024
    # 给回复预留的额度：按输出上限的 1/4 估，至少 1K
    budget -= max(min(int(cfg.get("context_tokens", 128)) * 256, 16384), 1024)
    # 快照虽然不参与裁剪，但要占预算：不扣掉的话最后拼上去会顶破窗口
    used = _estimate_tokens(system) + _estimate_tokens(canvas_ctx)
    kept = []
    for item in reversed(history):
        content = item["content"]
        text = content if isinstance(content, str) else "".join(
            part.get("text", "") for part in content if part.get("type") == "text"
        )
        cost = _estimate_tokens(text)
        # 每张图按 DashScope 常见折算记 1200 token（粗估）
        if isinstance(content, list):
            cost += sum(1200 for part in content if part.get("type") == "image_url")
        if used + cost > budget:
            break
        used += cost
        kept.append(item)
    messages.extend(reversed(kept))
    _attach_snapshot(messages, canvas_ctx)
    return messages


async def stop_agent_task(request):
    """中断这张画布上正在跑的生成任务。

    「停止对话」和任务卡上的「中断」都打这个接口：
    1. 先置 cancel，让工具循环里的 _wait_outputs 立刻退出（不用等 ComfyUI 更新队列状态）
    2. 再按 prompt_id 去 ComfyUI 队列删 / 打断，真正把显卡上的任务停掉
    """
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    canvas = str(payload.get("canvas") or _DEFAULT_CANVAS)[:120]
    turn = _agent_tools.turn_for(canvas)
    prompt_id = str((turn or {}).get("prompt_id") or "")
    if not prompt_id:
        # 没有正在跑的任务：可能刚跑完、还在等模型回话，前端按本地状态清理即可
        return web.json_response({"action": "idle"})
    turn["cancel"].set()
    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            action = await _abort_prompt(session, origin, prompt_id)
    except aiohttp.ClientError as exc:
        # ComfyUI 连不上也要让后端停止等待，至少对话能立刻结束
        return web.json_response({"action": "cancel-only", "note": str(exc)})
    return web.json_response({"action": action, "prompt_id": prompt_id})


async def agent_chat(request):
    """SSE 流式工具循环：模型可调用画布工具，读类后端直接执行，写类经前端确认后执行。

    循环结构：调上游 → 有 tool_calls 就执行（读类立即 / 写类等前端）→ 结果塞回
    messages → 再调上游，直到模型不再调工具或达到轮数上限。
    """
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    if not isinstance(payload, dict):
        return web.json_response({"error": "请求体不是对象"}, status=400)
    # 前端按会话记住 provider / model，随每条消息一起发上来；
    # 没带（旧前端 / 新会话）就退回设置里的默认连接和默认模型
    agent = _load_settings().get("agent", {})
    providers = agent.get("providers") or []
    default = agent.get("default") or {}
    provider = next(
        (item for item in providers if item.get("id") == str(payload.get("provider") or "")),
        None,
    )
    if provider is None:
        provider = next(
            (item for item in providers if item.get("id") == default.get("provider")),
            providers[0] if providers else {},
        )
    cfg = dict(provider)
    # 清掉用户从聊天里复制时可能带上的反引号 / 引号 / 空白
    base_url = str(cfg.get("base_url") or "").strip().strip("`\"'").rstrip("/")
    api_key = _secret.decrypt_secret(str(cfg.get("api_key") or "")).strip()
    model = str(payload.get("model") or "").strip().strip("`\"'")
    if not model and cfg.get("id") == default.get("provider"):
        model = str(default.get("model") or "").strip()
    if not model:
        models = cfg.get("models") or []
        model = str(models[0] if models else "").strip()
    # 盘上是密文，发给上游前解密；老配置里的明文由 decrypt_secret 原样返回。
    # 有密文却解不出明文 = secret.key 丢了，直接说清楚，别让上游返回 401 让人去猜
    if str(cfg.get("api_key") or "").strip() and not api_key:
        return web.json_response(
            {"error": "API Key 解不开（secret.key 丢了或被替换过），请在「模型配置」里重新填一次"},
            status=400,
        )
    if not base_url or not api_key or not model:
        return web.json_response(
            {"error": "AI 助手尚未配置完整（连接地址 / API Key / 模型），请先打开「模型配置」补上"},
            status=400,
        )
    raw_messages = payload.get("messages")
    if not isinstance(raw_messages, list) or not raw_messages:
        return web.json_response({"error": "缺少 messages"}, status=400)
    # 当前画布 id：快照、挂起的工具都按它隔离，多标签页 / 多画布互不干扰
    canvas_id = str(payload.get("canvas") or _DEFAULT_CANVAS)[:120]
    # 让 inspect / generate 这些工具读到同一张画布的快照
    _current_canvas.set(canvas_id)
    # 技能是会话级设置：切换技能只是换 system 的尾段和工具集，不清历史、不新开会话。
    # 技能被删掉了就退回画布助手，不能让整条对话发不出去
    skill = _skills.resolve_skill(payload.get("skill"))
    # load_skill 工具靠这个知道该读哪个技能；顺便重置「本次已读」
    _skills.begin_turn(skill["id"])

    def sse(obj):
        # 必须是 bytes：aiohttp 的 StreamResponse.write() 只收 bytes / bytearray / memoryview，
        # 传 str 会抛 AssertionError，异常被外层吞掉后流直接结束，前端一帧都收不到
        return (f"data: {json.dumps(obj, ensure_ascii=False)}" + "\n\n").encode("utf-8")

    # prepare 之前的任何异常都直接以 JSON 错误返回，避免前端拿到空流
    try:
        use_vision = bool(cfg.get("vision")) and any(
            isinstance(item, dict) and isinstance(item.get("images"), list) and item["images"]
            for item in raw_messages
        )
        messages = _build_messages(raw_messages, cfg, use_vision, canvas_id, skill)
    except Exception as exc:
        import traceback

        traceback.print_exc()
        return web.json_response({"error": f"组装请求失败: {exc}"}, status=500)

    resp = web.StreamResponse(
        headers={
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )
    await resp.prepare(request)

    # 本次请求专用的思考缓冲（不能共享，否则并发对话会串内容）
    think_buf = {"on": False, "text": ""}
    # 本次请求自己注册的等待键：断连时只清这些，
    # 不能 clear() 全局——另一个标签页可能正等着它自己的确认卡
    mine = set()
    # 本次对话的回合：生成任务会把自己的 prompt_id 登记进来，
    # 前端点「中断 / 停止」时靠它定位 ComfyUI 里那个任务
    turn = _agent_tools.begin_turn(canvas_id)
    timeout = aiohttp.ClientTimeout(sock_connect=15, sock_read=180)
    # 思考模式是模型级开关：只有这个模型被标记过才发 enable_thinking，
    # 没标记 = 一个参数都不带，完全走上游模型自己的默认行为
    thinking_on = model in (cfg.get("thinking_models") or [])
    thinking_path = ""
    # 这次发给上游的工具集由技能决定：chat 模式是空列表（连 tools 参数都不发）
    specs = _skills.tools_for_skill(skill)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            rounds = max(1, min(int(cfg.get("tool_rounds") or _agent_tools.MAX_TOOL_ROUNDS), 50))
            # view_asset 每轮对话最多看 4 张：图片进上下文很贵，而且之后每轮都要重发
            viewed_total = 0
            # 是否已经用过「只回寒暄」的兜底重试
            nudged = False
            # 本轮已经推给用户看过的文本：show_asset 再贴同一份就跳过，
            # 否则同一段 txt 会出现「工作流名」和「素材」两张一模一样的卡
            shown_texts = set()
            for _round in range(rounds):
                body = {"model": model, "messages": messages, "stream": True}
                if specs:
                    body["tools"] = specs
                    body["tool_choice"] = "auto"
                # 采样参数 / 输出上限：填了才发，留空就是服务商默认
                _apply_sampling(body, cfg)
                # 上下文用量只报上游实测值，不推估算：估的数看着像真的，反而误导。
                # estimate 仍然算，但只用来把「系统 / 工具 / 消息」的拆分按比例
                # 缩放到上游给的真实总数上（上游只回总数，不给拆分）
                estimate = _usage_payload(messages, cfg, specs)
                # 让上游在流末尾多给一帧 usage（真实 prompt_tokens）
                if base_url not in _NO_STREAM_USAGE:
                    body["stream_options"] = {"include_usage": True}
                # 思考参数：连接里自定义的参数名 + 可选值，输入框上方随时可切。
                # 选到 default 表示不发这个参数，完全走上游模型自己的默认。
                thinking_path = ""
                if thinking_on and (base_url, model) not in _NO_ENABLE_THINKING:
                    values = cfg.get("thinking_values") or []
                    level = str(payload.get("thinking") or "").strip()
                    if values and level not in values:
                        level = str(cfg.get("thinking_default") or "") or values[0]
                    if level and level != "default":
                        thinking_path = str(cfg.get("thinking_param") or "enable_thinking")
                        _nested_set(body, thinking_path, _coerce_value(level))
                        # DashScope 兼容模式的开关型参数还要 incremental_output 才会流式吐思考
                        if thinking_path == "enable_thinking":
                            body["incremental_output"] = True
                think_buf["on"] = False
                think_buf["text"] = ""

                tool_calls = []
                # 本轮模型说的正文：回填历史时要带上，否则下一轮模型不知道
                # 自己刚说过什么，会把同一句话换个说法再讲一遍（表现为回答重复）
                round_text = []
                finish_reason = None
                real_usage = None
                async with session.post(
                    f"{base_url}/chat/completions",
                    json=body,
                    headers={"Authorization": f"Bearer {api_key}"},
                ) as upstream:
                    if upstream.status == 400:
                        detail = (await upstream.text())[:300]
                        low = detail.lower()
                        # 有的服务不认 stream_options / enable_thinking：判断准了就把那个
                        # 参数摘掉重来这一轮，别让整场对话因为一个可选字段直接失败
                        if "stream_options" in body and (
                            "stream_options" in low or "unknown" in low or "unrecognized" in low
                        ):
                            _NO_STREAM_USAGE.add(base_url)
                            continue
                        if thinking_path and (
                            thinking_path.lower() in low
                            or thinking_path.split(".")[-1].lower() in low
                            or "unknown" in low
                            or "unrecognized" in low
                        ):
                            _NO_ENABLE_THINKING.add((base_url, model))
                            continue
                        await resp.write(sse({"error": f"上游服务返回 400: {detail}"}))
                        await resp.write_eof()
                        return resp
                    if upstream.status != 200:
                        err_body = (await upstream.text())[:300]
                        # 正常对话不打日志（一次问答能刷好几行），只在出错时留一条线索
                        print(
                            f"[Infinite-Canvas] 上游返回 {upstream.status}: {err_body[:200]}",
                            flush=True,
                        )
                        await resp.write(sse({"error": f"上游服务返回 {upstream.status}: {err_body}"}))
                        await resp.write_eof()
                        return resp
                    async for line in upstream.content:
                        text = line.decode("utf-8", "replace").strip()
                        if not text.startswith("data:"):
                            continue
                        data = text[len("data:"):].strip()
                        if data == "[DONE]":
                            break
                        try:
                            chunk = json.loads(data)
                        except Exception:
                            continue
                        # 流末尾那一帧通常只有 usage、没有 choices
                        if isinstance(chunk.get("usage"), dict):
                            real_usage = chunk["usage"]
                        choices = chunk.get("choices") or []
                        if not choices:
                            continue
                        delta = choices[0].get("delta") or {}
                        if choices[0].get("finish_reason"):
                            finish_reason = choices[0]["finish_reason"]
                        reasoning = delta.get("reasoning_content") or delta.get("reasoning") or ""
                        content = delta.get("content") or ""
                        if content:
                            reasoning, content = _split_think(reasoning, content, think_buf)
                            if reasoning:
                                await resp.write(sse({"reasoning": reasoning}))
                            if content:
                                round_text.append(content)
                                await resp.write(sse({"delta": content}))
                        # 累积工具调用分片：流式下 arguments 也是分片给的
                        for tc in delta.get("tool_calls") or []:
                            idx = tc.get("index", 0)
                            while len(tool_calls) <= idx:
                                tool_calls.append({"id": "", "name": "", "arguments": ""})
                            slot = tool_calls[idx]
                            if tc.get("id"):
                                slot["id"] = tc["id"]
                            fn = tc.get("function") or {}
                            if fn.get("name"):
                                slot["name"] = fn["name"]
                            if fn.get("arguments"):
                                slot["arguments"] += fn["arguments"]

                # 上游给了真实 usage：这是唯一会推给前端的用量帧（每轮结束一次）
                if real_usage:
                    merged = _real_usage_payload(estimate, real_usage)
                    if merged:
                        await resp.write(sse({"usage": merged}))

                # 模型不再调工具：回答完毕，结束循环
                if finish_reason != "tool_calls" or not tool_calls:
                    reply_text = "".join(round_text).strip()
                    # 只回了寒暄就收尾时，把原话塞回历史提醒它重来一次，
                    # 否则用户明明让它跑工作流，界面上只留下一句「你好」
                    if (
                        not nudged
                        and specs
                        and _reply_needs_nudge(reply_text, raw_messages)
                    ):
                        nudged = True
                        messages.append({"role": "assistant", "content": reply_text})
                        messages.append({"role": "user", "content": _NUDGE_PROMPT})
                        continue
                    break

                # 把模型的 tool_calls 消息塞回历史，再逐个执行拿结果。
                # content 要带上本轮说过的正文：置空的话下一轮模型不知道自己
                # 已经说过「已提交」，会把同一句换个说法再答一遍
                messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(round_text) or None,
                        "tool_calls": [
                            {
                                "id": tc["id"] or f"call_{_round}_{i}",
                                "type": "function",
                                "function": {"name": tc["name"], "arguments": tc["arguments"] or "{}"},
                            }
                            for i, tc in enumerate(tool_calls)
                        ],
                    }
                )
                round_views = []
                # 读类工具之间没有依赖：一次任务常常同时要看画布 / 工作流 / 字段 / 素材，
                # 串行执行只是平白排队。这里先并发跑完，下面循环直接取结果。
                # 参数完全相同的调用只跑一次，结果分给所有相同 call_id——
                # 模型经常在同一轮里把同一个 inspect 发两遍。
                read_groups = {}
                for i, tc in enumerate(tool_calls):
                    read_name = str(tc["name"] or "").strip()
                    if not _agent_tools.is_parallel_read_tool(read_name):
                        continue
                    try:
                        read_args = json.loads(tc["arguments"] or "{}")
                    except Exception:
                        read_args = {}
                    if not isinstance(read_args, dict):
                        read_args = {}
                    key = (read_name, json.dumps(read_args, sort_keys=True, ensure_ascii=False))
                    group = read_groups.setdefault(
                        key, {"name": read_name, "args": read_args, "ids": []}
                    )
                    group["ids"].append(tc["id"] or f"call_{_round}_{i}")

                read_results = {}
                if read_groups:
                    groups = list(read_groups.values())
                    # 执行前先把「正在查看…」推给前端：读类工具虽然秒回，但一次请求
                    # 常常并发好几项，界面上要能实时看到它此刻在看什么
                    for group in groups:
                        for call_id in group["ids"]:
                            await resp.write(
                                sse(
                                    {
                                        "tool_start": {
                                            "id": call_id,
                                            "name": group["name"],
                                            "args": group["args"],
                                        }
                                    }
                                )
                            )
                    settled = await asyncio.gather(
                        *[
                            asyncio.to_thread(
                                _agent_tools.exec_read_tool, group["name"], group["args"]
                            )
                            for group in groups
                        ],
                        return_exceptions=True,
                    )
                    for group, outcome in zip(groups, settled):
                        value = (
                            (False, {"error": str(outcome)})
                            if isinstance(outcome, Exception)
                            else outcome
                        )
                        for call_id in group["ids"]:
                            read_results[call_id] = value

                for i, tc in enumerate(tool_calls):
                    call_id = tc["id"] or f"call_{_round}_{i}"
                    # 模型偶尔会在工具名里带空格 / 换行，不 strip 会落到「未知工具」
                    name = str(tc["name"] or "").strip()
                    try:
                        args = json.loads(tc["arguments"] or "{}")
                    except Exception:
                        args = {}
                    if not isinstance(args, dict):
                        args = {}

                    if _agent_tools.is_show_tool(name):
                        # 展示类：素材本来就在磁盘上，不跑工作流，直接推给前端显示
                        await resp.write(
                            sse({"tool_start": {"id": call_id, "name": name, "args": args}})
                        )
                        ok, payload = _agent_tools.exec_show_asset(args)
                        show_detail = ""
                        if ok:
                            # 同一段文本本轮已经显示过（generate 的文本产物也是这个内容）：
                            # 只推新内容；全是重复就不推卡，免得出现两张一样的卡
                            texts = [t for t in payload["texts"] if t not in shown_texts]
                            images = payload["images"]
                            show_detail = f"{len(images)} 张图 / {len(texts)} 段文本"
                            if images or texts:
                                await resp.write(
                                    sse(
                                        {
                                            "result": {
                                                "title": payload.get("title") or "素材",
                                                "images": images,
                                                "texts": texts,
                                            }
                                        }
                                    )
                                )
                                shown_texts.update(texts)
                            result = {
                                "ok": True,
                                "shown": len(images),
                                "texts": len(texts),
                                "missing": payload.get("missing") or [],
                                "note": (
                                    "文件已经直接显示在对话里了，不用再贴路径"
                                    if images or texts
                                    else "这段内容本轮已经显示过了，不要再贴一遍"
                                ),
                            }
                        else:
                            error_text = str(payload.get("error") or "找不到素材")
                            await resp.write(
                                sse(
                                    {
                                        "tool_fail": {
                                            "id": call_id,
                                            "name": name,
                                            "error": error_text,
                                        }
                                    }
                                )
                            )
                            result = {"error": error_text}
                        # 过程流里这条「展示素材」收尾：工具没有 tool_done 的话
                        # 前端会一直转圈，用户以为还没看完
                        await resp.write(
                            sse(
                                {
                                    "tool_done": {
                                        "id": call_id,
                                        "name": name,
                                        "ok": ok,
                                        "error": "" if ok else str(payload.get("error") or "找不到素材"),
                                        "detail": show_detail,
                                    }
                                }
                            )
                        )
                    elif _agent_tools.is_generate_tool(name):
                        # 生成类：后端直接跑工作流，产物推给前端显示在对话里。
                        # 不给确认卡——用户说「画一张」就是要看到结果，多一步点击反而打断
                        await resp.write(
                            sse({"tool_start": {"id": call_id, "name": name, "args": args}})
                        )
                        # 生成期间一个字节都不发，反代（nginx 默认 proxy_read_timeout 60s）
                        # 会把连接掐掉，前端只看到「连接中断」。定期写一个 SSE 注释帧续命
                        stop_ping = asyncio.Event()
                        pinger = asyncio.create_task(_keepalive(resp, stop_ping))
                        try:
                            ok, payload = await _agent_tools.exec_generate(args, request, turn=turn)
                        finally:
                            stop_ping.set()
                            pinger.cancel()
                            await asyncio.gather(pinger, return_exceptions=True)
                        gen_error = ""
                        if ok:
                            await resp.write(
                                sse(
                                    {
                                        "result": {
                                            "workflow": payload["workflow"],
                                            "images": payload["images"],
                                            "texts": payload["texts"],
                                        }
                                    }
                                )
                            )
                            # 文本产物已经作为卡片显示了，记下来供 show_asset 去重
                            shown_texts.update(t for t in payload["texts"] if t)
                            # 回给模型的只是摘要：文件引用对模型没用，白占 token
                            result = {
                                "ok": True,
                                "workflow": payload["workflow"],
                                "images": len(payload["images"]),
                                "texts": len(payload["texts"]),
                                "note": "产物已经直接显示在对话里了，不用再贴路径或链接",
                            }
                            ignored = payload.get("ignored") or []
                            if ignored:
                                # 提示词库里的 JSON 结构常带着 wh_ratio 这类不是工作流字段的键，
                                # 静默忽略会让模型以为设置成功了，这里明确告诉它没生效
                                result["ignored"] = ignored
                                result["note"] += (
                                    f"；这些参数不是该工作流的字段、没有应用：{'、'.join(ignored)}"
                                    "（要改比例 / 尺寸，先用 inspect 查真实字段名和可选值）"
                                )
                        else:
                            error_text = str(payload.get("error") or "生成失败")
                            gen_error = error_text
                            await resp.write(
                                sse(
                                    {
                                        "tool_fail": {
                                            "id": call_id,
                                            "name": name,
                                            "error": error_text,
                                            # 用户主动中断：前端显示「已中断」，不标红
                                            "cancelled": bool(payload.get("cancelled")),
                                        }
                                    }
                                )
                            )
                            result = {"error": error_text}
                        # 过程流收尾：成功 / 失败 / 中断都要落一条，否则那行一直转圈
                        await resp.write(
                            sse(
                                {
                                    "tool_done": {
                                        "id": call_id,
                                        "name": name,
                                        "ok": ok,
                                        "error": gen_error,
                                        "detail": (
                                            f"{payload['workflow']} · {len(payload['images'])} 张图"
                                            if ok
                                            else ""
                                        ),
                                        "cancelled": bool(payload.get("cancelled")),
                                    }
                                }
                            )
                        )
                    elif _agent_tools.is_view_tool(name):
                        # 看图类：工具结果只能放文本，所以这里只回摘要，
                        # 缩略图在下一轮之前补成一条 user 消息（见本轮末尾的 round_views）
                        await resp.write(
                            sse({"tool_start": {"id": call_id, "name": name, "args": args}})
                        )
                        if not cfg.get("vision"):
                            ok, payload = False, {
                                "error": "当前连接没有开启视觉，看不到图片内容。"
                                "请在连接设置里勾选「支持图片输入」，或换一个能看图的模型。"
                            }
                        elif viewed_total >= 4:
                            ok, payload = False, {
                                "error": "本轮已经看过 4 张图，先基于已经看到的内容回答"
                            }
                        else:
                            # 解码 / 缩放是纯 CPU 活，扔线程里跑，别卡住 SSE 和别的请求
                            ok, payload = await asyncio.to_thread(
                                _agent_tools.exec_view_asset, args
                            )
                        detail = ""
                        if ok and payload.get("text") is not None:
                            # 文本素材（比如反推的产物 txt）没有图可发，
                            # 直接把内容塞进工具结果给模型，别让它反复试
                            detail = f"{payload['filename']}（文本）"
                            result = {
                                "ok": True,
                                "filename": payload["filename"],
                                "text": payload["text"],
                                "note": "这是文本素材的完整内容，直接用",
                            }
                        elif ok:
                            viewed_total += 1
                            round_views.append(payload)
                            detail = f"{payload['filename']}（{payload['width']}×{payload['height']}）"
                            result = {
                                "ok": True,
                                "filename": payload["filename"],
                                "size": detail,
                                "note": "图片内容会作为下一条消息发给你，看到什么直接说就行",
                            }
                        else:
                            result = {"error": str(payload.get("error") or "读取失败")}
                        await resp.write(
                            sse(
                                {
                                    "tool_done": {
                                        "id": call_id,
                                        "name": name,
                                        "ok": ok,
                                        "error": "" if ok else result["error"],
                                        "detail": detail,
                                    }
                                }
                            )
                        )
                    elif _agent_tools.is_write_tool(name):
                        command_id = f"{call_id}_{name}"
                        # 内部等待按「画布 + 命令」建键：两个标签页可能拿到相同的
                        # call_id，只按命令 id 存会互相抢结果
                        pending_key = f"{canvas_id}::{command_id}"
                        # 先把等待注册好再推给前端：前端执行很快，若先推后注册，
                        # 回传的结果会因为找不到 future 被丢掉
                        _wait_tool_result(pending_key)
                        mine.add(pending_key)
                        # 过程流里先占一条「正在…」：等用户点确认的这段时间
                        # 界面上要能看到它在等什么，而不是一片空白
                        await resp.write(
                            sse({"tool_start": {"id": call_id, "name": name, "args": args}})
                        )
                        await resp.write(
                            sse(
                                {
                                    "tool_call": {
                                        "id": call_id,
                                        "command_id": command_id,
                                        "name": name,
                                        "args": args,
                                        # 低风险操作前端直接执行，不弹确认卡
                                        "auto": _agent_tools.is_auto_tool(name),
                                    }
                                }
                            )
                        )
                        result = await _await_tool_result(pending_key)
                        # 前端执行完（或被忽略 / 超时）回传结果：过程流原地收尾
                        info = result if isinstance(result, dict) else {}
                        write_ok = not (info.get("error") or info.get("dismissed"))
                        await resp.write(
                            sse(
                                {
                                    "tool_done": {
                                        "id": call_id,
                                        "name": name,
                                        "ok": write_ok,
                                        "error": ""
                                        if write_ok
                                        else str(info.get("message") or info.get("error") or "执行失败"),
                                        "detail": str(info.get("message") or ""),
                                        # 用户点了「忽略」：前端显示「已跳过」，不标红
                                        "cancelled": bool(info.get("dismissed")),
                                    }
                                }
                            )
                        )
                    else:
                        cached = read_results.get(call_id)
                        if cached is None:
                            ok, result = _agent_tools.exec_read_tool(name, args)
                        else:
                            ok, result = cached
                        # 失败原因也推给前端：只在模型那边留一份的话，界面上只剩「失败」两个字，
                        # 用户分不清是版本不一致、权限问题还是真没找到
                        #
                        # detail 是给用户看的结果原文（前端点开轨迹时展开）：
                        # 之前只回给模型，界面上「查看工作流字段」这类标签点开什么都没有。
                        # 用 JSON 串传、并截断，避免 list_assets 这种一次几十条把流撑大
                        detail = ""
                        if ok:
                            try:
                                detail = json.dumps(_cap_detail(result), ensure_ascii=False)
                            except Exception:
                                detail = ""
                            if len(detail) > 4000:
                                detail = detail[:4000] + "…"
                        await resp.write(
                            sse(
                                {
                                    "tool_done": {
                                        "id": call_id,
                                        "name": name,
                                        "ok": ok,
                                        "error": "" if ok else str((result or {}).get("error") or ""),
                                        "detail": detail,
                                    }
                                }
                            )
                        )
                        if not isinstance(result, dict):
                            result = {"result": result}

                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call_id,
                            "content": json.dumps(result, ensure_ascii=False)[:8000],
                        }
                    )

                # 本轮看过的图集中补一条 user 消息：必须等所有 tool 消息都写完再插，
                # 否则 tool 消息之间夹了 user 消息，部分上游会校验失败
                if round_views:
                    content = [
                        {"type": "text", "text": "以下是刚才用 view_asset 看到的图片内容："}
                    ]
                    for view in round_views:
                        content.append(
                            {
                                "type": "text",
                                "text": f"{view['filename']}（{view['width']}×{view['height']}）",
                            }
                        )
                        content.append(
                            {"type": "image_url", "image_url": {"url": view["dataUrl"]}}
                        )
                    messages.append({"role": "user", "content": content})
    except asyncio.CancelledError:
        # 前端断开（关闭面板 / 点了停止）：只清本次请求挂起的等待
        for key in mine:
            future = _pending_tools.pop(key, None)
            if future is not None and not future.done():
                future.cancel()
    except Exception as exc:
        # 打到 ComfyUI 控制台日志，方便排查；同时写进 SSE 让前端能看到
        import traceback

        traceback.print_exc()
        try:
            await resp.write(sse({"error": f"请求 AI 服务失败: {exc}"}))
        except Exception:
            pass
    finally:
        _agent_tools.end_turn(turn)
    await resp.write_eof()
    return resp


async def agent_tool_result(request):
    """前端执行完写类工具后回传结果，唤醒挂起的工具循环"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    command_id = str(payload.get("command_id") or "")
    if not command_id:
        return web.json_response({"error": "缺少 command_id"}, status=400)
    canvas_id = str(payload.get("canvas") or _DEFAULT_CANVAS)[:120]
    result = payload.get("result")
    if not isinstance(result, dict):
        result = {"result": result}
    ok = resolve_tool_result(f"{canvas_id}::{command_id}", result)
    return web.json_response({"ok": ok})
