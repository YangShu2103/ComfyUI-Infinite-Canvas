"""资产与提示词接口：资产列表 / 缩略图 / 删除、收藏夹、提示词库。"""

import asyncio
import os
import shutil
import time
import uuid
from aiohttp import web
from ..core.paths import _input_dir
from ..core.library import (
    _asset_path,
    _extract_prompt_text,
    _filter_assets,
    _list_assets,
    _load_prompt_library,
    _prompt_type,
    _read_embedded_json,
    _save_prompt_library,
    _thumb_response,
)
from ..core.property import (
    _ensure_property_canvas,
    _ensure_property_shared,
    _property_canvas_dir,
    _property_items,
    _property_path,
    _property_source,
    _property_tree,
    _safe_child_name,
    _unique_target,
)


async def list_assets(request):
    """资产库：分页列出 input / output 目录里的素材"""
    kind = str(request.query.get("type", "input") or "input")
    if kind not in ("input", "output"):
        return web.json_response({"error": "type 只支持 input / output"}, status=400)

    category = str(request.query.get("category", "all") or "all")
    if category not in ("all", "photo", "video", "audio", "text"):
        category = "all"

    # 要排除的分类：画布里的资产库只放能拖出来的媒体，文本走「资产管理」对话框。
    # 必须在分页前过滤，否则 total 和每页条数都会算进被排除的文件
    hidden = {
        part.strip()
        for part in str(request.query.get("hide", "") or "").split(",")
        if part.strip()
    }

    # 关键字搜索：文件名 / 子目录，不区分大小写
    keyword = str(request.query.get("q", "") or "").strip().lower()

    try:
        offset = int(request.query.get("offset", 0) or 0)
    except (TypeError, ValueError):
        offset = 0
    try:
        limit = int(request.query.get("limit", 60) or 60)
    except (TypeError, ValueError):
        limit = 60
    offset = max(0, offset)
    limit = min(max(1, limit), 200)

    files = _filter_assets(
        _list_assets(kind), category=category, hidden=hidden, keyword=keyword
    )
    return web.json_response(
        {
            "type": kind,
            "category": category,
            "total": len(files),
            "offset": offset,
            "files": files[offset : offset + limit],
        }
    )


async def asset_thumb(request):
    """资产缩略图：命中缓存直接返回 webp，没有就按源图生成。

    缩略图只用于资产库网格展示，拖到画布时前端仍然引用原图（/view）。
    """
    kind = str(request.query.get("type", "input") or "input")
    if kind not in ("input", "output"):
        return web.json_response({"error": "type 只支持 input / output"}, status=400)

    filename = request.query.get("filename", "")
    subfolder = request.query.get("subfolder", "")
    src_path = _asset_path(kind, subfolder, filename)
    if not src_path:
        return web.json_response({"error": "素材不存在"}, status=404)
    return await _thumb_response(request, src_path)


async def asset_meta(request):
    """素材内嵌的 ComfyUI 工作流（PNG/WebP 里的 workflow / prompt 元数据）"""
    kind = str(request.query.get("type", "input") or "input")
    if kind not in ("input", "output"):
        return web.json_response({"error": "type 只支持 input / output"}, status=400)
    filename = request.query.get("filename", "")
    subfolder = request.query.get("subfolder", "")
    path = _asset_path(kind, subfolder, filename)
    if not path:
        return web.json_response({"error": "素材不存在"}, status=404)
    data = dict(await asyncio.to_thread(_read_embedded_json, path) or {})
    # 前端右下角直接展示原文，所以顺手把「提示词」节点里的文本挑出来
    source = data.get("workflow") or data.get("prompt")
    data["prompt_text"] = _extract_prompt_text(source)
    return web.json_response(data)


