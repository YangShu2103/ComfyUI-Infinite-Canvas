import { request, requestRaw } from "../../shared/api/client.js";

// ---------------------------------------------------------------- 技能
export function fetchSkills() {
  return request("/agent/skills");
}

export function fetchSkillDetail(id) {
  return request(`/agent/skills/${encodeURIComponent(id)}`, { errorLabel: "读取技能失败" });
}

export function fetchSkillFile(id, path) {
  return request(
    `/agent/skills/${encodeURIComponent(id)}/file?path=${encodeURIComponent(path)}`,
    { errorLabel: "读取文件失败" }
  );
}

export function saveSkill(id, payload) {
  return request(`/agent/skills/${encodeURIComponent(id)}`, {
    method: "PATCH",
    json: payload,
    errorLabel: "保存失败",
  });
}

export function removeSkillItem(id) {
  return request(`/agent/skills/${encodeURIComponent(id)}`, {
    method: "DELETE",
    errorLabel: "删除失败",
  });
}

// 安装要区分 409（同名冲突）并读回 data.token / data.skill，交给调用方处理响应
export function installSkill(form) {
  return requestRaw("/agent/skills/install", { method: "POST", body: form });
}

export function commitSkill(payload) {
  return requestRaw("/agent/skills/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------- 配置 / 模型
export function fetchAgentConfig() {
  return request("/agent/config");
}

export function saveAgentConfig(payload) {
  return request("/agent/config", { method: "POST", json: payload, errorLabel: "保存失败" });
}

export function fetchAgentModels(payload) {
  return request("/agent/models", { method: "POST", json: payload, errorLabel: "拉取失败" });
}

// ---------------------------------------------------------------- 会话
export function fetchAgentSessions() {
  return request("/agent/sessions");
}

export function createAgentSession(payload) {
  return request("/agent/sessions", { method: "POST", json: payload });
}

export function fetchAgentSession(id) {
  return request(`/agent/sessions/${encodeURIComponent(id)}`);
}

export function updateAgentSession(id, payload) {
  return request(`/agent/sessions/${encodeURIComponent(id)}`, {
    method: "PUT",
    json: payload,
    errorLabel: "保存失败",
  });
}

export function deleteAgentSession(id) {
  return request(`/agent/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    errorLabel: "删除失败",
  });
}

// ---------------------------------------------------------------- 对话 / 工具
// 流式对话：返回原始 Response，由调用方逐块读 SSE
export function chatStream(payload, signal) {
  return requestRaw("/agent/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export function stopAgent(payload, options = {}) {
  return requestRaw("/agent/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    ...options,
  });
}

// 回传工具执行结果：普通请求 / 页面卸载时的 beacon 兜底
export function reportToolResult(payload, options = {}) {
  return requestRaw("/agent/tool-result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    ...options,
  });
}

// 画布快照：只上报、不关心结果
export function reportCanvas(payload) {
  return request("/agent/canvas", { method: "POST", json: payload }).catch(() => {});
}

// 对话附件：视频 / 音频先传到 ComfyUI 的 input 目录
export function uploadMediaAttachment(dataUrl, name) {
  return request("/media/upload", {
    method: "POST",
    json: { data: dataUrl, name },
    errorLabel: "上传失败",
  });
}