#!/usr/bin/env python3
"""后端等价性校验：改完 Python 代码后跑一遍，确认接口和函数体没有被意外改动。

用法（在插件根目录下）：

    # 1. 改代码前存一份基线
    python3 scripts/verify_backend.py snapshot /tmp/before.json

    # 2. 改完再存一份，对比
    python3 scripts/verify_backend.py snapshot /tmp/after.json
    python3 scripts/verify_backend.py compare /tmp/before.json /tmp/after.json

    # 3. 起一个临时服务，用真实 HTTP 请求把接口打一遍（需要 aiohttp）
    python3 scripts/verify_backend.py http

compare 会检查三样东西：
  - 路由表：方法 + 路径 + handler 名，逐条逐序
  - 函数体：每个函数的「参数 + 函数体」哈希
  - 常量值：模块级常量的实际取值

compare 全部一致时退出码为 0，有差异时为 1。
"""

import ast
import base64
import hashlib
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
import inspect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ---------------------------------------------------------------- aiohttp 替身
# 只做静态快照时不需要真的 aiohttp：用最小替身把路由表读出来即可
class _Route:
    def __init__(self, method, path, handler):
        self.method, self.path, self.handler = method, path, handler


def _install_stub():
    try:
        import aiohttp  # noqa: F401
        return False
    except ImportError:
        pass
    import types

    pkg = types.ModuleType("aiohttp")
    web = types.ModuleType("aiohttp.web")

    def factory(method):
        return lambda path, handler, **kw: _Route(method, path, handler)

    for method in ("get", "post", "put", "delete", "patch", "static"):
        setattr(web, method, factory(method.upper()))

    class _Resp:
        def __init__(self, *a, **kw):
            pass

        async def prepare(self, request):
            return self

        async def write(self, data):
            pass

        async def write_eof(self):
            pass

    web.json_response = lambda payload=None, **kw: _Resp()
    web.Response = web.FileResponse = _Resp
    web.StreamResponse = _Resp
    web.Request = web.Application = type("Empty", (), {})
    pkg.web = web
    sys.modules["aiohttp"] = pkg
    sys.modules["aiohttp.web"] = web
    return True


def _load(root):
    spec = importlib.util.spec_from_file_location(
        "infcanvas", os.path.join(root, "__init__.py"), submodule_search_locations=[root]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["infcanvas"] = module
    spec.loader.exec_module(module)
    return module


def _routes(root):
    module = _load(root)

    class App:
        def __init__(self):
            self.table = []

        def add_routes(self, routes):
            for item in routes:
                self.table.extend(item if isinstance(item, (list, tuple)) else [item])

    app = App()
    module.register_routes(app)
    return [(r.method, r.path, getattr(r.handler, "__name__", "?")) for r in app.table]


def _py_files(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("node_modules", "__pycache__", "frontend", "scripts")]
        for name in filenames:
            if name.endswith(".py"):
                out.append(os.path.join(dirpath, name))
    return sorted(out)


def _funcs(root):
    out = {}
    for path in _py_files(root):
        tree = ast.parse(open(path, encoding="utf-8").read())

        def walk(node, scope):
            for child in ast.iter_child_nodes(node):
                if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    # 函数从嵌套搬成顶层时，docstring 续行缩进会跟着减 4 格，
                    # 内容没变。先归一化再算哈希，避免这类噪音被当成改动
                    if (child.body and isinstance(child.body[0], ast.Expr)
                            and isinstance(child.body[0].value, ast.Constant)
                            and isinstance(child.body[0].value.value, str)):
                        first = child.body[0].value
                        first.value = inspect.cleandoc(first.value)
                    body = "\n".join(ast.unparse(n) for n in child.body)
                    digest = hashlib.sha1((ast.unparse(child.args) + "|" + body).encode())
                    out[scope + child.name] = digest.hexdigest()[:12]
                    walk(child, scope + child.name + ".")
                elif isinstance(child, ast.ClassDef):
                    walk(child, scope + child.name + ".")

        walk(tree, "")
    return out


def _consts(root):
    module = _load(root)
    out = {}
    for path in _py_files(root):
        rel = os.path.relpath(path, root)
        name = rel[:-3].replace(os.sep, ".")
        owner = module if name == "__init__" else sys.modules.get(f"infcanvas.{name}")
        if owner is None:
            continue
        for node in ast.parse(open(path, encoding="utf-8").read()).body:
            if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name):
                key = node.targets[0].id
                try:
                    out[key] = repr(getattr(owner, key))
                except Exception:
                    out[key] = "<unrepr>"
    return out


