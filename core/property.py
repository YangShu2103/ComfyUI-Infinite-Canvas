"""资产收藏（property）：按画布分目录的「角色 / 场景」收藏夹。"""

import os
import re
from .library import _asset_category, _asset_path
from .paths import _data_dir
from .workflows import _safe_name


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
