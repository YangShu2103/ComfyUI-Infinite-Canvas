"""设置类接口：ComfyUI 地址、悬浮球位置、快捷键。（AI 助手接口见 agent.py）"""

import re
from aiohttp import web
from ..core.settings import _load_settings, _save_settings


async def get_settings(request):
    return web.json_response(_load_settings())


async def save_settings(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    address = str(payload.get("comfy_address", "") or "").strip()
    # 允许留空表示"当前 ComfyUI 自身"
    if address and not re.match(r"^https?://[^\s]+$", address):
        if not re.match(r"^[^\s/:]+:\d+$", address):
            return web.json_response(
                {"error": "地址格式应为 host:port 或 http(s)://host:port"},
                status=400,
            )
        address = f"http://{address}"
    return web.json_response(_save_settings(address))


async def get_fab_position(request):
    return web.json_response({"fab_position": _load_settings().get("fab_position")})


async def get_keymap(request):
    return web.json_response(_load_settings().get("keymap"))


async def save_keymap(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    return web.json_response(_save_settings(keymap=payload)["keymap"])


async def save_fab_position(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    try:
        fab = {
            "fx": min(max(float(payload.get("fx")), 0.0), 1.0),
            "fy": min(max(float(payload.get("fy")), 0.0), 1.0),
            "ts": int(payload.get("ts") or 0),
        }
    except (TypeError, ValueError):
        return web.json_response({"error": "位置格式不正确"}, status=400)
    return web.json_response(
        {"fab_position": _save_settings(fab_position=fab)["fab_position"]}
    )