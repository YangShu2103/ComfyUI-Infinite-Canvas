import { request, requestRaw } from "../../shared/api/client.js";

// ---------------------------------------------------------------- 提示词
export function fetchPrompts() {
  return request("/library/prompts");
}

export function createPrompt(payload) {
  return request("/library/prompts", { method: "POST", json: payload });
}

export function updatePrompt(id, payload) {
  return request(`/library/prompts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    json: payload,
  });
}

export function renamePrompt(id, name) {
  return updatePrompt(id, { name });
}

export function deletePrompt(id) {
  return request(`/library/prompts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function reorderPrompts(ids) {
  return request("/library/prompts/order", { method: "POST", json: { ids } });
}

// ---------------------------------------------------------------- 素材
export function fetchAssets(params) {
  return request(`/library/assets?${params}`);
}

export function fetchAssetMeta(params) {
  return request(`/library/meta?${params}`);
}

export function deleteAssets(refs) {
  return request("/library/delete", { method: "POST", json: { refs } });
}

// 打包下载返回 zip 流，交给调用方自己取 blob
export function packageAssets(refs, name) {
  return requestRaw("/package", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refs, name }),
  });
}

// ---------------------------------------------------------------- 收藏目录
export function fetchPropertyTree(query = "") {
  return request(`/library/property/tree${query}`);
}

export function fetchPropertyAssets(params) {
  return request(`/library/property/assets?${params}`);
}

export function propertyAction(action, payload) {
  return request(`/library/property/${action}`, { method: "POST", json: payload });
}

export function uploadProperty(form) {
  return request("/library/property/upload", { method: "POST", body: form });
}

// ---------------------------------------------------------------- 杂项
export function fetchLoras() {
  return request("/loras");
}

export function fetchSystemStats() {
  return request("/system-stats");
}

export function freeMemoryRequest() {
  return request("/free", { method: "POST" });
}