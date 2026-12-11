"""技能（skill）包：内置「画布助手 / 纯聊天」，外加 data/skills/<id>/SKILL.md 的外部技能。

组装请求时的层级约定：
- system = 画布基础指令（恒在） + 当前技能指令
- tools  = 画布基础工具（恒在） ∪ 技能额外工具

技能三种 mode：
- addon：只追加指令，工具全量（默认；画布能力永不丢）
- replace：覆盖行为层，可用 tools 白名单收窄工具
- chat：replace + 空工具集，请求里连 tools 参数都不发

技能包结构（兼容 Anthropic 的 SKILL.md 格式）：
    data/skills/<id>/SKILL.md      frontmatter: name / description / mode / tools
    data/skills/<id>/references/*  按需读取的参考资料

技能正文只在选中时进 system：当前技能的 SKILL.md 正文拼在 system 尾段，切技能即换掉；
references/ 这类按需材料不进 system，模型用 load_skill 工具读。
"""

import contextvars
import io
import os
import re
import shutil
import tempfile
import time
import uuid
import zipfile

from ..paths import _data_dir

# 内置技能：由代码提供，不可覆盖、不可删除
BUILTIN_IDS = {"canvas", "chat"}
BUILTIN_SKILLS = [
    {
        "id": "canvas",
        "name": "画布助手",
        # 空正文：基础指令里已经写全了画布规范
        "description": "操作画布：建节点、连线、填参数、跑工作流、生成内容",
        "mode": "addon",
        "tools": [],
        "body": "",
        "builtin": True,
        "dir": "",
    },
    {
        "id": "chat",
        "name": "纯聊天",
        "description": "不碰画布、不调工具，只做问答与写作",
        "mode": "chat",
        "tools": [],
        # 画布层已经整段不发了，这里只补一句「没有工具」，
        # 免得模型顺着上一轮的记忆说「我来建节点」
        "body": (
            "## 不操作画布\n"
            "本次对话没有提供任何画布工具：不要承诺建节点 / 连线 / 跑工作流，"
            "也不要描述工具调用过程。\n"
            "用户如果真的需要操作画布，告诉他把技能切回「画布助手」。"
        ),
        "builtin": True,
        "dir": "",
    },
]

_MODES = ("addon", "replace", "chat")

# 单包体积 / 文件数上限：技能包只是提示词和参考资料，不该有几十 MB 的东西
MAX_PACK_BYTES = 5 * 1024 * 1024
# 解压后的总量：png 参考图会膨胀，但也不能无限，防 zip 炸弹
MAX_UNPACKED_BYTES = 20 * 1024 * 1024
MAX_FILES = 200
# 只收这些后缀，可执行文件 / 脚本一律忽略
ALLOWED_EXT = {".md", ".txt", ".json", ".yaml", ".yml", ".png"}

# 单个文件读给模型的上限：SKILL.md 正文可能很长，截断比撑爆上下文好
MAX_READ_CHARS = 40000

# 待确认的安装（上传解到临时目录，用户在前端确认名字 / mode 后再整体搬入）
_STAGED = {}
_STAGE_TTL = 30 * 60

# 当前请求正在用的技能：由 routes/agent.py 在 agent_chat 里设置，
# load_skill 工具拿不到请求参数，靠它知道该读哪个技能
_active_skill = contextvars.ContextVar("infinite_canvas_active_skill", default="canvas")
# 本次请求已经读过的文件：同一次回答里不重复读同一个 reference
_read_seen = contextvars.ContextVar("infinite_canvas_skill_reads", default=None)


def begin_turn(skill_id):
    """每次对话请求开始时调用：记住当前技能，并重置「已读」记录"""
    _active_skill.set(_safe_id(skill_id) or "canvas")
    _read_seen.set(set())


def _skills_dir():
    path = os.path.join(_data_dir(), "skills")
    os.makedirs(path, exist_ok=True)
    return path


def _safe_id(value):
    """技能 id 规整成安全目录名：保留中文，其它符号统一成 -"""
    text = str(value or "").strip().lower()
    text = re.sub(r"[^\w\-]+", "-", text, flags=re.UNICODE).strip("-_.")
    return text[:60]


