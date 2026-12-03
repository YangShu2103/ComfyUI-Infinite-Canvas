<template>
  <FloatingWindow v-if="visible" :title="title" width="92vw" height="86vh" @close="close">
    <div class="am">
      <!-- 顶部：input / output 切换 + 刷新 / 搜索 / 批量管理 -->
      <header class="am-bar">
        <div class="am-tabs">
          <button
            type="button"
            :class="{ 'is-active': kind === 'input' }"
            @click="setKind('input')"
          >
            input
          </button>
          <button
            type="button"
            :class="{ 'is-active': kind === 'output' }"
            @click="setKind('output')"
          >
            output
          </button>
        </div>
        <span class="am-total">
          {{ assets.length }} / {{ total }} 个素材{{ batch ? " · 单击多选、Shift 连选、Ctrl/⌘ + Shift 补充连选" : "" }}
        </span>

        <div class="am-actions">
          <button
            v-if="batch"
            class="am-btn"
            type="button"
            :disabled="!loadedKeys.length"
            @click="selectAll"
          >
            全选
          </button>
          <button
            v-if="batch"
            class="am-btn is-danger"
            type="button"
            :disabled="!selected.size"
            @click="removeSelected"
          >
            删除{{ selected.size ? `（${selected.size}）` : "" }}
          </button>
          <button
            v-if="batch"
            class="am-btn"
            type="button"
            :disabled="!selected.size"
            @click="downloadSelected"
          >
            下载{{ selected.size ? `（${selected.size}）` : "" }}
          </button>
          <input
            v-model="query"
            class="am-search"
            type="search"
            placeholder="搜索素材名称"
            spellcheck="false"
            @input="onSearchInput"
          />
          <button class="am-btn" type="button" title="刷新列表" @click="reload">
            刷新
          </button>
          <button
            class="am-btn"
            type="button"
            :class="{ 'is-active': batch }"
            @click="toggleBatch"
          >
            {{ batch ? "退出管理" : "批量管理" }}
          </button>
        </div>
      </header>

      <div class="am-body">
        <!-- 左侧：文件类型 + 数量（可收起） -->
        <aside class="am-side" :class="{ 'is-collapsed': !sideOpen }">
          <button
            class="am-side-toggle"
            type="button"
            :title="sideOpen ? '收起分类' : '展开分类'"
            @click="sideOpen = !sideOpen"
          >
            {{ sideOpen ? "‹" : "›" }}
          </button>
          <div v-if="sideOpen" class="am-side-inner">
            <span class="am-side-title">文件类型</span>
            <button
              v-for="cat in CATEGORIES"
              :key="cat.value"
              class="am-cat"
              type="button"
              :class="{ 'is-active': category === cat.value }"
              @click="setCategory(cat.value)"
            >
              <span>{{ cat.label }}</span>
              <span class="am-cat-count">{{ counts[cat.value] ?? 0 }}</span>
            </button>
            <p class="am-side-tip">
              {{ kind }} 目录里的素材，点分类筛选，双击素材下载
            </p>
          </div>
        </aside>

        <!-- 中间：文件视图 -->
        <section ref="gridEl" class="am-grid" @scroll="onGridScroll">
          <div
            v-for="file in assets"
            :key="assetKey(file)"
            class="am-cell"
            :class="{
              'is-active': activeKey === assetKey(file),
              'is-selected': selected.has(assetKey(file)),
              'is-text': file.category === 'text',
            }"
            :title="file.filename"
            @click="selectFile(file, $event)"
            @dblclick="downloadOne(file)"
          >
            <img
              v-if="showThumb(file)"
              :src="thumbUrl(file)"
              alt=""
              loading="lazy"
              decoding="async"
              @error="markThumbFailed(file)"
            />
            <span v-else class="am-ext">{{ extOf(file.filename) }}</span>
            <span v-if="file.category === 'video'" class="am-badge">▶</span>
            <span v-else-if="file.category === 'audio'" class="am-badge is-audio">♪</span>
            <span class="am-name">{{ file.filename }}</span>
            <label v-if="batch" class="am-check" @click.stop>
              <input
                type="checkbox"
                :checked="selected.has(assetKey(file))"
                @change="toggleSelect(file)"
              />
            </label>
          </div>

          <p v-if="loading" class="am-hint">加载中…</p>
          <p v-else-if="loadingMore" class="am-hint">加载中…</p>
          <p v-else-if="!assets.length" class="am-hint">
            {{ query ? "没有匹配的素材" : "这个目录里还没有素材" }}
          </p>
          <p v-else-if="!hasMore" class="am-hint">已加载全部 {{ total }} 个</p>
        </section>

        <!-- 右侧：上方预览（操作图标浮在右上角），下方提示词 -->
        <aside class="am-right">
          <section class="am-preview">
            <div class="am-preview-body">
              <template v-if="activeFile">
                <video
                  v-if="activeFile.category === 'video'"
                  :src="assetUrl(activeFile)"
                  controls
                  playsinline
                />
                <audio
                  v-else-if="activeFile.category === 'audio'"
                  :src="assetUrl(activeFile)"
                  controls
                />
                <!-- 文本素材没有画面，直接把正文铺在预览区 -->
                <pre v-else-if="activeFile.category === 'text'" class="am-preview-text">{{ previewText || "读取中…" }}</pre>
                <img v-else :src="assetUrl(activeFile)" :alt="activeFile.filename" />

                <!-- 下载 / 删除：浮在预览区右上角 -->
                <div class="am-preview-tools">
                  <button
                    v-if="activeFile.category === 'text'"
                    type="button"
                    title="复制文本"
                    :disabled="!previewText"
                    @click="copyPreviewText"
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                      <rect
                        x="9"
                        y="9"
                        width="11"
                        height="11"
                        rx="2.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                      />
                      <path
                        d="M15 6.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                  <button type="button" title="下载" @click="downloadOne(activeFile)">
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                      <path
                        d="M12 4v10m0 0l-4-4m4 4l4-4M5 19h14"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    class="is-danger"
                    type="button"
                    title="删除"
                    @click="removeFiles([activeFile])"
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                      <path
                        d="M4 7h16M9 7V5h6v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </button>
                </div>
              </template>
              <p v-else class="am-hint">点击中间素材查看预览</p>
            </div>

            <!-- 文件名与信息放在预览下方 -->
            <footer v-if="activeFile" class="am-preview-meta">
              <span class="am-preview-name" :title="activeFile.filename">
                {{ activeFile.filename }}
              </span>
              <span class="am-preview-sub">
                {{ activeFile.subfolder || "根目录" }} · {{ kind }} ·
                {{ formatSize(activeFile.size) }} ·
                {{ formatTime(activeFile.updated) }}
              </span>
            </footer>
          </section>

          <section class="am-prompt">
            <header class="am-prompt-head">
              <span>提示词</span>
              <button v-if="promptText" type="button" @click="copyPrompt">复制</button>
            </header>
            <div v-if="promptText" class="am-prompt-body">{{ promptText }}</div>
            <p v-else class="am-hint">
              {{ metaLoading ? "读取中…" : activeFile ? "这个文件没有提示词信息" : "先选择一个素材" }}
            </p>
          </section>
        </aside>
      </div>

      <p v-if="message" class="am-msg">{{ message }}</p>
    </div>
  </FloatingWindow>
