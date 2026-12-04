<template>
  <FloatingWindow v-if="visible" :title="title" width="92vw" height="86vh" @close="close">
    <div class="wf-config">
      <aside class="wf-left">
        <!-- 只有本地开发调试（vite dev）才需要配置后端地址，打包上线后省略 -->
        <section v-if="showAddress" class="wf-block">
          <div class="wf-label">COMFYUI 后端地址</div>
          <div class="wf-addr">
            <input
              v-model="address"
              class="wf-input"
              placeholder="留空 = 当前 ComfyUI（自身）"
              spellcheck="false"
              @keydown.stop
            />
            <button v-if="address" class="wf-addr-clear" title="清空" @click="address = ''">
              ×
            </button>
          </div>
          <button class="wf-primary" type="button" :disabled="savingAddress" @click="saveAddress">
            保存
          </button>
          <div class="wf-hint">格式 host:port（留空即使用当前 ComfyUI）</div>
        </section>

        <section class="wf-block wf-grow">
          <div class="wf-label">工作流列表（拖动可调整顺序）</div>
          <div class="wf-list">
            <button
              v-for="(item, index) in workflows"
              :key="item.name"
              class="wf-item"
              :class="{
                'is-active': item.name === currentName,
                'is-dragging': dragIndex === index,
                'is-drop': dropIndex === index && dragIndex !== index,
              }"
              type="button"
              draggable="true"
              @dragstart="onDragStart($event, index)"
              @dragover.prevent="onDragOver($event, index)"
              @drop.prevent="onDrop($event, index)"
              @dragend="onDragEnd"
              @click="selectWorkflow(item.name)"
            >
              <svg class="wf-item-icon" width="14" height="14" viewBox="0 0 16 16" fill="none">
                <circle cx="4" cy="3.5" r="1.8" stroke="currentColor" stroke-width="1.3" />
                <circle cx="4" cy="12.5" r="1.8" stroke="currentColor" stroke-width="1.3" />
                <circle cx="12" cy="8" r="1.8" stroke="currentColor" stroke-width="1.3" />
                <path d="M4 5.3v5.4M5.8 3.5h2.4a1.8 1.8 0 0 1 1.8 1.8v1M5.8 12.5h2.4a1.8 1.8 0 0 0 1.8-1.8v-1" stroke="currentColor" stroke-width="1.3" />
              </svg>
              <span class="wf-item-name">{{ item.name }}</span>
              <span class="wf-item-meta">{{ item.nodes }} 个节点</span>
            </button>
            <div v-if="!workflows.length" class="wf-empty-list">还没有工作流，先上传一个</div>
          </div>
          <button class="wf-upload" type="button" @click="pickFile">上传工作流</button>
          <input ref="fileInput" type="file" accept=".json,application/json" multiple hidden @change="onFiles" />
        </section>

        <div v-if="message" class="wf-msg" :class="{ 'is-error': messageError }">{{ message }}</div>
      </aside>

      <section class="wf-right">
        <header class="wf-head">
          <div class="wf-head-info">
            <div class="wf-name">{{ currentName || "未选择工作流" }}</div>
            <div v-if="currentName" class="wf-sub">
              {{ nodeCount }} 个节点 · 已暴露 {{ fields.length }} 个字段
              <span v-if="fieldsDirty" class="wf-sub-dirty">· 未保存</span>
            </div>
          </div>
          <div class="wf-actions">
            <button
              v-if="currentName"
              class="wf-save"
              type="button"
              :disabled="!fieldsDirty"
              @click="saveFields"
            >
              保存配置
            </button>
            <button v-if="currentName" class="wf-danger" type="button" @click="removeWorkflow">
              删除
            </button>
          </div>
        </header>
        <div class="wf-body">
          <WorkflowPreview :workflow="currentWorkflow" :fields="fields" @inspect="openNodeFields" />

          <!-- 右侧就是这个工作流落到画布上之后节点的真实样子：
               预览区 + 参数面板 + 运行按钮，直接可以改参数、点运行试跑 -->
          <div ref="stageEl" class="wf-stage">
            <div v-if="!currentWorkflow" class="wf-stage-empty">选择左侧工作流查看节点预览</div>
            <div
              v-else-if="previewData"
              ref="stageInnerEl"
              class="wf-stage-inner"
              :style="{
                '--stage-scale': stageScale,
                '--stage-top': `${stageTop}px`,
                '--preview-panel-max': panelMax ? `${panelMax}px` : 'none',
              }"
            >
              <Node
                preview
                :id="previewNodeId"
                :data="previewData"
                :selected="true"
                :fields-override="previewFields"
              />
            </div>
          </div>

          <NodeFields
            :visible="!!inspecting"
            :node-id="inspecting"
            :node-type="inspectNode?.class_type || ''"
            :node="inspectNode"
            :fields="inspectFields"
            :title="inspectNode?.title || ''"
            @close="closeNodeFields"
            @change="applyNodeFields"
          />
        </div>
      </section>
    </div>
  </FloatingWindow>
