import { reactive } from "vue";

// 全局轻提示。任何组件直接 toast("已复制") / toast.error("复制失败") 就行，
// 不用各自维护一份 message + setTimeout，也不用各写一套样式。
// 渲染统一交给 App 根节点上的 ToastHost，位置、动效、停留时长只在一处定义。
//
// 分三类：
//   toast(...)         一般成功反馈（保存成功、已复制、已收藏）
//   toast.error(...)   失败反馈，红色
//   toast.info(...)    中性说明，和成功同一个样式，只是语义上区分开
//
// 不要用它显示「运行中 / 上传中 / 未保存」这类状态——那些是常驻状态，
// 归组件自己的状态位管，塞进会自动消失的提示里反而看不到。

const MAX_ITEMS = 3;

export const toastState = reactive({ items: [] });

let seed = 0;
const timers = new Map();

// 停留时长跟着字数走：短句扫一眼就够，长句得留出读完的时间
function ttlOf(text) {
  return Math.min(6000, 2000 + String(text).length * 110);
}

function clearTimer(id) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

export function dismissToast(id) {
  clearTimer(id);
  const at = toastState.items.findIndex((item) => item.id === id);
  if (at >= 0) toastState.items.splice(at, 1);
}

function restart(id, text) {
  clearTimer(id);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ttlOf(text))
  );
}

function push(text, type) {
  const message = String(text ?? "").trim();
  if (!message) return;

  // 同一条消息连点两下（比如反复点复制）不要叠成两条，只把停留时间重新计一次
  const same = toastState.items.find((item) => item.message === message && item.type === type);
  if (same) {
    restart(same.id, message);
    return;
  }

  const id = (seed += 1);
  toastState.items.push({ id, message, type });
  // 只留最近几条，免得连续操作堆满整个屏幕
  if (toastState.items.length > MAX_ITEMS) {
    const dropped = toastState.items.splice(0, toastState.items.length - MAX_ITEMS);
    for (const item of dropped) clearTimer(item.id);
  }
  restart(id, message);
}

export function toast(text) {
  push(text, "ok");
}

toast.success = (text) => push(text, "ok");
toast.error = (text) => push(text, "error");
toast.info = (text) => push(text, "info");