async def delete_assets(request):
    """资产库批量删除：按 type/subfolder/filename 定位，限制在 input/output 目录内"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    removed = 0
    refs = payload.get("refs") if isinstance(payload, dict) else None
    for item in refs if isinstance(refs, list) else []:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("type") or "input")
        if kind not in ("input", "output"):
            continue
        path = _asset_path(kind, str(item.get("subfolder") or ""), str(item.get("filename") or ""))
        if not path:
            continue
        try:
            os.remove(path)
            removed += 1
        except OSError:
            continue
    return web.json_response({"removed": removed})


def _property_scope(request_or_payload, key="canvas"):
    if isinstance(request_or_payload, dict):
        return str(request_or_payload.get(key) or "")
    return str(request_or_payload.query.get(key, "") or "")


async def property_tree(request):
    """收藏目录树：shared=1 看共享资产，传 canvas 看当前画布，都不传则是全部画布"""
    if request.query.get("shared"):
        base = _ensure_property_shared()
        return web.json_response({"tree": _property_tree(base)})
    canvas_id = _property_scope(request)
    if canvas_id:
        _ensure_property_canvas(canvas_id)
    base = _property_canvas_dir(canvas_id)
    return web.json_response({"tree": _property_tree(base)})


async def property_assets(request):
    canvas_id = _property_scope(request)
    relative = str(request.query.get("path", "") or "")
    files = _property_items(canvas_id, relative)
    return web.json_response({"files": files, "total": len(files)})


async def property_thumb(request):
    canvas_id = _property_scope(request)
    path = _property_path(canvas_id, str(request.query.get("path", "") or ""))
    if not path or not os.path.isfile(path):
        return web.json_response({"error": "素材不存在"}, status=404)
    return await _thumb_response(request, path)


async def property_file(request):
    canvas_id = _property_scope(request)
    path = _property_path(canvas_id, str(request.query.get("path", "") or ""))
    if not path or not os.path.isfile(path):
        return web.json_response({"error": "素材不存在"}, status=404)
    return web.FileResponse(path)


async def property_add(request):
    """把 input/output 或其它收藏目录里的文件复制进目标分类"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    canvas_id = str(payload.get("canvas") or "")
    relative = str(payload.get("path") or "")
    folder = _property_path(canvas_id, relative)
    if not folder:
        return web.json_response({"error": "分类路径不合法"}, status=400)
    try:
        os.makedirs(folder, exist_ok=True)
    except OSError as exc:
        return web.json_response({"error": f"创建分类失败: {exc}"}, status=500)

    sources = payload.get("sources")
    if not isinstance(sources, list):
        sources = [payload.get("source")]
    skipped = 0
    for item in sources:
        src = _property_source(item)
        if not src or not os.path.isfile(src):
            skipped += 1
            continue
        dest = _unique_target(folder, os.path.basename(src))
        try:
            await asyncio.to_thread(shutil.copy2, src, dest)
        except OSError as exc:
            print(f"[Infinite-Canvas] 收藏素材失败 {src}: {exc}")
            skipped += 1
    return web.json_response(
        {
            "files": _property_items(canvas_id, relative),
            "tree": _property_tree(_property_canvas_dir(canvas_id)),
            "skipped": skipped,
        }
    )


async def property_upload(request):
    """外部文件（从资源管理器 / 其他软件拖进来的）直接存进目标分类"""
    try:
        reader = await request.multipart()
    except Exception:
        return web.json_response({"error": "请求格式不正确"}, status=400)

    canvas_id = ""
    relative = ""
    folder = None
    saved = []
    skipped = 0
    while True:
        part = await reader.next()
        if part is None:
            break
        if part.name == "canvas":
            canvas_id = (await part.text()).strip()
            continue
        if part.name == "path":
            relative = (await part.text()).strip()
            continue
        if not part.filename:
            continue
        # 分类路径按已读到的 canvas/path 惰性解析：表单字段排在文件前面
        if folder is None:
            folder = _property_path(canvas_id, relative)
            if not folder:
                return web.json_response({"error": "分类路径不合法"}, status=400)
            try:
                os.makedirs(folder, exist_ok=True)
            except OSError as exc:
                return web.json_response({"error": f"创建分类失败: {exc}"}, status=500)
        name = _safe_child_name(part.filename)
        if not name:
            skipped += 1
            while await part.read_chunk():
                pass
            continue
        dest = _unique_target(folder, name)
        try:
            with open(dest, "wb") as handle:
                while True:
                    chunk = await part.read_chunk()
                    if not chunk:
                        break
                    handle.write(chunk)
        except OSError as exc:
            print(f"[Infinite-Canvas] 上传收藏素材失败 {dest}: {exc}")
            skipped += 1
            continue
        saved.append(os.path.basename(dest))
    return web.json_response(
        {
            "files": _property_items(canvas_id, relative),
            "tree": _property_tree(_property_canvas_dir(canvas_id)),
            "saved": saved,
            "skipped": skipped,
        }
    )