</template>

<script>
export const meta = { key: "workflow", title: "工作流配置", order: 2 };
</script>

<script setup>
import { computed, onBeforeUnmount, provide, reactive, ref, watch } from "vue";
import FloatingWindow from "../FloatingWindow/index.vue";
import WorkflowPreview from "../WorkflowPreview/index.vue";
import NodeFields from "../WorkflowPreview/NodeFields.vue";
import Node from "../Node/index.vue";
import { closeDialog, isDialogOpen } from "../../stores/dialogs.js";
import { withFieldIds } from "../../composables/useWorkflowFields.js";

const key = "workflow";
const title = "工作流配置";
const visible = computed(() => isDialogOpen(key));

const API = "/infinite_canvas/api";

// 后端地址只在本地开发（vite dev）时可配置，打包上线按当前 ComfyUI 运行
const showAddress = import.meta.env.DEV;

const address = ref("");
const workflows = ref([]);
const currentName = ref("");
const currentWorkflow = ref(null);
const savingAddress = ref(false);
const fileInput = ref(null);

// 拖拽排序状态
const dragIndex = ref(-1);
const dropIndex = ref(-1);

const message = ref("");
const messageError = ref(false);
let messageTimer = 0;

// 当前工作流暴露给画布的字段（保存到 <工作流名>.fields.json）
const fields = ref([]);
const fieldsDirty = ref(false);
// 字段细节弹窗（改类型 / 选项 / 取值范围）打开的是哪个节点
const inspecting = ref("");

// ---------------- 右侧节点预览 ----------------
// 直接复用画布上的 Node 组件，喂一份独立的 data：
// 参数写进 data.params、产物写进 data.media，和画布节点完全同一套结构
const previewNodeId = "wf-preview";
const previewData = ref(null);
const stageEl = ref(null);
const stageInnerEl = ref(null);
const stageScale = ref(1);
const stageTop = ref(30);
// 参数面板的高度上限（0 = 不限）。字段太多、缩到可读下限还放不下时才会用上
const panelMax = ref(0);

// 预览节点直接用内存里的字段，不再等保存：勾选 / 改类型 / 改标签都是即时的。
// 子弹窗回传的字段没有 default，这里按工作流的字面量补上，面板才有初始值；
// id 也必须补齐——节点面板靠它做 key 和「提示词框」的判定
const previewFields = computed(() => {
  const workflow = currentWorkflow.value;
  if (!workflow) return [];
  const list = fields.value.map((field) => {
    if (field.default !== undefined) return field;
    const inputs = (workflow[field.nodeId] || {}).inputs || {};
    return { ...field, default: inputs[field.key] };
  });
  return withFieldIds(list);
});

const nodeCount = computed(() =>
  currentWorkflow.value ? Object.keys(currentWorkflow.value).length : 0
);

const inspectNode = computed(() => {
  const node = currentWorkflow.value?.[inspecting.value];
  if (!node) return null;
  return {
    ...node,
    title: (node._meta && node._meta.title) || node.class_type || `#${inspecting.value}`,
  };
});

const inspectFields = computed(() =>
  fields.value.filter((field) => String(field.nodeId) === inspecting.value)
);

function notify(text, isError = false) {
  message.value = text;
  messageError.value = isError;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => {
    message.value = "";
  }, 2500);
}