</template>

<script>
export const meta = { key: "assets", title: "资产管理", order: 2 };
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import FloatingWindow from "../FloatingWindow/index.vue";
import { closeDialog, isDialogOpen } from "../../stores/dialogs.js";

const key = "assets";
const title = "资产管理";
const visible = computed(() => isDialogOpen(key));

const CATEGORIES = [
  { value: "all", label: "全部" },
  { value: "photo", label: "图片" },
  { value: "video", label: "视频" },
  { value: "audio", label: "音频" },
  { value: "text", label: "文本" },
];

const kind = ref("input");
const category = ref("all");
const query = ref("");
const sideOpen = ref(true);
const batch = ref(false);

const PAGE_LIMIT = 60;
const assets = ref([]);
const total = ref(0);
const counts = ref({});
const loading = ref(false);
const loadingMore = ref(false);
const exhausted = ref(false);
const gridEl = ref(null);
const hasMore = computed(() => !exhausted.value && assets.value.length < total.value);

const activeFile = ref(null);
const activeKey = computed(() => (activeFile.value ? assetKey(activeFile.value) : ""));

// 文本素材的预览正文：选中时按文件地址读一份，只截前 5 万字
const PREVIEW_TEXT_CHARS = 50000;
const previewText = ref("");
let previewSeq = 0;