# ---------------------------------------------------------------- 解析

_FM_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?", re.S)


def _parse_frontmatter(text):
    """拆出 frontmatter（只认 key: value 和 [a, b] 数组）和正文"""
    raw = text or ""
    match = _FM_RE.match(raw)
    if not match:
        return {}, raw
    meta = {}
    for line in match.group(1).splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in stripped:
            continue
        key, value = stripped.split(":", 1)
        key = key.strip().lower()
        value = value.strip().strip("'\"")
        if value.startswith("[") and value.endswith("]"):
            meta[key] = [
                item.strip().strip("'\"") for item in value[1:-1].split(",") if item.strip()
            ]
        else:
            meta[key] = value
    return meta, raw[match.end():]


def _tools_of(meta):
    """tools / allowed-tools 都认，逗号或空格分隔的字符串也能用"""
    raw = meta.get("tools") or meta.get("allowed-tools") or meta.get("allowed_tools") or ""
    items = raw if isinstance(raw, list) else re.split(r"[,，\s]+", str(raw))
    return [str(item).strip().strip("'\"") for item in items if str(item).strip().strip("'\"")]


def _first_heading(body):
    for line in (body or "").splitlines():
        text = line.strip()
        if text.startswith("#"):
            return text.lstrip("#").strip()
    return ""


def _first_para(body):
    """没写 description 就拿正文第一段顶一下，前端要显示一句简介"""
    for line in (body or "").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or text.startswith("---"):
            continue
        return text[:120]
    return ""


def _mode_of(meta):
    mode = str(meta.get("mode") or "").strip().lower()
    return mode if mode in _MODES else "addon"