async function request(path, options) {
  const response = await fetch(`${API}${path}`, options);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `请求失败（${response.status}）`);
  }
  if (data === null) throw new Error("接口无响应，请在 ComfyUI 中打开本页面");
  return data;
}

async function loadSettings() {
  try {
    const data = await request("/settings");
    address.value = data.comfy_address || "";
  } catch (err) {
    notify(err.message, true);
  }
}

async function saveAddress() {
  savingAddress.value = true;
  try {
    const data = await request("/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comfy_address: address.value.trim() }),
    });
    address.value = data.comfy_address || "";
    notify("地址已保存");
  } catch (err) {
    notify(err.message, true);
  } finally {
    savingAddress.value = false;
  }
}

// notifyChange：列表真的变了（上传 / 删除 / 排序回滚）才通知画布。
// 只是打开对话框刷新一遍列表时不用通知，否则所有展开的节点面板会被白刷一次
async function loadWorkflows(notifyChange = false) {
  try {
    const data = await request("/workflows");
    workflows.value = data.workflows || [];
    const exists = workflows.value.some((item) => item.name === currentName.value);
    if (!exists) {
      currentName.value = "";
      currentWorkflow.value = null;
      if (workflows.value.length) await selectWorkflow(workflows.value[0].name);
    }
    if (notifyChange) {
      // 让画布同步最新顺序 / 第一条工作流
      window.dispatchEvent(new CustomEvent("infinite-canvas:workflows-changed"));
    }
  } catch (err) {
    notify(err.message, true);
  }
}

// ---------------- 拖拽排序 ----------------
function onDragStart(event, index) {
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    // Firefox 需要写入数据才会真正开始拖拽
    event.dataTransfer.setData("text/plain", String(index));
  }
}

function onDragOver(event, index) {
  if (dragIndex.value < 0) return;
  event.dataTransfer.dropEffect = "move";
  dropIndex.value = index;
}

async function onDrop(event, index) {
  const from = dragIndex.value;
  dragIndex.value = -1;
  dropIndex.value = -1;
  if (from < 0 || from === index) return;

  const list = [...workflows.value];
  const [moved] = list.splice(from, 1);
  list.splice(index, 0, moved);
  workflows.value = list;

  try {
    const data = await request("/workflows/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: list.map((item) => item.name) }),
    });
    if (data.workflows) workflows.value = data.workflows;
    notify("顺序已保存");
    // 通知画布：新节点默认工作流跟着变
    window.dispatchEvent(new CustomEvent("infinite-canvas:workflows-changed"));
  } catch (err) {
    notify(err.message, true);
    await loadWorkflows(true);
  }
}

function onDragEnd() {
  dragIndex.value = -1;
  dropIndex.value = -1;
}

async function selectWorkflow(name) {
  try {
    const data = await request(`/workflows/${encodeURIComponent(name)}`);
    currentName.value = data.name;
    currentWorkflow.value = data.workflow;
    inspecting.value = "";
    resetPreview();
    await loadFields(name);
  } catch (err) {
    notify(err.message, true);
  }
}

// 每个工作流一份独立的节点数据：参数、产物都挂在它身上，切换工作流就重置
function resetPreview() {
  clearRunTimers();
  for (const key of Object.keys(runStates)) delete runStates[key];
  previewData.value = currentName.value
    ? {
        workflow: currentName.value,
        label: currentName.value,
        title: currentName.value,
        params: {},
        media: [],
        textHeights: {},
      }
    : null;
  measureStage();
}

async function loadFields(name) {
  try {
    const data = await request(`/workflows/${encodeURIComponent(name)}/fields`);
    fields.value = data.fields || [];
  } catch (err) {
    fields.value = [];
  }
  fieldsDirty.value = false;
}

// 子弹窗每次改动都回传该节点的完整字段表，这里替换掉旧的那一部分。
// 只改内存，不落盘：统一由顶部「保存配置」写回去，关弹窗不会偷偷保存
function applyNodeFields(list) {
  const nodeId = inspecting.value;
  const others = fields.value.filter((field) => String(field.nodeId) !== nodeId);
  fields.value = [...others, ...list];
  fieldsDirty.value = true;
}

