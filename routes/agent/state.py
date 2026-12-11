"""画布快照的内存存储：每张画布一份，agent 提问时注入提示词。

工具函数拿不到请求对象，所以「本次请求是哪张画布」用 contextvar 记；
快照访问器在这里注入给 core.agent.tools，避免 core 反向依赖 routes。
"""

import contextvars

from ...core.agent import tools as _agent_tools


# 每张画布各存一份快照：多标签页 / 多画布同时开着时，谁上报都不会盖掉别人。
# 键是画布的 id（前端 localStorage 里的 infinite-canvas:last），没有就落到 _DEFAULT_CANVAS
_canvas_snapshots = {}
_DEFAULT_CANVAS = "_default"
# 快照只存内存，按画布 id 累积：删画布 / 长期运行都要有上限，否则只增不减
_SNAPSHOT_LIMIT = 64
# 本次请求正在操作哪张画布：工具函数里读快照时用它，避免读到别的画布
_current_canvas = contextvars.ContextVar("infinite_canvas_agent_canvas", default=_DEFAULT_CANVAS)


def _prune_snapshots():
    """快照条数超过上限时，按最后上报时间淘汰最旧的（多开画布时的兜底）"""
    overflow = len(_canvas_snapshots) - _SNAPSHOT_LIMIT
    if overflow <= 0:
        return
    oldest = sorted(
        _canvas_snapshots.items(), key=lambda pair: int(pair[1].get("ts") or 0)
    )
    for key, _ in oldest[:overflow]:
        _canvas_snapshots.pop(key, None)


def drop_canvas_snapshot(canvas_id):
    """画布被删除时清掉它的内存快照（进程常驻，别留着无主数据）"""
    _canvas_snapshots.pop(str(canvas_id or ""), None)


def _snapshot_of(canvas_id):
    return _canvas_snapshots.setdefault(
        canvas_id or _DEFAULT_CANVAS, {"data": None, "ts": 0, "seq": 0}
    )


def _count_of(value):
    """快照里的数量字段：前端还没升级、字段缺失或类型不对时都当成 0"""
    return int(value) if isinstance(value, (int, float)) else 0


def _canvas_snapshot_get(canvas_id=None):
    """供 core.agent_tools 读画布快照。

    工具函数拿不到请求参数，用 contextvar 记住「本次请求是哪张画布」；
    没有上下文时退回默认画布，避免拿到别的画布的数据
    """
    return _snapshot_of(canvas_id or _current_canvas.get()).get("data")


# 把快照访问器注入工具模块，避免 core 反向依赖 routes
_agent_tools.set_snapshot_getter(_canvas_snapshot_get)
