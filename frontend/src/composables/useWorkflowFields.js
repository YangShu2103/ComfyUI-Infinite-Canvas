// 工作流字段定义缓存：节点面板、预处理、拉线派生节点共用，避免同一工作流重复请求
const cache = new Map();
// 正在进行的请求：同一工作流并发调用只打一次接口
const pending = new Map();
// 失效代数：请求返回时如果代数变了，说明中途改过配置，这份结果已经过期，不写回缓存
let generation = 0;

// 配置改动后作废缓存。传 name 只失效这一份，不传就全清。
// 各使用方自己监听 workflows-changed，决定要不要立刻重新拉
export function invalidateWorkflowFields(name) {
  generation += 1;
  if (name) {
    cache.delete(name);
    pending.delete(name);
  } else {
    cache.clear();
    pending.clear();
  }
}

// 工作流配置保存 / 增删 / 排序后，后端字段定义可能已经变了，缓存必须作废，
// 否则节点面板会一直拿到旧字段，只有刷新页面才能看到新配置
window.addEventListener("infinite-canvas:workflows-changed", () => {
  invalidateWorkflowFields();
});

// 字段的稳定标识：节点 id + 参数名。节点面板拿它当 v-for 的 key、
// 也用它区分「提示词框」和「其余参数」，任何来源的字段都必须先过这一步
export function withFieldIds(list) {
  return (list || []).map((field) => ({ ...field, id: `${field.nodeId}.${field.key}` }));
}

async function requestFields(name) {
  const gen = generation;
  try {
    const response = await fetch(
      `/infinite_canvas/api/workflows/${encodeURIComponent(name)}/fields`
    );
    const data = await response.json();
    const fields = withFieldIds(data.fields);
    // 请求期间配置又被改了：这份结果已经过期，别写回缓存
    if (gen === generation) cache.set(name, fields);
    return fields;
  } catch {
    // 请求失败时退回上一次的结果（已被失效就返回空）
    return cache.get(name) || [];
  }
}

export function loadWorkflowFields(name) {
  if (!name) return Promise.resolve([]);
  const cached = cache.get(name);
  if (cached) return Promise.resolve(cached);
  // 已经有一次相同的请求在路上，直接等它，不再发第二次
  const inflight = pending.get(name);
  if (inflight) return inflight;
  const promise = requestFields(name).finally(() => {
    // 期间可能被新的请求顶替，只清理自己这一条
    if (pending.get(name) === promise) pending.delete(name);
  });
  pending.set(name, promise);
  return promise;
}

// 同步取缓存：没有加载过返回 null，调用方据此决定要不要异步补
export function cachedWorkflowFields(name) {
  if (!name) return null;
  return cache.get(name) || null;
}
