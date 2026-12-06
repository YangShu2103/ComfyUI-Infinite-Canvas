"""
ComfyUI-Infinite-Canvas

最小 demo：在 ComfyUI 顶部菜单注入入口，用 iframe 打开一个 Vue 3 + Vue Flow 页面。

- web/         ComfyUI 扩展入口（infinite_canvas.js，会被前端加载）
- frontend/    Vue 源码，npm run build 后输出到 frontend/dist
- workflows/   工作流配置页上传的 ComfyUI API 格式工作流
- 后端只负责把 dist 托管到 /infinite_canvas/app，并提供工作流/配置读写接口
"""

import asyncio
import base64
import hashlib
import io
import json
import math
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
import zipfile
from urllib.parse import quote

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

_NODE_ROOT = os.path.dirname(os.path.abspath(__file__))
_FRONTEND_DIST = os.path.join(_NODE_ROOT, "frontend", "dist")
# 节点定义的下拉选项按「地址|类名」缓存，配置面板反复打开时不再请求 ComfyUI
_NODE_INPUTS_CACHE = {}

# 插件的持久化数据（工作流、画布、画布设置、提示词库、缩略图缓存）统一放在
# ComfyUI 的用户目录下，节点重装/更新不会丢
_DATA_SUBDIR = "ComfyUI-Infinite-Canvas"
_data_dir_cache = None

API_PREFIX = "/infinite_canvas/api"


def _data_dir():
    global _data_dir_cache
    if _data_dir_cache:
        return _data_dir_cache

    base = None
    try:
        import folder_paths

        base = folder_paths.get_user_directory()
    except Exception:
        base = None
    if not base:
        base = os.path.join(_NODE_ROOT, "user")

    root = os.path.join(base, _DATA_SUBDIR)
    os.makedirs(root, exist_ok=True)
    _data_dir_cache = root
    return root


def _workflow_dir():
    return os.path.join(_data_dir(), "workflows")


def _canvas_dir():
    return os.path.join(_data_dir(), "canvases")


def _settings_path():
    return os.path.join(_data_dir(), "canvas_settings.json")


def _prompts_path():
    return os.path.join(_data_dir(), "prompts.json")


# ---------------------------------------------------------------- 资产收藏（property）
# 手动收藏的画布资产按「property/<画布 id>/<分类>/…」用文件夹管理，
# 新建画布时自动建两个默认分类，之后可以继续往下创建子分类
_PROPERTY_DEFAULT_FOLDERS = ("角色", "场景")
# 默认分类排在前面，其余分类按名称排序
_PROPERTY_DEFAULT_ORDER = {name: index for index, name in enumerate(_PROPERTY_DEFAULT_FOLDERS)}
# 删除画布但保留收藏时，把画布名记在收藏目录里，资产面板还能认出这是谁
_PROPERTY_ORPHAN_MARKER = ".canvas_name"
# 共享资产目录，所有画布都能看到并往里收藏
_PROPERTY_SHARED_DIR = "_shared"
# 默认分类初始化标记：有这个文件就不再补 角色/场景，避免用户改名后被重新创建
_PROPERTY_INIT_MARKER = ".initialized"


def _property_dir():
    root = os.path.join(_data_dir(), "property")
    os.makedirs(root, exist_ok=True)
    return root


def _property_canvas_dir(canvas_id):
    """某个画布的收藏根目录；canvas_id 为空时返回 property 根（「全部画布」视图）"""
    root = _property_dir()
    if not canvas_id:
        return root
    name = _safe_name(canvas_id)
    return os.path.join(root, name) if name else root


def _ensure_default_folders(root):
    """默认分类只初始化一次：改名 / 删掉之后不能又被补回来，所以用标记文件记住"""
    marker = os.path.join(root, _PROPERTY_INIT_MARKER)
    if os.path.isfile(marker):
        return
    # 老目录里已经有东西了（可能是用户自己建/改过名的分类），只记标记，不再塞默认分类
    if os.path.isdir(root) and os.listdir(root):
        _write_marker(marker)
        return
    os.makedirs(root, exist_ok=True)
    for name in _PROPERTY_DEFAULT_FOLDERS:
        os.makedirs(os.path.join(root, name), exist_ok=True)
    _write_marker(marker)


def _write_marker(path):
    try:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write("1")
    except OSError:
        pass


def _ensure_property_canvas(canvas_id):
    root = _property_canvas_dir(canvas_id)
    if not canvas_id or not root:
        return
    _ensure_default_folders(root)


def _property_shared_dir():
    """共享资产目录：不属于任何画布，所有画布都能看到并往里收藏"""
    return os.path.join(_property_dir(), _PROPERTY_SHARED_DIR)


def _ensure_property_shared():
    """共享资产目录，同样预置默认分类"""
    root = _property_shared_dir()
    _ensure_default_folders(root)
    return root


def _property_path(canvas_id, relative=""):
    """把相对路径限制在收藏根目录内，空串表示根目录本身"""
    base = os.path.realpath(_property_canvas_dir(canvas_id))
    cleaned = str(relative or "").strip().strip("/")
    if ".." in cleaned.split("/"):
        return None
    target = os.path.realpath(os.path.join(base, cleaned))
    if target != base and not target.startswith(base + os.sep):
        return None
    return target


def _safe_child_name(name):
    """分类名：去掉路径分隔符和文件名里的非法字符"""
    cleaned = re.sub(r'[\\/:*?"<>|]+', "_", str(name or "").strip())
    return cleaned.strip(" .")[:60]


def _unique_target(folder, filename):
    """同名文件已存在时加 -1 / -2 后缀，避免互相覆盖"""
    base, ext = os.path.splitext(filename)
    target = os.path.join(folder, filename)
    index = 1
    while os.path.exists(target):
        target = os.path.join(folder, f"{base}-{index}{ext}")
        index += 1
    return target


def _property_tree(base, current=None):
    current = current or base
    if not os.path.isdir(current):
        return []
    nodes = []
    for name in sorted(
        os.listdir(current),
        key=lambda item: (_PROPERTY_DEFAULT_ORDER.get(item, 99), item.lower()),
    ):
        full = os.path.join(current, name)
        if name.startswith(".") or not os.path.isdir(full):
            continue
        # 共享资产单独出一棵树，不混进「全部画布」的画布列表
        if current == _property_dir() and name == _PROPERTY_SHARED_DIR:
            continue
        count = 0
        for entry in os.scandir(full):
            if entry.is_file() and _asset_category(entry.name):
                count += 1
        # 画布已删除但收藏保留时，目录里留有画布名，显示用 label，并标记成 orphan
        label = name
        orphan = False
        marker = os.path.join(full, _PROPERTY_ORPHAN_MARKER)
        if os.path.isfile(marker):
            try:
                with open(marker, "r", encoding="utf-8") as handle:
                    label = handle.read().strip() or name
                orphan = True
            except OSError:
                label = name
        nodes.append(
            {
                "name": name,
                "path": os.path.relpath(full, base).replace(os.sep, "/"),
                "count": count,
                "label": label,
                "orphan": orphan,
                "children": _property_tree(base, full),
            }
        )
    return nodes


def _property_items(canvas_id, relative=""):
    folder = _property_path(canvas_id, relative)
    if not folder or not os.path.isdir(folder):
        return []
    prefix = str(relative or "").strip("/")
    items = []
    for name in os.listdir(folder):
        category = _asset_category(name)
        full = os.path.join(folder, name)
        if not category or not os.path.isfile(full):
            continue
        try:
            stat = os.stat(full)
        except OSError:
            continue
        items.append(
            {
                "filename": name,
                "path": f"{prefix}/{name}" if prefix else name,
                "canvas": canvas_id,
                "category": category,
                "size": stat.st_size,
                "updated": int(stat.st_mtime),
            }
        )
    items.sort(key=lambda item: item["updated"], reverse=True)
    return items


def _property_source(item):
    """收藏来源：来自 input/output，或另一个收藏目录里的文件"""
    if not isinstance(item, dict):
        return None
    if str(item.get("type") or "") == "property":
        return _property_path(str(item.get("canvas") or ""), str(item.get("path") or ""))
    return _asset_path(
        str(item.get("type") or "input"),
        str(item.get("subfolder") or ""),
        str(item.get("filename") or ""),
    )


# ---------------------------------------------------------------- 数据读写

def _safe_name(name):
    """把工作流名规整成安全的文件名（去掉扩展名和非法字符）"""
    name = (name or "").strip()
    if name.lower().endswith(".json"):
        name = name[:-5]
    name = re.sub(r"[^\w\-.]+", "_", name, flags=re.UNICODE).strip("._")
    return name[:80]


def _workflow_path(name):
    return os.path.join(_workflow_dir(), f"{name}.json")


def _is_api_workflow(data):
    """ComfyUI API 格式：{node_id: {"class_type": ..., "inputs": {...}}}"""
    if not isinstance(data, dict) or not data:
        return False
    return all(
        isinstance(value, dict) and "class_type" in value for value in data.values()
    )


def _list_workflows():
    workflow_dir = _workflow_dir()
    if not os.path.isdir(workflow_dir):
        return []
    items = []
    for filename in sorted(os.listdir(workflow_dir)):
        if not filename.lower().endswith(".json"):
            continue
        # <名称>.fields.json 是字段配置，不是工作流
        if filename.lower().endswith(".fields.json"):
            continue
        path = os.path.join(workflow_dir, filename)
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except Exception:
            continue
        items.append(
            {
                "name": filename[:-5],
                "nodes": len(data) if isinstance(data, dict) else 0,
                "updated": int(os.path.getmtime(path)),
            }
        )

    # 用户拖拽调整过的顺序优先，其余（新增的）按名称排在后面
    order = _load_settings().get("workflow_order", [])
    ranked = {name: index for index, name in enumerate(order)}
    items.sort(key=lambda item: (ranked.get(item["name"], len(ranked)), item["name"]))
    return items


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


