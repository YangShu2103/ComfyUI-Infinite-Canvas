/**
 * 接口请求底座：统一 API 前缀、JSON 序列化、错误信息。
 * 业务侧不再直接 fetch 后端接口，而是走 shared/api 或各 feature 的 api.js。
 */
export const API_BASE = "/infinite_canvas/api";

// 资源地址（/view、外部 URL）不是接口，原样返回；其余补上 API 前缀
export function apiUrl(path = "") {
  if (/^[a-z]+:\/\//i.test(path) || path.startsWith(API_BASE)) return path;
  return `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * 请求接口并解析 JSON。
 * - json: 自动 JSON.stringify 并带上 Content-Type
 * - body: 原样透传（FormData / Blob 等），不设 Content-Type
 * - signal / keepalive: 透传给 fetch
 * - errorLabel: 后端没给 error 时的提示前缀，默认「请求失败」
 * 失败时抛出后端返回的 error 字段，没有就用前缀 + 状态码兜底
 */
export async function request(path, options = {}) {
  const { method = "GET", json, body, headers, signal, keepalive, errorLabel = "请求失败" } = options;
  const init = { method, signal, keepalive, headers: { ...headers } };
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }

  const response = await fetch(apiUrl(path), init);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `${errorLabel}（${response.status}）`);
  }
  return data;
}

/** 需要自己处理 Response 的场景：流式对话、文件上传进度等 */
export function requestRaw(path, options = {}) {
  return fetch(apiUrl(path), options);
}