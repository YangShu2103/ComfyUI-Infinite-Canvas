"""运行类接口：LoRA 与节点输入、执行工作流、查询结果、队列与历史、释放显存。"""

import re
import uuid
from urllib.parse import quote
import aiohttp
from aiohttp import web
from ..core.workflows import _preview_node_ids, _read_workflow, _safe_name
from ..core.media import (
    _apply_images,
    _apply_media_params,
    _apply_params,
    _input_ref_filename,
    _save_input_images,
)
from ..core.comfy import (
    _NODE_INPUTS_CACHE,
    _abort_prompt,
    _collect_outputs,
    _collect_texts,
    _comfy_base,
    _history_item,
    _prompt_error,
    _queue_prompt_id,
    _queue_state,
    _wait_outputs,
)


async def list_loras(request):
    """ComfyUI 的 LoRA 文件列表：优先 /models/loras，老版本回退到 LoraLoader 节点定义"""
    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(f"{origin}/models/loras") as response:
                if response.status == 200:
                    names = await response.json(content_type=None)
                    if isinstance(names, list):
                        return web.json_response({"loras": [str(name) for name in names]})
            async with session.get(f"{origin}/object_info/LoraLoader") as response:
                body = await response.json(content_type=None)
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}", "loras": []}, status=502)

    info = (body or {}).get("LoraLoader") or {}
    groups = info.get("input") or {}
    for group in ("required", "optional"):
        spec = (groups.get(group) or {}).get("lora_name")
        if isinstance(spec, list) and spec and isinstance(spec[0], list):
            return web.json_response({"loras": [str(name) for name in spec[0]]})
    return web.json_response({"loras": []})


def _input_spec_meta(spec):
    """把 ComfyUI 的一个输入定义拆成 (类型名, 元信息)。

    spec 的形态有几种（不同 ComfyUI 版本的写法不同）：
      ["COMBO", {"options": [...]}]     新版：类型名 + 元信息
      [["a", "b"], {...}]               旧版下拉：直接给选项列表
      [{"显示名": "值"}, {...}]          选项是「显示名 -> 参数」的字典
      ["INT", {"min": 0, "max": 100}]   数值
      ["STRING", {"multiline": true}]   文本
    """
    if not isinstance(spec, list) or not spec:
        return "", {}
    first = spec[0]
    meta = spec[1] if len(spec) > 1 and isinstance(spec[1], dict) else {}

    # 旧版下拉框：第一个元素直接就是选项列表 / 字典，没有类型名
    if isinstance(first, list):
        return "COMBO", {"options": [str(item) for item in first], **meta}
    if isinstance(first, dict):
        return "COMBO", {"options": [str(item) for item in first.keys()], **meta}
    if isinstance(first, str):
        kind = first.upper()
        # 新版把选项放在元信息的 options 里
        values = meta.get("options")
        if kind == "COMBO" and isinstance(values, list):
            meta = {**meta, "options": [str(item) for item in values]}
        elif kind == "COMBO" and isinstance(values, dict):
            meta = {**meta, "options": [str(item) for item in values.keys()]}
        return kind, meta
    return "", {}


async def list_node_inputs(request):
    """节点定义里的输入信息：下拉选项 + 真实类型，供工作流配置自动匹配控件

    返回 {"options": {键: [选项…]}, "types": {键: "COMBO"/"INT"/…}, "meta": {键: {...}}}。
    types / meta 是前端把参数自动映射成下拉框 / 滑块 / 开关的依据——
    只看工作流里的值猜不出 COMBO（模型名和普通字符串长得一样）。
    """
    class_type = str(request.query.get("class_type", "") or "").strip()
    if not class_type:
        return web.json_response(
            {"options": {}, "types": {}, "meta": {}, "error": "缺少 class_type"}, status=400
        )
    origin = _comfy_base(request)
    cache_key = f"{origin}|{class_type}"
    cached = _NODE_INPUTS_CACHE.get(cache_key)
    if cached and isinstance(cached, dict) and "types" in cached:
        return web.json_response(cached)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(f"{origin}/object_info/{quote(class_type)}") as response:
                if response.status != 200:
                    return web.json_response(
                        {"options": {}, "types": {}, "meta": {}, "error": "节点类型不存在"}
                    )
                body = await response.json(content_type=None)
    except aiohttp.ClientError as exc:
        return web.json_response(
            {"options": {}, "types": {}, "meta": {}, "error": f"连接 ComfyUI 失败: {exc}"},
            status=502,
        )

    info = (body or {}).get(class_type)
    # 少数节点包的返回键和请求类名不完全一致，只有一个节点时兜底取它
    if not isinstance(info, dict):
        values = [value for value in (body or {}).values() if isinstance(value, dict)]
        info = values[0] if len(values) == 1 else {}
    groups = info.get("input") or {}
    options = {}
    types = {}
    meta_out = {}
    for group in ("required", "optional"):
        for key, spec in (groups.get(group) or {}).items():
            kind, meta = _input_spec_meta(spec)
            if not kind:
                continue
            if isinstance(meta.get("options"), list) and meta["options"]:
                options[key] = meta["options"]
            types[key] = kind
            # 只回传前端用得上的数值 / 文本线索，别把整个元信息塞过去
            brief = {}
            for field in ("min", "max", "step", "default", "multiline"):
                if field in meta:
                    brief[field] = meta[field]
            if brief:
                meta_out[key] = brief
    payload = {"options": options, "types": types, "meta": meta_out}
    if types:
        _NODE_INPUTS_CACHE[cache_key] = payload
    return web.json_response(payload)