function closeNodeFields() {
  inspecting.value = "";
}

// 点击图形预览里的节点：打开该节点的字段配置
function openNodeFields(nodeId) {
  if (!currentWorkflow.value?.[nodeId]) return;
  inspecting.value = String(nodeId);
}

async function saveFields() {
  if (!currentName.value) return;
  try {
    const data = await request(`/workflows/${encodeURIComponent(currentName.value)}/fields`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields.value }),
    });
    fields.value = data.fields || [];
    fieldsDirty.value = false;
    notify("配置已保存");
    // 通知画布：字段定义变了，缓存作废、开着的节点面板重新拉一次
    window.dispatchEvent(new CustomEvent("infinite-canvas:workflows-changed"));
  } catch (err) {
    notify(err.message, true);
  }
}

function isApiWorkflow(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const nodes = Object.values(data);
  return nodes.length > 0 && nodes.every((item) => item && typeof item === "object" && item.class_type);
}

function pickFile() {
  fileInput.value?.click();
}

async function onFiles(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = "";
  for (const file of files) {
    try {
      let workflow;
      try {
        workflow = JSON.parse(await file.text());
      } catch {
        throw new Error(`${file.name} 不是合法 JSON`);
      }
      if (!isApiWorkflow(workflow)) {
        throw new Error(`${file.name} 不是 ComfyUI API 格式工作流`);
      }
      const name = file.name.replace(/\.json$/i, "");
      const saved = await request("/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, workflow }),
      });
      await loadWorkflows(true);
      await selectWorkflow(saved.name);
      notify(`已保存 ${saved.name}`);
    } catch (err) {
      notify(err.message, true);
    }
  }
}

async function removeWorkflow() {
  if (!currentName.value) return;
  if (!window.confirm(`删除工作流「${currentName.value}」？`)) return;
  try {
    await request(`/workflows/${encodeURIComponent(currentName.value)}`, { method: "DELETE" });
    currentName.value = "";
    currentWorkflow.value = null;
    fields.value = [];
    fieldsDirty.value = false;
    inspecting.value = "";
    resetPreview();
    await loadWorkflows(true);
    notify("已删除");
  } catch (err) {
    notify(err.message, true);
  }
}

// ---------------- 预览节点的画布适配层 ----------------
// Node 组件本来长在画布上，靠 inject("canvasGraph") 拿运行 / 连线 / 删除等能力。
// 这里给它一份最小实现：只接通「提交 + 轮询 + 产物回填」，其余全是空操作，
// 这样节点上的运行按钮就是原生的那一个，不需要另造一套交互
const runStates = reactive({});
const runTimers = new Map();

function clearRunTimers() {
  for (const timer of runTimers.values()) clearTimeout(timer);
  runTimers.clear();
}

function viewUrlOf(ref, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "output",
  });
  if (version) params.set("v", String(version));
  return `/view?${params.toString()}`;
}

function thumbUrlOf(ref, size = 640, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "output",
    size: String(size),
    tv: "2",
  });
  if (version) params.set("v", String(version));
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

function kindOf(filename) {
  if (/\.(mp4|webm|mov|mkv|avi)$/i.test(filename || "")) return "video";
  if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(filename || "")) return "audio";
  return "image";
}

// 后端产物引用 -> 画布节点的媒体项（和 useGraph 里的结构保持一致）
function itemsFromRefs(refs) {
  return (refs || [])
    .filter((ref) => ref && ref.filename)
    .map((ref) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const normalized = {
        filename: ref.filename,
        subfolder: ref.subfolder || "",
        type: ref.type || "output",
      };
      return {
        id,
        name: ref.name || ref.filename,
        kind: ref.kind || kindOf(ref.filename),
        ref: normalized,
        url: viewUrlOf(normalized, id),
        thumbUrl: thumbUrlOf(normalized, 640, id),
      };
    });
}