async def property_folder(request):
    """新建分类：path 是父分类（空串为根）"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    canvas_id = str(payload.get("canvas") or "")
    parent = _property_path(canvas_id, str(payload.get("path") or ""))
    name = _safe_child_name(payload.get("name"))
    if not parent or not name:
        return web.json_response({"error": "分类名称不能为空"}, status=400)
    target = os.path.join(parent, name)
    if os.path.exists(target):
        return web.json_response({"error": "同名分类已存在"}, status=400)
    try:
        os.makedirs(target)
    except OSError as exc:
        return web.json_response({"error": f"创建分类失败: {exc}"}, status=500)
    base = _property_canvas_dir(canvas_id)
    return web.json_response({"tree": _property_tree(base)})


async def property_rename(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    canvas_id = str(payload.get("canvas") or "")
    relative = str(payload.get("path") or "").strip().strip("/")
    target = _property_path(canvas_id, relative)
    name = _safe_child_name(payload.get("name"))
    if not target or not name or target == os.path.realpath(_property_canvas_dir(canvas_id)):
        return web.json_response({"error": "分类路径不合法"}, status=400)
    # 不指定画布时，「全部画布」根下的一级目录就是画布本身，改名会丢画布关联
    if not canvas_id and "/" not in relative:
        return web.json_response({"error": "画布根目录不能重命名"}, status=400)
    dest = os.path.join(os.path.dirname(target), name)
    if os.path.exists(dest) and os.path.realpath(dest) != target:
        return web.json_response({"error": "同名分类已存在"}, status=400)
    try:
        os.rename(target, dest)
    except OSError as exc:
        return web.json_response({"error": f"重命名失败: {exc}"}, status=500)
    base = _property_canvas_dir(canvas_id)
    return web.json_response({"tree": _property_tree(base)})


async def property_remove(request):
    """删除收藏里的文件或分类（分类连内容一起删）"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    canvas_id = str(payload.get("canvas") or "")
    relative = str(payload.get("path") or "")
    target = _property_path(canvas_id, relative)
    base = os.path.realpath(_property_canvas_dir(canvas_id))
    if not target or target == base:
        return web.json_response({"error": "路径不合法"}, status=400)
    try:
        if os.path.isdir(target):
            await asyncio.to_thread(shutil.rmtree, target)
        elif os.path.isfile(target):
            os.remove(target)
    except OSError as exc:
        return web.json_response({"error": f"删除失败: {exc}"}, status=500)
    return web.json_response(
        {
            "tree": _property_tree(base),
            "files": _property_items(canvas_id, os.path.dirname(relative)),
        }
    )


async def property_use(request):
    """把收藏素材复制到 ComfyUI 的 input 目录，供画布节点引用（/view 只认 input/output）"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    canvas_id = str(payload.get("canvas") or "")
    path = _property_path(canvas_id, str(payload.get("path") or ""))
    if not path or not os.path.isfile(path):
        return web.json_response({"error": "素材不存在"}, status=404)
    folder = _input_dir()
    try:
        os.makedirs(folder, exist_ok=True)
        dest = _unique_target(folder, os.path.basename(path))
        await asyncio.to_thread(shutil.copy2, path, dest)
    except OSError as exc:
        return web.json_response({"error": f"写入 input 失败: {exc}"}, status=500)
    return web.json_response(
        {
            "filename": os.path.basename(dest),
            "subfolder": "",
            "type": "input",
            "name": os.path.basename(path),
        }
    )


async def list_prompts(request):
    return web.json_response({"prompts": _load_prompt_library()})


async def add_prompt(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    text = str(payload.get("text", "") or "").strip()
    if not text:
        return web.json_response({"error": "提示词不能为空"}, status=400)
    name = str(payload.get("name", "") or "").strip()[:60]
    entry_type = _prompt_type(payload.get("type"))

    items = _load_prompt_library()
    # 内容已收藏过时覆盖原条目：标题 / 类型 / 收藏时间都以这次提交为准，并移到最前；
    # 标题留空表示不改名，避免清掉已有的命名
    existing = next((item for item in items if item["text"] == text), None)
    if existing is not None:
        items.remove(existing)
        existing["name"] = name or existing.get("name", "")
        existing["type"] = entry_type
        existing["created"] = int(time.time())
        items.insert(0, existing)
    else:
        items.insert(
            0,
            {
                "id": uuid.uuid4().hex,
                "name": name,
                "text": text,
                "type": entry_type,
                "created": int(time.time()),
            },
        )
    _save_prompt_library(items)
    return web.json_response({"prompts": items})


async def rename_prompt(request):
    entry_id = request.match_info.get("entry_id", "")
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    items = _load_prompt_library()
    for item in items:
        if item["id"] != entry_id:
            continue
        if "name" in payload:
            item["name"] = str(payload.get("name", "") or "").strip()[:60]
        if "type" in payload:
            item["type"] = _prompt_type(payload.get("type"))
        break
    _save_prompt_library(items)
    return web.json_response({"prompts": items})


async def reorder_prompts(request):
    """按前端拖拽后的 id 顺序重排提示词"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    ids = payload.get("ids")
    if not isinstance(ids, list):
        return web.json_response({"error": "缺少 ids"}, status=400)
    order = {str(entry_id): index for index, entry_id in enumerate(ids)}
    items = _load_prompt_library()
    # 没出现在 ids 里的旧条目保持相对顺序排在最后
    items.sort(key=lambda item: order.get(item["id"], len(order)))
    _save_prompt_library(items)
    return web.json_response({"prompts": items})


async def delete_prompt(request):
    entry_id = request.match_info.get("entry_id", "")
    items = [item for item in _load_prompt_library() if item["id"] != entry_id]
    _save_prompt_library(items)
    return web.json_response({"prompts": items})
