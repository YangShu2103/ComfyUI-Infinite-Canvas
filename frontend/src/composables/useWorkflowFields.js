// 工作流字段定义缓存：节点面板、预处理、拉线派生节点共用，避免同一工作流重复请求
const cache = new Map();

export async function loadWorkflowFields(name, force = false) {
  if (!name) return [];
  if (!force && cache.has(name)) return cache.get(name);
  try {
    const response = await fetch(
      `/infinite_canvas/api/workflows/${encodeURIComponent(name)}/fields`
    );
    const data = await response.json();
    const fields = (data.fields || []).map((field) => ({
      ...field,
      id: `${field.nodeId}.${field.key}`,
    }));
    cache.set(name, fields);
    return fields;
  } catch {
    return cache.get(name) || [];
  }
}

// 同步取缓存：没有加载过返回 null，调用方据此决定要不要异步补
export function cachedWorkflowFields(name) {
  if (!name) return null;
  return cache.get(name) || null;
}