def _load_settings():
    settings = {
        "comfy_address": "",
        "workflow_order": [],
        "fab_position": None,
        "keymap": {"ts": 0, "overrides": {}},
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


def _save_settings(address=None, workflow_order=None, fab_position=None, keymap=None):
    settings = _load_settings()
    if address is not None:
        settings["comfy_address"] = address
    if workflow_order is not None:
        settings["workflow_order"] = [str(name) for name in workflow_order if name]
    if fab_position is not None:
        settings["fab_position"] = fab_position
    if keymap is not None:
        settings["keymap"] = _clean_keymap(keymap)
    os.makedirs(_data_dir(), exist_ok=True)
    with open(_settings_path(), "w", encoding="utf-8") as handle:
        json.dump(settings, handle, ensure_ascii=False, indent=2)
    return _load_settings()


def _comfy_base(request):
    """后端访问 ComfyUI 自身接口用的地址

    经反向代理（https 域名）打开画布时，request.url.origin 是公网域名，
    服务端再回环请求它往往被代理挡掉（表现为 Server disconnected），
    所以优先走本机 127.0.0.1 + 本进程监听的端口。
    """
    try:
        from server import PromptServer

        port = getattr(PromptServer.instance, "port", None)
        if port:
            return f"http://127.0.0.1:{int(port)}"
    except Exception:
        pass
    configured = _load_settings().get("comfy_address", "")
    if configured:
        return configured.rstrip("/")
    return str(request.url.origin())


def _save_workflow(name, workflow):
    os.makedirs(_workflow_dir(), exist_ok=True)
    with open(_workflow_path(name), "w", encoding="utf-8") as handle:
        json.dump(workflow, handle, ensure_ascii=False, indent=2)
    return name


# ---------------------------------------------------------------- 提示词库
# 手动收藏的提示词独立存一个 prompts.json，与画布设置分开，避免互相覆盖

# 提示词类型：目前固定三种；老数据没有 type 时按「通用」处理
PROMPT_TYPES = ("通用", "风格模块", "反推模版")
DEFAULT_PROMPT_TYPE = "通用"


def _prompt_type(value):
    value = str(value or "").strip()
    return value if value in PROMPT_TYPES else DEFAULT_PROMPT_TYPE


_IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif")
_VIDEO_EXTS = (".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v")
_AUDIO_EXTS = (".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac")
# 纯文本类：ComfyUI 的文本输出节点常往 output 里落 txt，资产库按「文本」单列一档
_TEXT_EXTS = (".txt", ".md", ".csv", ".log")
_ASSET_EXTS = _IMAGE_EXTS + _VIDEO_EXTS + _AUDIO_EXTS + _TEXT_EXTS


def _asset_category(filename):
    """把素材分成 photo / video / audio / text，资产库按这个做二级分类"""
    lower = (filename or "").lower()
    if lower.endswith(_IMAGE_EXTS):
        return "photo"
    if lower.endswith(_VIDEO_EXTS):
        return "video"
    if lower.endswith(_AUDIO_EXTS):
        return "audio"
    if lower.endswith(_TEXT_EXTS):
        return "text"
    return None


def _load_prompt_library():
    path = _prompts_path()
    if not os.path.isfile(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except Exception:
        return []
    if not isinstance(data, list):
        return []
    items = []
    for entry in data:
        if not isinstance(entry, dict):
            continue
        text = str(entry.get("text", "") or "").strip()
        if not text:
            continue
        items.append(
            {
                "id": str(entry.get("id") or uuid.uuid4().hex),
                "name": str(entry.get("name", "") or "").strip(),
                "text": text,
                "type": _prompt_type(entry.get("type")),
                "created": int(entry.get("created") or 0),
            }
        )
    return items


def _save_prompt_library(items):
    os.makedirs(_data_dir(), exist_ok=True)
    with open(_prompts_path(), "w", encoding="utf-8") as handle:
        json.dump(items, handle, ensure_ascii=False, indent=2)
    return items


def _list_assets(kind):
    """列出 input / output 目录里的素材（含子目录），按修改时间倒序"""
    root = _output_dir() if kind == "output" else _input_dir()
    if not os.path.isdir(root):
        return []

    items = []
    for dirpath, _dirnames, filenames in os.walk(root):
        relative = os.path.relpath(dirpath, root)
        subfolder = "" if relative == "." else relative.replace(os.sep, "/")
        for filename in filenames:
            category = _asset_category(filename)
            if not category:
                continue
            try:
                stat = os.stat(os.path.join(dirpath, filename))
            except OSError:
                continue
            items.append(
                {
                    "filename": filename,
                    "subfolder": subfolder,
                    "type": kind,
                    "category": category,
                    "size": stat.st_size,
                    "updated": int(stat.st_mtime),
                }
            )

    items.sort(key=lambda item: item["updated"], reverse=True)
    return items


def _filter_assets(files, category="all", hidden=None, keyword=""):
    """分类 / 排除 / 关键字过滤。

    必须在分页之前调用：total 和每页条数都要按过滤后的结果算，
    否则被排除的文件会占掉名额，翻页时出现空档。
    """
    result = files
    if hidden:
        result = [item for item in result if item["category"] not in hidden]
    if category and category != "all":
        result = [item for item in result if item["category"] == category]
    if keyword:
        result = [
            item
            for item in result
            if keyword in item["filename"].lower() or keyword in item["subfolder"].lower()
        ]
    return result


# ---------------------------------------------------------------- 缩略图
# 资产库网格只加载缩略图（原图动辄几 MB，直接当缩略图用会很慢），缩略图按
# 「源路径哈希 + mtime + 大小」落盘缓存：源文件变了就是新的缓存文件。
# 拖出画布时前端仍然用原图引用（/view），缩略图只影响面板里的展示。

_THUMB_SIZE = 320
# 允许的缩略图档位：资产库网格用 320，素材条用 640，节点卡片放大后要更清晰就用 960/1280
_THUMB_SIZES = (320, 640, 960, 1280)
_THUMB_QUALITY = 80
_THUMB_MAX_BYTES = 200 * 1024 * 1024
_THUMB_MAX_FILES = 10000
_THUMB_PRUNE_INTERVAL = 60
_last_thumb_prune_at = 0.0


def _thumb_dir():
    return os.path.join(_data_dir(), "thumbs")


def _thumb_hash(real_path):
    return hashlib.md5(real_path.encode("utf-8")).hexdigest()[:16]


def _thumb_file(real_path, stamp, size, max_side=_THUMB_SIZE):
    # v2：缩略图保留 alpha（之前统一转 RGB，蒙板透明区域被抹平）
    name = f"{_thumb_hash(real_path)}__{int(stamp)}__{int(size)}__{int(max_side)}__v2.webp"
    return os.path.join(_thumb_dir(), name)


def _video_frame(src_path):
    """取视频 10% 处的一帧当封面，优先 PyAV，退回 OpenCV；都不可用返回 None"""
    try:
        import av

        with av.open(src_path) as container:
            streams = [stream for stream in container.streams if stream.type == "video"]
            if not streams:
                return None
            stream = streams[0]
            # 跳到片中，避开片头黑场
            if container.duration:
                container.seek(int(container.duration * 0.1), stream=stream)
            for index, frame in enumerate(container.decode(stream)):
                if index >= 30:
                    break
                image = frame.to_image()
                if image:
                    return image
    except Exception:
        pass

    try:
        import cv2

        cap = cv2.VideoCapture(src_path)
        try:
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            if total > 0:
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(total * 0.1)))
            ok, frame = cap.read()
            if ok and frame is not None:
                from PIL import Image

                return Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        finally:
            cap.release()
    except Exception:
        pass
    return None


def _encode_thumb(img, dest_path, max_side=_THUMB_SIZE):
    from PIL import Image

    img.thumbnail((max_side, max_side), Image.LANCZOS)
    img.save(dest_path, format="WEBP", quality=_THUMB_QUALITY, method=4)


def _build_thumb(src_path, dest_path, max_side=_THUMB_SIZE):
    """最长边缩到 max_side，先写临时文件再原子替换；视频取一帧当封面"""
    from PIL import Image, ImageOps

    cache_dir = os.path.dirname(dest_path)
    os.makedirs(cache_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=cache_dir, suffix=".webp")
    os.close(fd)
    try:
        if src_path.lower().endswith(_VIDEO_EXTS):
            frame = _video_frame(src_path)
            if frame is None:
                raise RuntimeError("读不到视频帧（需要 PyAV 或 OpenCV）")
            _encode_thumb(frame.convert("RGB"), tmp_path, max_side)
        else:
            with Image.open(src_path) as raw:
                img = ImageOps.exif_transpose(raw)
                # 带透明通道的图片保留 alpha：蒙板信息就在 alpha 里
                has_alpha = img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info
                _encode_thumb(img.convert("RGBA" if has_alpha else "RGB"), tmp_path, max_side)
        os.replace(tmp_path, dest_path)
        tmp_path = None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _prune_thumb_cache():
    """缩略图超量时按最旧的先删，避免无限增长（带节流）"""
    global _last_thumb_prune_at
    now = time.time()
    if now - _last_thumb_prune_at < _THUMB_PRUNE_INTERVAL:
        return
    _last_thumb_prune_at = now

    cache_dir = _thumb_dir()
    try:
        entries = []
        total = 0
        with os.scandir(cache_dir) as it:
            for entry in it:
                if not entry.is_file():
                    continue
                try:
                    stat = entry.stat()
                except OSError:
                    continue
                entries.append((stat.st_mtime, stat.st_size, entry.path))
                total += stat.st_size

        if len(entries) <= _THUMB_MAX_FILES and total <= _THUMB_MAX_BYTES:
            return

        entries.sort()
        removed = 0
        for _, fsize, fpath in entries:
            if len(entries) - removed <= _THUMB_MAX_FILES and total <= _THUMB_MAX_BYTES:
                break
            try:
                os.remove(fpath)
                total -= fsize
                removed += 1
            except OSError:
                pass
    except FileNotFoundError:
        pass
    except Exception as exc:
        print(f"[Infinite-Canvas] 缩略图缓存清理失败: {exc}")


