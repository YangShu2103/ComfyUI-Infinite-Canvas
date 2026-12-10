import { computed, ref } from "vue";
import { toast } from "../../shared/useToast.js";
import { confirm, prompt } from "../../shared/confirm.js";
import { FILE_ASSET_DRAG_TYPE } from "../../shared/assetDrag.js";
import { closePreview } from "./useAssetPreview.js";

// 收藏资产（property）：按「property/<画布 id>/<分类>/…」用文件夹管理，分类树由后端返回。
// 模块级单例：画布切换、收藏事件都由外部调用这里的加载函数

const LAST_CANVAS_KEY = "infinite-canvas:last";
// current = 只看当前画布收藏，all = 所有画布（树根就是 property 目录）
export const scope = ref("current");
export const currentCanvasId = ref("");
export const propTree = ref([]);
export const expanded = ref(new Set());
export const activePath = ref("");
export const propAssets = ref([]);
export const propLoading = ref(false);
// 拖拽悬停中的分类，仅用于高亮
export const dropPath = ref("");

export function readCanvasId() {
  try {
    return localStorage.getItem(LAST_CANVAS_KEY) || "";
  } catch {
    return "";
  }
}

// 当前视野的根目录对应的 canvas 参数：全部画布时传空串
function scopeCanvas() {
  return scope.value === "current" ? currentCanvasId.value : "";
}

// 共享资产：不属于任何画布，所有画布的树里都能看到、都能往里拖素材
export const sharedTree = ref([]);

function sharedRootNode() {
  return {
    name: "_shared",
    label: "共享资产",
    count: sharedTree.value.reduce((sum, node) => sum + (node.count || 0), 0),
    children: sharedTree.value,
    shared: true,
  };
}

// 把一棵收藏树拍平；ctxCanvas 决定增删改落到哪个目录，base 是这棵树在 property 里的前缀
function flattenRows(nodes, depth, ctxCanvas, base, labelPath, out) {
  for (const node of nodes || []) {
    const real = base ? `${base}/${node.path}` : node.path;
    const label = node.label || node.name;
    const nextLabel = labelPath ? `${labelPath} / ${label}` : label;
    out.push({
      ...node,
      label,
      depth,
      path: real,
      ctx: { canvas: ctxCanvas, path: real },
      labelPath: nextLabel,
    });
    if (expanded.value.has(real)) {
      flattenRows(node.children, depth + 1, ctxCanvas, base, nextLabel, out);
    }
  }
}

export const canvasRootName = computed(
  () => canvasTitles.value[currentCanvasId.value] || currentCanvasId.value
);

// 树根：当前画布时是「画布自己的目录 + 共享资产」，全部画布时是「共享资产 + 各画布」
export const flatTree = computed(() => {
  const out = [];
  const addRoot = (node, ctxCanvas, ctxPath) => {
    out.push({
      ...node,
      label: node.label || node.name,
      depth: 0,
      root: true,
      path: ctxPath,
      ctx: { canvas: ctxCanvas, path: ctxPath },
      labelPath: node.label || node.name,
    });
  };
  const addSharedRows = () => {
    addRoot(sharedRootNode(), "", "_shared");
    flattenRows(sharedTree.value, 1, "", "_shared", "共享资产", out);
  };

  if (scope.value === "current") {
    if (!currentCanvasId.value) return [];
    addSharedRows();
    addRoot(
      {
        name: canvasRootName.value,
        label: canvasRootName.value,
        count: propTree.value.reduce((sum, node) => sum + (node.count || 0), 0),
        children: propTree.value,
      },
      currentCanvasId.value,
      ""
    );
    flattenRows(propTree.value, 1, currentCanvasId.value, "", canvasRootName.value, out);
    return out;
  }

  addSharedRows();
  for (const node of propTree.value) {
    const label = canvasTitles.value[node.name] || node.label || node.name;
    addRoot({ ...node, label }, "", node.path);
    flattenRows(node.children, 1, "", "", label, out);
  }
  return out;
});

// 画布 id → 画布名：「全部画布」时树根是各画布 id，换成名字更好认
export const canvasTitles = ref({});

export async function loadCanvasTitles() {
  try {
    const response = await fetch("/infinite_canvas/api/canvases");
    const data = await response.json();
    const map = {};
    for (const canvas of data.canvases || []) {
      if (canvas?.id) map[canvas.id] = canvas.name || canvas.id;
    }
    canvasTitles.value = map;
  } catch {
    canvasTitles.value = {};
  }
}

// 选中的分类：activePath 用于树高亮，activeCtx 是真实目录，activeLabel 是面包屑
export const activeCtx = ref({ canvas: "", path: "" });
export const activeLabel = ref("");

