import { computed, ref } from "vue";
import { thumbFailed } from "./useAssets.js";
import { openPreview } from "./useAssetPreview.js";

// 任务队列日志：后端转发 ComfyUI 的 /history（只读、不落盘），重启 ComfyUI 后自然清空。
// 面板挂载时连 WebSocket 立刻刷新、5 秒轮询兜底；卸载时全部收掉

export const history = ref([]);
// 队列里还没跑完的任务（/queue 的 queue_running / queue_pending）
export const running = ref([]);
export const pending = ref([]);
export const historyLoading = ref(false);
export const historyError = ref("");
let historyTimer = 0;
let historySocket = null;
let historyRefreshTimer = 0;
// 正在请求时又收到刷新请求，等这次结束后立刻再拉一次，避免错过刚跑完的任务
let historyPending = false;
// 面板是否还开着：关掉后不再自动重连
let active = false;

export async function loadHistory() {
  if (historyLoading.value) {
    historyPending = true;
    return;
  }
  historyLoading.value = true;
  try {
    const response = await fetch("/infinite_canvas/api/queue/history?limit=60");
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || "读取队列历史失败");
    history.value = data.items || [];
    running.value = data.running || [];
    pending.value = data.pending || [];
    historyError.value = "";
  } catch (error) {
    historyError.value = error?.message || "读取队列历史失败";
  } finally {
    historyLoading.value = false;
    if (historyPending) {
      historyPending = false;
      loadHistory();
    }
  }
}

// prompt id 是 uuid，列表里只露前 8 位做区分
export function shortId(promptId) {
  return String(promptId || "").slice(0, 8);
}

// 停止正在运行的任务 / 把排队中的任务移出队列，后端会区分这两种情况
export const abortingId = ref("");

export async function abortTask(item) {
  if (abortingId.value) return;
  abortingId.value = item.promptId;
  try {
    const response = await fetch("/infinite_canvas/api/queue/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: item.promptId }),
    });
    if (response.ok) {
      // 通知画布把对应节点的运行/排队状态复位，两边状态保持一致
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:queue-abort", {
          detail: { promptId: item.promptId },
        })
      );
    }
    await loadHistory();
  } catch {
    // 取消失败就交给下一轮轮询刷新
  } finally {
    abortingId.value = "";
  }
}

function stopHistoryTimer() {
  clearInterval(historyTimer);
  historyTimer = 0;
}

// ComfyUI 的 /ws 会广播执行事件，面板开着时靠它立刻刷新，轮询只做兜底
const HISTORY_EVENTS = new Set([
  "status",
  "execution_start",
  "execution_cached",
  "execution_success",
  "execution_error",
  "execution_interrupted",
]);

function refreshFromEvent() {
  clearTimeout(historyRefreshTimer);
  historyRefreshTimer = setTimeout(loadHistory, 300);
}

function connectHistorySocket() {
  if (historySocket && historySocket.readyState <= WebSocket.OPEN) return;
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  // 独立的 clientId：进度类消息只推给提交任务的客户端，这里只要广播事件
  const clientId = `ic_log_${Date.now().toString(36)}`;
  const socket = new WebSocket(`${scheme}://${location.host}/ws?clientId=${clientId}`);
  historySocket = socket;
  socket.onmessage = (event) => {
    let message = null;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (HISTORY_EVENTS.has(message?.type)) refreshFromEvent();
  };
  socket.onerror = () => {
    // 连不上就退回轮询
    if (historySocket === socket) historySocket = null;
  };
  socket.onclose = () => {
    if (historySocket === socket) historySocket = null;
    // 面板还开着就隔几秒重连，期间靠轮询兜底
    if (active) {
      historyRefreshTimer = setTimeout(() => {
        if (active) connectHistorySocket();
      }, 3000);
    }
  };
}

function closeHistorySocket() {
  clearTimeout(historyRefreshTimer);
  historyRefreshTimer = 0;
  if (!historySocket) return;
  // 主动关闭不触发重连
  historySocket.onclose = null;
  historySocket.close();
  historySocket = null;
}

// 面板打开时启动：立刻拉一次、连 WebSocket、5 秒轮询兜底
export function startQueueHistory() {
  active = true;
  loadHistory();
  connectHistorySocket();
  // WebSocket 负责"一有事件就立刻刷"，5 秒轮询只做断线/丢事件的兜底
  stopHistoryTimer();
  historyTimer = setInterval(loadHistory, 5000);
}

export function stopQueueHistory() {
  active = false;
  stopHistoryTimer();
  closeHistorySocket();
}

// 按完成日期分组（今天 / 昨天 / X 月 X 日），后端已按时间倒序
export const historyGroups = computed(() => {
  const groups = [];
  for (const item of history.value) {
    const label = dayLabel(item.finishedAt);
    let group = groups[groups.length - 1];
    if (!group || group.label !== label) {
      group = { label, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
});

function dayLabel(stamp) {
  if (!stamp) return "未知时间";
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (stamp >= todayStart) return "今天";
  if (stamp >= todayStart - 86400000) return "昨天";
  const date = new Date(stamp);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function historyTitle(item) {
  return item.files[0]?.filename || (item.status === "error" ? "执行失败" : "无产物");
}

export function historyExt(item) {
  const name = item.files[0]?.filename || "";
  const ext = name.split(".").pop();
  return ext && ext !== name ? ext.toUpperCase().slice(0, 4) : "—";
}

// 任务产物转成预览气泡要的素材结构：缩略图接口只认 input / output
function historyPreviewFile(item) {
  const file = item.files?.[0];
  if (!file) return null;
  if (file.type !== "output" && file.type !== "input") return null;
  const name = file.filename || "";
  let category = "other";
  if (/\.(png|jpe?g|webp|gif|bmp|tiff)$/i.test(name)) category = "photo";
  else if (/\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(name)) category = "video";
  else if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(name)) category = "audio";
  if (category === "other") return null;
  return { ...file, category };
}

export function openHistoryPreview(event, item) {
  const file = historyPreviewFile(item);
  if (file) openPreview(event, file);
}

function statusText(item) {
  if (item.status === "interrupted") return "已中断";
  if (item.status === "error") return "失败";
  if (item.status === "success") return "完成";
  return "未知";
}

// 文件名下面那行：状态 · 耗时 · 产物数量
export function historyMeta(item) {
  const parts = [statusText(item)];
  if (item.duration != null) parts.push(`${item.duration.toFixed(2)}s`);
  if (item.files.length > 1) parts.push(`${item.files.length} 个产物`);
  return parts.join(" · ");
}

// 缩略图走资产库同一个接口，只支持 input / output；temp 里的预览图给扩展名占位
export function historyThumb(item) {
  const file = item.files?.[0];
  if (!file) return "";
  if (file.type !== "output" && file.type !== "input") return "";
  if (!/\.(png|jpe?g|webp|gif|bmp|tiff|mp4|webm|mov|mkv|avi|m4v)$/i.test(file.filename)) {
    return "";
  }
  if (thumbFailed.value[`${file.type}/${file.subfolder}/${file.filename}`]) return "";
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type,
    size: "320",
    // v=源文件 mtime：同名文件重新生成后换掉浏览器缓存的旧缩略图
    v: String(file.updated || 0),
    // 缩略图接口升级（保留 alpha），刷掉浏览器 immutable 缓存
    tv: "2",
  });
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

export function markHistoryThumbFailed(item) {
  const file = item.files?.[0];
  if (!file) return;
  thumbFailed.value = {
    ...thumbFailed.value,
    [`${file.type}/${file.subfolder}/${file.filename}`]: true,
  };
}
