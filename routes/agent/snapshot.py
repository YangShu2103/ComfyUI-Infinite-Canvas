"""画布快照接口：前端上报结构，agent 读快照。"""

import time

from aiohttp import web

from .state import _DEFAULT_CANVAS, _count_of, _prune_snapshots, _snapshot_of


async def save_canvas_snapshot(request):
    try:
        payload = await request.json()
    except Exception:
        return web.json_response({"error": "请求体不是合法 JSON"}, status=400)
    nodes = payload.get("nodes")
    if not isinstance(nodes, list):
        return web.json_response({"error": "缺少 nodes"}, status=400)
    # 只保留 agent 需要的字段，防止把整个画布数据塞进来
    cleaned = []
    for node in nodes[:200]:
        if not isinstance(node, dict):
            continue
        data = node.get("data") if isinstance(node.get("data"), dict) else {}
        cleaned.append(
            {
                "id": str(node.get("id") or ""),
                "type": str(node.get("type") or ""),
                "title": str(data.get("title") or ""),
                "workflow": str(data.get("workflow") or ""),
                "params": {
                    str(k): str(v)[:200]
                    for k, v in (data.get("params") or {}).items()
                    if not isinstance(v, (dict, list))
                }
                if isinstance(data.get("params"), dict)
                else {},
                # 产物 / 输入素材数量：助手要知道节点有没有图，才能判断该跑谁、
                # 会不会因为「已有产物」而派出多余的下游节点
                "mediaCount": _count_of(data.get("mediaCount")),
                "inputCount": _count_of(data.get("inputCount")),
            }
        )
    edges = payload.get("edges") if isinstance(payload.get("edges"), list) else []
    canvas_id = str(payload.get("canvas") or _DEFAULT_CANVAS)[:120]
    slot = _snapshot_of(canvas_id)
    # 上报有防抖、定时、工具执行后三种来源，并发时可能乱序到达：
    # 旧快照晚到会把新数据盖回去，表现就是「刚说有节点，下一问又说画布是空的」。
    # seq 用前端时间戳，只接受不比当前旧的
    seq = payload.get("seq")
    seq = int(seq) if isinstance(seq, (int, float)) else 0
    if seq and seq < slot.get("seq", 0):
        return web.json_response({"ok": True, "stale": True})
    slot["data"] = {
        "nodes": cleaned,
        "edges": [
            {"source": str(e.get("source") or ""), "target": str(e.get("target") or "")}
            for e in edges[:400]
            if isinstance(e, dict)
        ],
    }
    # 用墙钟毫秒：get_canvas_snapshot 会把 ts 返回给前端，
    # 用 loop.time() 的单调时钟前端没法拿它比较 / 显示
    slot["ts"] = int(time.time() * 1000)
    slot["seq"] = seq or slot.get("seq", 0) + 1
    _prune_snapshots()
    return web.json_response({"ok": True, "count": len(cleaned), "canvas": canvas_id})


async def get_canvas_snapshot(request):
    canvas_id = str(request.query.get("canvas") or _DEFAULT_CANVAS)
    slot = _snapshot_of(canvas_id)
    _prune_snapshots()
    return web.json_response({"snapshot": slot["data"], "ts": slot["ts"]})