async def execute_workflow(request):
    """按选中的工作流跑一次：写入素材/暴露参数后提交 ComfyUI，回传产物"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    name = _safe_name(str(payload.get("workflow", "") or ""))
    workflow = _read_workflow(name)
    if workflow is None:
        return web.json_response({"error": "工作流不存在"}, status=404)

    try:
        # imageRefs 支持 {filename, subfolder, type}：产物在 output 目录时会先复制进 input
        refs = payload.get("imageRefs") or []
        filenames = [name for name in (_input_ref_filename(ref) for ref in refs) if name]
        if not filenames:
            filenames = _save_input_images(payload.get("images") or [])
    except Exception as exc:
        return web.json_response({"error": f"素材处理失败: {exc}"}, status=400)

    _apply_images(workflow, filenames)
    _apply_params(workflow, payload.get("params"))
    _apply_media_params(workflow, name)

    origin = _comfy_base(request)
    # 前端用同一个 clientId 连 /ws：ComfyUI 的进度消息只推给提交任务的客户端
    raw_client = str(payload.get("clientId") or "").strip()
    client_id = raw_client if re.fullmatch(r"[0-9a-zA-Z_-]{1,64}", raw_client) else uuid.uuid4().hex

    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                f"{origin}/prompt",
                json={"prompt": workflow, "client_id": client_id},
            ) as response:
                body = await response.json(content_type=None)
                if response.status != 200:
                    return web.json_response({"error": _prompt_error(body)}, status=400)
                prompt_id = (body or {}).get("prompt_id")
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}"}, status=502)

    if not prompt_id:
        return web.json_response({"error": "ComfyUI 未返回任务 id"}, status=502)

    # 立即返回任务 id，进度与产物由前端通过 /ws 和 /prompts/{id} 跟进
    # preview_nodes：该工作流里带实时预览的节点 id，前端用它把 kj_preview_override 事件落到画布节点
    return web.json_response(
        {"prompt_id": prompt_id, "preview_nodes": _preview_node_ids(workflow)}
    )


async def prompt_result(request):
    """查询一次任务结果：done 带素材，error 带原因，running 表示还没结束"""
    prompt_id = request.match_info.get("prompt_id", "")
    if not re.fullmatch(r"[0-9a-zA-Z_-]{1,64}", prompt_id):
        return web.json_response({"error": "任务 id 不合法"}, status=400)

    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            # 队列里的状态优先：排队中的任务 /history 还是空的
            queued = await _queue_state(session, origin, prompt_id)
            if queued:
                return web.json_response(queued)
            result = await _wait_outputs(session, origin, prompt_id, timeout=6)
    except aiohttp.ClientError as exc:
        return web.json_response({"status": "running", "detail": str(exc)})

    if result.get("status") == "error":
        return web.json_response({"status": "error", "error": result.get("error")})
    if result.get("status") != "done":
        return web.json_response({"status": "running"})

    images = _collect_outputs(result.get("outputs"))
    texts = _collect_texts(result.get("outputs"))
    return web.json_response({"status": "done", "images": images, "texts": texts})


async def abort_prompt(request):
    """运行中的任务用 /interrupt 取消，排队中的任务直接从 /queue 删掉"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    prompt_id = str(payload.get("prompt_id") or "").strip()
    if not re.fullmatch(r"[0-9a-zA-Z_-]{1,64}", prompt_id):
        return web.json_response({"error": "任务 id 不合法"}, status=400)

    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            action = await _abort_prompt(session, origin, prompt_id)
            if action != "finished":
                return web.json_response({"action": action})
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}"}, status=502)

    # 已经结束（或不在队列里）：前端按本地状态清理即可
    return web.json_response({"action": "finished"})


