"""画布接口：列表、新建、读写、批量删除。"""

import json
import os
import shutil
import uuid
from aiohttp import web
from ..core.property import (
    _PROPERTY_ORPHAN_MARKER,
    _ensure_property_canvas,
    _property_canvas_dir,
)
from ..core.workflows import _safe_name
from ..core.canvases import _canvas_path, _list_canvases, _load_canvas, _save_canvas


async def list_canvases(request):
    return web.json_response({"canvases": _list_canvases()})


async def create_canvas(request):
    try:
        payload = await request.json()
    except Exception:
        payload = {}
    canvas_id = uuid.uuid4().hex[:10]
    name = str(payload.get("name") or "").strip() or "未命名画布"
    canvas = {
        "id": canvas_id,
        "name": name[:50],
        "version": 1,
        "nodes": [],
        "edges": [],
        "seq": {"node": 0, "edge": 0},
    }
    _save_canvas(canvas_id, canvas)
    # 新建画布时顺手建好默认收藏分类（角色 / 场景）
    _ensure_property_canvas(canvas_id)
    return web.json_response(canvas)


async def get_canvas(request):
    canvas = _load_canvas(request.match_info.get("canvas_id", ""))
    if canvas is None:
        return web.json_response({"error": "画布不存在"}, status=404)
    return web.json_response(canvas)


async def save_canvas(request):
    canvas_id = request.match_info.get("canvas_id", "")
    existing = _load_canvas(canvas_id)
    if existing is None:
        return web.json_response({"error": "画布不存在"}, status=404)

    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    canvas = payload.get("canvas")
    if not isinstance(canvas, dict):
        return web.json_response({"error": "缺少画布数据"}, status=400)

    # 只改名字时允许不传 nodes/edges（管理列表里的重命名）
    if "nodes" in canvas or "edges" in canvas:
        if not isinstance(canvas.get("nodes"), list) or not isinstance(canvas.get("edges"), list):
            return web.json_response({"error": "nodes / edges 必须是数组"}, status=400)

    merged = dict(existing)
    for key in ("nodes", "edges", "seq"):
        if key in canvas:
            merged[key] = canvas[key]
    # 画布的平移/缩放：只保留数值，避免脏字段
    viewport = canvas.get("viewport")
    if isinstance(viewport, dict):
        try:
            merged["viewport"] = {
                "x": float(viewport.get("x") or 0),
                "y": float(viewport.get("y") or 0),
                "zoom": float(viewport.get("zoom") or 1),
            }
        except (TypeError, ValueError):
            pass
    if isinstance(canvas.get("name"), str) and canvas["name"].strip():
        merged["name"] = canvas["name"].strip()[:50]
    saved = _save_canvas(canvas_id, merged)
    return web.json_response(
        {
            "id": canvas_id,
            "name": saved.get("name", ""),
            "updated": saved.get("updated"),
            "nodes": len(saved.get("nodes") or []),
        }
    )


async def delete_canvases(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    removed = []
    # keep_assets：删除画布但保留它的收藏目录（默认保留，由前端弹窗勾选决定）
    keep_assets = bool(payload.get("keep_assets", True))
    for raw_id in payload.get("ids") or []:
        canvas_id = _safe_name(str(raw_id or ""))
        path = _canvas_path(canvas_id)
        if canvas_id and os.path.isfile(path):
            canvas_name = ""
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    canvas_name = str(json.load(handle).get("name") or "")
            except Exception:
                canvas_name = ""
            os.remove(path)
            removed.append(canvas_id)
            # 内存里的助手画布快照跟着清掉，进程常驻时别留下无主数据
            try:
                from .agent import drop_canvas_snapshot

                drop_canvas_snapshot(canvas_id)
            except Exception:
                pass
            folder = _property_canvas_dir(canvas_id)
            if os.path.isdir(folder):
                if keep_assets:
                    # 保留收藏：把画布名写进目录，资产面板里还能认出是哪个画布
                    try:
                        with open(
                            os.path.join(folder, _PROPERTY_ORPHAN_MARKER),
                            "w",
                            encoding="utf-8",
                        ) as handle:
                            handle.write(canvas_name or canvas_id)
                    except OSError:
                        pass
                else:
                    shutil.rmtree(folder, ignore_errors=True)
    return web.json_response({"removed": removed})
