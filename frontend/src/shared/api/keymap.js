import { request } from "./client.js";

// 键位覆盖配置：跟画布设置一起存在后端的 canvas_settings.json 里
export function fetchKeymap() {
  return request("/keymap", { headers: { Accept: "application/json" } });
}

export function saveKeymap(payload) {
  return request("/keymap", { method: "POST", json: payload });
}