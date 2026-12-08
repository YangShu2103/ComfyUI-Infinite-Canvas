"""时间线导出接口：开始、查询进度、取消。"""

import threading
import time
import uuid
from aiohttp import web
from ..core.timeline import (
    _TIMELINE_JOBS,
    _TIMELINE_JOBS_LOCK,
    _clean_timeline_spec,
    _run_timeline_export_job,
)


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
