import { computed, ref } from "vue";
import { FILE_ASSET_DRAG_TYPE } from "../../shared/assetDrag.js";
import { closePreview } from "./useAssetPreview.js";

// 「最新素材」网格：拉取、分页、缩略图地址、多选拖拽都在这里。
// 模块级单例：面板关掉再打开保留滚动位置与选择，节点侧也能复用同一套地址规则

// 默认看 output（产出），可以切到 input
export const kind = ref("output");
// 二级分类：全部 / 图片 / 视频 / 音频
// 文本不在这里出现：画布里的资产库只放能拖出来建节点的媒体，
// 文本的管理和预览都放到「资产管理」对话框里
export const CATEGORIES = [
  { value: "all", label: "全部" },
  { value: "photo", label: "图片" },
  { value: "video", label: "视频" },
  { value: "audio", label: "音频" },
];
export const category = ref("all");
// 一次拉一页，滚到底自动加载下一页
const PAGE_LIMIT = 60;
export const assets = ref([]);
export const total = ref(0);
export const loading = ref(false);
export const loadingMore = ref(false);
const exhausted = ref(false);

export const hasMore = computed(() => !exhausted.value && assets.value.length < total.value);

function fetchAssets(offset, assetKind, assetCategory) {
  const params = new URLSearchParams({
    type: assetKind,
    category: assetCategory,
    offset: String(offset),
    limit: String(PAGE_LIMIT),
    // 画布里的资产库不展示文本文件，后端在分页前就剔掉，total 才不会多算
    hide: "text",
  });
  return fetch(`/infinite_canvas/api/library/assets?${params.toString()}`).then(
    (response) => response.json()
  );
}

export async function loadAssets() {
  loading.value = true;
  const currentKind = kind.value;
  const currentCategory = category.value;
  try {
    const data = await fetchAssets(0, currentKind, currentCategory);
    // 期间切了 input/output 或分类，这一页结果作废
    if (kind.value !== currentKind || category.value !== currentCategory) return;
    assets.value = data.files || [];
    total.value = Number(data.total) || assets.value.length;
    exhausted.value = false;
  } catch {
    assets.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

export async function loadMore() {
  if (loading.value || loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  const currentKind = kind.value;
  const currentCategory = category.value;
  try {
    const data = await fetchAssets(assets.value.length, currentKind, currentCategory);
    if (kind.value !== currentKind || category.value !== currentCategory) return;
    const next = data.files || [];
    // 服务端按修改时间排序，期间有新文件会让偏移量错位，按 key 去重
    const seen = new Set(assets.value.map(assetKey));
    for (const file of next) {
      const key = assetKey(file);
      if (!seen.has(key)) {
        seen.add(key);
        assets.value.push(file);
      }
    }
    total.value = Number(data.total) || total.value;
    if (!next.length) exhausted.value = true;
  } catch {
    // 拉取失败就停在当前这一页，下次滚动再试
  } finally {
    loadingMore.value = false;
  }
}

export function onGridScroll(event) {
  const el = event.currentTarget;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) loadMore();
}

export function setKind(next) {
  if (kind.value === next) return;
  kind.value = next;
  clearSelection();
}

export function setCategory(next) {
  if (category.value === next) return;
  category.value = next;
  clearSelection();
}

export function assetKey(file) {
  // 收藏素材没有 input/output 的概念，用「画布 + 画布内路径」当唯一键
  if (file.property) return `property/${file.canvas}/${file.refPath}`;
  return `${file.type}/${file.subfolder}/${file.filename}`;
}

// 图片和视频都有缩略图（视频是后端抽帧的封面），音频只有图标
function canThumb(file) {
  return file.category === "photo" || file.category === "video";
}

// 缩略图生成失败（比如服务器没装 PyAV/OpenCV 抽不了视频帧）时退回扩展名占位
export const thumbFailed = ref({});

export function showThumb(file) {
  return canThumb(file) && !thumbFailed.value[assetKey(file)];
}

export function markThumbFailed(file) {
  thumbFailed.value = { ...thumbFailed.value, [assetKey(file)]: true };
}

// 缩略图只用于网格展示；v= 用源文件的 mtime，源图更新后能拿到新缩略图
// size 是后端缩略图最长边档位：网格 320，悬停气泡放大展示用 640
export function thumbUrl(file, size = 320) {
  if (file.property) {
    const params = new URLSearchParams({
      canvas: file.canvas || "",
      path: file.refPath || "",
      size: String(size),
      v: String(file.updated || 0),
    });
    return `/infinite_canvas/api/library/property/thumb?${params.toString()}`;
  }
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    size: String(size),
    v: String(file.updated || 0),
    // 缩略图接口升级（保留 alpha），刷掉浏览器 immutable 缓存
    tv: "2",
  });
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

// 原图地址：拖到画布、预览视频时用；v=mtime 避免同名文件被覆盖后播到旧内容
export function assetUrl(file) {
  if (file.property) {
    const params = new URLSearchParams({
      canvas: file.canvas || "",
      path: file.refPath || "",
      v: String(file.updated || 0),
    });
    return `/infinite_canvas/api/library/property/file?${params.toString()}`;
  }
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    v: String(file.updated || 0),
  });
  return `/view?${params.toString()}`;
}

