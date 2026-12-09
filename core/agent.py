"""AI 助手会话存储：agent_sessions/ 下的 JSON，每个会话一个文件。

会话结构：{id, name, created, updated, messages: [{role, text, ts?, images?, error?}]}
messages 里 images 是附件列表（图片为 data URL，视频/其他文件存素材库引用）。
ts 是消息时间（毫秒时间戳，前端悬停气泡时显示），老数据没有这个字段。
"""

import json
import os
import re
import time
import uuid

from .paths import _data_dir


def _session_dir():
    path = os.path.join(_data_dir(), "agent_sessions")
    os.makedirs(path, exist_ok=True)
    return path


def _safe_name(name):
    """会话名规整成安全文件名"""
    name = (name or "").strip()
    name = re.sub(r"[^\w\-.]+", "_", name, flags=re.UNICODE).strip("._")
    return name[:80]


def _session_path(session_id):
    return os.path.join(_session_dir(), f"{_safe_name(session_id)}.json")


def _new_session():
    now = int(time.time())
    return {
        "id": uuid.uuid4().hex[:12],
        "name": "新对话",
        "created": now,
        "updated": now,
        # 这条会话上一次用的连接 / 模型：切换会话时前端按它恢复选择
        "provider": "",
        "model": "",
        # 思考强度（连接里自定义的可选值之一）：输入框上方随时可切
        "thinking": "",
        # 这条会话用的技能 id（空 = 画布助手）：技能是对话级设置，不新开会话
        "skill": "",
        "messages": [],
    }


def _list_sessions():
    """会话概要列表（不含消息正文），按更新时间倒序"""
    items = []
    for filename in os.listdir(_session_dir()):
        if not filename.lower().endswith(".json"):
            continue
        path = os.path.join(_session_dir(), filename)
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        items.append(
            {
                "id": str(data.get("id") or filename[:-5]),
                "name": str(data.get("name") or "未命名"),
                "created": int(data.get("created") or 0),
                "updated": int(data.get("updated") or os.path.getmtime(path)),
                "count": len(data.get("messages") or []),
                "provider": str(data.get("provider") or ""),
                "model": str(data.get("model") or ""),
                "skill": str(data.get("skill") or ""),
            }
        )
    items.sort(key=lambda item: item["updated"], reverse=True)
    return items


def _load_session(session_id):
    if not session_id:
        return None
    path = _session_path(session_id)
    if not os.path.isfile(path):
        return None
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    return data if isinstance(data, dict) else None


# 会话落盘的硬上限：聊天里会带产物缩略图的 data URL，单条最大能到几 MB，
# 不设限的话一个会话文件能涨到 GB 级
_MAX_MESSAGES = 300
_MAX_TEXT = 50000
_MAX_IMAGES = 8


def _trim_messages(messages):
    items = messages[-_MAX_MESSAGES:] if isinstance(messages, list) else []
    cleaned = []
    for item in items:
        if not isinstance(item, dict):
            continue
        row = dict(item)
        if isinstance(row.get("text"), str):
            row["text"] = row["text"][:_MAX_TEXT]
        if isinstance(row.get("content"), str):
            row["content"] = row["content"][:_MAX_TEXT]
        if isinstance(row.get("images"), list):
            row["images"] = row["images"][:_MAX_IMAGES]
        cleaned.append(row)
    return cleaned


def _save_session(session_id, session):
    """原子写入：先写临时文件再替换"""
    session["id"] = session_id
    session["updated"] = int(time.time())
    if "messages" in session:
        session["messages"] = _trim_messages(session["messages"])
    path = _session_path(session_id)
    temp = f"{path}.tmp"
    with open(temp, "w", encoding="utf-8") as handle:
        json.dump(session, handle, ensure_ascii=False, separators=(",", ":"))
    os.replace(temp, path)
    return session


def _backup_session(session_id, session):
    """覆盖前留一份旧版本（.json.bak，不会被会话列表读到）。

    前端万一在「历史还没读回来」的状态下落盘，一次整份覆盖就会把旧对话冲掉；
    有这份备份还能手工捞回来。
    """
    try:
        path = f"{_session_path(session_id)}.bak"
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(session, handle, ensure_ascii=False, separators=(",", ":"))
    except Exception:
        pass


def _delete_session(session_id):
    path = _session_path(session_id)
    if os.path.isfile(path):
        os.remove(path)
        return True
    return False


def _ensure_session(session_id):
    """读取会话，不存在就新建（前端首条消息直接带新 id 的场景）"""
    session = _load_session(session_id)
    if session is None:
        session = _new_session()
        session_id = session["id"]
    return session_id, session