import { request } from "../../shared/api/client.js";

// ---------------------------------------------------------------- 画布
export function listCanvases() {
  return request("/canvases");
}

export function createCanvas(name) {
  return request("/canvases", { method: "POST", json: { name } });
}

export function getCanvas(id) {
  return request(`/canvases/${encodeURIComponent(id)}`);
}

export function saveCanvas(id, canvas) {
  return request(`/canvases/${encodeURIComponent(id)}`, { method: "PUT", json: { canvas } });
}

export function renameCanvas(id, name) {
  return request(`/canvases/${encodeURIComponent(id)}`, { method: "PUT", json: { canvas: { name } } });
}

export function deleteCanvases(ids, keepAssets = true) {
  return request("/canvases/delete", {
    method: "POST",
    json: { ids, keep_assets: keepAssets },
  });
}

// ---------------------------------------------------------------- 运行
export function submitPrompt(payload) {
  return request("/execute", { method: "POST", json: payload, errorLabel: "运行失败" });
}

export function fetchPromptResult(promptId) {
  return request(`/prompts/${encodeURIComponent(promptId)}`);
}

// ---------------------------------------------------------------- 时间线导出
export function startTimelineExport(payload) {
  return request("/timeline/export", {
    method: "POST",
    json: payload,
    errorLabel: "导出任务创建失败",
  });
}

export function fetchTimelineExport(jobId) {
  return request(`/timeline/export/${jobId}`, { errorLabel: "获取导出进度失败" });
}

export function cancelTimelineExport(jobId) {
  return request(`/timeline/export/${jobId}/cancel`, { method: "POST" });
}