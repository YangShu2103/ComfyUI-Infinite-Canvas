"""工作流接口：列表、排序、读写、删除、字段定义读写。"""

import os
from aiohttp import web
from ..core.settings import _save_settings
from ..core.workflows import (
    _clean_fields,
    _delete_fields,
    _is_api_workflow,
    _list_workflows,
    _preview_node_ids,
    _public_fields,
    _read_workflow,
    _safe_name,
    _save_fields,
    _save_workflow,
    _workflow_path,
)


async def list_workflows(request):
    return web.json_response({"workflows": _list_workflows()})


async def reorder_workflows(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    names = payload.get("names")
    if not isinstance(names, list):
        return web.json_response({"error": "缺少 names 顺序列表"}, status=400)
    known = {item["name"] for item in _list_workflows()}
    order = [str(name) for name in names if str(name) in known]
    _save_settings(workflow_order=order)
    return web.json_response({"workflows": _list_workflows()})


async def get_workflow(request):
    name = _safe_name(request.match_info.get("name", ""))
    data = _read_workflow(name)
    if data is None:
        return web.json_response({"error": "工作流不存在"}, status=404)
    return web.json_response({"name": name, "workflow": data})


async def save_workflow(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    name = _safe_name(str(payload.get("name", "") or ""))
    workflow = payload.get("workflow")
    if not name:
        return web.json_response({"error": "缺少工作流名称"}, status=400)
    if not _is_api_workflow(workflow):
        return web.json_response(
            {"error": "不是 ComfyUI API 格式工作流（需为 {节点id: {class_type, inputs}}）"},
            status=400,
        )
    _save_workflow(name, workflow)
    return web.json_response({"name": name})


async def delete_workflow(request):
    name = _safe_name(request.match_info.get("name", ""))
    if _read_workflow(name) is None:
        return web.json_response({"error": "工作流不存在"}, status=404)
    os.remove(_workflow_path(name))
    _delete_fields(name)
    return web.json_response({"ok": True})


async def get_fields(request):
    """某个工作流暴露给画布的字段配置"""
    name = _safe_name(request.match_info.get("name", ""))
    workflow = _read_workflow(name)
    if workflow is None:
        return web.json_response({"error": "工作流不存在"}, status=404)
    return web.json_response(
        {"fields": _public_fields(name, workflow), "previewNodes": _preview_node_ids(workflow)}
    )


async def save_fields(request):
    name = _safe_name(request.match_info.get("name", ""))
    workflow = _read_workflow(name)
    if workflow is None:
        return web.json_response({"error": "工作流不存在"}, status=404)
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    fields = _clean_fields(payload.get("fields"), workflow)
    _save_fields(name, fields)
    return web.json_response({"fields": _public_fields(name, workflow)})