export function extOf(name) {
  return (name.split(".").pop() || "?").toUpperCase().slice(0, 4);
}

// ------------------------------------------------------------ 资产多选
export const selectedKeys = ref(new Set());
let anchorIndex = -1;

export function clearSelection() {
  if (!selectedKeys.value.size) return;
  selectedKeys.value = new Set();
  anchorIndex = -1;
}

export function onAssetClick(event, file, index) {
  const key = assetKey(file);
  if (event.shiftKey && anchorIndex >= 0) {
    // Shift：从锚点到当前格子的连续区间
    const start = Math.min(anchorIndex, index);
    const end = Math.max(anchorIndex, index);
    const next = new Set();
    for (let i = start; i <= end; i += 1) {
      const item = assets.value[i];
      if (item) next.add(assetKey(item));
    }
    selectedKeys.value = next;
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    // Ctrl / ⌘：逐张切换
    const next = new Set(selectedKeys.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selectedKeys.value = next;
    anchorIndex = index;
    return;
  }
  selectedKeys.value = new Set([key]);
  anchorIndex = index;
}

// 拖走的素材：拖的是已选中的素材且选中多张就一起拖走，否则只拖当前这张
export function pickedAssets(file) {
  const key = assetKey(file);
  return selectedKeys.value.has(key) && selectedKeys.value.size > 1
    ? assets.value.filter((item) => selectedKeys.value.has(assetKey(item)))
    : [file];
}

export function onAssetDragStart(event, file) {
  closePreview();
  const picked = pickedAssets(file);
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", picked.map((item) => item.filename).join("\n"));
  event.dataTransfer.setData(
    FILE_ASSET_DRAG_TYPE,
    JSON.stringify(
      picked.map((item) => ({
        filename: item.filename,
        subfolder: item.subfolder || "",
        type: item.type || kind.value,
      }))
    )
  );
  if (picked.length > 1) setDragStack(event, picked, file);
}

// 多选拖拽：把前几张素材的格子克隆出来叠成一小摞（图片、视频、音频各自保留原本的缩略图 / 角标），
// 右下角再标一下总张数
function setDragStack(event, files, dragged) {
  const cell = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!cell) return;
  const rect = cell.getBoundingClientRect();
  const size = Math.max(64, Math.min(120, rect.width || 96));
  const gap = 7;

  const wrapper = document.createElement("div");
  wrapper.style.cssText = [
    "position:fixed",
    "top:-1000px",
    "left:-1000px",
    `width:${size + gap * 2}px`,
    `height:${size + gap * 2}px`,
    "pointer-events:none",
  ].join(";");

  const cells = [...(cell.parentElement?.querySelectorAll(".asset-cell") || [])];
  const draggedKey = assetKey(dragged);
  // 先画另外几层，最后画当前拖的这张，保证它在最上面
  const others = files.filter((item) => assetKey(item) !== draggedKey).slice(0, 2);
  const layers = [...others, dragged];

  layers.forEach((file, i) => {
    const source =
      cells.find((el) => el.dataset.key === assetKey(file)) || (file === dragged ? cell : null);
    if (!source) return;
    const clone = source.cloneNode(true);
    clone.classList.remove("is-selected");
    // 拖拽影像要立刻截图，缩略图强制同步解码，避免叠出来的是空白块
    clone.querySelectorAll("img").forEach((img) => {
      img.loading = "eager";
      img.decoding = "sync";
    });
    clone.style.cssText = [
      "position:absolute",
      `left:${i * gap}px`,
      `top:${i * gap}px`,
      `width:${size}px`,
      `height:${size}px`,
      "margin:0",
      "padding-top:0",
      "border-radius:10px",
      "box-shadow:0 6px 18px rgba(0,0,0,.35)",
    ].join(";");
    wrapper.appendChild(clone);
  });

  const count = document.createElement("div");
  count.textContent = String(files.length);
  count.style.cssText = [
    "position:absolute",
    `right:0`,
    `bottom:0`,
    "min-width:20px",
    "height:20px",
    "padding:0 5px",
    "border-radius:999px",
    "background:var(--c-accent)",
    "color:var(--c-on-accent)",
    "font-size:11px",
    "font-weight:600",
    "line-height:20px",
    "text-align:center",
  ].join(";");
  wrapper.appendChild(count);

  document.body.appendChild(wrapper);
  event.dataTransfer.setDragImage(wrapper, size / 2, size / 2);
  setTimeout(() => wrapper.remove(), 0);
}