async function loadPreviewText(file) {
  const seq = ++previewSeq;
  try {
    const res = await fetch(assetUrl(file));
    if (!res.ok) return;
    const raw = await res.text();
    if (seq === previewSeq) previewText.value = raw.slice(0, PREVIEW_TEXT_CHARS);
  } catch {
    /* 读不到就停在占位文案 */
  }
}

watch(activeFile, (file) => {
  previewText.value = "";
  if (file && file.category === "text") loadPreviewText(file);
});
const metaData = ref(null);
const metaLoading = ref(false);
// 后端已从内嵌工作流里挑出「提示词」节点，前端直接展示原文
const promptText = computed(() => metaData.value?.prompt_text || "");

// 选中集合用 Set，改动后整体替换才能触发响应式更新
const selected = ref(new Set());
// 勾选锚点：Shift 连选的起点
let anchorIndex = -1;
const loadedKeys = computed(() => assets.value.map(assetKey));

const message = ref("");
let messageTimer = 0;
let searchTimer = 0;

function toast(text) {
  message.value = text;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => (message.value = ""), 2600);
}

watch(
  visible,
  (on) => {
    if (on) {
      kind.value = "input";
      category.value = "all";
      query.value = "";
      batch.value = false;
      selected.value = new Set();
      anchorIndex = -1;
      activeFile.value = null;
      metaData.value = null;
      reload();
    }
  },
  { immediate: true }
);

watch([kind, category], () => {
  if (visible.value) reload();
});

async function fetchAssets(offset, q = query.value) {
  const params = new URLSearchParams({
    type: kind.value,
    category: category.value,
    offset: String(offset),
    limit: String(PAGE_LIMIT),
  });
  if (q) params.set("q", q);
  const response = await fetch(`/infinite_canvas/api/library/assets?${params.toString()}`);
  return response.json();
}

async function reload() {
  await Promise.all([loadFirstPage(), loadCounts()]);
}

async function loadFirstPage() {
  loading.value = true;
  const snapshot = `${kind.value}/${category.value}/${query.value}`;
  try {
    const data = await fetchAssets(0, query.value);
    // 期间切了目录/分类/搜索词，这一页结果作废
    if (snapshot !== `${kind.value}/${category.value}/${query.value}`) return;
    assets.value = data.files || [];
    total.value = Number(data.total) || assets.value.length;
    exhausted.value = false;
    if (activeFile.value && !assets.value.some((f) => assetKey(f) === activeKey.value)) {
      activeFile.value = null;
      metaData.value = null;
    }
  } catch {
    assets.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
    nextTick(() => {
      if (gridEl.value) gridEl.value.scrollTop = 0;
    });
  }
}

// 左侧分类计数：每类只取一条，用 total 当数量
async function loadCounts() {
  const q = query.value;
  const snapshotKind = kind.value;
  const results = await Promise.all(
    CATEGORIES.map(async (cat) => {
      const params = new URLSearchParams({
        type: snapshotKind,
        category: cat.value,
        offset: "0",
        limit: "1",
      });
      if (q) params.set("q", q);
      try {
        const response = await fetch(`/infinite_canvas/api/library/assets?${params.toString()}`);
        const data = await response.json();
        return [cat.value, Number(data.total) || 0];
      } catch {
        return [cat.value, 0];
      }
    })
  );
  if (snapshotKind === kind.value) counts.value = Object.fromEntries(results);
}

