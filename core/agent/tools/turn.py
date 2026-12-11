"""一次对话回合的登记：同一张画布同一时刻只允许一个回合在跑。

为什么互斥：两个标签页同时对话时，后开始的会覆盖前一个的 prompt_id，
用户点「中断」可能停掉另一个标签页的任务、或者干脆停不掉。
"""

import asyncio


# ---------------------------------------------------------------- 正在跑的生成任务
# canvas id -> {"canvas", "prompt_id", "cancel"}
# 前端点「中断」/「停止对话」时，靠它找到 ComfyUI 里那个 prompt_id 并取消等待。
# 同一张画布同一时刻只允许一个回合：两个标签页同时对话时，后一个直接拿不到回合
# （routes 层返回 409），否则后开始的会覆盖前一个的 prompt_id，
# 用户点「中断」可能停掉另一个标签页的任务、或者干脆停不掉。
_RUNNING = {}


def begin_turn(canvas=""):
    """登记一个回合；这张画布已经有回合在跑时返回 None。

    事件循环里「检查 + 写入」之间没有 await，本身就是原子的，不需要额外加锁。
    """
    key = str(canvas or "")
    if key in _RUNNING:
        return None
    turn = {"canvas": key, "prompt_id": "", "cancel": asyncio.Event()}
    _RUNNING[key] = turn
    return turn


def end_turn(turn):
    """请求结束（正常 / 异常 / 前端断开）时注销。

    只注销自己那一个：回合对象被替换过时，不能把后来者的登记也删掉。
    """
    if not turn:
        return
    key = str(turn.get("canvas") or "")
    if _RUNNING.get(key) is turn:
        _RUNNING.pop(key, None)


def turn_for(canvas=""):
    return _RUNNING.get(str(canvas or ""))
