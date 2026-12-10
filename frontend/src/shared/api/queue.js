import { request } from "./client.js";

// ComfyUI 队列：画布运行状态和资产库的队列面板共用
export function fetchQueueHistory(limit = 200) {
  return request(`/queue/history?limit=${limit}`);
}

// 后端会区分「停止正在运行」和「移出排队」两种情况，返回 action 字段
export function abortPrompt(promptId) {
  return request("/queue/abort", { method: "POST", json: { prompt_id: promptId } });
}