function submitExecution(payload) {
  return request("/execute", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then((data) => ({
    promptId: data.prompt_id,
    previewNodes: (data.preview_nodes || []).map(String),
  }));
}

function trackPrompt(nodeId, promptId) {
  runStates[nodeId] = {
    status: "queued",
    error: "",
    position: 0,
    promptId,
    startedAt: Date.now(),
    previewNodes: [],
  };

  const settle = (status, error, data) => {
    runTimers.delete(promptId);
    const target = previewData.value;
    if (status === "done" && target) {
      const images = itemsFromRefs(data && data.images);
      if (images.length) target.media = [...images, ...(target.media || [])];
      const texts = (data && data.texts) || [];
      if (!images.length && texts.length) {
        // 文本类工作流：和画布一样把节点显示成文本结果
        target.textResult = texts.join("\n\n");
        target.taskLabel = "文本结果";
        target.fromPreprocess = true;
      }
      delete runStates[nodeId];
      return;
    }
    runStates[nodeId] = { status: "error", error: error || "运行失败" };
    runTimers.set(
      promptId,
      setTimeout(() => {
        runTimers.delete(promptId);
        if (runStates[nodeId]?.status === "error") delete runStates[nodeId];
      }, 5000)
    );
  };

  const tick = async () => {
    if (!runStates[nodeId]) return;
    let data = null;
    try {
      data = await request(`/prompts/${encodeURIComponent(promptId)}`);
    } catch (err) {
      // 轮询偶发失败不终止：接口本身会等 6 秒才返回 running
    }
    if (!runStates[nodeId]) return;
    if (!data) {
      runTimers.set(promptId, setTimeout(tick, 2000));
      return;
    }
    if (data.status === "error") {
      settle("error", data.error);
      return;
    }
    if (data.status !== "done") {
      const state = runStates[nodeId];
      state.status = data.status === "queued" ? "queued" : "running";
      state.position = Number(data.position) || 0;
      runTimers.set(promptId, setTimeout(tick, 1500));
      return;
    }
    settle("done", "", data);
  };

  tick();
}

async function abortPrompt(nodeId) {
  const state = runStates[nodeId];
  if (!state) return;
  const promptId = state.promptId;
  delete runStates[nodeId];
  if (promptId && runTimers.has(promptId)) {
    clearTimeout(runTimers.get(promptId));
    runTimers.delete(promptId);
  }
  if (!promptId) return;
  try {
    await request("/queue/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: promptId }),
    });
  } catch (err) {
    // 任务可能已经结束，取消失败不用打扰用户
  }
}

const noop = () => {};
provide("canvasGraph", {
  runStates,
  edges: ref([]),
  nodes: ref([]),
  boxSelectedIds: new Set(),
  visibleNodeIds: null,
  renameRequest: ref(""),
  nodeBusy: () => false,
  submitExecution,
  trackPrompt,
  abortPrompt,
  markWaiting: noop,
  clearWaiting: noop,
  markUploading: noop,
  clearUploading: noop,
  waitForUploads: () => Promise.resolve(),
  spawnChildNode: () => null,
  duplicateNode: noop,
  renameNode: noop,
  captureUndo: noop,
});

// ---------------- 预览舞台缩放 ----------------
// 节点 454 宽、参数面板 700 宽，舞台放不下就整体等比缩小，保证能一眼看到全貌
const STAGE_PADDING = 14;
// 节点标题挂在节点上方（top: -24px），舞台顶部至少要留出它的位置
const STAGE_TITLE_ROOM = 30;
// 参数面板挂在节点下方 21px（Node/index.vue 里 .node-panel 的 top）
const PANEL_GAP = 21;
// 缩到这个比例以下字就看不清了。宁可让参数面板内部滚动，也不再继续缩
const STAGE_MIN_SCALE = 0.5;