async function loadMore() {
  if (loading.value || loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  const snapshot = `${kind.value}/${category.value}/${query.value}`;
  try {
    const data = await fetchAssets(assets.value.length, query.value);
    if (snapshot !== `${kind.value}/${category.value}/${query.value}`) return;
    const seen = new Set(loadedKeys.value);
    for (const file of data.files || []) {
      const fileKey = assetKey(file);
      if (!seen.has(fileKey)) {
        seen.add(fileKey);
        assets.value.push(file);
      }
    }
    total.value = Number(data.total) || total.value;
    if (!(data.files || []).length) exhausted.value = true;
  } catch {
    // 失败就停在当前页，下次滚动再试
  } finally {
    loadingMore.value = false;
  }
}

function onGridScroll(event) {
  const el = event.currentTarget;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 180) loadMore();
}

function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (visible.value) reload();
  }, 350);
}

function setKind(next) {
  if (kind.value === next) return;
  kind.value = next;
  category.value = "all";
  activeFile.value = null;
  metaData.value = null;
  selected.value = new Set();
  anchorIndex = -1;
}

function setCategory(next) {
  if (category.value === next) return;
  category.value = next;
  selected.value = new Set();
  anchorIndex = -1;
}

function toggleBatch() {
  batch.value = !batch.value;
  if (!batch.value) {
    selected.value = new Set();
    anchorIndex = -1;
  }
}

function selectAll() {
  selected.value = new Set(loadedKeys.value);
  anchorIndex = 0;
}

function toggleSelect(file) {
  const next = new Set(selected.value);
  const fileKey = assetKey(file);
  if (next.has(fileKey)) next.delete(fileKey);
  else next.add(fileKey);
  selected.value = next;
  anchorIndex = assets.value.indexOf(file);
}

function refsOf(files) {
  return files.map((file) => ({
    type: file.type || kind.value,
    subfolder: file.subfolder || "",
    filename: file.filename,
  }));
}

async function removeFiles(files) {
  if (!files.length) return;
  const names = files.length > 1 ? `${files.length} 个素材` : files[0].filename;
  if (!window.confirm(`确定删除 ${names}？删除后无法恢复。`)) return;
  try {
    const response = await fetch("/infinite_canvas/api/library/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refs: refsOf(files) }),
    });
    const data = await response.json();
    toast(`已删除 ${Number(data.removed) || 0} 个素材`);
    const removedKeys = new Set(files.map(assetKey));
    if (activeFile.value && removedKeys.has(assetKey(activeFile.value))) {
      activeFile.value = null;
      metaData.value = null;
    }
    selected.value = new Set();
    anchorIndex = -1;
    await reload();
  } catch {
    toast("删除失败，请重试");
  }
}

function removeSelected() {
  const files = assets.value.filter((file) => selected.value.has(assetKey(file)));
  removeFiles(files);
}

async function downloadFiles(files) {
  if (!files.length) return;
  if (files.length === 1) {
    downloadOne(files[0]);
    return;
  }
  try {
    const response = await fetch("/infinite_canvas/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refs: refsOf(files), name: `${kind.value}-assets` }),
    });
    if (!response.ok) {
      toast("打包失败");
      return;
    }
    const blob = await response.blob();
    triggerDownload(blob, `${kind.value}-assets.zip`);
  } catch {
    toast("打包失败，请重试");
  }
}

function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 交给浏览器下载后再释放
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function downloadOne(file) {
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    // 同名文件重新生成后，避免下载到浏览器缓存里的旧文件
    v: String(file.updated || 0),
  });
  const anchor = document.createElement("a");
  anchor.href = `/view?${params.toString()}`;
  anchor.download = file.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function downloadSelected() {
  downloadFiles(assets.value.filter((file) => selected.value.has(assetKey(file))));
}