function collectPaths(nodes, base, out) {
  for (const node of nodes || []) {
    out.add(base ? `${base}/${node.path}` : node.path);
    collectPaths(node.children, base, out);
  }
  return out;
}

// 每个视野第一次拿到树时展开根目录，之后保留用户的展开/收起状态
let treeInitialized = false;
// 用户是否手动点过分类：点过就一直尊重他的选择，没点过就默认选中第一个
let pathChosen = false;

async function fetchTree(query) {
  try {
    const response = await fetch(`/infinite_canvas/api/library/property/tree${query}`);
    const data = await response.json();
    return data.tree || [];
  } catch {
    return [];
  }
}

export async function loadPropertyTree() {
  if (scope.value === "current" && !currentCanvasId.value) {
    propTree.value = [];
    sharedTree.value = [];
    propAssets.value = [];
    return;
  }
  if (!Object.keys(canvasTitles.value).length) loadCanvasTitles();
  const canvas = scopeCanvas();
  const query = canvas ? `?canvas=${encodeURIComponent(canvas)}` : "";
  const [own, shared] = await Promise.all([fetchTree(query), fetchTree("?shared=1")]);
  propTree.value = own;
  sharedTree.value = shared;

  // 展开状态按「真实路径」记，树变了要清掉已经不存在的路径
  const paths = collectPaths(own, "", new Set());
  collectPaths(shared, "_shared", paths);
  expanded.value = new Set([...expanded.value].filter((path) => paths.has(path)));
  if (!treeInitialized) {
    const first = new Set(own.map((node) => node.path));
    for (const node of shared) first.add(`_shared/${node.path}`);
    expanded.value = first;
    treeInitialized = true;
  }

  // 选中的分类没了就回退到第一个可选分类，根节点本身也可以选
  if (!pathChosen || (!paths.has(activePath.value) && activePath.value !== "")) {
    selectFirstFolder();
  } else if (activePath.value === "" && scope.value === "all") {
    selectFirstFolder();
  }
  await loadPropertyAssets();
}

// 默认选中第一个非根分类（没有就选中第一个根节点）
function selectFirstFolder() {
  pathChosen = false;
  const first = flatTree.value.find((row) => !row.root) || flatTree.value[0];
  if (!first) {
    activePath.value = "";
    activeCtx.value = { canvas: "", path: "" };
    activeLabel.value = "";
    return;
  }
  activePath.value = first.path;
  activeCtx.value = { ...first.ctx };
  activeLabel.value = first.labelPath;
}

export async function loadPropertyAssets() {
  const ctx = { ...activeCtx.value };
  const current = scope.value === "current";
  if (current && !currentCanvasId.value) {
    propAssets.value = [];
    return;
  }
  if (!ctx.canvas && !ctx.path) {
    propAssets.value = [];
    return;
  }
  propLoading.value = true;
  try {
    const params = new URLSearchParams({ canvas: ctx.canvas, path: ctx.path });
    const response = await fetch(`/infinite_canvas/api/library/property/assets?${params}`);
    const data = await response.json();
    // 期间切了分类，这次结果作废
    if (activeCtx.value.path !== ctx.path || activeCtx.value.canvas !== ctx.canvas) return;
    // 后端返回的 path 就是以 ctx 根目录为基准的相对路径，直接拿来用
    propAssets.value = (data.files || []).map((file) => ({
      ...file,
      property: true,
      canvas: ctx.canvas,
      refPath: file.path,
    }));
  } catch {
    propAssets.value = [];
  } finally {
    propLoading.value = false;
  }
}

export function setScope(next) {
  if (scope.value === next) return;
  scope.value = next;
  resetTreeState();
  if (next === "current") currentCanvasId.value = readCanvasId();
  else loadCanvasTitles();
  loadPropertyTree();
}

// 换画布 / 换视野时清掉选择与展开状态，重新从默认分类开始
export function resetTreeState() {
  activePath.value = "";
  activeCtx.value = { canvas: "", path: "" };
  activeLabel.value = "";
  expanded.value = new Set();
  treeInitialized = false;
  pathChosen = false;
}

export function selectFolder(row) {
  pathChosen = true;
  activePath.value = row.path;
  activeCtx.value = { ...row.ctx };
  activeLabel.value = row.labelPath;
  loadPropertyAssets();
  // 点有下级的分类顺手展开，收起交给左侧小箭头
  if (row.children?.length && !expanded.value.has(row.path)) toggleFolder(row);
}

export function toggleFolder(row) {
  // 根节点（画布 / 共享资产）始终展开，没有收起的概念
  if (row.root || !row.children?.length) return;
  const next = new Set(expanded.value);
  if (next.has(row.path)) next.delete(row.path);
  else next.add(row.path);
  expanded.value = next;
}