def snapshot(target):
    data = {"routes": _routes(ROOT), "funcs": _funcs(ROOT), "consts": _consts(ROOT)}
    with open(target, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=1, sort_keys=True)
    print(f"已写入 {target}：路由 {len(data['routes'])} 条，函数 {len(data['funcs'])} 个，"
          f"常量 {len(data['consts'])} 个")


# ---------------------------------------------------------------- 对比
IGNORE_VALUE = {"_NODE_ROOT", "_FRONTEND_DIST", "_TIMELINE_JOBS_LOCK"}
# 这两个在拆分时被有意改写：前者变成两行委托，后者是新的汇总函数
INTENDED = {"register_routes", "register"}


def _norm_funcs(funcs):
    return {k[len("register_routes."):] if k.startswith("register_routes.") else k: v
            for k, v in funcs.items()}


def compare(before_path, after_path):
    before = json.load(open(before_path, encoding="utf-8"))
    after = json.load(open(after_path, encoding="utf-8"))
    problems = []

    if before["routes"] == after["routes"]:
        print(f"路由表     OK    {len(before['routes'])} 条完全一致")
    else:
        problems.append("路由表")
        old, new = before["routes"], after["routes"]
        for i in range(max(len(old), len(new))):
            a = old[i] if i < len(old) else None
            b = new[i] if i < len(new) else None
            if a != b:
                print(f"  [{i}] 旧 {a}\n       新 {b}")

    fa, fb = _norm_funcs(before["funcs"]), _norm_funcs(after["funcs"])
    gone = sorted(set(fa) - set(fb) - INTENDED)
    added = sorted(set(fb) - set(fa) - INTENDED)
    changed = sorted(k for k in set(fa) & set(fb) if fa[k] != fb[k] and k not in INTENDED)
    if not (gone or added or changed):
        print(f"函数体     OK    {len(fb)} 个，无差异")
    else:
        problems.append("函数体")
        for label, items in (("消失", gone), ("新增", added), ("改动", changed)):
            if items:
                print(f"  {label}: {items}")

    ca, cb = before["consts"], after["consts"]
    bad = []
    for key in set(ca) & set(cb):
        if key in IGNORE_VALUE or ca[key] == cb[key]:
            continue
        try:
            if ca[key].startswith("{") and ast.literal_eval(ca[key]) == ast.literal_eval(cb[key]):
                continue
        except Exception:
            pass
        bad.append(key)
    if not bad:
        print(f"常量值     OK    {len(cb)} 个，取值一致")
    else:
        problems.append("常量值")
        for key in bad:
            print(f"  {key}: {ca[key][:60]} -> {cb[key][:60]}")

    if problems:
        print(f"\n有差异：{'、'.join(problems)}")
        return 1
    print("\n全部一致")
    return 0