def _read_dir(path, builtin=False):
    """读一个技能目录；没有 SKILL.md 就不是技能目录"""
    file_path = os.path.join(path, "SKILL.md")
    if not os.path.isfile(file_path):
        return None
    try:
        with open(file_path, "r", encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError:
        return None
    meta, body = _parse_frontmatter(text)
    sid = os.path.basename(os.path.normpath(path))
    return {
        "id": sid,
        "name": str(meta.get("name") or "").strip() or _first_heading(body) or sid,
        "description": str(meta.get("description") or "").strip() or _first_para(body),
        "mode": _mode_of(meta),
        "tools": _tools_of(meta),
        "body": body,
        "builtin": builtin,
        "dir": path,
    }


def _public(skill):
    """给前端 / 接口用的瘦身版：不带正文和目录"""
    return {
        "id": skill["id"],
        "name": skill["name"],
        "description": skill["description"],
        "mode": skill["mode"],
        "tools": skill["tools"],
        "builtin": bool(skill.get("builtin")),
    }


def list_skills():
    """内置在前，外部技能按名字排"""
    items = [_public(item) for item in BUILTIN_SKILLS]
    builtin_count = len(items)
    try:
        names = sorted(os.listdir(_skills_dir()))
    except OSError:
        names = []
    for name in names:
        # .tmp- 是安装过程中的临时目录，不能当成技能露出来
        if name.startswith(".") or name.startswith("_"):
            continue
        path = os.path.join(_skills_dir(), name)
        if not os.path.isdir(path):
            continue
        skill = _read_dir(path)
        if skill is None:
            continue
        items.append(_public(skill))
    items[builtin_count:] = sorted(items[builtin_count:], key=lambda item: item["name"].lower())
    return items


def get_skill(skill_id):
    sid = _safe_id(skill_id)
    if not sid:
        return None
    for item in BUILTIN_SKILLS:
        if item["id"] == sid:
            return dict(item)
    path = os.path.join(_skills_dir(), sid)
    if not os.path.isdir(path):
        return None
    return _read_dir(path)


def resolve_skill(skill_id):
    """取技能，取不到退回画布助手：技能被删了也不该让整条对话发不出去"""
    return get_skill(skill_id) or dict(BUILTIN_SKILLS[0])


def skill_detail(skill_id):
    """管理界面用的详情：正文 + 目录里的文件清单（内置技能没有文件）"""
    skill = get_skill(skill_id)
    if skill is None:
        return None
    detail = _public(skill)
    body = skill.get("body") or ""
    detail["body"] = body[:MAX_READ_CHARS]
    detail["truncated"] = len(body) > MAX_READ_CHARS
    files = []
    directory = skill.get("dir") or ""
    if directory and os.path.isdir(directory):
        for root, _dirs, names in os.walk(directory):
            for filename in names:
                full = os.path.join(root, filename)
                try:
                    size = os.path.getsize(full)
                except OSError:
                    size = 0
                files.append(
                    {
                        "path": os.path.relpath(full, directory).replace(os.sep, "/"),
                        "size": size,
                    }
                )
    detail["files"] = sorted(files, key=lambda item: item["path"])
    return detail


def update_skill(skill_id, name=None, mode=None):
    """改已装技能的名字 / mode：直接改写 SKILL.md 的 frontmatter"""
    sid = _safe_id(skill_id)
    if not sid:
        return False, {"error": "缺少技能 id"}
    if sid in BUILTIN_IDS:
        return False, {"error": "内置技能不能修改"}
    skill = get_skill(sid)
    if skill is None or not skill.get("dir"):
        return False, {"error": "技能不存在"}
    updates = {}
    if name is not None and str(name).strip():
        updates["name"] = str(name).strip()[:60]
    if mode:
        if mode not in _MODES:
            return False, {"error": f"未知模式「{mode}」"}
        updates["mode"] = mode
    if not updates:
        return False, {"error": "没有要改的内容"}
    _write_frontmatter(os.path.join(skill["dir"], "SKILL.md"), updates)
    updated = get_skill(sid)
    if updated is None:
        return False, {"error": "保存后读不回来了，检查 SKILL.md 是否被写坏"}
    return True, {"skill": _public(updated)}


# ---------------------------------------------------------------- 组装请求

def build_system(common, canvas, skill):
    """system = 通用层 +（带工具的技能才加）画布层 + 当前技能指令

    chat 模式没有工具，画布规范整段不发：省下约 1.9k token，
    也避免「用函数工具操作画布」和「本次没有任何工具」自相矛盾。
    """
    parts = [str(common or "").strip()]
    if (skill.get("mode") or "addon") != "chat":
        parts.append(str(canvas or "").strip())
    body = str(skill.get("body") or "").strip()
    if body:
        parts.append(f"# 当前技能：{skill.get('name') or skill.get('id')}\n{body}")
    return "\n\n".join(part for part in parts if part)


def tools_for_skill(skill):
    """按 mode 决定这次发给上游的工具集；返回 [] 表示连 tools 参数都不发"""
    from . import tools as agent_tools

    mode = skill.get("mode") or "addon"
    if mode == "chat":
        return []
    if mode == "replace":
        wanted = skill.get("tools") or []
        if wanted:
            # load_skill 不跟着白名单走：它负责读 references / 其它技能，
            # 被白名单挡掉的话「按需翻参考资料」的技能在 replace 模式下会静默失灵
            specs = agent_tools.tool_specs(set(wanted) | {"load_skill"})
            # 白名单里拼错或已改名的工具会被静默过滤：只在日志里留一次，别每轮刷屏
            known = {spec["function"]["name"] for spec in specs}
            _warn_unknown_tools(skill, sorted(set(wanted) - known))
            return specs
    # addon / replace 没写白名单：工具全量
    return agent_tools.tool_specs()


# 已经提示过的「白名单里有未知工具」，避免每次请求都刷一遍控制台
_warned_tools = set()


def _warn_unknown_tools(skill, unknown):
    if not unknown:
        return
    key = (skill.get("id"), tuple(unknown))
    if key in _warned_tools:
        return
    _warned_tools.add(key)
    name = skill.get("name") or skill.get("id")
    print(f"[Infinite-Canvas] 技能「{name}」的 tools 白名单里有未知工具：{', '.join(unknown)}")


def _file_in_dir(directory, target):
    """把相对路径解析到技能目录内；越界（../、绝对路径）返回 None"""
    text = str(target or "").strip() or "SKILL.md"
    path = os.path.normpath(os.path.join(directory, text))
    if path != directory and not path.startswith(directory + os.sep):
        return None
    return path


def read_skill_file(name, rel):
    """load_skill 工具的实现：读 SKILL.md 或某个 reference"""
    skill = None
    if str(name or "").strip():
        skill = get_skill(name)
        if skill is None:
            available = "、".join(item["id"] for item in list_skills())
            return False, {"error": f"没有技能「{name}」，现有技能：{available}"}
    else:
        skill = resolve_skill(_active_skill.get())

    if skill.get("builtin") and not skill.get("dir"):
        return False, {
            "error": f"「{skill['name']}」是内置技能，没有额外的说明文件可读",
        }

    directory = skill["dir"]
    target = str(rel or "").strip() or "SKILL.md"
    # 路径穿越：参考资料只允许在技能目录里
    path = _file_in_dir(directory, target)
    if path is None:
        return False, {"error": "只能读技能目录里的文件"}
    if not os.path.isfile(path):
        files = []
        for root, _dirs, names in os.walk(directory):
            for filename in names:
                full = os.path.join(root, filename)
                files.append(os.path.relpath(full, directory).replace(os.sep, "/"))
                if len(files) >= 40:
                    break
            if len(files) >= 40:
                break
        return False, {
            "error": f"技能「{skill['name']}」里没有「{target}」",
            "files": sorted(files),
        }

    seen = _read_seen.get()
    key = f"{skill['id']}::{os.path.relpath(path, directory)}"
    if seen is not None:
        if key in seen:
            return True, {
                "alreadyRead": True,
                "note": "这个文件本次回答里已经读过了，内容就在前面的工具结果里，不用重复读",
            }
        seen.add(key)

    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            text = handle.read(MAX_READ_CHARS + 1)
    except OSError as exc:
        return False, {"error": f"读取失败：{exc}"}
    truncated = len(text) > MAX_READ_CHARS
    return True, {
        "skill": skill["name"],
        "file": os.path.relpath(path, directory),
        "content": text[:MAX_READ_CHARS],
        "truncated": truncated,
    }


def skill_file(skill_id, rel):
    """详情面板里点开某个文件看内容：只读文本，图片不给预览"""
    skill = get_skill(skill_id)
    if skill is None:
        return False, {"error": "技能不存在"}
    directory = skill.get("dir") or ""
    if not directory:
        return False, {"error": f"「{skill['name']}」是内置技能，没有文件可看"}
    path = _file_in_dir(directory, rel)
    if path is None:
        return False, {"error": "只能读技能目录里的文件"}
    if os.path.isdir(path):
        return False, {"error": "这是一个目录"}
    if not os.path.isfile(path):
        return False, {"error": "文件不存在"}
    if os.path.splitext(path)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        return False, {"error": "图片文件不能在面板里预览"}
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            text = handle.read(MAX_READ_CHARS + 1)
    except OSError as exc:
        return False, {"error": f"读取失败：{exc}"}
    return True, {
        "path": os.path.relpath(path, directory).replace(os.sep, "/"),
        "content": text[:MAX_READ_CHARS],
        "truncated": len(text) > MAX_READ_CHARS,
    }


# ---------------------------------------------------------------- 安装

def _safe_member(name):
    """压缩包里的路径：拒绝绝对路径和 ..，反斜杠统一成正斜杠"""
    text = str(name or "").replace("\\", "/")
    if text.startswith("/") or re.match(r"^[a-zA-Z]:", text):
        return None
    parts = [part for part in text.split("/") if part not in ("", ".")]
    if any(part == ".." for part in parts):
        return None
    if not parts:
        return None
    return "/".join(parts)


def _stage_dir():
    # 临时目录放在 skills/ 下（同一个盘，后面整体 move 不会跨设备拷贝）
    return tempfile.mkdtemp(prefix=".tmp-", dir=_skills_dir())


def _purge_staged():
    now = time.time()
    for token, item in list(_STAGED.items()):
        if now - item.get("ts", 0) > _STAGE_TTL:
            _STAGED.pop(token, None)
            shutil.rmtree(item["dir"], ignore_errors=True)
    # 进程重启后内存表是空的，但上次没确认完的临时目录还躺在磁盘上。
    # 按修改时间扫一遍，过期的直接删（内存里还没过期的这里也会跳过）
    directory = _skills_dir()
    try:
        names = os.listdir(directory)
    except OSError:
        return
    for name in names:
        if not name.startswith(".tmp-"):
            continue
        path = os.path.join(directory, name)
        try:
            if now - os.path.getmtime(path) <= _STAGE_TTL:
                continue
        except OSError:
            continue
        shutil.rmtree(path, ignore_errors=True)


def _stage_from_text(text, suggested_id):
    """单个 .md：直接当 SKILL.md 建一个临时目录"""
    meta, body = _parse_frontmatter(text)
    tmp = _stage_dir()
    with open(os.path.join(tmp, "SKILL.md"), "w", encoding="utf-8") as handle:
        handle.write(text)
    return {
        "dir": tmp,
        "files": ["SKILL.md"],
        "skill": {
            "id": suggested_id,
            "name": str(meta.get("name") or "").strip() or _first_heading(body) or suggested_id,
            "description": str(meta.get("description") or "").strip() or _first_para(body),
            "mode": _mode_of(meta),
            "tools": _tools_of(meta),
            "builtin": False,
        },
    }


def _stage_from_zip(raw, suggested_id):
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw))
    except Exception:
        return None, "不是有效的 zip 文件"

    members = []
    unpacked = 0
    for info in archive.infolist():
        if info.is_dir():
            continue
        rel = _safe_member(info.filename)
        if rel is None:
            return None, f"压缩包里有不安全的路径：{info.filename}"
        ext = os.path.splitext(rel)[1].lower()
        # 可执行文件 / 脚本直接忽略，不报错：正规包里常有 .DS_Store、run.sh
        if ext not in ALLOWED_EXT:
            continue
        unpacked += max(0, int(info.file_size or 0))
        if unpacked > MAX_UNPACKED_BYTES:
            return None, "技能包解压后太大（超过 20MB）"
        members.append((info, rel))
        if len(members) > MAX_FILES:
            return None, f"技能包文件太多（超过 {MAX_FILES} 个）"
    if not members:
        return None, "技能包里没有可用的文件（只收 .md / .txt / .json / .yaml / .png）"

    # 定位 SKILL.md：取层级最浅的那个，它所在的目录就是技能根
    mds = [rel for _info, rel in members if os.path.basename(rel).lower() == "skill.md"]
    if mds:
        root = os.path.dirname(min(mds, key=lambda item: item.count("/")))
    else:
        tops = [rel for _info, rel in members if os.path.splitext(rel)[1].lower() == ".md"]
        if len(tops) != 1:
            return None, "技能包里没有 SKILL.md（只有一个 .md 时才自动拿它当 SKILL.md）"
        root = os.path.dirname(tops[0])

    tmp = _stage_dir()
    files = []
    for info, rel in members:
        # 去掉压缩包里那一层顶层目录，SKILL.md 落到根上
        inner = rel[len(root) + 1:] if root and rel.startswith(root + "/") else rel
        if not inner:
            continue
        dest = os.path.normpath(os.path.join(tmp, inner))
        if not dest.startswith(tmp + os.sep):
            return None, f"压缩包里有不安全的路径：{info.filename}"
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as handle:
            handle.write(archive.read(info))
        files.append(inner)

    skill_md = os.path.join(tmp, "SKILL.md")
    if not os.path.isfile(skill_md):
        # 没有 SKILL.md、只有一个 .md：把那个改名成 SKILL.md
        candidates = [item for item in files if item.lower().endswith(".md")]
        if len(candidates) != 1:
            shutil.rmtree(tmp, ignore_errors=True)
            return None, "技能包里没有 SKILL.md"
        os.replace(os.path.join(tmp, candidates[0]), skill_md)

    with open(skill_md, "r", encoding="utf-8", errors="replace") as handle:
        text = handle.read()
    meta, body = _parse_frontmatter(text)
    return {
        "dir": tmp,
        "files": sorted(files),
        "skill": {
            "id": suggested_id,
            "name": str(meta.get("name") or "").strip() or _first_heading(body) or suggested_id,
            "description": str(meta.get("description") or "").strip() or _first_para(body),
            "mode": _mode_of(meta),
            "tools": _tools_of(meta),
            "builtin": False,
        },
    }, None