async function selectFile(file, event) {
  // 批量管理时，点整块预览就等于勾选，不必精确点左上角的小框
  const index = assets.value.indexOf(file);
  if (batch.value) {
    if (event?.shiftKey && anchorIndex >= 0 && index >= 0) {
      // Shift：从锚点到当前格子的连续区间（同时按住 Ctrl/⌘ 则并入已选）
      const from = Math.min(anchorIndex, index);
      const to = Math.max(anchorIndex, index);
      const keys = assets.value.slice(from, to + 1).map((item) => assetKey(item));
      selected.value = new Set(
        event.ctrlKey || event.metaKey ? [...selected.value, ...keys] : keys
      );
    } else {
      toggleSelect(file);
      anchorIndex = index;
    }
  }
  activeFile.value = file;
  metaData.value = null;
  metaLoading.value = true;
  const params = new URLSearchParams({
    type: file.type || kind.value,
    subfolder: file.subfolder || "",
    filename: file.filename,
  });
  try {
    const response = await fetch(`/infinite_canvas/api/library/meta?${params.toString()}`);
    const data = await response.json();
    // 响应回来时可能已经点了别的素材
    if (activeFile.value && assetKey(activeFile.value) === assetKey(file)) {
      metaData.value = data && !data.error ? data : null;
    }
  } catch {
    if (activeFile.value && assetKey(activeFile.value) === assetKey(file)) metaData.value = null;
  } finally {
    metaLoading.value = false;
  }
}

// 页面嵌在 ComfyUI 的 iframe 里时，navigator.clipboard 常被权限策略拦掉，
// 这里退回隐藏 textarea + execCommand 的老办法
function fallbackCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-9999px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, area.value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

// 统一的写剪贴板入口：优先异步 API，被拦就退回 execCommand
async function writeClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 落到下面的兜底
    }
  }
  return fallbackCopy(text);
}

async function copyPrompt() {
  const text = promptText.value;
  if (!text) return;
  toast((await writeClipboard(text)) ? "提示词已复制" : "复制失败");
}

// 文本素材：把预览区读到的正文复制走
async function copyPreviewText() {
  if (!previewText.value) return;
  toast((await writeClipboard(previewText.value)) ? "文本已复制" : "复制失败");
}

function close() {
  closeDialog(key);
}

function assetKey(file) {
  return `${file.type}/${file.subfolder}/${file.filename}`;
}

function canThumb(file) {
  return file.category === "photo" || file.category === "video";
}

const thumbFailed = ref({});

function showThumb(file) {
  return canThumb(file) && !thumbFailed.value[assetKey(file)];
}

function markThumbFailed(file) {
  thumbFailed.value = { ...thumbFailed.value, [assetKey(file)]: true };
}

// 网格用 320 档位缩略图，源文件更新后靠 v=mtime 拿到新图
function thumbUrl(file, size = 320) {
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

// 原图地址：预览、下载用；v=mtime 避免同名文件被覆盖后播到旧内容
function assetUrl(file) {
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    v: String(file.updated || 0),
  });
  return `/view?${params.toString()}`;
}