async def queue_history(request):
    """ComfyUI 的任务队列：正在运行 / 排队中的任务 + 最近跑完的历史

    直接转发 ComfyUI 的 /queue 与 /history，不做本地落盘：重启 ComfyUI 后清空，
    与 ComfyUI 自带的任务队列面板保持一致。
    """
    try:
        limit = int(request.query.get("limit", 60))
    except (TypeError, ValueError):
        limit = 60
    limit = max(1, min(limit, 200))

    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(f"{origin}/queue") as response:
                queue = await response.json(content_type=None)
            async with session.get(
                f"{origin}/history", params={"max_items": str(limit)}
            ) as response:
                data = await response.json(content_type=None)
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}"}, status=502)

    queue = queue if isinstance(queue, dict) else {}
    running = [
        {"promptId": _queue_prompt_id(item), "status": "running"}
        for item in queue.get("queue_running") or []
        if _queue_prompt_id(item)
    ]
    pending = [
        {"promptId": _queue_prompt_id(item), "status": "pending", "position": index + 1}
        for index, item in enumerate(queue.get("queue_pending") or [])
        if _queue_prompt_id(item)
    ]

    raw = data if isinstance(data, dict) else {}
    items = [
        _history_item(str(prompt_id), entry)
        for prompt_id, entry in raw.items()
        if isinstance(entry, dict)
    ]
    items.sort(key=lambda item: item.get("finishedAt") or 0, reverse=True)
    return web.json_response(
        {"running": running, "pending": pending, "items": items[:limit]}
    )


def _byte_count(value):
    """把 /system_stats 里的数值转成 int；脏数据一律当 0"""
    try:
        return max(int(value), 0)
    except (TypeError, ValueError):
        return 0


async def system_stats(request):
    """ComfyUI 占用的显存 / 内存：转发 /system_stats 并归一化

    前端只要「已用 / 总量」两个数，设备差异都在这里抹平：
    多卡累加；没有 vram_total 的设备（MPS / CPU）退回 torch 的统计；
    老版本 ComfyUI 的 system 只有 total / available，也一起兼容。
    """
    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(f"{origin}/system_stats") as response:
                if response.status >= 400:
                    return web.json_response({"error": "读取显存信息失败"}, status=502)
                data = await response.json(content_type=None)
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}"}, status=502)

    data = data if isinstance(data, dict) else {}
    devices = data.get("devices") or []
    vram_total = 0
    vram_free = 0
    for device in devices:
        if not isinstance(device, dict):
            continue
        total = _byte_count(device.get("vram_total"))
        free = _byte_count(device.get("vram_free"))
        if total <= 0:
            total = _byte_count(device.get("torch_vram_total"))
            free = _byte_count(device.get("torch_vram_free"))
        if total <= 0:
            continue
        vram_total += total
        vram_free += min(free, total)

    system = data.get("system") or {}
    ram_total = _byte_count(system.get("ram_total")) or _byte_count(system.get("total"))
    ram_free = _byte_count(system.get("ram_free")) or _byte_count(system.get("available"))

    return web.json_response(
        {
            "vram": {"used": max(vram_total - vram_free, 0), "total": vram_total},
            "ram": {"used": max(ram_total - ram_free, 0), "total": ram_total},
        }
    )


async def free_memory(request):
    """卸载已加载的模型并清空显存 / 内存缓存（转发 ComfyUI 自身的 POST /free）

    前端在本地开发（vite dev server）时是同源外的地址，直接调 /free 到不了
    ComfyUI，所以统一走后端这个接口，由后端回环请求本机 ComfyUI。
    """
    origin = _comfy_base(request)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                f"{origin}/free",
                json={"unload_models": True, "free_memory": True},
            ) as response:
                await response.read()
                if response.status >= 400:
                    return web.json_response({"error": "ComfyUI 显存清理失败"}, status=502)
    except aiohttp.ClientError as exc:
        return web.json_response({"error": f"连接 ComfyUI 失败: {exc}"}, status=502)
    return web.json_response({"ok": True})