async function postProperty(action, payload) {
  try {
    const response = await fetch(`/infinite_canvas/api/library/property/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
      toast.error(data.error || "操作失败");
      return null;
    }
    return data;
  } catch {
    toast.error("操作失败");
    return null;
  }
}

// 新建分类：parent 行决定建在哪个目录（画布目录 / 共享资产）
export async function createFolder(parentRow) {
  const ctx = parentRow ? parentRow.ctx : activeCtx.value;
  if (!ctx.canvas && !ctx.path) {
    toast.info("先打开一个画布");
    return;
  }
  const name = await prompt({
    title: "新建分类",
    placeholder: "分类名称",
  });
  if (!name || !name.trim()) return;
  const data = await postProperty("folder", {
    canvas: ctx.canvas,
    path: ctx.path,
    name: name.trim(),
  });
  if (!data) return;
  if (ctx.path) expanded.value = new Set([...expanded.value, ctx.path]);
  pathChosen = true;
  await loadPropertyTree();
  toast("已新建分类");
}

export async function renameFolder(row) {
  // 画布 / 共享资产的根目录就是目录本身，改名会丢关联
  if (row.root) return;
  const name = await prompt({
    title: "分类改名",
    value: row.name,
    placeholder: "分类名称",
  });
  if (!name || !name.trim() || name.trim() === row.name) return;
  const data = await postProperty("rename", {
    canvas: row.ctx.canvas,
    path: row.ctx.path,
    name: name.trim(),
  });
  if (!data) return;
  // 选中的是这棵子树时，路径跟着改名
  const parent = row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
  const nextPath = parent ? `${parent}/${name.trim()}` : name.trim();
  if (activePath.value === row.path || activePath.value.startsWith(`${row.path}/`)) {
    activePath.value = activePath.value.replace(row.path, nextPath);
    pathChosen = false;
  }
  await loadPropertyTree();
}

export async function removeFolder(row) {
  // 已删除画布留下的收藏目录（orphan 根）也允许删：那是一整块无主资产，只能整体清掉
  if (row.root && !row.orphan) return;
  const name = row.label || row.name;
  const ok = await confirm({
    title: row.orphan ? `删除「${name}」的全部收藏？` : `删除分类「${name}」？`,
    text: row.orphan
      ? "这个画布已经删掉了，目录里的素材会一起删除，且无法恢复。"
      : "里面的收藏素材会一起删除，无法恢复。",
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  const data = await postProperty("remove", { canvas: row.ctx.canvas, path: row.ctx.path });
  if (!data) return;
  if (activePath.value === row.path || activePath.value.startsWith(`${row.path}/`)) {
    pathChosen = false;
  }
  await loadPropertyTree();
}

// 收藏：把 input/output 或另一个收藏目录里的文件复制进目标分类
export async function collectInto(ctx, refs) {
  if (!ctx || (!ctx.canvas && !ctx.path) || !refs.length) return;
  const data = await postProperty("add", {
    canvas: ctx.canvas,
    path: ctx.path,
    sources: refs,
  });
  if (!data) return;
  toast(data.skipped ? `已收藏，${data.skipped} 个跳过` : "已收藏");
  await loadPropertyTree();
}

// 画布上按住修饰键拖节点素材时不走 HTML5 拖放，拿不到 drop 事件：
// useGraph 在松手时把素材和坐标发过来，这里按落点找分类
export function onLibraryCollectHover(event) {
  // 指针手势没有 dragover，高亮只能由 useGraph 按落点算出来推过来
  dropPath.value = event.detail?.key || "";
}

export function onLibraryCollect(event) {
  const detail = event.detail || {};
  const refs = (detail.items || [])
    .filter((item) => item?.ref?.filename)
    .map((item) => ({
      filename: item.ref.filename,
      subfolder: item.ref.subfolder || "",
      type: item.ref.type || "output",
    }));
  if (!refs.length) return;
  const hit = document.elementFromPoint(detail.x, detail.y);
  // 落在分类行上：收藏进那一类；落在右侧网格上：收藏进当前选中的分类
  const rowPath = hit?.closest?.(".tree-row")?.dataset?.rowPath;
  if (rowPath) {
    const row = flatTree.value.find((item) => item.path === rowPath);
    // 画布 / 共享资产的根目录不是分类，不收素材
    if (row && !row.root) collectInto(row.ctx, refs);
    return;
  }
  if (hit?.closest?.(".manage-grid")) {
    if (!activeCtx.value.canvas && !activeCtx.value.path) return;
    collectInto(activeCtx.value, refs);
  }
}

export function onFolderDragOver(row) {
  // 画布根节点不是分类，不收素材
  if (row.root) return;
  dropPath.value = row.path;
}
export function onFolderDragLeave(row) {
  if (dropPath.value === row.path) dropPath.value = "";
}

// 拖到右侧收藏网格上 = 收藏到当前选中的分类
export const GRID_DROP = "__grid__";

export function onGridDragOver() {
  // 根节点（画布 / 共享资产）本身不是分类，不接
  if (!activeCtx.value.canvas && !activeCtx.value.path) return;
  dropPath.value = GRID_DROP;
}

export function onGridDragLeave(event) {
  // 在网格内部移动（格子之间）不算离开
  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
    return;
  }
  if (dropPath.value === GRID_DROP) dropPath.value = "";
}

export async function onGridDrop(event) {
  dropPath.value = "";
  // 从资源管理器 / 其他软件拖进来的文件，直接上传到当前选中的分类
  const files = dragFiles(event);
  if (files.length) {
    await uploadInto(activeCtx.value, files);
    return;
  }
  await collectInto(activeCtx.value, readDragRefs(event));
}

// 外部拖入的文件（内部拖拽走数据载荷，没有真实文件）
function dragFiles(event) {
  return Array.from(event.dataTransfer?.files || []);
}

export async function uploadInto(ctx, files) {
  if (!ctx || (!ctx.canvas && !ctx.path) || !files.length) return;
  const form = new FormData();
  form.append("canvas", ctx.canvas || "");
  form.append("path", ctx.path || "");
  for (const file of files) form.append("files", file, file.name);
  try {
    const response = await fetch("/infinite_canvas/api/library/property/upload", {
      method: "POST",
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(data.error || "收藏失败");
      return;
    }
    const saved = data.saved?.length || 0;
    if (saved) toast(`已收藏 ${saved} 个素材`);
    else toast.info("没有可收藏的素材");
    await loadPropertyTree();
  } catch {
    toast.error("收藏失败");
  }
}

// 从拖拽事件里取出素材引用（下方素材和收藏素材共用同一种载荷）
export function readDragRefs(event) {
  const raw = event.dataTransfer?.getData(FILE_ASSET_DRAG_TYPE);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (ref) => ref && (ref.path || ref.filename)
    );
  } catch {
    return [];
  }
}

export async function onFolderDrop(event, row) {
  dropPath.value = "";
  if (row.root) return;
  const files = dragFiles(event);
  if (files.length) {
    await uploadInto(row.ctx, files);
    return;
  }
  await collectInto(row.ctx, readDragRefs(event));
}

// 从收藏里拖出去：载荷带 property 标记，画布那边先复制进 input 再建节点
export function onPropertyDragStart(event, file) {
  closePreview();
  if (!event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", file.filename);
  event.dataTransfer.setData(
    FILE_ASSET_DRAG_TYPE,
    JSON.stringify([
      {
        type: "property",
        canvas: file.canvas,
        path: file.refPath,
        filename: file.filename,
      },
    ])
  );
}

// 收藏素材的右键菜单（重命名 / 删除）
export const fileMenu = ref(null);

export function openFileMenu(event, file) {
  closePreview();
  fileMenu.value = {
    file,
    x: Math.min(event.clientX, window.innerWidth - 130),
    y: Math.min(event.clientY, window.innerHeight - 90),
  };
}

export async function removePropertyFile(file) {
  fileMenu.value = null;
  // 格子被删掉后不会再触发 mouseleave，气泡得手动收
  closePreview();
  const ok = await confirm({
    title: `删除「${file.filename}」？`,
    text: "删除后无法恢复。",
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  const data = await postProperty("remove", { canvas: file.canvas, path: file.refPath });
  if (!data) return;
  closePreview();
  toast("已删除");
  await loadPropertyTree();
}

export async function renamePropertyFile(file) {
  fileMenu.value = null;
  closePreview();
  const dot = file.filename.lastIndexOf(".");
  const ext = dot > 0 ? file.filename.slice(dot) : "";
  const base = dot > 0 ? file.filename.slice(0, dot) : file.filename;
  const name = await prompt({
    title: "重命名素材",
    value: base,
    placeholder: "文件名",
  });
  if (!name || !name.trim() || name.trim() === base) return;
  // 沿用原扩展名：没有扩展名会被当成未知类型，素材就从列表里消失了
  const data = await postProperty("rename", {
    canvas: file.canvas,
    path: file.refPath,
    name: `${name.trim()}${ext}`,
  });
  if (!data) return;
  toast("已重命名");
  await loadPropertyAssets();
}
