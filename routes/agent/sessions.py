"""会话接口：列表 / 新建 / 读取 / 保存（带版本合并）/ 删除。"""

import re

from aiohttp import web

from ...core.agent.sessions import (
    _backup_session,
    _delete_session,
    _ensure_session,
    _list_sessions,
    _load_session,
    _merge_messages,
    _new_session,
    _revision_of,
    _save_session,
    _server_only,
)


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


def _clean_trace(trace):
    """工具轨迹：只留衔接上下文需要的最小结构（名字 / 状态 / 关键参数 / 错误）。

    完整参数和返回内容不落盘：它们可能很长，而且下一轮请求里会用
    _trace_note 压成一句话回填给模型，存全量只会把会话文件撑大。
    """
    cleaned = []
    for step in (trace or [])[:12]:
        if not isinstance(step, dict):
            continue
        name = str(step.get("name") or "").strip()[:40]
        if not name:
            continue
        row = {
            "name": name,
            "state": str(step.get("state") or "")[:16],
        }
        args = step.get("args")
        if isinstance(args, dict):
            kept = {}
            for key, value in list(args.items())[:8]:
                if isinstance(value, (dict, list)):
                    continue
                name_key = str(key)[:40]
                if not name_key:
                    continue
                kept[name_key] = str(value)[:100]
            if kept:
                row["args"] = kept
        if step.get("error"):
            row["error"] = str(step.get("error"))[:200]
        cleaned.append(row)
    return cleaned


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
    """保存会话（消息列表由前端全量传来，带写入版本做冲突合并）。

    messages 全量传是为了简单，但多标签页同时聊同一条会话时，后写的会整份
    覆盖前面那份。前端每条消息带 uid、每次保存带 base_revision：版本对不上
    就把服务端独有的消息按 uid 并回来再落盘，宁可保留两份也不丢。
    """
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
        # 消息 uid：多标签页合并时按它对齐，没有 uid 的老消息无法对齐
        uid = str(item.get("uid") or "").strip()[:64]
        if uid and re.fullmatch(r"[A-Za-z0-9_.:-]+", uid):
            entry["uid"] = uid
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
        # 工具轨迹：只存名字 / 状态 / 关键参数，供下一轮回填「上一轮做过什么」
        if item.get("trace"):
            cleaned_trace = _clean_trace(item.get("trace"))
            if cleaned_trace:
                entry["trace"] = cleaned_trace
        cleaned.append(entry)
    session_id, session = _ensure_session(session_id)
    added = []
    if isinstance(messages, list):
        previous = session.get("messages") or []
        try:
            base_revision = int(payload.get("base_revision"))
        except (TypeError, ValueError):
            base_revision = None
        conflict = base_revision is not None and base_revision != _revision_of(session)
        if conflict:
            # 另一个标签页在本次读取之后写过：把服务端独有的消息并回来。
            # 先备份一份旧版本，合并逻辑万一有偏差还能手工捞
            _backup_session(session_id, session)
            added = _server_only(previous, cleaned)
            cleaned = _merge_messages(previous, cleaned)
        elif previous and len(cleaned) < len(previous):
            # 前端没读回历史就落盘：先备份旧版本再覆盖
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
    return web.json_response(
        {
            "ok": True,
            "id": session_id,
            "name": session["name"],
            "revision": _revision_of(session),
            "count": len(session.get("messages") or []),
            # 合并进来的「另一个标签页的消息」：前端要插回自己的列表，
            # 否则下一次保存（版本已经是新的、不再触发合并）会把它们又冲掉
            "added": added,
        }
    )


async def delete_session(request):
    ok = _delete_session(request.match_info["session_id"])
    return web.json_response({"ok": ok})