function measureStage() {
  const stage = stageEl.value;
  const inner = stageInnerEl.value;
  if (!stage || !inner) return;
  const node = inner.querySelector(".demo-node");
  const panel = inner.querySelector(".node-panel");
  if (!node) return;

  const blockW = Math.max(node.offsetWidth, panel ? panel.offsetWidth : 0);
  // 面板可能已经被上一次量测加了高度上限，这时 offsetHeight 是截断后的值，
  // 用 scrollHeight 取内容真实高度，才不会越量越矮、上限再也放不回去
  const panelH = panel ? Math.max(panel.scrollHeight + 2, panel.offsetHeight) : 0;
  const blockH = node.offsetHeight + PANEL_GAP + panelH;

  const availW = stage.clientWidth - STAGE_PADDING * 2;
  // 上面要留标题、下面要留白，两边都减掉，否则内容会从底部顶出去
  const availH = stage.clientHeight - STAGE_TITLE_ROOM - STAGE_PADDING;
  if (availW <= 0 || availH <= 0 || !blockW || !blockH) return;

  // 宽度是硬约束（左右不能被切），高度只允许缩到可读下限
  const scale = Math.min(1, availW / blockW, Math.max(STAGE_MIN_SCALE, availH / blockH));
  stageScale.value = scale;

  // 缩到底还是放不下（字段太多）：给参数面板一个高度上限让它内部滚动，
  // 节点本体保持可读大小，不会被一路缩成看不清的小字
  const panelRoom = Math.max(120, availH / scale - node.offsetHeight - PANEL_GAP);
  panelMax.value = panelH > panelRoom ? Math.floor(panelRoom) : 0;

  // 竖向居中：用最终生效的高度（可能已被上限截断）算剩余空间
  const finalH = node.offsetHeight + PANEL_GAP + Math.min(panelH, panelRoom);
  stageTop.value = Math.max(STAGE_TITLE_ROOM, (stage.clientHeight - finalH * scale) / 2);
}

let stageObserver = null;
let measureFrame = 0;

function scheduleMeasure() {
  cancelAnimationFrame(measureFrame);
  measureFrame = requestAnimationFrame(() => {
    measureStage();
    // 面板高度是「节点 + 参数列表」拼出来的，字段增删后要等下一帧才彻底稳定。
    // 再补量一次，免得第一帧量到旧高度之后就一直停在错的缩放比上
    measureFrame = requestAnimationFrame(measureStage);
  });
}

function setupStageObserver() {
  stageObserver?.disconnect();
  stageObserver = new ResizeObserver(scheduleMeasure);
  if (stageEl.value) stageObserver.observe(stageEl.value);
  const panel = stageInnerEl.value?.querySelector(".node-panel");
  if (panel) stageObserver.observe(panel);
}

watch(
  visible,
  (open) => {
    if (!open) {
      // 关掉对话框就不再轮询，避免在后台一直打接口
      clearRunTimers();
      for (const key of Object.keys(runStates)) delete runStates[key];
      return;
    }
    if (showAddress) loadSettings();
    loadWorkflows();
  },
  { immediate: true }
);

// 面板内容就是 previewFields 渲染出来的：字段增删、改类型、改显示名都会动到它，
// 高度跟着变，所以直接盯着它重量。只看 fields.length 会漏掉「只改类型」这类改动
watch(
  previewFields,
  () => {
    setupStageObserver();
    scheduleMeasure();
  },
  // post：等这一轮渲染落地再量。pre 阶段量到的往往还是改动前的高度
  { flush: "post" }
);

onBeforeUnmount(() => {
  clearTimeout(messageTimer);
  clearRunTimers();
  stageObserver?.disconnect();
  cancelAnimationFrame(measureFrame);
});

function close() {
  closeDialog(key);
}
</script>

<style scoped>
.wf-config {
  display: flex;
  gap: 14px;
  height: 100%;
  min-height: 0;
}

/* ---------------- 左栏 ---------------- */
.wf-left {
  flex: 0 0 268px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow: auto;
}

.wf-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--c-line);
  border-radius: 12px;
  background: var(--c-input-bg);
}

.wf-grow {
  flex: 1 1 auto;
  min-height: 0;
}

.wf-label {
  font-size: 10px;
  letter-spacing: 0.08em;
  color: var(--c-muted);
}

.wf-addr {
  position: relative;
}

.wf-input {
  width: 100%;
  height: 34px;
  padding: 0 28px 0 10px;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  background: var(--c-surface-2);
  color: var(--c-text);
  font-size: 12px;
  outline: none;
}

.wf-input::placeholder {
  color: var(--c-muted-2);
}

.wf-input:focus {
  border-color: var(--c-border-strong);
}

.wf-addr-clear {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  font-size: 12px;
  line-height: 1;
}

.wf-addr-clear:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