function extOf(name) {
  return (name.split(".").pop() || "?").toUpperCase().slice(0, 4);
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(value) {
  if (!value) return "-";
  const date = new Date(value * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

onBeforeUnmount(() => {
  clearTimeout(messageTimer);
  clearTimeout(searchTimer);
});
</script>

<style scoped>
.am {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.am-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--c-line);
}

.am-tabs {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: var(--c-input-bg);
}

.am-tabs button {
  padding: 5px 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
  font-size: 12px;
  cursor: pointer;
}

.am-tabs button.is-active {
  background: color-mix(in srgb, var(--c-accent) 16%, transparent);
  color: var(--c-accent);
}

.am-total {
  color: var(--c-muted);
  font-size: 12px;
}

.am-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.am-btn {
  padding: 5px 10px;
  border: 1px solid var(--c-line);
  border-radius: 7px;
  background: var(--c-input-bg);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
}

.am-btn:hover:not(:disabled) {
  border-color: var(--c-border-strong);
}

.am-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.am-btn.is-active {
  border-color: color-mix(in srgb, var(--c-accent) 55%, transparent);
  color: var(--c-accent);
}

.am-btn.is-danger {
  border-color: var(--c-danger-line);
  color: var(--c-danger);
}

.am-search {
  width: 180px;
  padding: 5px 10px;
  border: 1px solid var(--c-line);
  border-radius: 7px;
  background: var(--c-input-bg);
  color: var(--c-text);
  font-size: 12px;
  outline: none;
}

.am-search:focus {
  border-color: var(--c-border-strong);
}

.am-body {
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
}

/* 左侧分类 */
.am-side {
  position: relative;
  flex: 0 0 auto;
  width: 190px;
  padding: 12px 10px 12px 12px;
  border-right: 1px solid var(--c-line);
  transition: width 0.15s;
}

.am-side.is-collapsed {
  width: 30px;
  padding: 12px 0;
}

.am-side-toggle {
  position: absolute;
  top: 10px;
  right: 6px;
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.am-side.is-collapsed .am-side-toggle {
  position: static;
  margin: 0 auto;
}

.am-side-inner {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.am-side-title {
  margin-bottom: 6px;
  padding-right: 20px;
  color: var(--c-muted);
  font-size: 12px;
}

.am-cat {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--c-input-bg);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
}

.am-cat:hover {
  border-color: var(--c-line);
}

.am-cat.is-active {
  border-color: color-mix(in srgb, var(--c-accent) 40%, transparent);
  color: var(--c-accent);
}

.am-cat-count {
  color: var(--c-muted);
  font-size: 11px;
}

.am-cat.is-active .am-cat-count {
  color: var(--c-accent);
}

.am-side-tip {
  margin: 10px 2px 0;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.6;
}

/* 中间网格 */
.am-grid {
  flex: 1 1 auto;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  align-content: start;
  gap: 10px;
  padding: 12px;
  overflow-y: auto;
}

.am-cell {
  position: relative;
  padding-top: 100%;
  overflow: hidden;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  /* 透明区域透出棋盘格：带蒙板的图片能直接看出涂抹范围 */
  background-color: var(--c-surface-2);
  background-image:
    linear-gradient(
      45deg,
      rgba(255, 255, 255, 0.14) 25%,
      transparent 25%,
      transparent 75%,
      rgba(255, 255, 255, 0.14) 75%
    ),
    linear-gradient(
      45deg,
      rgba(255, 255, 255, 0.14) 25%,
      transparent 25%,
      transparent 75%,
      rgba(255, 255, 255, 0.14) 75%
    );
  background-size: 12px 12px;
  background-position: 0 0, 6px 6px;
  cursor: pointer;
}

/* 正在预览：中性描边；批量勾选：黄色描边，和画布管理保持一致 */
.am-cell.is-active {
  border-color: color-mix(in srgb, var(--c-text) 45%, transparent);
}

.am-cell.is-selected {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--c-accent) 45%, transparent);
}

.am-cell > img,
.am-cell > .am-ext {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.am-cell > img {
  object-fit: cover;
}

.am-ext {
  display: grid;
  place-items: center;
  color: var(--c-muted);
  font-size: 12px;
  letter-spacing: 0.06em;
}
/* 文本素材没有透明通道，去掉棋盘格底 */
.am-cell.is-text {
  background-image: none;
  background-color: var(--c-surface-3);
}

.am-badge {
  position: absolute;
  right: 6px;
  top: 5px;
  color: rgba(255, 255, 255, 0.85);
  font-size: 11px;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.8);
}

.am-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 12px 7px 5px;
  overflow: hidden;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
  color: #ededf2;
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.am-check {
  position: absolute;
  left: 6px;
  top: 6px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: rgba(16, 16, 20, 0.75);
}

/* 和画布管理的选择框同一套：黄色实心 + 勾 */
.am-check input {
  position: relative;
  width: 14px;
  height: 14px;
  margin: 0;
  border: 1px solid var(--c-border-strong);
  border-radius: 4px;
  background: var(--c-surface-2);
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}

.am-check input:hover {
  border-color: var(--c-border-strong);
}

.am-check input:checked {
  border-color: var(--accent-yellow);
  background: var(--accent-yellow);
}

.am-check input:checked::after {
  content: "";
  position: absolute;
  left: 3px;
  top: 0;
  width: 5px;
  height: 8px;
  border: solid var(--c-on-accent);
  border-width: 0 2px 2px 0;
  transform: rotate(42deg);
}

/* 右侧：预览 + 工作流 JSON */
.am-right {
  flex: 0 0 auto;
  width: 340px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--c-line);
}

