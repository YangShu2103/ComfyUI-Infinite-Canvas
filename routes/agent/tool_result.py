"""写类工具结果回传：前端执行完 POST 到这里，唤醒挂起的工具循环。"""

from aiohttp import web

from .pending import resolve_tool_result
from .state import _DEFAULT_CANVAS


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