def _read_bytes(path):
    with open(path, "rb") as handle:
        return handle.read()


async def _thumb_response(request, src_path):
    """缩略图入口：内部出任何意外都退回原图，保证网格里至少能看到画面"""
    # aiohttp 只在注册路由时按需导入，这里是模块级函数，得自己拿一份
    from aiohttp import web

    try:
        return await _thumb_response_impl(request, src_path)
    except Exception as exc:
        print(f"[Infinite-Canvas] 缩略图请求失败 {src_path}: {exc}")
        if src_path.lower().endswith(_IMAGE_EXTS) and os.path.isfile(src_path):
            return web.FileResponse(src_path)
        return web.json_response({"error": "缩略图不可用"}, status=500)


async def _thumb_response_impl(request, src_path):
    """素材缩略图：命中缓存直接返回 webp，没有就按源图生成（input/output 与收藏目录共用）"""
    from aiohttp import web

    lower = src_path.lower()
    # 图片直接缩放，视频取一帧当封面；音频没有缩略图
    if not (lower.endswith(_IMAGE_EXTS) or lower.endswith(_VIDEO_EXTS)):
        return web.json_response({"error": "该素材不支持缩略图"}, status=404)

    real_path = os.path.realpath(src_path)
    try:
        stat = os.stat(real_path)
    except OSError:
        return web.json_response({"error": "读取素材失败"}, status=404)

    # 尺寸档位：只接受 320 / 640 / 960 / 1280，避免被拿来做任意尺寸的图片服务
    try:
        wanted = int(request.query.get("size", _THUMB_SIZE))
    except (TypeError, ValueError):
        wanted = _THUMB_SIZE
    max_side = min(_THUMB_SIZES, key=lambda s: abs(s - wanted))

    # 用纳秒级 mtime：同名文件被重新生成时，秒级时间戳可能撞车导致拿到旧缩略图
    cache_file = _thumb_file(real_path, stat.st_mtime_ns, stat.st_size, max_side)
    if not os.path.isfile(cache_file):
        try:
            await asyncio.to_thread(_build_thumb, real_path, cache_file, max_side)
        except Exception as exc:
            print(f"[Infinite-Canvas] 生成缩略图失败 {real_path}: {exc}")
        else:
            _prune_thumb_cache()

    # 缩略图没生成出来（PIL 不支持的格式 / 视频抽帧失败等）就直接返回原图，
    # 网格里至少能看到画面，不用退回扩展名占位
    if not os.path.isfile(cache_file):
        return web.FileResponse(real_path)

    # 这里不用 FileResponse(path, headers=...)：部分 aiohttp 版本上这个写法会直接 500，
    # 读出来用 Response 返回最稳（缩略图都很小，读进内存没压力）
    try:
        body = await asyncio.to_thread(_read_bytes, cache_file)
    except OSError:
        return web.json_response({"error": "读取缩略图失败"}, status=500)
    return web.Response(
        body=body,
        content_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


def _asset_path(kind, subfolder, filename):
    """按 input/output + 子目录定位素材，并限制在对应根目录内"""
    root = _output_dir() if kind == "output" else _input_dir()
    filename = str(filename or "")
    if not filename or ".." in filename or "/" in filename or "\\" in filename:
        return None
    real_root = os.path.realpath(root)
    path = os.path.realpath(os.path.join(root, str(subfolder or ""), filename))
    if not path.startswith(real_root + os.sep):
        return None
    return path if os.path.isfile(path) else None


def _read_embedded_json(path):
    """读取文件里内嵌的 ComfyUI 工作流（PNG/WebP 元数据优先，视频容器尽力而为）"""
    result = {"workflow": None, "prompt": None}
    try:
        from PIL import Image

        with Image.open(path) as img:
            info = dict(img.info or {})
        for key in ("workflow", "prompt"):
            raw = info.get(key)
            if isinstance(raw, str) and raw.strip():
                try:
                    result[key] = json.loads(raw)
                except ValueError:
                    continue
        if result["workflow"] or result["prompt"]:
            return result
    except Exception:
        # 不是图片（视频/音频）或读不了元数据，继续尝试容器 metadata
        pass

    # 图片之外（视频/音频）尝试从容器 metadata 里找；没装 PyAV 或没元数据就返回空
    try:
        import av

        with av.open(path) as container:
            meta = dict(container.metadata or {})
        for key in ("workflow", "prompt", "comment"):
            raw = meta.get(key)
            if not raw:
                continue
            try:
                data = json.loads(raw)
            except ValueError:
                continue
            target = "workflow" if key == "workflow" else "prompt"
            if result[target] is None:
                result[target] = data
    except Exception:
        pass
    return result


# 素材内嵌工作流里「提示词」节点的标题（人为命名，中英文都兼容）
_PROMPT_TITLES = ("提示词", "正向提示词", "prompt", "positive")
# 没有标题时按节点类型兜底：文本节点 / 正向编码节点
_PROMPT_TYPES = (
    "PrimitiveStringMultiline",
    "PrimitiveString",
    "CLIPTextEncode",
    "TextEncodeQwenImage21",
)
# 这些节点里的字符串是文档或预览内容，不是提示词
_SKIP_TYPES = ("ShowText", "PreviewAny", "PreviewText", "StringPreview")
# 命名控件里明确是提示词的键：子图实例、多模态模型节点会把提示词存在这里，
# 即使是个「机器人跳舞」这种很短的中文也能直接认出来
_PROMPT_KEYS = ("prompt", "text", "positive", "caption", "description", "提示词", "正向提示词")
# 文件名 / 链接这类值不可能是提示词
_NOT_PROMPT_RE = re.compile(
    r"^(?:https?://|\S+\.(?:safetensors|ckpt|pt|pth|bin|onnx|png|jpe?g|webp|gif|mp4|webm|mp3|wav|json))$",
    re.IGNORECASE,
)


def _looks_like_prompt(text):
    """粗略判断一段控件值是不是自然语言提示词"""
    value = text.strip()
    if len(value) < 40:
        return False
    if _NOT_PROMPT_RE.match(value):
        return False
    return " " in value


def _prompt_value(mapping):
    """按提示词键名从命名控件值 / 节点 inputs 里取值"""
    if not isinstance(mapping, dict):
        return ""
    for key in _PROMPT_KEYS:
        value = mapping.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def _first_text(container):
    """从控件值 / 输入里挑第一个非空字符串"""
    if isinstance(container, dict):
        for key in ("value", "text", "prompt", "string"):
            value = container.get(key)
            if isinstance(value, str) and value.strip():
                return value
        return ""
    if isinstance(container, list):
        for value in container:
            if isinstance(value, str) and value.strip():
                return value
    return ""


def _extract_prompt_text(data):
    """从 UI 或 API 格式的工作流里提取提示词节点的文本"""
    if not isinstance(data, dict):
        return ""

    fallback = ""
    # 命名控件里键名就是提示词的（子图实例 / 多模态节点），优先级仅次于标题命中
    named_hit = ""
    # 有些工作流（比如子图封装）没有标题为「提示词」的节点，提示词只是子图实例
    # 上的一个控件值，这时退而取最长的自然语言字符串
    longest = ""
    # UI 格式：{nodes: [{type, title, widgets_values, widgets_values_named}]}
    if isinstance(data.get("nodes"), list):
        for node in data["nodes"]:
            if not isinstance(node, dict):
                continue
            ntype = str(node.get("type") or "")
            # 说明类的备注节点里是一大段文档，不能当成提示词
            if "Note" in ntype or ntype in _SKIP_TYPES:
                continue
            named = _prompt_value(node.get("widgets_values_named"))
            text = named or _first_text(node.get("widgets_values"))
            if not text:
                continue
            title = str(node.get("title") or "").strip().lower()
            if any(key in title for key in _PROMPT_TITLES):
                return text
            if named and not named_hit:
                named_hit = named
            if not fallback and ntype in _PROMPT_TYPES:
                fallback = text
            if _looks_like_prompt(text) and len(text) > len(longest):
                longest = text
        return named_hit or fallback or longest

    # API 格式：{node_id: {class_type, inputs, _meta:{title}}}
    for node in data.values():
        if not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        named = _prompt_value(inputs)
        text = named or _first_text(inputs)
        if not text:
            continue
        meta = node.get("_meta")
        title = str((meta or {}).get("title") or "").strip().lower() if isinstance(meta, dict) else ""
        if any(key in title for key in _PROMPT_TITLES):
            return text
        if named and not named_hit:
            named_hit = named
        if not fallback and node.get("class_type") in _PROMPT_TYPES:
            fallback = text
        if _looks_like_prompt(text) and len(text) > len(longest):
            longest = text
    return named_hit or fallback or longest


def _read_workflow(name):
    """读取工作流 JSON，不存在或解析失败返回 None"""
    path = _workflow_path(name)
    if not name or not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        return None


# ---------------------------------------------------------------- 字段配置
# 字段配置独立成 <工作流名>.fields.json：工作流 JSON 本身要整份提交给 /prompt，
# 混入额外顶层键会被 ComfyUI 拒绝。

_FIELD_TYPES = {
    "text",
    "textarea",
    "number",
    "slider",
    "select",
    "switch",
    "image",
    "image_list",
    "audio",
    "video",
    "random",
    "lora",
    "bbox",
}
_FIELD_NUM_KEYS = ("min", "max", "step")


def _fields_path(name):
    return os.path.join(_workflow_dir(), f"{name}.fields.json")


def _load_fields(name):
    path = _fields_path(name)
    if not os.path.isfile(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as handle:
            raw = json.load(handle)
    except Exception:
        return []
    fields = raw.get("fields") if isinstance(raw, dict) else None
    return [item for item in fields if isinstance(item, dict)] if isinstance(fields, list) else []


def _clean_fields(raw, workflow):
    """只保留工作流里真实存在、且是字面量（不是连线）的输入"""
    cleaned = []
    seen = set()
    # 主提示词只能有一个：按配置顺序认第一个带标记的文本字段，后面重复的忽略
    primary_taken = False
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        node_id = str(item.get("nodeId") or "")
        key = str(item.get("key") or "")
        node = workflow.get(node_id) if isinstance(workflow, dict) else None
        if not isinstance(node, dict) or not key:
            continue
        # last_incoming 是边界框节点自己维护的内部状态，不参与字段配置
        if key == "last_incoming":
            continue
        field_type = str(item.get("type") or "text")
        if field_type not in _FIELD_TYPES:
            field_type = "text"
        value = (node.get("inputs") or {}).get(key)
        # 边界框的 editor_state 本身就是对象；其他字段仍然是字面量
        if field_type == "bbox":
            if not isinstance(value, dict):
                continue
        elif isinstance(value, (list, dict)):
            continue
        marker = (node_id, key)
        if marker in seen:
            continue
        seen.add(marker)

        title = (node.get("_meta") or {}).get("title")
        # 显式给空字符串表示「不显示标签」，不能退回节点标题。
        # 图像列表、提示词这类字段在画布上本来就有明确位置，再加个标签反而多余
        raw_label = item.get("label")
        label = (title or key) if raw_label is None else raw_label
        entry = {
            "nodeId": node_id,
            "key": key,
            "type": field_type,
            "label": str(label)[:40],
        }
        # 主提示词标记：只有文本类字段才有意义，画布上它会显示成顶部那个大输入框。
        # 不标的话画布退回「第一个文本字段」，多个文本字段时容易被拖拽顺序带跑
        if field_type in ("text", "textarea") and item.get("primary") and not primary_taken:
            entry["primary"] = True
            primary_taken = True
        if field_type == "select":
            options = item.get("options")
            # 选项就是提交给 ComfyUI 的字面量，不能截断或丢弃，
            # 否则下拉框里的值和实际模型文件名对不上
            entry["options"] = (
                [str(option) for option in options] if isinstance(options, list) else []
            )
        if field_type in ("number", "slider", "random"):
            for num_key in _FIELD_NUM_KEYS:
                num = item.get(num_key)
                if isinstance(num, (int, float)) and not isinstance(num, bool):
                    entry[num_key] = num
        # 单张媒体字段可以指定用节点上的第几个素材（0 起），不填则按节点编号顺序自动分配
        if field_type in ("image", "audio", "video"):
            media_index = item.get("mediaIndex")
            if (
                isinstance(media_index, int)
                and not isinstance(media_index, bool)
                and 0 <= media_index < 100
            ):
                entry["mediaIndex"] = media_index
        cleaned.append(entry)
    return cleaned


_BBOX_ASPECT_RATIOS = {
    "1:1 (Square)": (1, 1),
    "2:3 (Portrait Photo)": (2, 3),
    "3:2 (Photo)": (3, 2),
    "3:4 (Portrait Standard)": (3, 4),
    "4:3 (Standard)": (4, 3),
    "9:16 (Portrait Widescreen)": (9, 16),
    "16:9 (Widescreen)": (16, 9),
    "21:9 (Ultrawide)": (21, 9),
}


def _resolution_size(inputs):
    """复刻 ResolutionSelector：由比例、百万像素和对齐倍数算出宽高"""
    pair = _BBOX_ASPECT_RATIOS.get(str(inputs.get("aspect_ratio") or ""))
    if not pair:
        return None
    try:
        megapixels = float(inputs.get("megapixels", 1))
        multiple = int(inputs.get("multiple", 8))
    except (TypeError, ValueError):
        return None
    if megapixels <= 0 or multiple <= 0:
        return None
    total = megapixels * 1024 * 1024
    scale = math.sqrt(total / (pair[0] * pair[1]))
    return {
        "width": int(round(pair[0] * scale / multiple)) * multiple,
        "height": int(round(pair[1] * scale / multiple)) * multiple,
        "aspectRatio": str(inputs.get("aspect_ratio")),
        "megapixels": megapixels,
        "multiple": multiple,
    }


def _bbox_meta(workflow, node):
    """边界框的尺寸来源与背景图来源，供画布按同样规则渲染"""
    inputs = node.get("inputs") if isinstance(node, dict) else None
    if not isinstance(inputs, dict):
        return {}
    meta = {}

    background = inputs.get("background")
    if isinstance(background, list) and background:
        source = workflow.get(str(background[0]))
        if isinstance(source, dict) and str(source.get("class_type") or "") == "LoadImage":
            image_inputs = source.get("inputs")
            if isinstance(image_inputs, dict) and isinstance(image_inputs.get("image"), str):
                meta["background"] = {"nodeId": str(background[0]), "key": "image"}

    width = inputs.get("width")
    height = inputs.get("height")
    if (
        isinstance(width, (int, float))
        and not isinstance(width, bool)
        and isinstance(height, (int, float))
        and not isinstance(height, bool)
    ):
        meta["size"] = {"width": int(width), "height": int(height)}
        return meta

    if (
        isinstance(width, list)
        and isinstance(height, list)
        and width
        and height
        and str(width[0]) == str(height[0])
    ):
        source = workflow.get(str(width[0]))
        if isinstance(source, dict) and str(source.get("class_type") or "") == "ResolutionSelector":
            size = _resolution_size(source.get("inputs") or {})
            if size:
                size["nodeId"] = str(width[0])
                meta["size"] = size
    return meta


def _public_fields(name, workflow):
    """返回字段配置，并把默认值取成工作流里的当前值"""
    result = []
    for field in _clean_fields(_load_fields(name), workflow):
        value = (workflow[field["nodeId"]].get("inputs") or {}).get(field["key"])
        field["default"] = (
            value if isinstance(value, (str, int, float, bool, list, dict)) else ""
        )
        if field["type"] == "bbox":
            field.update(_bbox_meta(workflow, workflow[field["nodeId"]]))
        result.append(field)
    return result


# 实时预览节点：KJNodes 的 Model Preview Override 通过 WebSocket 事件
# kj_preview_override 推送采样中的画面，事件里只有工作流节点 id，
# 前端需要这份 id 映射才能把预览落到发起任务的那个画布节点上
_PREVIEW_NODE_TYPES = {"ModelPreviewOverrideKJ", "PreviewOverrideKJ", "PreviewOverride"}


def _preview_node_ids(workflow):
    """工作流里负责实时预览的节点 id（保持提交时的原始字符串形式）"""
    if not isinstance(workflow, dict):
        return []
    return [
        str(node_id)
        for node_id, node in workflow.items()
        if isinstance(node, dict) and node.get("class_type") in _PREVIEW_NODE_TYPES
    ]


def _save_fields(name, fields):
    if not fields:
        path = _fields_path(name)
        if os.path.isfile(path):
            os.remove(path)
        return
    os.makedirs(_workflow_dir(), exist_ok=True)
    with open(_fields_path(name), "w", encoding="utf-8") as handle:
        json.dump({"fields": fields}, handle, ensure_ascii=False, indent=2)


def _delete_fields(name):
    path = _fields_path(name)
    if os.path.isfile(path):
        os.remove(path)


# ---------------------------------------------------------------- 画布读写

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


# ---------------------------------------------------------------- 执行工作流

def _input_dir():
    try:
        import folder_paths

        return folder_paths.get_input_directory()
    except Exception:
        return os.path.join(_NODE_ROOT, "input")


def _output_dir():
    try:
        import folder_paths

        return folder_paths.get_output_directory()
    except Exception:
        return os.path.join(_NODE_ROOT, "output")


def _temp_dir():
    try:
        import folder_paths

        return folder_paths.get_temp_directory()
    except Exception:
        return os.path.join(_NODE_ROOT, "temp")


_MEDIA_EXTS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/bmp": "bmp",
    "image/tiff": "tiff",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
}


def _decode_data_url(data_url, fallback_name=""):
    """data:image/png;base64,... -> (bytes, 扩展名)"""
    if not isinstance(data_url, str) or "," not in data_url:
        raise ValueError("无效的文件数据")
    header, encoded = data_url.split(",", 1)
    mime = header[5:].split(";", 1)[0] if header.startswith("data:") else ""
    ext = _MEDIA_EXTS.get(mime.lower(), "")
    if not ext:
        tail = os.path.splitext(fallback_name)[1].lstrip(".")
        ext = tail.lower() if tail else "png"
    return base64.b64decode(encoded), ext


def _save_input_file(name, data_url):
    """把画布素材写进 ComfyUI 的 input 目录，返回可被 /view 引用的文件名"""
    input_dir = _input_dir()
    os.makedirs(input_dir, exist_ok=True)
    raw, ext = _decode_data_url(data_url, name)
    filename = f"infinite_canvas_{uuid.uuid4().hex}.{ext}"
    with open(os.path.join(input_dir, filename), "wb") as handle:
        handle.write(raw)
    return filename


def _input_file_exists(filename):
    """只允许引用 input 目录下的文件名，防止目录穿越"""
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return False
    return os.path.isfile(os.path.join(_input_dir(), filename))


def _save_input_images(data_urls):
    """批量保存数据 URL，返回文件名列表"""
    return [_save_input_file("", data_url) for data_url in data_urls]


def _dir_for_type(source_type):
    if source_type == "output":
        return _output_dir()
    if source_type == "temp":
        return _temp_dir()
    return _input_dir()


def _link_into_input(filename, subfolder="", source_type="output"):
    """把 output/temp 里的文件接到 input 目录下（不复制：优先硬链接，失败再复制）

    目标文件名按「来源路径 + 文件 mtime + 大小」做哈希：同一个文件名被重新生成
    （比如输出目录里删掉 ComfyUI_Qwen2.1_00757_.png 后又生成了同名新图）时，
    会得到新的链接文件，不会复用上一次的旧内容。
    """
    if not filename:
        return ""
    source = os.path.join(_dir_for_type(source_type), subfolder or "", filename)
    if not os.path.isfile(source):
        return ""
    try:
        stat = os.stat(source)
    except OSError:
        return ""

    digest = hashlib.sha1(
        f"{source_type}/{subfolder}/{filename}/{stat.st_mtime_ns}/{stat.st_size}".encode("utf-8")
    ).hexdigest()[:16]
    ext = os.path.splitext(filename)[1] or ".png"
    target_name = f"infinite_canvas_{digest}{ext}"
    target = os.path.join(_input_dir(), target_name)
    if os.path.isfile(target):
        return target_name

    try:
        os.makedirs(_input_dir(), exist_ok=True)
        try:
            os.link(source, target)
        except OSError:
            # 跨磁盘或不支持硬链接时退回复制
            shutil.copyfile(source, target)
    except Exception:
        return ""
    return target_name


def _input_ref_filename(ref):
    """把素材引用解析成 input 目录里的文件名；output/temp 的产物按需接入 input"""
    if isinstance(ref, dict):
        filename = str(ref.get("filename") or "")
        subfolder = str(ref.get("subfolder") or "")
        source_type = str(ref.get("type") or "input")
    else:
        # 旧画布/普通字符串："子目录/文件名" 时把子目录拆出来
        subfolder, _, filename = str(ref or "").rpartition("/")
        source_type = "input"
    filename = os.path.basename(filename)
    if not filename:
        return ""

    if source_type == "input":
        path = os.path.join(_input_dir(), subfolder, filename)
        if os.path.isfile(path):
            return f"{subfolder}/{filename}" if subfolder else filename
        # 旧画布只存了文件名：再去 output / temp 找一次
        for kind in ("output", "temp"):
            linked = _link_into_input(filename, subfolder, kind)
            if linked:
                return linked
        return ""

    return _link_into_input(filename, subfolder, source_type)



def _apply_images(workflow, images):
    """载图节点按出现顺序分配素材（素材不够时循环取）"""
    loaders = sorted(
        node_id
        for node_id, node in workflow.items()
        if isinstance(node, dict) and node.get("class_type") in ("LoadImage", "LoadImageMask")
    )
    for index, node_id in enumerate(loaders):
        if not images:
            break
        inputs = workflow[node_id].setdefault("inputs", {})
        inputs["image"] = images[index % len(images)]


def _apply_params(workflow, params):
    """按 {节点id: {输入名: 值}} 覆盖工作流里对应的字面量输入"""
    if not isinstance(params, dict):
        return
    for node_id, values in params.items():
        node = workflow.get(str(node_id))
        if not isinstance(node, dict) or not isinstance(values, dict):
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            continue
        for key, value in values.items():
            # 只覆盖已存在的字面量；不新增键，也不改动连线
            if key in inputs and not isinstance(inputs[key], list):
                inputs[key] = value


def _resolve_media_value(value, field_type):
    """图像/音频/视频字段的值来自 output 目录时，复制进 input 后再提交"""
    if field_type == "image_list":
        if isinstance(value, str):
            try:
                items = json.loads(value)
            except Exception:
                return value
            if not isinstance(items, list):
                return value
            resolved = [name for name in (_input_ref_filename(item) for item in items) if name]
            return json.dumps(resolved, ensure_ascii=False)
        if isinstance(value, list):
            return [name for name in (_input_ref_filename(item) for item in value) if name]
        return value

    if isinstance(value, str) and value:
        return _input_ref_filename(value) or value
    return value


def _apply_media_params(workflow, name):
    """按字段配置把媒体类参数转换成 input 目录里的文件名"""
    for field in _clean_fields(_load_fields(name), workflow):
        if field["type"] not in ("image", "image_list", "audio", "video"):
            continue
        node = workflow.get(field["nodeId"])
        inputs = node.get("inputs") if isinstance(node, dict) else None
        if not isinstance(inputs, dict) or field["key"] not in inputs:
            continue
        if isinstance(inputs[field["key"]], (list, dict)):
            continue
        inputs[field["key"]] = _resolve_media_value(inputs[field["key"]], field["type"])


def _prompt_error(body):
    """整理 ComfyUI /prompt 的校验错误"""
    error = body.get("error") if isinstance(body, dict) else None
    if isinstance(error, dict):
        message = str(error.get("message") or error.get("type") or "提交失败")
        details = error.get("details")
        return f"{message}: {details}" if details else message
    if isinstance(error, str):
        return error
    return "提交工作流失败"


async def _wait_outputs(session, origin, prompt_id, timeout=180):
    """轮询 /history：完成返回 outputs，失败返回 error，未完成返回 running"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        async with session.get(f"{origin}/history/{prompt_id}") as response:
            data = await response.json(content_type=None)
        entry = data.get(prompt_id) if isinstance(data, dict) else None
        if isinstance(entry, dict):
            status = entry.get("status") or {}
            if status.get("status_str") == "error":
                messages = status.get("messages") or []
                for item in messages:
                    if isinstance(item, list) and item and item[0] == "execution_error":
                        return {
                            "status": "error",
                            "error": str((item[1] or {}).get("exception_message") or "执行失败"),
                        }
                return {"status": "error", "error": "工作流执行失败"}
            if status.get("status_str") == "success" or status.get("completed") or entry.get("outputs"):
                return {"status": "done", "outputs": entry.get("outputs") or {}}
        await asyncio.sleep(0.4)
    return {"status": "running"}


def _queue_prompt_id(item):
    """ComfyUI /queue 的条目是数组，第 1 项是 prompt_id"""
    if isinstance(item, (list, tuple)) and len(item) > 1:
        return str(item[1])
    if isinstance(item, dict):
        return str(item.get("prompt_id") or "")
    return ""


async def _queue_state(session, origin, prompt_id):
    """在 ComfyUI 队列里定位任务：running / queued（带排队序号）"""
    async with session.get(f"{origin}/queue") as response:
        data = await response.json(content_type=None)
    if not isinstance(data, dict):
        return None
    for item in data.get("queue_running") or []:
        if _queue_prompt_id(item) == prompt_id:
            return {"status": "running"}
    for index, item in enumerate(data.get("queue_pending") or []):
        if _queue_prompt_id(item) == prompt_id:
            return {"status": "queued", "position": index + 1}
    return None


def _history_files(outputs):
    """把 /history 的 outputs 摊平成素材列表

    outputs 是按节点分组的：{ 节点id: { images: [{filename, subfolder, type}], ... } }，
    同一个文件被多个节点输出时只保留一条。
    """
    files = []
    seen = set()
    for value in (outputs or {}).values():
        if not isinstance(value, dict):
            continue
        for items in value.values():
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, dict) or not item.get("filename"):
                    continue
                ref = {
                    "filename": str(item["filename"]),
                    "subfolder": str(item.get("subfolder") or ""),
                    "type": str(item.get("type") or "output"),
                }
                token = (ref["type"], ref["subfolder"], ref["filename"])
                if token in seen:
                    continue
                seen.add(token)
                # 带上 mtime 给前端做缓存版本：同名文件重新生成后能换掉旧缩略图 / 旧视频
                try:
                    path = _asset_path(ref["type"], ref["subfolder"], ref["filename"])
                    if path:
                        ref["updated"] = int(os.stat(path).st_mtime)
                except OSError:
                    pass
                files.append(ref)
    return files


def _history_times(status):
    """从 status.messages 里取开始/结束时间（毫秒时间戳），拿不到就返回 None"""
    started = None
    finished = None
    for item in (status or {}).get("messages") or []:
        if not isinstance(item, list) or len(item) < 2 or not isinstance(item[1], dict):
            continue
        stamp = item[1].get("timestamp")
        if not isinstance(stamp, (int, float)):
            continue
        if item[0] == "execution_start" and started is None:
            started = stamp
        elif item[0] in ("execution_success", "execution_error", "execution_interrupted"):
            finished = stamp
    return started, finished


def _history_item(prompt_id, entry):
    """把 /history 的一条记录整理成任务队列面板需要的样子"""
    status = entry.get("status") or {}
    started, finished = _history_times(status)
    state = status.get("status_str") or ("success" if status.get("completed") else "unknown")
    error = ""
    interrupted = False
    for item in status.get("messages") or []:
        if not isinstance(item, list) or not item:
            continue
        if item[0] == "execution_interrupted":
            interrupted = True
        elif item[0] == "execution_error" and not error:
            detail = item[1] if len(item) > 1 and isinstance(item[1], dict) else {}
            error = str(detail.get("exception_message") or "执行失败")
    # 手动停止的任务 status_str 也是 error，单独标出来，面板上别显示成执行失败
    if interrupted:
        state = "interrupted"
    duration = None
    if started and finished and finished >= started:
        duration = round((finished - started) / 1000, 2)
    return {
        "promptId": prompt_id,
        "status": state,
        "startedAt": started,
        "finishedAt": finished or started,
        "duration": duration,
        "error": error,
        "files": _history_files(entry.get("outputs")),
    }


_VIDEO_EXTS = (".mp4", ".webm", ".mov", ".mkv", ".avi")
_AUDIO_EXTS = (".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac")


def _output_kind(filename):
    lowered = filename.lower()
    if lowered.endswith(_VIDEO_EXTS):
        return "video"
    if lowered.endswith(_AUDIO_EXTS):
        return "audio"
    return "image"


def _collect_outputs(outputs):
    """把执行产物整理成素材描述（文件留在 ComfyUI 的 output 目录，
    真正被当作输入提交时再接入 input 目录）"""
    result = []
    seen = set()
    for _node_id, node_output in (outputs or {}).items():
        if not isinstance(node_output, dict):
            continue
        for key in ("images", "gifs", "videos", "audio"):
            for item in node_output.get(key) or []:
                if not isinstance(item, dict) or not item.get("filename"):
                    continue
                # 加载类节点（如 VHS_LoadVideo）会把已上传的输入文件也列进 outputs，
                # 那不是本次产物，直接跳过，避免运行后多出一份参考素材
                if item.get("type") == "input":
                    continue
                filename = item["filename"]
                # 同一个文件可能被多个节点/多个 key 同时报告，只保留一条
                dedupe_key = (item.get("type", "output"), item.get("subfolder", ""), filename)
                if dedupe_key in seen:
                    continue
                seen.add(dedupe_key)
                result.append(
                    {
                        "name": filename,
                        "filename": filename,
                        "subfolder": item.get("subfolder", ""),
                        "type": item.get("type", "output"),
                        "kind": _output_kind(filename),
                    }
                )
    return result


def _collect_texts(outputs):
    """收集文本类产物（SaveText 等节点）：返回按节点顺序去重后的文本列表

    ComfyUI 里文本产物可能挂在 outputs[节点] 的 text / ui.text 上，
    值可能是字符串，也可能是字符串数组，这里都摊平。
    """
    texts = []
    seen = set()

    def push(value):
        if isinstance(value, str):
            items = [value]
        elif isinstance(value, list):
            items = value
        else:
            return
        for item in items:
            if not isinstance(item, str) or not item.strip() or item in seen:
                continue
            seen.add(item)
            texts.append(item)

    for node_output in (outputs or {}).values():
        if not isinstance(node_output, dict):
            continue
        for key in ("text", "texts", "string", "strings"):
            push(node_output.get(key))
        ui = node_output.get("ui")
        if isinstance(ui, dict):
            for key in ("text", "texts", "string"):
                push(ui.get(key))
    return texts


# ---------------------------------------------------------------- 时间线导出
# 用 PyAV（ComfyUI 自带的 ffmpeg 库）把 2 条视频轨 + 2 条音频轨合成一个 MP4。
# 画面与前端预览保持一致：每个时间点只画最上层命中的视频 / 图片片段（等比缩放 + 黑边），
# 音轨把各片段混在一起。导出放在后台线程里跑，前端轮询进度。

_TIMELINE_JOBS = {}
_TIMELINE_JOBS_LOCK = threading.Lock()
_TIMELINE_JOB_KEEP = 20
# 导出上限 10 分钟：音频混音要整段放内存，再长容易把进程内存撑爆
_TIMELINE_MAX_SECONDS = 600
_TIMELINE_AUDIO_RATE = 48000
_TIMELINE_AUDIO_LAYOUT = "stereo"


class _TimelineExportCancelled(Exception):
    """用户在导出过程中点了取消"""


def _resolve_media_ref(ref):
    """按 {filename, subfolder, type} 定位素材文件，限制在 input/output/temp 目录内"""
    if not isinstance(ref, dict):
        return None
    filename = str(ref.get("filename") or "")
    subfolder = str(ref.get("subfolder") or "")
    if not filename or ".." in filename or "/" in filename or "\\" in filename:
        return None
    if ".." in subfolder or subfolder.startswith(("/", "\\")):
        return None
    root = _dir_for_type(str(ref.get("type") or "input"))
    real_root = os.path.realpath(root)
    path = os.path.realpath(os.path.join(root, subfolder, filename))
    if not path.startswith(real_root + os.sep):
        return None
    return path if os.path.isfile(path) else None


def _timeline_even(value, low, high):
    try:
        num = int(round(float(value)))
    except (TypeError, ValueError):
        num = low
    num = min(high, max(low, num))
    return num - (num % 2)


def _clean_timeline_spec(payload):
    """校验前端传来的时间线数据，把素材引用解析成磁盘路径；返回 (spec, error)"""
    if not isinstance(payload, dict):
        return None, "请求体格式不正确"

    width = _timeline_even(payload.get("width", 1280), 16, 3840)
    height = _timeline_even(payload.get("height", 720), 16, 3840)
    try:
        fps = float(payload.get("fps") or 30)
    except (TypeError, ValueError):
        fps = 30.0
    fps = min(60.0, max(1.0, fps))

    tracks_in = payload.get("tracks")
    if not isinstance(tracks_in, list) or not tracks_in:
        return None, "时间线没有轨道"

    tracks = []
    duration = 0.0
    for track_in in tracks_in:
        if not isinstance(track_in, dict):
            continue
        kind = "audio" if track_in.get("kind") == "audio" else "video"
        clips = []
        for clip_in in track_in.get("clips") or []:
            if not isinstance(clip_in, dict):
                continue
            try:
                start = max(0.0, float(clip_in.get("start") or 0))
                source_in = max(0.0, float(clip_in.get("in") or 0))
                source_out = float(clip_in.get("out") or 0)
            except (TypeError, ValueError):
                continue
            if source_out <= source_in:
                continue
            path = _resolve_media_ref(clip_in.get("ref"))
            if not path:
                name = str(clip_in.get("name") or "未知素材")
                return None, f"素材文件不存在：{name}"
            clip_kind = str(clip_in.get("kind") or "")
            if kind == "audio":
                clip_kind = "audio"
            elif clip_kind not in ("video", "image"):
                clip_kind = "video"
            clips.append(
                {
                    "id": str(clip_in.get("id") or f"{path}@{source_in}"),
                    "kind": clip_kind,
                    "path": path,
                    "start": start,
                    "in": source_in,
                    "out": source_out,
                }
            )
            duration = max(duration, start + (source_out - source_in))
        tracks.append({"kind": kind, "clips": clips})

    if duration <= 0:
        return None, "时间线是空的"
    if duration > _TIMELINE_MAX_SECONDS:
        return None, f"时间线太长（上限 {_TIMELINE_MAX_SECONDS // 60} 分钟）"

    return {
        "width": width,
        "height": height,
        "fps": fps,
        "duration": duration,
        "tracks": tracks,
    }, None


def _timeline_frame_seconds(frame):
    if frame.time is not None:
        return float(frame.time)
    if frame.pts is not None and frame.time_base is not None:
        return float(frame.pts * frame.time_base)
    return None


class _TimelineFrameReader:
    """按时间顺序取帧：目标时间之前最近的一帧

    同一时刻只画最上层的一个片段，所以整个导出过程只保留一个解码器；
    换片段时按新的入点重新打开，避免长视频从 0 秒白解码一遍。
    """

    def __init__(self, av, path, start=0.0):
        self.av = av
        self.path = path
        self._open(start)

    def _open(self, start):
        self.container = self.av.open(self.path)
        streams = [s for s in self.container.streams if s.type == "video"]
        if not streams:
            raise RuntimeError("文件里没有视频轨")
        self.stream = streams[0]
        try:
            self.stream.thread_type = "AUTO"
        except Exception:
            pass
        if start > 0.5:
            try:
                self.container.seek(int((start - 0.5) * self.av.time_base))
            except Exception:
                pass
        self._iter = self.container.decode(self.stream)
        self._peek = None
        self._peek_time = 0.0
        self._last = None
        self._last_time = -1e18

    def frame_at(self, t):
        # 暂存的那一帧还没到目标时间：直接返回当前帧。
        # 不能继续往后解码——24fps 素材放在 30fps 时间线上时，目标时间会频繁
        # 落在两帧之间，继续解码会把暂存的帧丢掉，越落越远，最后画面定格。
        if self._peek is not None:
            if self._peek_time > t + 1e-6:
                return self._last
            self._last, self._last_time = self._peek, self._peek_time
            self._peek = None
        while self._last_time < t:
            try:
                frame = next(self._iter)
            except StopIteration:
                break
            seconds = _timeline_frame_seconds(frame)
            if seconds is None:
                seconds = self._last_time + 1 / 30
            if seconds <= t + 1e-6:
                self._last, self._last_time = frame, seconds
            else:
                self._peek, self._peek_time = frame, seconds
                break
        return self._last

    def close(self):
        try:
            self.container.close()
        except Exception:
            pass


def _fit_contain_image(image, width, height):
    """等比缩放到画布内，居中，空出来的地方填黑（与预览一致）"""
    from PIL import Image

    image = image.convert("RGB")
    scale = min(width / max(1, image.width), height / max(1, image.height))
    w = max(1, round(image.width * scale))
    h = max(1, round(image.height * scale))
    if (w, h) != image.size:
        image = image.resize((w, h), Image.BILINEAR)
    canvas = Image.new("RGB", (width, height), (0, 0, 0))
    canvas.paste(image, ((width - w) // 2, (height - h) // 2))
    return canvas


def _decode_timeline_audio(av, numpy, path, limit):
    """把音轨整段解码成 48k 立体声 float32（2, n），最多解码到 limit 秒"""
    try:
        container = av.open(path)
    except Exception:
        return None
    try:
        streams = [s for s in container.streams if s.type == "audio"]
        if not streams:
            return None
        stream = streams[0]
        resampler = av.AudioResampler(
            format="fltp", layout=_TIMELINE_AUDIO_LAYOUT, rate=_TIMELINE_AUDIO_RATE
        )
        chunks = []
        total = 0
        stop_at = int(limit * _TIMELINE_AUDIO_RATE) + _TIMELINE_AUDIO_RATE
        for frame in container.decode(stream):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray()
                if arr.ndim == 1:
                    arr = numpy.stack([arr, arr])
                chunks.append(arr.astype(numpy.float32, copy=False))
                total += arr.shape[1]
            if total >= stop_at:
                break
        for out_frame in resampler.resample(None) or []:
            chunks.append(out_frame.to_ndarray().astype(numpy.float32, copy=False))
        if not chunks:
            return None
        return numpy.concatenate(chunks, axis=1)
    except Exception:
        return None
    finally:
        try:
            container.close()
        except Exception:
            pass


def _export_timeline_media(spec, out_path, progress=None, cancelled=None):
    """把时间线渲染成 MP4，progress(fraction, stage) 用于上报进度"""
    import av
    import numpy
    from PIL import Image

    width = spec["width"]
    height = spec["height"]
    fps = float(spec["fps"])
    tracks = spec["tracks"]
    video_tracks = [t for t in tracks if t["kind"] == "video"]
    audio_tracks = [t for t in tracks if t["kind"] == "audio"]
    duration = float(spec["duration"])
    total_frames = max(1, int(math.ceil(duration * fps - 1e-6)))

    def report(value, stage):
        if progress:
            progress(max(0.0, min(1.0, value)), stage)

    def check_cancel():
        if cancelled and cancelled():
            raise _TimelineExportCancelled()

    def clip_len(clip):
        return max(0.0, clip["out"] - clip["in"])

    report(0.02, "准备素材")

    # ---- 音轨混音：所有音频轨叠加，越界削顶
    mix = None
    try:
        total_samples = int(round(duration * _TIMELINE_AUDIO_RATE))
        if total_samples > 0:
            mix = numpy.zeros((2, total_samples), dtype=numpy.float32)
            audio_cache = {}
            for track in audio_tracks:
                for clip in track["clips"]:
                    path = clip["path"]
                    need = clip["out"]
                    cached = audio_cache.get(path)
                    if cached is None or cached[0] < need:
                        data = _decode_timeline_audio(av, numpy, path, need)
                        audio_cache[path] = (need, data)
                    data = audio_cache[path][1]
                    if data is None or not data.shape[1]:
                        continue
                    begin = max(0, int(round(clip["in"] * _TIMELINE_AUDIO_RATE)))
                    end = min(data.shape[1], int(round(clip["out"] * _TIMELINE_AUDIO_RATE)))
                    if end <= begin:
                        continue
                    dest = int(round(clip["start"] * _TIMELINE_AUDIO_RATE))
                    take = min(end - begin, mix.shape[1] - dest)
                    if take > 0:
                        mix[:, dest : dest + take] += data[:, begin : begin + take]
            numpy.clip(mix, -1.0, 1.0, out=mix)
    except _TimelineExportCancelled:
        raise
    except Exception:
        mix = None

    report(0.08, "合成画面")

    # ---- 选编码器：优先 libx264，macOS 上退到 VideoToolbox，再不行用 mpeg4
    codec = None
    for name in ("libx264", "h264_videotoolbox", "mpeg4"):
        try:
            av.codec.Codec(name, "w")
            codec = name
            break
        except Exception:
            continue
    if not codec:
        raise RuntimeError("当前 PyAV 没有可用的视频编码器")

    from fractions import Fraction

    reader = None
    output = av.open(out_path, "w", format="mp4")
    try:
        rate = Fraction(fps).limit_denominator(1001)
        vstream = output.add_stream(codec, rate=rate)
        vstream.width = width
        vstream.height = height
        vstream.pix_fmt = "yuv420p"
        if codec == "libx264":
            vstream.options = {"crf": "20", "preset": "veryfast"}
        else:
            vstream.bit_rate = max(2_000_000, width * height * 3)

        astream = None
        if mix is not None:
            try:
                astream = output.add_stream("aac", rate=_TIMELINE_AUDIO_RATE)
                astream.layout = _TIMELINE_AUDIO_LAYOUT
            except Exception:
                astream = None

        image_cache = {}
        reader_key = None

        def clip_at(t):
            for track in video_tracks:
                for clip in track["clips"]:
                    if clip["start"] <= t < clip["start"] + clip_len(clip):
                        return clip
            return None

        def frame_image(clip, t):
            nonlocal reader, reader_key
            path = clip["path"]
            if clip["kind"] == "image":
                scaled = image_cache.get(path)
                if scaled is None:
                    with Image.open(path) as raw:
                        scaled = _fit_contain_image(raw, width, height)
                    image_cache[path] = scaled
                return scaled
            key = clip["id"]
            if reader is None or reader_key != key:
                if reader is not None:
                    reader.close()
                    reader = None
                    reader_key = None
                reader = _TimelineFrameReader(av, path, clip["in"])
                reader_key = key
            source_time = clip["in"] + (t - clip["start"])
            frame = reader.frame_at(max(0.0, source_time))
            if frame is None:
                return None
            return _fit_contain_image(frame.to_image(), width, height)

        for index in range(total_frames):
            check_cancel()
            t = index / fps
            clip = clip_at(t)
            image = frame_image(clip, t) if clip is not None else None
            if image is None:
                image = Image.new("RGB", (width, height), (0, 0, 0))
            frame = av.VideoFrame.from_image(image)
            frame.pts = index
            for packet in vstream.encode(frame):
                output.mux(packet)
            if index % 5 == 0:
                report(0.08 + 0.86 * (index + 1) / total_frames, "合成画面")

        for packet in vstream.encode(None):
            output.mux(packet)

        if astream is not None:
            report(0.96, "混合音频")
            chunk = int(getattr(astream.codec_context, "frame_size", 0) or 1024)
            total = mix.shape[1]
            cursor = 0
            while cursor < total:
                check_cancel()
                block = mix[:, cursor : min(total, cursor + chunk)]
                if block.shape[1] < chunk:
                    block = numpy.pad(block, ((0, 0), (0, chunk - block.shape[1])))
                aframe = av.AudioFrame.from_ndarray(
                    numpy.ascontiguousarray(block),
                    format="fltp",
                    layout=_TIMELINE_AUDIO_LAYOUT,
                )
                aframe.sample_rate = _TIMELINE_AUDIO_RATE
                aframe.pts = cursor
                for packet in astream.encode(aframe):
                    output.mux(packet)
                cursor += chunk
            for packet in astream.encode(None):
                output.mux(packet)

        report(1.0, "完成")
        return {
            "duration": duration,
            "frames": total_frames,
            "width": width,
            "height": height,
            "has_audio": astream is not None,
        }
    finally:
        if reader is not None:
            reader.close()
        try:
            output.close()
        except Exception:
            pass


def _timeline_job_update(job_id, **fields):
    with _TIMELINE_JOBS_LOCK:
        job = _TIMELINE_JOBS.get(job_id)
        if job is not None:
            job.update(fields)


def _prune_timeline_jobs():
    """只保留最近若干个已结束的任务，避免进程里越堆越多"""
    with _TIMELINE_JOBS_LOCK:
        finished = [
            (job_id, job)
            for job_id, job in _TIMELINE_JOBS.items()
            if job.get("status") != "running"
        ]
        if len(finished) <= _TIMELINE_JOB_KEEP:
            return
        finished.sort(key=lambda entry: entry[1].get("created", 0))
        for job_id, _ in finished[: len(finished) - _TIMELINE_JOB_KEEP]:
            _TIMELINE_JOBS.pop(job_id, None)


def _run_timeline_export_job(job_id, spec):
    """后台线程：渲染文件，完成后把产物信息写回任务状态"""
    out_dir = _output_dir()
    name = f"infinite_canvas_timeline_{time.strftime('%Y%m%d_%H%M%S')}_{job_id[:4]}.mp4"
    final_path = os.path.join(out_dir, name)
    tmp_path = os.path.join(out_dir, f".{name}.part")
    try:
        os.makedirs(out_dir, exist_ok=True)
        info = _export_timeline_media(
            spec,
            tmp_path,
            progress=lambda value, stage: _timeline_job_update(
                job_id, progress=round(value, 3), stage=stage
            ),
            cancelled=lambda: bool(_TIMELINE_JOBS.get(job_id, {}).get("cancel")),
        )
        os.replace(tmp_path, final_path)
        _timeline_job_update(
            job_id,
            status="done",
            progress=1.0,
            stage="完成",
            result={
                "filename": name,
                "subfolder": "",
                "type": "output",
                "name": name,
                "duration": round(info["duration"], 2),
                "width": info["width"],
                "height": info["height"],
                "has_audio": info["has_audio"],
            },
        )
    except _TimelineExportCancelled:
        _timeline_job_update(job_id, status="cancelled", stage="已取消", progress=0.0)
    except Exception as exc:
        _timeline_job_update(job_id, status="error", error=str(exc)[:300], stage="失败")
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        _prune_timeline_jobs()


# ---------------------------------------------------------------- 路由注册

def register_routes(app):
    """把静态资源与 API 挂到 aiohttp app 上（拆出来便于本地测试）"""
    import aiohttp
    from aiohttp import web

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

    # ------------------------------------------------------------ 资产收藏（property）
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

    async def list_node_inputs(request):
        """节点定义里的下拉选项：用于工作流配置时自动填充 select 字段"""
        class_type = str(request.query.get("class_type", "") or "").strip()
        if not class_type:
            return web.json_response({"options": {}, "error": "缺少 class_type"}, status=400)
        origin = _comfy_base(request)
        cache_key = f"{origin}|{class_type}"
        if cache_key in _NODE_INPUTS_CACHE:
            return web.json_response({"options": _NODE_INPUTS_CACHE[cache_key]})
        try:
            async with aiohttp.ClientSession() as session:
                async with session.get(f"{origin}/object_info/{quote(class_type)}") as response:
                    if response.status != 200:
                        return web.json_response({"options": {}, "error": "节点类型不存在"})
                    body = await response.json(content_type=None)
        except aiohttp.ClientError as exc:
            return web.json_response(
                {"options": {}, "error": f"连接 ComfyUI 失败: {exc}"}, status=502
            )

        info = (body or {}).get(class_type)
        # 少数节点包的返回键和请求类名不完全一致，只有一个节点时兜底取它
        if not isinstance(info, dict):
            values = [value for value in (body or {}).values() if isinstance(value, dict)]
            info = values[0] if len(values) == 1 else {}
        groups = info.get("input") or {}
        options = {}
        for group in ("required", "optional"):
            for key, spec in (groups.get(group) or {}).items():
                if not isinstance(spec, list) or not spec:
                    continue
                first = spec[0]
                # 选项既可能是列表，也可能是「显示名 -> 参数」的字典；
                # 新版输入定义还会写成 ["COMBO", {"options": [...]}]
                if isinstance(first, list):
                    options[key] = [str(item) for item in first]
                elif isinstance(first, dict):
                    options[key] = [str(item) for item in first.keys()]
                elif isinstance(first, str):
                    meta = spec[1] if len(spec) > 1 and isinstance(spec[1], dict) else {}
                    values = meta.get("options")
                    if isinstance(values, list):
                        options[key] = [str(item) for item in values]
                    elif isinstance(values, dict):
                        options[key] = [str(item) for item in values.keys()]
        if options:
            _NODE_INPUTS_CACHE[cache_key] = options
        return web.json_response({"options": options})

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
                state = await _queue_state(session, origin, prompt_id)
                if state and state.get("status") == "queued":
                    async with session.post(
                        f"{origin}/queue", json={"delete": [prompt_id]}
                    ) as response:
                        await response.read()
                    return web.json_response({"action": "dequeued"})
                if state and state.get("status") == "running":
                    # /interrupt 作用于当前正在执行的任务，上面已确认就是它
                    async with session.post(f"{origin}/interrupt") as response:
                        await response.read()
                    return web.json_response({"action": "interrupted"})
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

    async def timeline_export_start(request):
        """启动时间线导出任务，立即返回 jobId；前端轮询进度"""
        try:
            payload = await request.json()
        except Exception:
            return web.json_response({"error": "请求体不是合法 JSON"}, status=400)

        spec, error = _clean_timeline_spec(payload)
        if error:
            return web.json_response({"error": error}, status=400)

        job_id = uuid.uuid4().hex[:12]
        with _TIMELINE_JOBS_LOCK:
            _TIMELINE_JOBS[job_id] = {
                "id": job_id,
                "status": "running",
                "progress": 0.0,
                "stage": "排队中",
                "error": "",
                "result": None,
                "cancel": False,
                "created": time.time(),
            }
        threading.Thread(
            target=_run_timeline_export_job,
            args=(job_id, spec),
            name=f"timeline-export-{job_id}",
            daemon=True,
        ).start()
        return web.json_response({"jobId": job_id, "duration": round(spec["duration"], 2)})

    async def timeline_export_status(request):
        job_id = request.match_info.get("job_id", "")
        with _TIMELINE_JOBS_LOCK:
            job = dict(_TIMELINE_JOBS.get(job_id) or {})
        if not job:
            return web.json_response({"error": "导出任务不存在"}, status=404)
        return web.json_response(
            {
                "status": job.get("status"),
                "progress": job.get("progress", 0.0),
                "stage": job.get("stage", ""),
                "error": job.get("error", ""),
                "result": job.get("result"),
            }
        )

    async def timeline_export_cancel(request):
        job_id = request.match_info.get("job_id", "")
        with _TIMELINE_JOBS_LOCK:
            job = _TIMELINE_JOBS.get(job_id)
            if job is None:
                return web.json_response({"error": "导出任务不存在"}, status=404)
            job["cancel"] = True
        return web.json_response({"ok": True})

    if os.path.isdir(_FRONTEND_DIST):
        app.add_routes([web.static("/infinite_canvas/app", _FRONTEND_DIST)])

    app.add_routes(
        [
            web.get(f"{API_PREFIX}/settings", get_settings),
            web.post(f"{API_PREFIX}/settings", save_settings),
            web.get(f"{API_PREFIX}/fab-position", get_fab_position),
            web.post(f"{API_PREFIX}/fab-position", save_fab_position),
            web.get(f"{API_PREFIX}/keymap", get_keymap),
            web.post(f"{API_PREFIX}/keymap", save_keymap),
            web.get(f"{API_PREFIX}/workflows", list_workflows),
            web.post(f"{API_PREFIX}/workflows", save_workflow),
            web.put(f"{API_PREFIX}/workflows/order", reorder_workflows),
            web.get(f"{API_PREFIX}/library/assets", list_assets),
            web.get(f"{API_PREFIX}/library/thumb", asset_thumb),
            web.get(f"{API_PREFIX}/library/meta", asset_meta),
            web.post(f"{API_PREFIX}/library/delete", delete_assets),
            web.get(f"{API_PREFIX}/library/property/tree", property_tree),
            web.get(f"{API_PREFIX}/library/property/assets", property_assets),
            web.get(f"{API_PREFIX}/library/property/thumb", property_thumb),
            web.get(f"{API_PREFIX}/library/property/file", property_file),
            web.post(f"{API_PREFIX}/library/property/add", property_add),
            web.post(f"{API_PREFIX}/library/property/upload", property_upload),
            web.post(f"{API_PREFIX}/library/property/folder", property_folder),
            web.post(f"{API_PREFIX}/library/property/rename", property_rename),
            web.post(f"{API_PREFIX}/library/property/remove", property_remove),
            web.post(f"{API_PREFIX}/library/property/use", property_use),
            web.get(f"{API_PREFIX}/library/prompts", list_prompts),
            web.post(f"{API_PREFIX}/library/prompts", add_prompt),
            web.post(f"{API_PREFIX}/library/prompts/order", reorder_prompts),
            web.patch(f"{API_PREFIX}/library/prompts/{{entry_id}}", rename_prompt),
            web.delete(f"{API_PREFIX}/library/prompts/{{entry_id}}", delete_prompt),
            web.get(f"{API_PREFIX}/workflows/{{name}}", get_workflow),
            web.delete(f"{API_PREFIX}/workflows/{{name}}", delete_workflow),
            web.get(f"{API_PREFIX}/workflows/{{name}}/fields", get_fields),
            web.put(f"{API_PREFIX}/workflows/{{name}}/fields", save_fields),
            web.post(f"{API_PREFIX}/media", upload_media),
            web.delete(f"{API_PREFIX}/media/{{filename}}", delete_media),
            web.get(f"{API_PREFIX}/loras", list_loras),
            web.get(f"{API_PREFIX}/node-inputs", list_node_inputs),
            web.post(f"{API_PREFIX}/package", package_media),
            web.get(f"{API_PREFIX}/canvases", list_canvases),
            web.post(f"{API_PREFIX}/canvases", create_canvas),
            web.post(f"{API_PREFIX}/canvases/delete", delete_canvases),
            web.get(f"{API_PREFIX}/canvases/{{canvas_id}}", get_canvas),
            web.put(f"{API_PREFIX}/canvases/{{canvas_id}}", save_canvas),
            web.post(f"{API_PREFIX}/execute", execute_workflow),
            web.get(f"{API_PREFIX}/prompts/{{prompt_id}}", prompt_result),
            web.post(f"{API_PREFIX}/queue/abort", abort_prompt),
            web.get(f"{API_PREFIX}/queue/history", queue_history),
            web.post(f"{API_PREFIX}/free", free_memory),
            web.post(f"{API_PREFIX}/timeline/export", timeline_export_start),
            web.get(f"{API_PREFIX}/timeline/export/{{job_id}}", timeline_export_status),
            web.post(
                f"{API_PREFIX}/timeline/export/{{job_id}}/cancel", timeline_export_cancel
            ),
        ]
    )


def _register_routes():
    try:
        from aiohttp import web
        from server import PromptServer
    except Exception as exc:
        print(f"[Infinite-Canvas] 无法导入 aiohttp/server: {exc}")
        return

    app = getattr(PromptServer.instance, "app", None)
    if app is None:
        print("[Infinite-Canvas] PromptServer.app 不可用")
        return

    # Vue 构建产物：web/ 只放扩展入口脚本，页面本体在这里托管
    if os.path.isdir(_FRONTEND_DIST):
        print(f"[Infinite-Canvas] 前端: /infinite_canvas/app -> {_FRONTEND_DIST}")
    else:
        print(
            f"[Infinite-Canvas] 缺少 {_FRONTEND_DIST}，"
            "请先在 frontend/ 执行 npm install && npm run build"
        )

    register_routes(app)
    print(f"[Infinite-Canvas] 工作流目录: {_workflow_dir()}")
    print(f"[Infinite-Canvas] 画布目录: {_canvas_dir()}")


_register_routes()

print("[Infinite-Canvas] 已加载")