.am-preview {
  flex: 1 1 58%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 10px 12px;
}

.am-preview-tools {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  gap: 6px;
}

.am-preview-tools button {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 7px;
  background: rgba(16, 16, 20, 0.72);
  color: #fff;
  cursor: pointer;
  backdrop-filter: blur(6px);
}

.am-preview-tools button:hover {
  background: rgba(32, 32, 40, 0.9);
}
/* 文本还在读取时复制按钮不可用 */
.am-preview-tools button:disabled {
  opacity: 0.4;
  cursor: default;
}
.am-preview-tools button:disabled:hover {
  background: rgba(16, 16, 20, 0.72);
}

.am-preview-tools button.is-danger {
  border-color: rgba(255, 143, 143, 0.35);
  color: #ff8f8f;
}

.am-preview-body {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  overflow: hidden;
  border-radius: 10px;
  background: var(--c-surface-2);
}

/* 预览区高度由上下布局挤压决定，竖屏素材按比例放大后会顶破容器，
   这里用绝对定位把素材限制在预览区内部居中，避免 9:16 视频溢出 */
.am-preview-body img,
.am-preview-body video {
  position: absolute;
  inset: 0;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  margin: auto;
  object-fit: contain;
}

/* 大图预览同样透出棋盘格，蒙板区域一目了然 */
.am-preview-body img {
  background-color: var(--c-surface-2);
  background-image:
    linear-gradient(45deg, rgba(255, 255, 255, 0.14) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.14) 75%),
    linear-gradient(45deg, rgba(255, 255, 255, 0.14) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.14) 75%);
  background-size: 12px 12px;
  background-position: 0 0, 6px 6px;
}

.am-preview-body audio {
  width: 100%;
}
/* 文本素材：正文铺满预览区，长文件自己滚；顶部留出右上角下载/删除按钮的高度 */
.am-preview-text {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 38px 14px 14px;
  overflow: auto;
  color: var(--c-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

/* 文件名叠在预览下方，信息再下一行 */
.am-preview-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 10px;
}

.am-preview-name {
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.am-preview-sub {
  overflow: hidden;
  color: var(--c-muted);
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.am-prompt {
  flex: 1 1 42%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--c-line);
}

.am-prompt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  color: var(--c-muted);
  font-size: 12px;
}

.am-prompt-head button {
  padding: 3px 8px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-input-bg);
  color: var(--c-text);
  font-size: 11px;
  cursor: pointer;
}

.am-prompt-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 10px;
  overflow: auto;
  border-radius: 10px;
  background: var(--c-surface-2);
  color: var(--c-text);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

.am-hint {
  grid-column: 1 / -1;
  margin: 8px 0;
  color: var(--c-muted);
  font-size: 12px;
  text-align: center;
}

/* 右侧空态时别被网格的 grid-column 规则影响 */
.am-preview-body .am-hint,
.am-prompt .am-hint {
  grid-column: auto;
}

.am-msg {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  padding: 7px 14px;
  border: 1px solid var(--c-line);
  border-radius: 9px;
  background: color-mix(in srgb, var(--c-surface) 95%, transparent);
  color: var(--c-text);
  font-size: 12px;
}
</style>
