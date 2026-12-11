"""画布工具：定义、判定与执行。

按职责分在几个文件里：
- turn.py      回合互斥（同画布同时只允许一条对话在跑）
- specs.py     工具 schema 与名单判定
- fields.py    字段取值对齐
- read.py      读类执行（inspect / 看图 / 展示已有素材）
- generate.py  生成类执行（跑工作流 + 采样进度）

这里只做门面：路由层和测试都从本模块取名字，内部实现各自落在上面几个文件。
注意别把可变状态（比如 read.py 的 _snapshot_getter）也 re-export 一份——
副本和真身会分家，monkeypatch 改到副本上却不生效。
"""

from .fields import _fit_field_value
from .generate import (
    _normalize_image_paths,
    _sampling_frame,
    _ws_url,
    exec_generate,
)
from .read import (
    _exec_inspect,
    _thumb_data_url,
    exec_read_tool,
    exec_show_asset,
    exec_view_asset,
    set_snapshot_getter,
)
from .specs import (
    MAX_TOOL_ROUNDS,
    TOOL_SPECS,
    is_auto_tool,
    is_generate_tool,
    is_parallel_read_tool,
    is_show_tool,
    is_view_tool,
    is_write_tool,
    tool_specs,
)
from .turn import begin_turn, end_turn, turn_for

__all__ = [
    "MAX_TOOL_ROUNDS",
    "TOOL_SPECS",
    "_exec_inspect",
    "_fit_field_value",
    "_normalize_image_paths",
    "_sampling_frame",
    "_thumb_data_url",
    "_ws_url",
    "begin_turn",
    "end_turn",
    "exec_generate",
    "exec_read_tool",
    "exec_show_asset",
    "exec_view_asset",
    "is_auto_tool",
    "is_generate_tool",
    "is_parallel_read_tool",
    "is_show_tool",
    "is_view_tool",
    "is_write_tool",
    "set_snapshot_getter",
    "tool_specs",
    "turn_for",
]
