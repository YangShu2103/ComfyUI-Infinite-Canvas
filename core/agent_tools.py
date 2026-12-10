"""AI 助手的画布工具定义与执行。

工具分两类：
- 读类（read）：后端直接执行，查画布快照 / 工作流 / 素材库，结果立即回给模型
- 写类（write）：改动用户画布，必须经前端确认卡执行，结果由前端回传

工具循环由 routes/agent.py 的 agent_chat 驱动：
模型返回 tool_calls → 读类直接执行、写类挂起等前端 → 结果塞回 messages → 再调模型。
"""

import asyncio
import base64
import json
import os

from .settings import _load_settings
from .workflows import _list_workflows
from .library import _list_assets

# 画布快照访问器：由 routes/agent.py 注入（避免 core 反向依赖 routes）
_snapshot_getter = None


def set_snapshot_getter(fn):
    global _snapshot_getter
    _snapshot_getter = fn


# ---------------------------------------------------------------- 正在跑的生成任务
# canvas id -> {"canvas", "prompt_id", "cancel"}
# 前端点「中断」/「停止对话」时，靠它找到 ComfyUI 里那个 prompt_id 并取消等待。
# 同一张画布同一时刻只记一个任务：对话是串行的，并发覆盖可以接受
_RUNNING = {}


def begin_turn(canvas=""):
    """每次对话请求开始时调用：登记一个可取消的回合"""
    turn = {"canvas": str(canvas or ""), "prompt_id": "", "cancel": asyncio.Event()}
    _RUNNING[turn["canvas"]] = turn
    return turn


def end_turn(turn):
    """请求结束（正常 / 异常 / 前端断开）时注销"""
    if turn is not None:
        _RUNNING.pop(turn.get("canvas", ""), None)


def turn_for(canvas=""):
    return _RUNNING.get(str(canvas or ""))

# 工具循环上限：防止模型失控连续调用
MAX_TOOL_ROUNDS = 8


