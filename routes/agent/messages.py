"""上下文装填：把前端消息列表转成上游格式，并按轮数 / token 预算裁剪。

两条不能动的规矩：
- system 必须逐字不变（前缀缓存全靠它），每轮都变的画布快照一律挂在最后一条提问上
- 工具轨迹附在助手消息末尾，模型下一轮才知道自己做过什么
"""

import json
import os

from ...core.agent import skills as _skills
from ...core.agent import tools as _agent_tools
from ...core.agent.prompt import CANVAS_PROMPT as _AGENT_CANVAS_PROMPT
from ...core.agent.prompt import COMMON_PROMPT as _AGENT_COMMON_PROMPT
from .state import _count_of, _snapshot_of


def _trace_note(item):
    """把上一轮的工具轨迹压成一句话，附在助手消息末尾。

    模型在下一轮只拿得到消息正文，看不到上一条回复里调用过什么工具；
    不补这一句，用户说「再改一下刚才那张」时它会重新开始，甚至重复已经做过的操作。
    """
    trace = item.get("trace")
    if not isinstance(trace, list) or not trace:
        return ""
    marks = {"done": "成功", "failed": "失败", "skipped": "跳过", "waiting": "等待确认"}
    parts = []
    for step in trace[-8:]:
        if not isinstance(step, dict):
            continue
        name = str(step.get("name") or "")[:40]
        if not name:
            continue
        args = step.get("args") if isinstance(step.get("args"), dict) else {}
        # 前端传上来的轨迹没有经过 _clean_trace（它只在落盘时跑）：
        # 这里再截一次，别让一个超长参数把上下文撑爆
        arg_text = "、".join(
            f"{str(key)[:40]}={str(args[key])[:80]}" for key in list(args)[:4]
        )
        state = marks.get(str(step.get("state") or ""), "")
        parts.append(f"{name}({arg_text})→{state or '已执行'}" if arg_text else f"{name}→{state or '已执行'}")
    if not parts:
        return ""
    return (
        "\n\n（上一轮工具轨迹，只用于衔接上下文，不要重复已经成功的操作："
        + "；".join(parts)
        + "）"
    )


# 附件里允许进多模态消息的图片类型
_IMAGE_MIME = {"image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"}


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
        # 上一轮的工具轨迹：附在助手消息末尾，模型下一轮才知道自己做过什么
        if role == "assistant":
            text = text[:20000] + _trace_note(item)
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
