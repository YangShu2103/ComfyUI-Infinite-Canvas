"""素材接口：上传写进 input/、删除、打包成 zip。"""

import io
import os
import zipfile
from urllib.parse import quote
from aiohttp import web
from ..core.paths import _dir_for_type, _input_dir
from ..core.workflows import _safe_name
from ..core.media import _input_file_exists, _save_input_file


async def upload_media(request):
    """画布素材存进 ComfyUI 的 input 目录，前端只保存 /view 引用"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    data_url = payload.get("data")
    name = str(payload.get("name") or "")
    if not data_url:
        return web.json_response({"error": "缺少文件数据"}, status=400)
    try:
        filename = _save_input_file(name, data_url)
    except Exception as exc:
        return web.json_response({"error": f"保存素材失败: {exc}"}, status=400)

    return web.json_response(
        {
            "name": name or filename,
            "filename": filename,
            "subfolder": "",
            "type": "input",
        }
    )


async def delete_media(request):
    """删除 input 目录里由本插件上传的素材（只允许 infinite_canvas_ 前缀）"""
    filename = request.match_info.get("filename", "")
    if not _input_file_exists(filename) or not filename.startswith("infinite_canvas_"):
        return web.json_response({"error": "文件不存在"}, status=404)
    os.remove(os.path.join(_input_dir(), filename))
    return web.json_response({"ok": True})


async def package_media(request):
    """把一组素材引用打包成 zip 直接下载（不落地临时文件）"""
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

    refs = payload.get("refs") if isinstance(payload, dict) else None
    wanted = []
    for item in refs if isinstance(refs, list) else []:
        if not isinstance(item, dict):
            continue
        filename = str(item.get("filename") or "")
        subfolder = str(item.get("subfolder") or "")
        source_type = str(item.get("type") or "output")
        # 只允许目录内的普通文件名，避免路径穿越
        if not filename or "/" in filename or "\\" in filename or ".." in filename:
            continue
        if ".." in subfolder or subfolder.startswith("/"):
            continue
        path = os.path.join(_dir_for_type(source_type), subfolder, filename)
        if os.path.isfile(path):
            wanted.append(path)
    if not wanted:
        return web.json_response({"error": "没有可打包的文件"}, status=404)

    buffer = io.BytesIO()
    # 重名文件依次加序号，避免 zip 内互相覆盖
    seen = {}
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as bundle:
        for path in wanted:
            base = os.path.basename(path)
            count = seen.get(base, 0) + 1
            seen[base] = count
            if count > 1:
                stem, ext = os.path.splitext(base)
                base = f"{stem}-{count}{ext}"
            bundle.write(path, arcname=base)

    zip_name = _safe_name(str(payload.get("name") or "")) or "assets"
    encoded = quote(f"{zip_name}.zip")
    return web.Response(
        body=buffer.getvalue(),
        content_type="application/zip",
        headers={
            "Content-Disposition": (
                f'attachment; filename="assets.zip"; filename*=UTF-8\'\'{encoded}'
            )
        },
    )