# ---------------------------------------------------------------- 工具 schema
# 给上游的 tools 参数（OpenAI function calling 格式）
TOOL_SPECS = [
    # ------------------------------------------------------------ 读类
    {
        "type": "function",
        "function": {
            "name": "list_nodes",
            "description": "列出当前画布上的所有节点（名称、类型、绑定的工作流、已有参数）。回答「画布上有什么」类问题时先调这个。",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_node",
            "description": "读取画布上某个节点的详情：绑定的工作流、当前参数值、输入素材、运行状态。",
            "parameters": {
                "type": "object",
                "properties": {
                    "nodeTitle": {"type": "string", "description": "节点名称（title）"}
                },
                "required": ["nodeTitle"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_workflows",
            "description": "列出可用的 ComfyUI 工作流名称。建节点或换工作流前可先查。",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_workflow_fields",
            "description": "读取某个工作流暴露给用户填写的字段（提示词、种子、步数等）及其类型。设置参数前用它确认真实字段名。",
            "parameters": {
                "type": "object",
                "properties": {"workflow": {"type": "string", "description": "工作流名称"}},
                "required": ["workflow"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_assets",
            "description": (
                "列出素材库里的文件（图片 / 视频 / 音频 / 文本），可按文件名关键字过滤。"
                "挂载或展示素材前用它确认真实文件名。"
                "用户上传的素材在 input 目录（默认），工作流产出的图 / 视频在 output 目录（type 传 output）。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "文件名关键字，可留空"},
                    "type": {"type": "string", "enum": ["input", "output"], "description": "素材目录，默认 input"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "view_asset",
            "description": (
                "看素材库里某张图的实际画面（画里有什么、人物长相、颜色、构图）。"
                "只在需要判断图片内容时用，比如「哪张是老人肖像」「这张什么风格」。"
                "只返回缩略图，一次看一张，每次对话最多看 4 张。"
                "如果只是要把图交给工作流当输入，直接用文件名，不需要调用它。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "filename": {
                        "type": "string",
                        "description": "素材库里真实存在的图片文件名，先用 list_assets 确认",
                    },
                    "type": {
                        "type": "string",
                        "enum": ["input", "output"],
                        "description": "素材目录，默认 input（聊天里发的图在 input）",
                    },
                },
                "required": ["filename"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_prompts",
            "description": (
                "查用户收藏的提示词库。用户说「我之前收藏的提示词」「用我常用的那个风格」"
                "「库里那条反推模版」时用它，不要凭空编提示词。"
                "不传 name 时返回名字 + 类型 + 前 200 字预览；"
                "传 name 则返回那一条的完整原文（要用原文去跑图时先这样取）。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "提示词名字，可只写一部分；传了就返回完整原文"},
                    "query": {"type": "string", "description": "按名字或正文关键字过滤列表，可留空"},
                    "type": {
                        "type": "string",
                        "enum": ["通用", "风格模块", "反推模版"],
                        "description": "按收藏类型过滤，可留空",
                    },
                },
            },
        },
    },
    # ------------------------------------------------------------ 写类
    {
        "type": "function",
        "function": {
            "name": "add_node",
            "description": (
                "在画布上新建一个工作流节点（自动绑定默认工作流）。"
                "用户点名的节点如果画布上已经有了，不要用这个工具重复创建，直接用那个节点；"
                "同名节点已存在时会复用已有节点，不会建出第二个。"
                "可选 prompt 参数在建好时直接填入提示词。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "新节点名称"},
                    "prompt": {"type": "string", "description": "可选：建好即填入的提示词"},
                    "workflow": {"type": "string", "description": "可选：指定工作流名称，默认用列表第一个"},
                },
                "required": ["title"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_prompt",
            "description": "设置画布节点的提示词。",
            "parameters": {
                "type": "object",
                "properties": {
                    "nodeTitle": {"type": "string"},
                    "text": {"type": "string", "description": "提示词内容"},
                },
                "required": ["nodeTitle", "text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_param",
            "description": "设置节点工作流的某个参数。field 必须是 get_workflow_fields 返回的真实字段名，不要编造。",
            "parameters": {
                "type": "object",
                "properties": {
                    "nodeTitle": {"type": "string"},
                    "field": {"type": "string"},
                    "value": {"description": "参数值（字符串或数字）"},
                },
                "required": ["nodeTitle", "field", "value"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_node",
            "description": (
                "运行 nodeTitle 指定的这一个节点（出图/跑视频），不会去跑别的节点。"
                "用户说「把 A 的图拉线给 B 然后运行」时要运行 B，不要运行上游的 A——"
                "连线已经自动把 A 的产物放进 B 的输入素材了。"
                "mode=dispatch（默认）：节点自身已有产物时派发一个新的下游节点运行，"
                "产物落在新节点、原节点保留（画布上会多一个节点）；"
                "mode=rerun：原地重跑，丢弃节点上已有的产物，新结果覆盖到这个节点本身。"
                "节点自身没有产物、只有输入素材时，默认就是原地运行。"
                "用户说「重新运行 / 重跑 / 覆盖」时用 rerun，说「接着往下生成」时用 dispatch。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "nodeTitle": {"type": "string"},
                    "mode": {
                        "type": "string",
                        "enum": ["dispatch", "rerun"],
                        "description": "dispatch=派发下游（默认）；rerun=原地重跑并丢弃已有产物",
                    },
                },
                "required": ["nodeTitle"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "connect_nodes",
            "description": (
                "把上游节点连到下游节点，上游产物（图片）自动流入下游作为输入素材。"
                "连上之后直接运行下游节点即可，不需要为了把图传给下游先运行上游。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "from": {"type": "string", "description": "上游节点名称"},
                    "to": {"type": "string", "description": "下游节点名称"},
                },
                "required": ["from", "to"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "delete_node",
            "description": "删除画布上的节点（运行中的会先中止）。",
            "parameters": {
                "type": "object",
                "properties": {"nodeTitle": {"type": "string"}},
                "required": ["nodeTitle"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "attach_media",
            "description": "把素材库里的某个文件挂到节点作为输入素材。filename 必须是 list_assets 返回的真实文件名。",
            "parameters": {
                "type": "object",
                "properties": {
                    "nodeTitle": {"type": "string"},
                    "filename": {"type": "string"},
                },
                "required": ["nodeTitle", "filename"],
            },
        },
    },
    # ------------------------------------------------------------ 生成类
    {
        "type": "function",
        "function": {
            "name": "generate",
            "description": (
                "直接调用 ComfyUI 工作流生成内容（出图 / 跑视频 / 改图），产物会自动显示在对话里。"
                "用户说「画一张…」「生成…」「帮我跑一段…」时用它。"
                "它只生成、不动画布：不建节点、不连线。要往画布上放东西请用 add_node 那组工具。"
                "生成要几十秒到几分钟，一次只调用一次，不要为了「多试几张」连续调用。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string", "description": "提示词，会填进工作流的主提示词字段"},
                    "workflow": {
                        "type": "string",
                        "description": "工作流名称。不填就用列表第一个；不确定先调 list_workflows",
                    },
                    "params": {
                        "type": "object",
                        "description": "可选：其他参数，键用字段名（get_workflow_fields 返回的 key 或 label）",
                    },
                    "timeout": {"type": "integer", "description": "可选：最长等待秒数，默认 600（视频类任务可能要更久）"},
                },
                "required": ["prompt"],
            },
        },
    },
    # ------------------------------------------------------------ 展示类
    {
        "type": "function",
        "function": {
            "name": "show_asset",
            "description": (
                "把素材库里已有的文件（图片 / 视频 / 音频 / 文本）直接显示在对话里，不重新生成。"
                "用户说「发给我」「贴出来看看」「把刚才那张给我」「让我看看」时用它。"
                "filename 必须是 list_assets 返回的真实文件名；不确定就先调 list_assets 查"
                "（工作流产出的图在 output 目录，type 传 output）。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "filenames": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "要显示的文件名，可一次传多个（最多 8 个）",
                    },
                    "type": {
                        "type": "string",
                        "enum": ["input", "output"],
                        "description": "文件所在目录，默认 output",
                    },
                },
                "required": ["filenames"],
            },
        },
    },
    # ------------------------------------------------------------ 技能
    {
        "type": "function",
        "function": {
            "name": "load_skill",
            "description": (
                "读取当前技能的说明文件。系统提示词里只给了技能的一句话简介，"
                "具体做法都在这份说明里：先不传 file 读 SKILL.md，"
                "再按它提到的 references/xxx.md 用 file 逐个按需读取。"
                "同一次回答里同一个文件不要重复读。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "file": {
                        "type": "string",
                        "description": "技能目录里的相对路径，例如 references/style.md；留空读 SKILL.md",
                    },
                    "skill": {
                        "type": "string",
                        "description": "技能 id 或名称，留空表示当前这条对话用的技能",
                    },
                },
            },
        },
    },
]

# 生成类工具：后端直接执行，产物通过 SSE 推给前端展示
GENERATE_TOOLS = {"generate"}

# 展示类工具：同样直接执行并把产物推给前端，但不跑工作流（秒回）
SHOW_TOOLS = {"show_asset"}

# 看图类工具：把素材压成缩略图交给模型（不是给用户看），需要视觉模型
VIEW_TOOLS = {"view_asset"}

# 写类工具名单：这些要经前端执行
WRITE_TOOLS = {
    "add_node",
    "set_prompt",
    "set_param",
    "run_node",
    "connect_nodes",
    "delete_node",
    "attach_media",
}

# 低风险写操作：等价于手动点一下，而且每个操作都进了撤销栈（Ctrl+Z 能退），
# 直接执行、不再逐个弹确认卡，避免「建节点 → 连线 → 填词 → 跑」要点四五次
AUTO_TOOLS = {
    "add_node",
    "set_prompt",
    "set_param",
    "connect_nodes",
    "attach_media",
    # 跑工作流也不损失数据，只是耗时，一起放开
    "run_node",
}
# 仍然要用户点头的只有删节点：容易删错，且删完不易发现


def is_auto_tool(name):
    return name in AUTO_TOOLS


def _normalize_image_paths(workflow):
    """把 image_paths 这类「JSON 字符串数组」的输入统一成合法数组。

    模型和用户都可能直接给单个文件名（甚至 "output/xxx.png"），原样提交到
    ImagePicker 会在 json.loads 处报「Expecting value: line 1 column 1 (char 0)」。
    这里顺手把文件接进 input 目录，output 里刚生成的产物也能直接拿来当输入。
    """
    from .media import _resolve_media_value

    for node in workflow.values():
        if not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict) or "image_paths" not in inputs:
            continue
        value = inputs["image_paths"]
        # 连线是 [上游节点id, 输出序号]，不能当值处理
        if (
            isinstance(value, list)
            and len(value) == 2
            and isinstance(value[0], str)
            and value[0] in workflow
        ):
            continue
        inputs["image_paths"] = _resolve_media_value(value, "image_list")


def tool_specs(names=None):
    """返回给上游的 tools 数组。

    names 为 None 表示全量；传名单时只保留名单里的工具（技能的 replace 模式
    用白名单收窄工具集，画布基础工具一个都不在名单里就真的一个都不发）。
    """
    if names is None:
        return TOOL_SPECS
    wanted = set(names)
    return [spec for spec in TOOL_SPECS if spec["function"]["name"] in wanted]


# 下拉框选项回给模型时的上限：模型文件名这类字段可能有几十上百个选项，
# 原样塞进上下文只会白占 token，够它认出该填哪个就行
_SELECT_MAX_OPTIONS = 24


def _fit_field_value(field, value):
    """把模型给的值对齐到字段的真实取值，返回 (value, error)。

    下拉框的值必须和选项原文一致：模型很常见地把「16:9 (Widescreen)」写成「16:9」，
    直接写进工作流会被 ComfyUI 的校验拒掉，而且报错里看不出是哪个字段。
    这里先做一次宽松匹配，匹配不上就带着合法值直接报错，别把非法值送出去。
    """
    kind = str(field.get("type") or "")
    label = field.get("label") or field.get("key") or ""

    if kind == "select":
        options = [str(option) for option in (field.get("options") or [])]
        if not options:
            return value, None
        text = str(value if value is not None else "").strip()
        if text in options:
            return text, None
        probe = text.lower().replace(" ", "")
        for option in options:
            if option.lower().replace(" ", "") == probe:
                return option, None
        # 只写了前半截（16:9）时补全成选项原文；有多个候选就不猜了
        hits = [o for o in options if probe and o.lower().replace(" ", "").startswith(probe)]
        if len(hits) == 1:
            return hits[0], None
        return None, f"「{label}」不接受「{text}」，只能取：{'、'.join(options[:_SELECT_MAX_OPTIONS])}"

    if kind in ("number", "slider", "random") and isinstance(value, str):
        text = value.strip()
        if not text:
            return value, None
        try:
            number = float(text)
        except ValueError:
            return None, f"「{label}」需要数字，收到「{text}」"
        return (int(number) if number.is_integer() else number), None

    if kind in ("text", "textarea") and not isinstance(value, str):
        return str(value), None
    return value, None


def is_write_tool(name):
    return name in WRITE_TOOLS


def is_generate_tool(name):
    return name in GENERATE_TOOLS


def is_show_tool(name):
    return name in SHOW_TOOLS


def is_view_tool(name):
    return name in VIEW_TOOLS


# ---------------------------------------------------------------- 读类工具执行

def _snapshot():
    if _snapshot_getter is None:
        return {"nodes": [], "edges": []}
    return _snapshot_getter() or {"nodes": [], "edges": []}


def _find_node(title):
    for node in _snapshot().get("nodes", []):
        if node.get("title") == title:
            return node
    return None


def exec_read_tool(name, args):
    """执行读类工具，返回 (ok, result_dict)。结果会被 json 序列化后回给模型。"""
    if name == "list_nodes":
        nodes = _snapshot().get("nodes", [])
        edges = _snapshot().get("edges", [])
        names = {str(n.get("id")): (n.get("title") or n.get("id")) for n in nodes}
        return True, {
            "count": len(nodes),
            "nodes": [
                {
                    "title": n.get("title"),
                    "type": n.get("type"),
                    "workflow": n.get("workflow"),
                    "params": n.get("params"),
                    # 产物 / 输入素材数量：判断「这个节点能不能直接跑」的依据，
                    # 有产物的节点再 dispatch 会多派一个下游节点
                    "mediaCount": n.get("mediaCount") or 0,
                    "inputCount": n.get("inputCount") or 0,
                }
                for n in nodes
            ],
            # 连线拓扑：多步指令（拉线给某节点再运行）必须知道谁连谁
            "connections": [
                {
                    "from": names.get(str(e.get("source")), str(e.get("source") or "")),
                    "to": names.get(str(e.get("target")), str(e.get("target") or "")),
                }
                for e in edges[:60]
            ],
        }

    if name == "get_node":
        node = _find_node(args.get("nodeTitle", ""))
        if node is None:
            # 把画布上真实的节点名一起回给模型：它下一轮就能改对名字，
            # 只回一句「找不到」的话，模型只能拿着错名字反复重试
            titles = [
                str(item.get("title"))
                for item in _snapshot().get("nodes", [])
                if item.get("title")
            ][:20]
            hint = (
                f"，当前画布上有：{'、'.join(f'「{title}」' for title in titles)}"
                if titles
                else "，当前画布上没有节点"
            )
            return False, {"error": f"找不到节点「{args.get('nodeTitle')}」{hint}"}
        return True, node

    if name == "list_workflows":
        items = _list_workflows()
        return True, {"workflows": [item["name"] for item in items]}

    if name == "get_workflow_fields":
        wf = args.get("workflow", "")
        from .workflows import _read_workflow, _load_fields, _clean_fields

        workflow = _read_workflow(wf)
        if workflow is None:
            return False, {"error": f"工作流「{wf}」不存在"}
        raw_fields = _load_fields(wf)
        fields = _clean_fields(raw_fields, workflow)
        return True, {
            "workflow": wf,
            # 下拉框必须带上可选值：不带的话模型只能按常识猜（把「16:9 (Widescreen)」
            # 写成「16:9」），提交时被 ComfyUI 校验拒掉，还看不出是哪个字段错了
            "fields": [
                {
                    "key": f.get("key"),
                    "type": f.get("type"),
                    "label": f.get("label"),
                    **(
                        {"options": [str(o)[:120] for o in f["options"][:_SELECT_MAX_OPTIONS]]}
                        if f.get("type") == "select" and f.get("options")
                        else {}
                    ),
                }
                for f in fields
            ],
        }

    if name == "list_assets":
        kind = args.get("type") or "input"
        query = (args.get("query") or "").lower()
        items = _list_assets(kind)
        if query:
            items = [i for i in items if query in i["filename"].lower()]
        return True, {
            "files": [
                {"filename": i["filename"], "subfolder": i.get("subfolder", ""), "type": i.get("type")}
                for i in items[:20]
            ]
        }

    if name == "list_prompts":
        from .library import PROMPT_TYPES, _load_prompt_library

        items = _load_prompt_library()
        wanted = str(args.get("name") or "").strip()
        if wanted:
            # 先精确、再包含：模型经常只记得「那个赛博朋克」这种半截名字
            hit = next((item for item in items if item["name"] == wanted), None)
            if hit is None:
                hit = next((item for item in items if wanted in item["name"]), None)
            if hit is None:
                return False, {
                    "error": f"提示词库里没有「{wanted}」，先不带 name 调一次看看有哪些"
                }
            return True, {"name": hit["name"], "type": hit["type"], "text": hit["text"]}

        kind = str(args.get("type") or "").strip()
        if kind and kind not in PROMPT_TYPES:
            kind = ""
        query = str(args.get("query") or "").strip().lower()
        if kind:
            items = [item for item in items if item["type"] == kind]
        if query:
            items = [
                item
                for item in items
                if query in item["name"].lower() or query in item["text"].lower()
            ]
        # 分类数量按全量算好再返回：只给截断后的列表时，模型会拿 count 去数列表，
        # 结果出现「共 28 条」但分类合计只有 20 条的错
        by_type = {}
        for item in items:
            key = item["type"] or "未分类"
            by_type[key] = by_type.get(key, 0) + 1
        shown = items[:60]
        # 只回预览：整条提示词可能上千字，全带上会把上下文吃掉
        return True, {
            "count": len(items),
            "byType": by_type,
            "shown": len(shown),
            "truncated": len(items) > len(shown),
            "prompts": [
                {
                    "name": item["name"] or "（未命名）",
                    "type": item["type"],
                    "preview": item["text"][:120],
                }
                for item in shown
            ],
        }

    if name == "load_skill":
        from . import skills as _skills

        # 当前技能是 routes/agent.py 按请求设进去的，这里只负责读文件
        return _skills.read_skill_file(args.get("skill") or "", args.get("file") or "")

    return False, {
        "error": (
            f"未知工具「{name}」：后端没有注册这个工具，"
            "通常是插件代码版本不一致（改了 Python 但没重启 ComfyUI）。"
            "把这句话原样告诉用户，让他重启 ComfyUI 后重试，不要换别的工具凑合。"
        )
    }

# ---------------------------------------------------------------- 看图工具执行
# OpenAI 兼容接口的工具结果只能是文本，塞不进图片。所以这里只负责把素材压成
# 缩略图 data URL，由 routes/agent.py 把图作为一条 user 消息补进对话，
# 模型下一轮就能看到。少传原图：一张 8MB 的图会直接顶爆上下文。

_VIEW_MAX_SIDE = 768
_VIEW_QUALITY = 80


def _thumb_data_url(path, limit=_VIEW_MAX_SIDE):
    """把图片压成最长边 768 的 JPEG，返回 (dataUrl, 原始宽, 原始高)"""
    from io import BytesIO

    from PIL import Image

    with Image.open(path) as img:
        width, height = img.size
        scale = min(1.0, limit / max(width, height))
        if scale < 1:
            img = img.resize((max(1, round(width * scale)), max(1, round(height * scale))))
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        buffer = BytesIO()
        img.save(buffer, "JPEG", quality=_VIEW_QUALITY)
    data = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{data}", width, height


def exec_view_asset(args):
    """读一张素材图，返回 (ok, {"filename","dataUrl","width","height"} | {"error"})"""
    from .comfy import _output_kind
    from .paths import _dir_for_type

    wanted = str(args.get("filename") or "").strip()
    if not wanted:
        return False, {"error": "filename 不能为空"}
    kind = str(args.get("type") or "input")
    if kind not in ("input", "output"):
        kind = "input"

    base = wanted.rsplit("/", 1)[-1]
    hit = None
    # 先按指定目录找，再找另一个目录：聊天里贴的图在 input，产物在 output，
    # 模型经常把 type 猜错，这里替它兜一下
    for pool_kind in (kind, "output" if kind == "input" else "input"):
        pool = _list_assets(pool_kind)
        hit = next((item for item in pool if item["filename"] == wanted), None)
        if hit is None:
            hit = next((item for item in pool if item["filename"] == base), None)
        if hit is not None:
            kind = pool_kind
            break
    if hit is None:
        return False, {"error": f"素材库里找不到「{wanted}」，先用 list_assets 确认真实文件名"}
    if _output_kind(hit["filename"]) != "image":
        return False, {"error": f"「{hit['filename']}」不是图片，看不了"}

    path = os.path.join(_dir_for_type(kind), hit["subfolder"], hit["filename"])
    try:
        # 超大文件先挡住：解码一张几百 MB 的 TIFF 会把服务拖死
        if os.path.getsize(path) > 50 * 1024 * 1024:
            return False, {"error": f"「{hit['filename']}」太大了（超过 50MB），不适合直接看"}
        data_url, width, height = _thumb_data_url(path)
    except Exception as exc:  # 图片损坏 / 格式不支持都归到这里
        return False, {"error": f"读取「{hit['filename']}」失败：{exc}"}
    return True, {
        "filename": hit["filename"],
        "dataUrl": data_url,
        "width": width,
        "height": height,
    }


# ---------------------------------------------------------------- 展示类工具执行
# 用户说「把刚才那张发给我」时，不需要重跑工作流：素材本来就在 input / output 里，
# 把它转成对话产物推给前端即可。之前没有这个工具，模型只能回「我做不到」。


def exec_show_asset(args):
    """把已有素材转成对话里的产物，返回 (ok, result)。

    result 结构和 exec_generate 一致（title / images / texts），前端用同一套渲染。
    """
    from .comfy import _output_kind
    from .paths import _dir_for_type

    kind = str(args.get("type") or "output")
    if kind not in ("input", "output"):
        kind = "output"
    wanted = args.get("filenames")
    if isinstance(wanted, str):
        wanted = [wanted]
    if not isinstance(wanted, list):
        return False, {"error": "filenames 必须是文件名数组"}
    names = [str(name).strip() for name in wanted if str(name).strip()][:8]
    if not names:
        return False, {"error": "没有指定文件名"}

    pool = _list_assets(kind)
    images, texts, missing = [], [], []
    for name in names:
        base = name.rsplit("/", 1)[-1]
        hit = next((item for item in pool if item["filename"] == name), None)
        if hit is None:
            hit = next((item for item in pool if item["filename"] == base), None)
        if hit is None:
            # 模型偶尔会把文件名截断或加前缀，退一步按包含匹配
            hit = next((item for item in pool if base and base in item["filename"]), None)
        if hit is None:
            missing.append(name)
            continue
        if hit.get("category") == "text":
            # 文本类素材直接读内容，模型和用户都能看到
            try:
                path = os.path.join(_dir_for_type(hit.get("type", kind)), hit["subfolder"], hit["filename"])
                with open(path, "r", encoding="utf-8", errors="replace") as handle:
                    texts.append(handle.read(20000))
            except OSError:
                missing.append(name)
            continue
        images.append(
            {
                "name": hit["filename"],
                "filename": hit["filename"],
                "subfolder": hit.get("subfolder", ""),
                "type": hit.get("type", kind),
                "kind": _output_kind(hit["filename"]),
            }
        )

    if not images and not texts:
        return False, {"error": f"素材库里找不到：{'、'.join(missing)}（先用 list_assets 确认真实文件名）"}
    return True, {"title": "素材", "images": images, "texts": texts, "missing": missing}


# ---------------------------------------------------------------- 生成类工具执行
# 和服务端「跑一次工作流」走同一条路：读工作流 → 注入提示词 / 参数 → 提交 /prompt
# → 轮询 /history → 收产物。产物留在 ComfyUI 的 output 目录，前端用 /view 显示在对话里。


def _pick_prompt_field(fields):
    """主提示词字段：优先显式标记的，其次第一个文本类字段"""
    for field in fields:
        if field.get("primary"):
            return field
    for field in fields:
        if field.get("type") in ("text", "textarea"):
            return field
    return None


async def exec_generate(args, request, timeout_default=600, turn=None):
    """跑一次工作流，返回 (ok, result)。result 里带 images / texts 供前端展示。

    turn 是本次对话的回合对象：提交后把 prompt_id 登记进去，
    前端点中断时才能定位到队列里这个任务；等待期间也靠它的 cancel 提前退出。
    """
    import aiohttp

    from .comfy import _comfy_base, _collect_outputs, _collect_texts, _prompt_error, _wait_outputs
    from .media import _apply_media_params, _apply_params
    from .workflows import _clean_fields, _load_fields, _read_workflow

    name = str(args.get("workflow") or "").strip()
    if not name:
        items = _list_workflows()
        name = items[0]["name"] if items else ""
    if not name:
        return False, {"error": "还没有可用的工作流，请先在「工作流配置」里上传"}
    workflow = _read_workflow(name)
    if workflow is None:
        return False, {"error": f"工作流「{name}」不存在，先调 list_workflows 确认名称"}

    fields = _clean_fields(_load_fields(name), workflow)
    params = {}
    prompt = str(args.get("prompt") or "").strip()
    if prompt:
        target = _pick_prompt_field(fields)
        if target is None:
            return False, {"error": f"工作流「{name}」没有可填提示词的文本字段"}
        params.setdefault(target["nodeId"], {})[target["key"]] = prompt

    # 额外参数：键可以是字段 key，也可以是界面上显示的名字
    extra = args.get("params")
    ignored = []
    if isinstance(extra, dict):
        for key, value in extra.items():
            field = next((f for f in fields if f["key"] == key or f["label"] == key), None)
            if not field:
                # 不是这个工作流的字段（比如提示词库里 JSON 带的 wh_ratio）：
                # 静默丢掉会让模型以为设置成功了，这里记下来回给模型说明
                ignored.append(str(key))
                continue
            fitted, problem = _fit_field_value(field, value)
            if problem:
                return False, {"error": problem}
            # 图像列表在节点里是一个 JSON 字符串数组；模型直接给数组时先转成字符串，
            # output→input 的接入在 _apply_media_params 里统一做
            if field.get("type") == "image_list" and isinstance(fitted, list):
                fitted = json.dumps(fitted, ensure_ascii=False)
            params.setdefault(field["nodeId"], {})[field["key"]] = fitted

    _apply_params(workflow, params)
    _apply_media_params(workflow, name)
    # 兜底：字段没被配成 image_list 时，image_paths 还是一行裸文件名，
    # ImagePicker 执行时 json.loads 会直接报「Expecting value」
    _normalize_image_paths(workflow)

    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(f"{origin}/prompt", json={"prompt": workflow}) as response:
                body = await response.json(content_type=None)
                if response.status != 200:
                    return False, {"error": _prompt_error(body)}
                prompt_id = (body or {}).get("prompt_id")
            if not prompt_id:
                return False, {"error": "ComfyUI 未返回任务 id"}
            # 登记给「中断」用：前端只知道画布，不知道 prompt_id
            if turn is not None:
                turn["prompt_id"] = str(prompt_id)
            try:
                try:
                    seconds = int(args.get("timeout") or timeout_default)
                except (TypeError, ValueError):
                    seconds = timeout_default
                result = await _wait_outputs(
                    session,
                    origin,
                    prompt_id,
                    timeout=max(30, min(seconds, 900)),
                    cancel=turn["cancel"] if turn is not None else None,
                )
            finally:
                if turn is not None:
                    turn["prompt_id"] = ""
    except aiohttp.ClientError as exc:
        return False, {"error": f"连接 ComfyUI 失败: {exc}"}

    if result.get("status") == "cancelled":
        # 用户点了中断：不是失败，别让前端标红。
        # 文案里明确写「不要重试」——模型看到工具失败常会自己再跑一遍
        return False, {
            "error": "用户已中断这次生成，不要重试；直接告诉用户任务已停止",
            "cancelled": True,
        }
    if result.get("status") == "error":
        return False, {"error": result.get("error") or "执行失败"}
    if result.get("status") != "done":
        return False, {"error": "等待超时，任务可能还在队列里跑，过一会儿可以再问我结果"}

    images = _collect_outputs(result.get("outputs"))
    texts = _collect_texts(result.get("outputs"))
    if not images and not texts:
        return False, {
            "error": "跑完了但没有产物：检查工作流末尾有没有 SaveImage / SaveVideo 这类保存节点"
        }
    return True, {"workflow": name, "images": images, "texts": texts, "ignored": ignored}