.wf-primary {
  height: 34px;
  border: 1px solid var(--c-border-strong);
  border-radius: 8px;
  background: var(--c-surface-3);
  color: var(--c-text);
  font-size: 12px;
}

.wf-primary:hover {
  border-color: var(--c-accent);
}

.wf-primary:disabled {
  opacity: 0.6;
}

.wf-hint {
  font-size: 11px;
  color: var(--c-muted);
  line-height: 1.5;
}

.wf-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow: auto;
}

.wf-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--c-text);
  text-align: left;
}

.wf-item:hover {
  background: var(--c-hover);
}

.wf-item.is-active {
  border-color: var(--c-border-strong);
  background: var(--c-surface-3);
}

.wf-item.is-dragging {
  opacity: 0.45;
}

.wf-item.is-drop {
  border-color: color-mix(in srgb, var(--c-accent) 60%, transparent);
  background: var(--c-accent-weak);
}

.wf-item-icon {
  flex: 0 0 auto;
  color: var(--c-muted);
}

.wf-item-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wf-item-meta {
  flex: 0 0 auto;
  font-size: 10px;
  color: var(--c-muted);
}

.wf-empty-list {
  padding: 14px 10px;
  border: 1px dashed var(--c-line);
  border-radius: 8px;
  font-size: 11px;
  color: var(--c-muted);
  text-align: center;
}

.wf-upload {
  height: 34px;
  border: 1px dashed var(--c-border-strong);
  border-radius: 8px;
  background: transparent;
  color: var(--c-muted);
  font-size: 12px;
}

.wf-upload:hover {
  border-color: var(--c-accent);
  color: var(--c-text);
}

.wf-msg {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--c-surface-3);
  font-size: 11px;
  color: var(--c-muted);
}

.wf-msg.is-error {
  background: var(--c-danger-soft);
  color: var(--c-danger);
}

/* ---------------- 右栏 ---------------- */
.wf-right {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
}

/* 图形预览 + 节点舞台并排：左边看结构，右边就是节点落到画布上的样子 */
.wf-body {
  flex: 1 1 auto;
  display: flex;
  gap: 12px;
  min-height: 0;
}

/* 节点舞台：模拟画布底纹，节点和参数面板整体等比缩放后居中。
   中间图形预览才是主操作区，这里只占一条窄栏做「看效果 + 试跑」 */
.wf-stage {
  position: relative;
  flex: 0 0 clamp(360px, 42%, 480px);
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--c-line);
  border-radius: 12px;
  overflow: hidden;
  background-color: var(--c-bg);
  background-image: radial-gradient(var(--c-canvas-grid) 1px, transparent 1px);
  background-size: 18px 18px;
}

.wf-stage-inner {
  position: absolute;
  /* 竖直位置由脚本按「缩放后剩余空间」算，标题的位置也就一并留出来了 */
  top: var(--stage-top, 30px);
  left: 50%;
  width: 700px;
  /* 参数面板是「居中挂在节点下方」的，节点必须居中，否则面板会被舞台左边切掉 */
  display: flex;
  justify-content: center;
  align-items: flex-start;
  transform: translateX(-50%) scale(var(--stage-scale, 1));
  transform-origin: top center;
}

.wf-stage-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--c-muted);
}

.wf-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--c-line);
  border-radius: 12px;
  background: var(--c-input-bg);
}

.wf-head-info {
  min-width: 0;
}
.wf-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wf-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--c-muted);
}

/* 有改动没落盘时跟在字段数后面，和右侧「保存配置」按钮的亮起状态呼应 */
.wf-sub-dirty {
  color: var(--c-accent);
}

.wf-actions {
  flex: 0 0 auto;
  display: flex;
  gap: 6px;
}

.wf-danger {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--c-border-strong);
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
}

.wf-danger:hover {
  border-color: var(--c-danger-line);
  background: var(--c-danger-soft);
  color: var(--c-danger);
}

.wf-save {
  height: 28px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--c-accent) 50%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--c-accent) 14%, transparent);
  color: var(--c-accent);
  font-size: 11px;
}

.wf-save:hover:not(:disabled) {
  background: color-mix(in srgb, var(--c-accent) 22%, transparent);
}

.wf-save:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