def stage_skill(raw, filename):
    """上传第一步：解到临时目录并解析出 name / description / mode，等用户确认"""
    _purge_staged()
    if len(raw) > MAX_PACK_BYTES:
        return False, {"error": "技能包太大了（上限 5MB）"}
    if not raw:
        return False, {"error": "没有收到文件"}

    name = str(filename or "").strip()
    stem = os.path.splitext(os.path.basename(name))[0]
    suggested_id = _safe_id(stem) or "skill"

    if name.lower().endswith(".zip"):
        staged, error = _stage_from_zip(raw, suggested_id)
        if staged is None:
            return False, {"error": error}
    elif name.lower().endswith((".md", ".markdown", ".txt")):
        text = raw.decode("utf-8", "replace")
        staged = _stage_from_text(text, suggested_id)
    else:
        return False, {"error": "只支持 .zip 或 .md 技能包"}

    token = uuid.uuid4().hex
    staged["ts"] = time.time()
    _STAGED[token] = staged
    return True, {
        "token": token,
        "skill": staged["skill"],
        "files": staged["files"][:60],
    }


def _write_frontmatter(path, updates):
    """用户在前端改过名字 / mode：写回 SKILL.md 的 frontmatter"""
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError:
        return
    meta, body = _parse_frontmatter(text)
    meta.update(updates)
    lines = ["---"]
    for key, value in meta.items():
        if isinstance(value, list):
            value = ", ".join(value)
        lines.append(f"{key}: {value}")
    lines.append("---")
    try:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n\n" + body.lstrip("\n"))
    except OSError:
        pass


