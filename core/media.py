"""素材落盘与引用：上传写进 ComfyUI 的 input/，把产出接进 input，把参数注入工作流。"""

import base64
import hashlib
import json
import os
import shutil
import uuid
from .paths import _dir_for_type, _input_dir
from .workflows import _clean_fields, _load_fields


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


def _find_subfolder(root, filename, max_depth=3):
    """在 root 下按文件名找它所在的子目录：返回 ""（根目录）/ 相对子目录 / None（没找到）

    ComfyUI 的产物经常落在 output/video/、output/audio/ 这类子目录里，
    模型手里往往只有文件名，不能指望它自己猜出子目录。
    只往下走 max_depth 层，也不进隐藏目录（缩略图缓存之类）。
    """
    if not root or not os.path.isdir(root):
        return None
    target = filename.lower()
    base_depth = os.path.abspath(root).rstrip(os.sep).count(os.sep)
    for dirpath, dirnames, filenames in os.walk(root):
        depth = os.path.abspath(dirpath).rstrip(os.sep).count(os.sep) - base_depth
        # 排序保证同名文件散在多个子目录时，每次挑到的是同一个（不是随机撞）
        dirnames[:] = [] if depth >= max_depth else sorted(n for n in dirnames if not n.startswith("."))
        if any(name.lower() == target for name in filenames):
            relative = os.path.relpath(dirpath, root)
            return "" if relative == "." else relative.replace(os.sep, "/")
    return None


def _input_ref_filename(ref):
    """把素材引用解析成 input 目录里的文件名；output/temp 的产物按需接入 input"""
    if isinstance(ref, dict):
        filename = str(ref.get("filename") or "")
        subfolder = str(ref.get("subfolder") or "")
        source_type = str(ref.get("type") or "input")
    else:
        # 旧画布 / 模型给过来的普通字符串："output/文件名" 里的第一段是目录类型，
        # 其余情况按「子目录/文件名」拆（以前 output/ 会被当成子目录，永远找不到）
        text = str(ref or "").strip()
        head, _, tail = text.partition("/")
        if head in ("input", "output", "temp"):
            source_type = head
            subfolder, _, filename = tail.rpartition("/")
        else:
            source_type = "input"
            subfolder, _, filename = text.rpartition("/")
    filename = os.path.basename(filename)
    if not filename:
        return ""

    # 1. 先按原样找：给了子目录 / 目录类型时就按它来，避免同名文件被搜到别的目录去
    if source_type == "input":
        path = os.path.join(_input_dir(), subfolder, filename)
        if os.path.isfile(path):
            return f"{subfolder}/{filename}" if subfolder else filename
    else:
        linked = _link_into_input(filename, subfolder, source_type)
        if linked:
            return linked

    # 2. 只给文件名（或子目录给错）时按文件名递归找一遍：
    #    否则 output/video/xxx.mp4 这种产物会被当成 input 根目录下的裸文件名交给
    #    LoadVideo 之类的节点，直接报 Invalid video file
    kinds = (source_type, "input", "output", "temp") if source_type != "input" else ("input", "output", "temp")
    for kind in dict.fromkeys(kinds):
        found = _find_subfolder(_dir_for_type(kind), filename)
        if found is None:
            continue
        if kind == "input":
            path = os.path.join(_input_dir(), found, filename)
            if os.path.isfile(path):
                return f"{found}/{filename}" if found else filename
            continue
        linked = _link_into_input(filename, found, kind)
        if linked:
            return linked
    return ""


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
        # 这个字段在节点里是一个 JSON 字符串数组（ImagePicker 的 image_paths）。
        # 模型经常直接给单个文件名，先统一成列表再逐个接进 input，
        # 否则提交过去就是一行裸文件名，节点 json.loads 直接报
        # 「Expecting value: line 1 column 1 (char 0)」
        items = value
        if isinstance(value, str):
            text = value.strip()
            try:
                items = json.loads(text)
            except Exception:
                items = [text] if text else []
        if not isinstance(items, list):
            items = [items]
        resolved = [name for name in (_input_ref_filename(item) for item in items) if name]
        return json.dumps(resolved, ensure_ascii=False)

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
