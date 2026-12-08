"""canvas_settings.json 的读写：ComfyUI 地址、工作区顺序、悬浮球位置、快捷键、AI 助手配置。"""

import json
import os
from .paths import _data_dir, _settings_path


def _clean_keymap(raw):
    """快捷键改键结果：{ts, overrides: {actionId: [token, ...]}}

    前端传什么都要过一遍：只留「动作 id -> 组合键数组」这种形状，
    脏数据直接丢掉，避免一份坏配置把面板打不开。
    """
    result = {"ts": 0, "overrides": {}}
    if not isinstance(raw, dict):
        return result
    try:
        result["ts"] = int(raw.get("ts") or 0)
    except (TypeError, ValueError):
        result["ts"] = 0
    items = raw.get("overrides")
    if not isinstance(items, dict):
        return result
    for action_id, combo in items.items():
        if not isinstance(action_id, str) or not action_id or len(action_id) > 64:
            continue
        if not isinstance(combo, list) or not combo or len(combo) > 4:
            continue
        if not all(isinstance(token, str) and 0 < len(token) <= 24 for token in combo):
            continue
        result["overrides"][action_id] = [str(token) for token in combo]
    return result


def _clamp_int(value, low, high, default):
    """配置里的数字统一走这里：脏值（"abc" / None / 空串）回落到默认值，
    不能让 int() 抛出去 —— _load_settings 是所有接口的入口，这里一炸整站 500"""
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return min(max(number, low), high)


def _load_settings():
    settings = {
        "comfy_address": "",
        "workflow_order": [],
        "fab_position": None,
        "keymap": {"ts": 0, "overrides": {}},
        # AI 助手：OpenAI 兼容协议的服务配置（默认通义 DashScope）
        "agent": {
            "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
            "api_key": "",
            "model": "qwen-plus",
            # 思考模式：qwen 商业版支持，开启后上游返回 reasoning_content
            "thinking": False,
            # 上下文轮数：发给上游的历史消息轮数（1 轮 = user + assistant）
            "context_turns": 10,
            # 模型上下文长度（K tokens）：装填历史时的硬上限
            "context_tokens": 128,
            # 视觉能力开关：开启后带图消息自动改用视觉模型（同一 key / 端点）
            "vision": False,
        },
    }
    path = _settings_path()
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except Exception:
            data = {}
        if isinstance(data, dict):
            settings["comfy_address"] = str(data.get("comfy_address", "") or "").strip()
            order = data.get("workflow_order", [])
            if isinstance(order, list):
                settings["workflow_order"] = [str(name) for name in order if name]
            settings["keymap"] = _clean_keymap(data.get("keymap"))
            agent = data.get("agent")
            if isinstance(agent, dict):
                settings["agent"] = {
                    "base_url": str(agent.get("base_url", "") or "").strip(),
                    "api_key": str(agent.get("api_key", "") or ""),
                    "model": str(agent.get("model", "") or "").strip(),
                    "thinking": bool(agent.get("thinking")),
                    "context_turns": _clamp_int(agent.get("context_turns"), 1, 50, 10),
                    "context_tokens": _clamp_int(agent.get("context_tokens"), 4, 2048, 128),
                    "vision": bool(agent.get("vision")),
                }
            fab = data.get("fab_position")
            if isinstance(fab, dict):
                try:
                    settings["fab_position"] = {
                        "fx": min(max(float(fab.get("fx")), 0.0), 1.0),
                        "fy": min(max(float(fab.get("fy")), 0.0), 1.0),
                        "ts": int(fab.get("ts") or 0),
                    }
                except (TypeError, ValueError):
                    settings["fab_position"] = None
    return settings


def _save_settings(address=None, workflow_order=None, fab_position=None, keymap=None, agent=None):
    settings = _load_settings()
    if address is not None:
        settings["comfy_address"] = address
    if workflow_order is not None:
        settings["workflow_order"] = [str(name) for name in workflow_order if name]
    if fab_position is not None:
        settings["fab_position"] = fab_position
    if keymap is not None:
        settings["keymap"] = _clean_keymap(keymap)
    if agent is not None:
        settings["agent"] = agent
    os.makedirs(_data_dir(), exist_ok=True)
    with open(_settings_path(), "w", encoding="utf-8") as handle:
        json.dump(settings, handle, ensure_ascii=False, indent=2)
    return _load_settings()
