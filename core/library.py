"""资产库与提示词库：素材分类、缩略图生成与缓存、提示词库读写、从工作流里反推提示词。"""

import asyncio
import hashlib
import json
import os
import re
import tempfile
import time
import uuid
from .paths import _data_dir, _input_dir, _output_dir, _prompts_path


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

_VIDEO_EXTS = (".mp4", ".webm", ".mov", ".mkv", ".avi")

_AUDIO_EXTS = (".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac")