# ---------------------------------------------------------------- HTTP 冒烟
PNG = "data:image/png;base64," + base64.b64encode(bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415478da63f8ffff3f0005fe02fea7d4a8b40000000049454e44ae426082")).decode()

CALLS = [
    ("GET", "/settings", None), ("GET", "/workflows", None), ("GET", "/canvases", None),
    ("GET", "/library/prompts", None), ("GET", "/library/assets", None), ("GET", "/keymap", None),
    ("GET", "/fab-position", None), ("GET", "/agent/config", None), ("GET", "/loras", None),
    ("GET", "/node-inputs", None), ("GET", "/queue/history", None),
    ("POST", "/settings", {"comfy_address": "http://127.0.0.1:8188"}),
    ("POST", "/keymap", {"ts": 1, "overrides": {}}),
    ("POST", "/agent/config", {"base_url": "https://x/v1", "model": "m"}),
    ("POST", "/workflows", {"name": "smoke",
                            "workflow": {"1": {"class_type": "X", "_meta": {"title": "t"},
                                               "inputs": {"seed": 1}}}}),
    ("GET", "/workflows/smoke", None), ("PUT", "/workflows/smoke/fields", {"fields": []}),
    ("GET", "/workflows/smoke/fields", None), ("POST", "/canvases", {"name": "smoke"}),
    ("POST", "/library/prompts", {"text": "hello", "name": "p1"}),
    ("POST", "/media", {"name": "a.png", "data": PNG}), ("POST", "/free", None),
    ("POST", "/execute", {"workflow": "smoke"}), ("GET", "/timeline/export/nope", None),
    ("POST", "/timeline/export", {}), ("DELETE", "/workflows/smoke", None),
]


def http_check(port=8899):
    try:
        import aiohttp
        from aiohttp import web
    except ImportError:
        print("需要 aiohttp 才能跑 HTTP 检查：pip install aiohttp")
        return 1

    # 在临时目录里跑，数据写进空 user/，不碰真实数据
    sandbox = tempfile.mkdtemp(prefix="infcanvas-")
    for name in os.listdir(ROOT):
        src = os.path.join(ROOT, name)
        if os.path.isdir(src):
            continue
        if name.endswith((".py", ".toml", ".md")):
            shutil.copy2(src, os.path.join(sandbox, name))
    for folder in ("core", "routes"):
        shutil.copytree(os.path.join(ROOT, folder), os.path.join(sandbox, folder))
    os.makedirs(os.path.join(sandbox, "user"), exist_ok=True)

    module = _load(sandbox)

    async def run():
        app = web.Application()
        module.register_routes(app)
        runner = web.AppRunner(app)
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", port).start()
        base = f"http://127.0.0.1:{port}/infinite_canvas/api"
        rows = []
        async with aiohttp.ClientSession() as session:
            async def call(method, path, body=None):
                try:
                    async with session.request(method, base + path, json=body,
                                               timeout=aiohttp.ClientTimeout(total=8)) as res:
                        text = await res.text()
                        try:
                            data = json.loads(text)
                            shape = sorted(data) if isinstance(data, dict) else f"list[{len(data)}]"
                        except Exception:
                            shape = text[:60]
                        rows.append((f"{method} {path}", res.status, shape))
                except Exception as exc:
                    rows.append((f"{method} {path}", "EXC", str(exc)[:60]))

            for method, path, body in CALLS:
                await call(method, path, body)
        await runner.cleanup()
        return rows

    import asyncio
    rows = asyncio.run(run())
    shutil.rmtree(sandbox, ignore_errors=True)
    for req, status, shape in rows:
        print(f"  {req:38s} {str(status):>4s}  {shape}")
    failed = [r for r in rows if r[1] == "EXC"]
    print(f"\n{len(rows)} 个请求，{len(failed)} 个连接异常")
    return 0 if not failed else 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(0)
    mode = sys.argv[1]
    # 替身只在静态快照时装：http 模式要真的 aiohttp 起服务，
    # 提前塞进 sys.modules 会让 http_check 里的 import 拿到假模块，
    # 结果不是「需要 aiohttp」的提示，而是 Application 没有 add_routes 的报错
    if mode in ("snapshot", "compare") and _install_stub():
        print("（未安装 aiohttp，已使用替身读取路由表）\n")
    if mode == "snapshot":
        snapshot(sys.argv[2])
    elif mode == "compare":
        sys.exit(compare(sys.argv[2], sys.argv[3]))
    elif mode == "http":
        sys.exit(http_check())
    else:
        print(__doc__)
