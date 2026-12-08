"""画布文件读写：canvases/ 下的 JSON。"""

import json
import os
import time
from .paths import _canvas_dir
from .workflows import _safe_name


def _canvas_path(canvas_id):
    return os.path.join(_canvas_dir(), f"{_safe_name(canvas_id)}.json")


def _list_canvases():
    """只读每个画布的结构概要，用于管理列表（不加载媒体）"""
    canvas_dir = _canvas_dir()
    if not os.path.isdir(canvas_dir):
        return []
    items = []
    for filename in os.listdir(canvas_dir):
        if not filename.lower().endswith(".json"):
            continue
        path = os.path.join(canvas_dir, filename)
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except Exception:
            continue
        items.append(
            {
                "id": filename[:-5],
                "name": str(data.get("name") or filename[:-5]),
                "nodes": len(data.get("nodes") or []),
                "edges": len(data.get("edges") or []),
                "updated": int(data.get("updated") or os.path.getmtime(path)),
            }
        )
    items.sort(key=lambda item: item["updated"], reverse=True)
    return items


def _load_canvas(canvas_id):
    path = _canvas_path(canvas_id)
    if not canvas_id or not os.path.isfile(path):
        return None
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def _save_canvas(canvas_id, canvas):
    """原子写入：先写临时文件再替换，避免中断后留下半截 JSON"""
    os.makedirs(_canvas_dir(), exist_ok=True)
    canvas["id"] = canvas_id
    canvas["updated"] = int(time.time())
    path = _canvas_path(canvas_id)
    temp = f"{path}.tmp"
    with open(temp, "w", encoding="utf-8") as handle:
        json.dump(canvas, handle, ensure_ascii=False, separators=(",", ":"))
    os.replace(temp, path)
    return canvas
