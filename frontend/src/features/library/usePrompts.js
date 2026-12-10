import { computed, ref } from "vue";
import { PROMPT_DRAG_TYPE } from "../../shared/assetDrag.js";
import { confirm } from "../../shared/confirm.js";
import { toast } from "../../shared/useToast.js";
import { useLibrary } from "./useLibrary.js";

const { captureActive, insertPrompt, targetCount } = useLibrary();

// 提示词收藏：列表、类型筛选、排序 / 改类型的拖拽、收藏框都在这里。
// 模块级单例：面板关掉再打开时数据还在，重新拉取只发生在必要时

export const prompts = ref([]);
// 提示词类型：目前固定三种，老数据没有 type 时按「通用」处理
export const PROMPT_TYPES = ["通用", "风格模块", "反推模版"];
export const promptType = ref("通用");
export const draftType = ref("通用");
export const draftName = ref("");
export const draft = ref("");
export const saving = ref(false);
// 正在重命名的那条提示词，以及输入框里的临时名称
export const editingId = ref("");
export const nameDraft = ref("");

export const promptTabs = computed(() => {
  const countOf = (type) =>
    prompts.value.filter((item) => (item.type || "通用") === type).length;
  // 「全部」放在最后，三种类型按通用 → 风格模块 → 反推模版排列
  return [
    ...PROMPT_TYPES.map((type) => ({ value: type, label: type, count: countOf(type) })),
    { value: "", label: "全部", count: prompts.value.length },
  ];
});

export const filteredPrompts = computed(() =>
  promptType.value
    ? prompts.value.filter((item) => (item.type || "通用") === promptType.value)
    : prompts.value
);

export const footerHint = computed(() => {
  if (!targetCount.value) return "未选中节点时，双击条目会复制到剪贴板";
  if (targetCount.value === 1) return "双击条目插入到选中的节点（框内全选可整段替换）";
  return `双击条目会同时插入到选中的 ${targetCount.value} 个节点`;
});

export async function loadPrompts() {
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts");
    const data = await response.json();
    prompts.value = data.prompts || [];
  } catch {
    prompts.value = [];
  }
}

export async function addPrompt() {
  const text = draft.value.trim();
  if (!text || saving.value) return;
  saving.value = true;
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: draftName.value.trim(), text, type: draftType.value }),
    });
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
    draft.value = "";
    draftName.value = "";
  } catch {
    // 接口不可用时保留输入内容，等下次重试
  } finally {
    saving.value = false;
  }
}

// 没有可写入的节点时，点击条目复制到剪贴板，结果走全局提示
export async function onPromptClick(item) {
  const result = await insertPrompt(item.text);
  if (result === "copied") toast("已复制到剪贴板");
  else if (result === "failed") toast.error("复制失败，请手动选择文本");
}

// 点条目前记住当前聚焦的输入框，双击插入时仍能按原光标位置写入；
// 这里不能 preventDefault，否则浏览器不会再发起原生拖拽
export function onItemMouseDown(event) {
  if (event.target.closest(".prompt-name-input")) return;
  captureActive();
}

// 点名称进入重命名；名称区域在整卡片里，必须阻止冒泡，否则会触发"插入提示词"
export function startRename(item) {
  editingId.value = item.id;
  nameDraft.value = item.name || "";
}

export function cancelRename(event) {
  editingId.value = "";
  event.target.blur();
}

// 失焦自动保存；名称没变就不发请求
export async function saveName(item) {
  if (editingId.value !== item.id) return;
  editingId.value = "";
  const name = nameDraft.value.trim();
  if (name === (item.name || "")) return;
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 改名失败保持原样，下次打开面板会重新拉取
  }
}