def commit_skill(token, skill_id="", name="", mode="", force=False):
    """上传第二步：确认名字 / mode 后整体搬进 data/skills/<id>"""
    staged = _STAGED.get(token)
    if not staged:
        return False, {"error": "安装会话已失效，请重新上传"}
    final_id = _safe_id(skill_id) or staged["skill"]["id"]
    if not final_id:
        return False, {"error": "技能 id 不能为空"}
    if final_id in BUILTIN_IDS:
        return False, {"error": f"「{final_id}」是内置技能，不能覆盖"}

    target = os.path.join(_skills_dir(), final_id)
    if os.path.isdir(target):
        if not force:
            existing = _read_dir(target)
            return False, {
                "conflict": True,
                "id": final_id,
                "name": (existing or {}).get("name") or final_id,
            }
        shutil.rmtree(target, ignore_errors=True)

    final_mode = mode if mode in _MODES else staged["skill"]["mode"]
    final_name = str(name or "").strip() or staged["skill"]["name"]
    _write_frontmatter(
        os.path.join(staged["dir"], "SKILL.md"),
        {"name": final_name, "mode": final_mode},
    )

    try:
        shutil.move(staged["dir"], target)
    except OSError as exc:
        return False, {"error": f"写入失败：{exc}"}
    _STAGED.pop(token, None)

    skill = get_skill(final_id)
    # 目录名和 frontmatter 里的 name 可能不一样：回收站里留着临时目录也没意义，
    # 这里统一把 id 归到目录名上
    if skill:
        skill["id"] = final_id
    return True, {"skill": _public(skill) if skill else None}


def remove_skill(skill_id):
    sid = _safe_id(skill_id)
    if not sid:
        return False, {"error": "缺少技能 id"}
    if sid in BUILTIN_IDS:
        return False, {"error": "内置技能不能删除"}
    target = os.path.join(_skills_dir(), sid)
    if not os.path.isdir(target):
        return False, {"error": "技能不存在"}
    try:
        shutil.rmtree(target)
    except OSError as exc:
        return False, {"error": f"删除失败：{exc}"}
    return True, {"ok": True}