export async function removePrompt(item) {
  const ok = await confirm({
    title: `删除「${item.name || "未命名"}」？`,
    text: "这条收藏的提示词会一起删掉，无法恢复。",
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      { method: "DELETE" }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 删除失败就保持原样
  }
}

// ------------------------------------------------------------ 拖拽排序 / 改类型
export const dragId = ref("");
export const dropId = ref("");
export const dropAfter = ref(false);
export const typeDrop = ref("");

export function onPromptDragStart(event, item) {
  // 改名输入框里不启动拖拽，否则选词会被拖走
  if (editingId.value === item.id) {
    event.preventDefault();
    return;
  }
  dragId.value = item.id;
  dropId.value = "";
  typeDrop.value = "";
  // 允许拖到画布/节点上（copy）与面板内排序（move）两种落点
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("text/plain", item.id);
  // 画布和节点读这份数据：把提示词内容直接带过去，不依赖面板状态
  event.dataTransfer.setData(
    PROMPT_DRAG_TYPE,
    JSON.stringify({
      id: item.id,
      name: item.name || "",
      text: item.text || "",
      type: item.type || "通用",
    })
  );
  // 自定义拖拽影子：一张小卡片（名称 + 类型），热点放在顶部正中，
  // 卡片显示在光标正下方，既不挡光标也不挡类型胶囊
  const ghost = document.createElement("div");
  ghost.style.cssText =
    "position:fixed;top:-200px;left:-200px;width:190px;height:66px;pointer-events:none;";
  const card = document.createElement("div");
  card.style.cssText =
    "position:absolute;left:20px;top:20px;width:150px;height:30px;box-sizing:border-box;display:flex;align-items:center;gap:6px;padding:0 10px;border:1px solid var(--c-accent);border-radius:8px;background:var(--c-surface-3);color:var(--c-text);font-size:11px;box-shadow:0 6px 16px rgba(0,0,0,0.35);overflow:hidden;white-space:nowrap;";
  const name = document.createElement("span");
  name.style.cssText =
    "flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:600;";
  name.textContent = item.name || item.text.slice(0, 18) || "提示词";
  const tag = document.createElement("span");
  tag.style.cssText =
    "flex:0 0 auto;height:16px;padding:0 6px;border-radius:999px;background:var(--c-accent-weak);color:var(--c-accent-ink);font-size:10px;line-height:16px;";
  tag.textContent = item.type || "通用";
  card.append(name, tag);
  ghost.appendChild(card);
  document.body.appendChild(ghost);
  event.dataTransfer.setDragImage(ghost, 95, 0);
  requestAnimationFrame(() => ghost.remove());
}

export function onPromptDragOver(event, item) {
  if (!dragId.value || dragId.value === item.id) {
    dropId.value = "";
    return;
  }
  event.dataTransfer.dropEffect = "move";
  const rect = event.currentTarget.getBoundingClientRect();
  dropAfter.value = event.clientY > rect.top + rect.height / 2;
  dropId.value = item.id;
  typeDrop.value = "";
}

export function resetDrag() {
  dragId.value = "";
  dropId.value = "";
  typeDrop.value = "";
}

export async function onPromptDrop(event, item) {
  const movingId = dragId.value;
  const after = dropAfter.value;
  resetDrag();
  if (!movingId || movingId === item.id) return;
  await reorderPrompt(movingId, item.id, after);
}

async function reorderPrompt(movingId, targetId, after) {
  const list = prompts.value.slice();
  const from = list.findIndex((entry) => entry.id === movingId);
  if (from < 0) return;
  const [moved] = list.splice(from, 1);
  let to = list.findIndex((entry) => entry.id === targetId);
  if (to < 0) to = list.length;
  if (after) to += 1;
  list.splice(to, 0, moved);
  prompts.value = list;
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: list.map((entry) => entry.id) }),
    });
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 保存失败保持本地顺序，下次打开面板会重新拉取
  }
}

export function onTypeDragOver(event, value) {
  if (!dragId.value || !value) {
    typeDrop.value = "";
    return;
  }
  event.dataTransfer.dropEffect = "move";
  typeDrop.value = value;
  dropId.value = "";
}

export function onTypeDragLeave(event, value) {
  if (typeDrop.value === value) typeDrop.value = "";
}

export async function onTypeDrop(event, value) {
  const movingId = dragId.value;
  resetDrag();
  if (!movingId || !value) return;
  const item = prompts.value.find((entry) => entry.id === movingId);
  if (!item || (item.type || "通用") === value) return;
  await changePromptType(item, value);
}

async function changePromptType(item, type) {
  prompts.value = prompts.value.map((entry) =>
    entry.id === item.id ? { ...entry, type } : entry
  );
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type }),
      }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 失败时保留本地修改，下次打开面板会重新拉取
  }
}
