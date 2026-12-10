<template>
  <div
    class="workflow-node"
    :class="{
      'is-connect-hot': connectHot,
      'is-connecting': connecting,
      'is-preview': preview,
    }"
    :style="{ width: `${nodeW}px`, height: `${nodeH}px` }"
    @mousedown="onRootMouseDown"
    @mouseenter="enterActions"
    @mouseleave="leaveActions"
  >
    <!-- 节点名称：左上角，可单击改名；预处理派发的节点在名字前带任务角标 -->
    <NodeTitle
      ref="titleRef"
      class="node-title-abs"
      :title="displayTitle"
      :badge="data.fromPreprocess ? data.taskLabel || '预处理' : ''"
      @rename="renameNode"
    />

    <Handle
      v-if="!preview"
      type="target"
      :position="Position.Left"
      class="node-port"
      :class="{ 'is-on': showInputPort, 'is-connected': targetConnected }"
    >
      <div class="port-hit" />
    </Handle>

    <!-- 节点上方扇形操作：悬停 / 选中时出现 -->
    <NodeActions
      v-if="!preview"
      ref="actionsRef"
      :visible="actionsVisible"
      :node-id="id"
      :media="ownMedia"
      :input-media="inputMedia"
      :index="index"
      :label="data.title || data.label"
      @select="select"
    />
    <!-- <div class="node-head" :title="current ? current.name : data.label">
      {{ current ? current.name : data.label }}
    </div> -->

    <!-- 媒体预览：只显示本节点自己的素材；上游媒体只在面板里展示 -->
    <NodeMediaStack
      :items="ownMedia"
      :index="index"
      :culled="culled"
      :card-style="cardStyle"
      :video-thumb="videoThumb"
      :card-src="cardSrc"
      @select="select"
      @open-preview="openPreviewPanel"
      @thumb-error="onThumbError"
      @retry="retryItem"
      @remove="removeMediaAt"
    />

    <!-- 文本产物一律单独成文本节点，节点里不再内联展示文本 -->
    <!-- 没有自身素材时的空节点占位（素材由 NodeMediaStack 渲染） -->
    <div v-if="!culled && !showProgress && !ownMedia.length" class="node-empty">
      <!-- 只有这块虚线区域是上传热区，点节点其他地方只做选中/展开面板。
           预览节点（工作流配置右侧）不接管上传，所以整块热区都不给：
           留一个点不动的图标比留空更误导 -->
      <button
        v-if="!preview"
        class="node-upload"
        type="button"
        title="点击上传图片 / 视频 / 音频"
        @mousedown="onEmptyMouseDown"
        @click.stop="onEmptyClick"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M12 16V4M7.5 8.5L12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>点击上传图片 / 视频 / 音频</span>
        <!-- 拖入文件是画布那层的处理（useGraph 的 onDrop），预览节点没有这一层 -->
        <span class="node-upload-hint">也可以直接拖入文件</span>
      </button>
    </div>

    <!-- 空节点点击时的系统文件选择框，上传后直接追加到本节点 -->
    <input
      ref="fileInput"
      class="node-file-input"
      type="file"
      multiple
      accept="image/*,video/*,audio/*"
      @change="onFilesPicked"
    />

    <!-- 生成中：边框进度环 + 运行态覆盖层（含采样实时预览） -->
    <NodeProgress
      :show="showProgress && !culled"
      :run-state="runState"
      :preview-frame="previewFrame"
      :progress-sub="progressSub"
      :queued-title="queuedTitle"
      :ring-has-progress="ringHasProgress"
      :ring-style="ringStyle"
    />

    <button
      v-if="actionsVisible"
      class="node-delete"
      type="button"
      title="删除节点"
      :style="deleteStyle"
      @pointerdown.stop
      @click.stop="removeNode"
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path
          d="M4 7h16M9 7V5h6v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>

    <!-- 右下角拖拽缩放：只改节点自身尺寸，面板/工具栏尺寸不变 -->
    <div
      v-if="actionsVisible"
      class="node-resize"
      title="拖动调整节点大小"
      @pointerdown.stop.prevent="startResize"
      @mousedown.stop
      @click.stop
    >
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path
          d="M13 3L3 13M13 8l-5 5M13 12l-1 1"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
        />
      </svg>
    </div>

    <Transition name="panel-fade">
      <div
        v-if="panelOpen"
        ref="panelEl"
        class="node-panel"
        @pointerdown="onPanelPointerDown"
        @mousedown.stop
        @mouseup.stop
        @click.stop
        @dblclick.stop
        @wheel.stop
        @mouseenter="enterHover"
        @mouseleave="leaveHover"
        @focusout="onPanelFocusOut"
      >
    <!-- 悬浮工作流列表：鼠标移入面板时从面板向左弹出，移出时向右回收 -->
    <div
      v-if="!preview && workflowNames.length"
          ref="workflowListEl"
          class="panel-workflows"
          :class="{ 'is-open': panelHover }"
          @dragover.prevent
          @mouseenter="enterHover"
          @mouseleave="leaveHover"
        >
          <button
            v-for="name in workflowNames"
            :key="name"
            class="wf-pill"
            :class="{ 'is-active': data.workflow === name }"
            type="button"
            :title="name"
            @mousedown.stop
            @click.stop="pickWorkflow(name)"
          >
            {{ name }}
          </button>
        </div>
        <div v-if="stripItems.length" class="media-strip" @dragover.prevent @wheel="closePreview">
          <template v-for="entry in stripItems" :key="entry.item.id">
            <span v-if="entry.sep" class="strip-sep" />
            <div
              class="strip-item"
              :class="{
                'is-active': entry.group === 'own' && entry.i === index,
                'is-dragging': isDragging(entry),
                'is-over': isOver(entry),
              }"
              draggable="true"
              @mouseenter="openPreview($event, entry)"
              @mouseleave="closePreview"
              @dragstart="onStripDragStart($event, entry)"
              @dragover.prevent="onStripDragOver($event, entry)"
              @drop.prevent="onStripDrop($event, entry)"
              @dragend="onStripDragEnd"
              @click.stop="onStripClick(entry)"
            >
              <span v-if="entry.item.kind === 'audio'" class="strip-audio">音频</span>
              <!-- 面板素材条只加载缩略图，原片留给预览和下载；
                   视频还没生成封面时用占位块，不能把视频地址塞进 <img> -->
              <template v-else-if="entry.item.kind === 'video'">
                <img
                  v-if="videoThumb(entry.item)"
                  :src="videoThumb(entry.item)"
                  :alt="entry.item.name"
                  draggable="false"
                  loading="lazy"
                  decoding="async"
                  @error="onThumbError(entry.item)"
                  @dragstart.prevent
                />
                <span v-else class="strip-thumb-placeholder">▶</span>
              </template>
              <img
                v-else
                :src="displaySrc(entry.item)"
                :alt="entry.item.name"
                draggable="false"
                loading="lazy"
                decoding="async"
                @error="onThumbError(entry.item)"
                @dragstart.prevent
              />
              <span v-if="entry.item.kind === 'video'" class="strip-badge">▶</span>
              <span v-if="entry.group === 'input'" class="strip-flag" title="上游媒体" />
              <!-- 自身素材右上角删除按钮；上游素材只读，不提供删除 -->
              <button
                v-if="entry.group === 'own' && !preview"
                class="strip-delete"
                type="button"
                title="删除这张素材"
                @pointerdown.stop
                @mousedown.stop
                @click.stop="removeMediaAt(entry.i)"
              >
                <svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true">
                  <path
                    d="M6 6l12 12M18 6L6 18"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </div>
          </template>
        </div>
        <!-- 上游文本节点：不可编辑的展示块，运行时拼在当前提示词前面一起提交 -->
        <div v-if="upstreamPrompts.length" class="panel-upstream">
          <div
            v-for="item in upstreamPrompts"
            :key="item.id"
            class="panel-text is-upstream"
            :title="item.label"
          >
            <template v-if="item.text">{{ item.text }}</template>
            <span v-else class="panel-text-empty">未填写</span>
          </div>
        </div>

    <!-- 提示词框：输入区与底部操作条同一个容器 -->
    <NodePromptBox
      ref="promptBoxRef"
      :value="promptField ? valueOf(promptField) : promptDraft"
      :placeholder="data.workflow ? '请输入提示词内容' : '请选择左侧的工作流'"
      :readonly="!data.workflow"
      :height="promptHeight"
      :resizing="promptResizing"
      :run-error="runError"
      :can-rerun="!!ownMedia.length"
      :is-busy="isBusy"
      :is-waiting="isWaiting"
      :is-uploading="isUploading"
      @input="onPromptInput"
      @keydown="onPromptKeyDown"
      @rerun="rerun"
      @run="onRunClick"
      @resize-start="startPromptResize"
    />

    <!-- 其余参数：按字段定义顺序换行排列（预览模式下可拖动调整顺序） -->
    <NodeFieldsGrid
      ref="fieldsGridRef"
      :fields="gridFields"
      :preview="preview"
      :drag-field-id="dragFieldId"
      :drop-index="dropIndex"
      :can-drop-field="canDropField"
      :field-resizing="fieldResizing"
      :value-of="valueOf"
      :field-height-of="fieldHeightOf"
      :options-of="optionsOf"
      :ratio-of="ratioOf"
      :is-random="isRandom"
      :to-number="toNumber"
      @dragover="onFieldsDragOver"
      @dragleave="onFieldsDragLeave"
      @drop="onFieldDrop"
      @grip-down="onFieldGripPointerDown"
      @label-click="onFieldLabelClick"
      @drag-start="onFieldDragStart"
      @drag-end="onFieldDragEnd"
      @set-value="setValue"
      @random-input="onRandomInput"
      @toggle-random="toggleRandom"
      @field-resize-start="startFieldResize"
    />

        <!-- 多 LoRA 加载器：增删/启用/强度/触发词，最终写回 lora_bundle（JSON 字符串） -->
        <LoraEditor
          v-for="field in loraFields"
          :key="field.id"
          :label="field.label"
          :hint="`#${field.nodeId} ${field.key}`"
          :value="valueOf(field)"
          :open="loraOpenOf(field)"
          @update="setValue(field, $event)"
          @toggle="setLoraOpen(field, $event)"
        />

        <!-- 边界框：固定放在所有参数与 LoRA 之后 -->
        <div v-for="field in bboxFields" :key="field.id" class="panel-bbox">
          <div class="panel-lora-head panel-bbox-head">
            <span class="panel-lora-title" :title="`#${field.nodeId} ${field.key}`">
              {{ field.label }}
            </span>
            <span class="panel-bbox-meta">
              <span class="panel-bbox-size">
                {{ bboxSizeOf(field).width }} × {{ bboxSizeOf(field).height }}
              </span>
              <span>{{ bboxValue(field).__value__.length }} 个框</span>
              <span class="panel-bbox-tip">拖动创建；选中后可移动、八向缩放，Delete 删除</span>
            </span>
          </div>
          <BboxEditor
            :value="bboxValue(field)"
            :width="bboxSizeOf(field).width"
            :height="bboxSizeOf(field).height"
            :background-url="bboxBackground(field)"
            hide-head
            @update="saveBbox(field, $event)"
          />
        </div>

        <div
          v-if="data.workflow && !gridFields.length && !loraFields.length && !bboxFields.length"
          class="panel-hint"
        >
          该工作流没有其他可调参数
        </div>
      </div>
    </Transition>
    <Handle
      v-if="!preview"
      type="source"
      :position="Position.Right"
      class="node-port"
      :class="{ 'is-on': showOutputPort, 'is-connected': sourceConnected }"
    >
      <div class="port-hit" />
    </Handle>

    <!-- Alt/Option 拖动时跟随光标的虚拟副本，松手后才落成真实节点 -->
    <Teleport to="body">
      <div
        v-if="ghost.active"
        class="node-ghost"
        :style="{
          left: `${ghost.x}px`,
          top: `${ghost.y}px`,
          width: `${ghost.width}px`,
          height: `${ghost.height}px`,
        }"
      >
        <span class="node-ghost-label">{{ ghost.label }}</span>
      </div>
    </Teleport>

    <!-- 悬停素材条时的快速预览气泡 -->
    <Teleport to="body">
      <div
        v-if="previewCard"
        class="preview-bubble"
        :style="{
          left: `${previewCard.x}px`,
          top: `${previewCard.y}px`,
          width: previewCard.ready ? `${previewCard.width}px` : 'auto',
          height: previewCard.ready ? `${previewCard.height}px` : 'auto',
          visibility: previewCard.ready ? 'visible' : 'hidden',
        }"
      >
        <!-- 气泡只用缩略图，避免悬停时去拉原片 / 原图 -->
        <img
          v-if="previewThumb(previewCard.item)"
          :src="previewThumb(previewCard.item)"
          :alt="previewCard.item.name"
          draggable="false"
          @load="fitPreview"
          @error="onThumbError(previewCard.item)"
        />
        <div v-else class="preview-bubble-audio">
          {{ previewCard.item.kind === "video" ? "视频" : "音频" }}
        </div>
        <span class="preview-bubble-name">{{ previewCard.item.name }}</span>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import { Handle, Position, useVueFlow } from "@vue-flow/core";
import NodeActions from "./NodeActions.vue";
import NodeTitle from "./NodeTitle.vue";
import NodeMediaStack from "./NodeMediaStack.vue";
import NodeProgress from "./NodeProgress.vue";
import NodePromptBox from "./NodePromptBox.vue";
import NodeFieldsGrid from "./NodeFieldsGrid.vue";
import BboxEditor from "./editors/BboxEditor.vue";
import LoraEditor from "./editors/LoraEditor.vue";
import "./styles/panel-widgets.css";
import { gestureHeld } from "../../../shared/keyboard/keymap.js";
import { useNodeMedia } from "./composables/useNodeMedia.js";
import { useNodeFields } from "./composables/useNodeFields.js";
import { useNodePanel } from "./composables/useNodePanel.js";
import { useNodeRun } from "./composables/useNodeRun.js";
import { useNodeRunState } from "./composables/useNodeRunState.js";

const props = defineProps({
  id: { type: String, required: true },
  data: { type: Object, required: true },
  selected: { type: Boolean, default: false },
  // 预览模式：工作流配置里右侧那块「节点在画布上的样子」。
  // 只保留节点本体和参数面板，去掉画布专用的操作入口（扇形按钮 / 删除 / 缩放抓手 / 工作流列表）
  preview: { type: Boolean, default: false },
  // 字段定义由外部直接给（工作流配置里还没保存的内存数据），传了就不再走接口
  fieldsOverride: { type: Array, default: null },
});

// 预览模式下拖动参数改了顺序，把新的顺序交回给工作流配置；
// 点参数名则要求中间的图形预览定位到对应节点
const emit = defineEmits(["reorder-fields", "focus-node"]);

const flow = useVueFlow("canvas");
const graph = inject("canvasGraph");

// 悬停节点时显示上方扇形操作；离开后延迟收起，留出走到按钮上的时间
const actionHover = ref(false);
let actionTimer = null;

// Shift 框选出来的节点只高亮：参数面板和上方操作条都不展开（框选一次会选中一片节点）；
// 点一下框选里的某个节点，App 会把它从集合里移除，面板/操作条随之展开。
// 预览模式下没有画布选中态，参数面板常驻展开
const panelOpen = computed(
  () => props.preview || (props.selected && !graph?.boxSelectedIds?.has(props.id))
);
const actionsVisible = computed(() => !props.preview && (actionHover.value || panelOpen.value));

function enterActions() {
  clearTimeout(actionTimer);
  actionHover.value = true;
}

function leaveActions() {
  clearTimeout(actionTimer);
  actionTimer = setTimeout(() => {
    actionHover.value = false;
  }, 260);
}

// 删除按钮反向缩放：补偿画布缩放，保持视觉大小稳定；
// 但缩放系数要夹住范围，缩得很小时不能让它相对节点膨胀成巨无霸
const deleteScale = computed(() =>
  Math.min(1.4, Math.max(0.5, 1 / (flow.viewport.value.zoom || 1)))
);
const deleteStyle = computed(() => ({
  transform: `scale(${deleteScale.value})`,
  top: `${-17 * deleteScale.value}px`,
  right: `${-17 * deleteScale.value}px`,
}));

// 节点尺寸：每个节点单独记忆（存进画布 JSON 的 data.w / data.h）；
// 默认 454×226，素材卡片区域正好是 16:9；最小宽度 400、最小高度 225
const MIN_NODE_W = 400;
const MIN_NODE_H = 225;
const DEFAULT_NODE_W = 454;
const DEFAULT_NODE_H = 226;
const nodeW = computed(() => Math.max(MIN_NODE_W, Number(props.data.w) || DEFAULT_NODE_W));
const nodeH = computed(() => Math.max(MIN_NODE_H, Number(props.data.h) || DEFAULT_NODE_H));

// 节点名称：优先手动/自动生成的名字，老数据退回 label
const displayTitle = computed(() => props.data.title || props.data.label || "节点");

function renameNode(name) {
  graph?.renameNode?.(props.id, name);
}

let resizeSession = null;

function startResize(event) {
  if (event.button !== 0) return;
  graph?.captureUndo?.(true);
  resizeSession = {
    x: event.clientX,
    y: event.clientY,
    w: nodeW.value,
    h: nodeH.value,
    zoom: flow.viewport.value.zoom || 1,
  };
  window.addEventListener("pointermove", onResizeMove);
  window.addEventListener("pointerup", stopResize);
  window.addEventListener("blur", stopResize);
}

function onResizeMove(event) {
  if (!resizeSession) return;
  const zoom = resizeSession.zoom || 1;
  const nextW = (resizeSession.w + (event.clientX - resizeSession.x) / zoom);
  const nextH = (resizeSession.h + (event.clientY - resizeSession.y) / zoom);
  props.data.w = Math.round(Math.max(MIN_NODE_W, nextW));
  props.data.h = Math.round(Math.max(MIN_NODE_H, nextH));
}

function stopResize() {
  resizeSession = null;
  window.removeEventListener("pointermove", onResizeMove);
  window.removeEventListener("pointerup", stopResize);
  window.removeEventListener("blur", stopResize);
}

// Alt / Option 拖动节点 = 复制：拖动期间只跟一个虚拟副本，松手才落成真实节点
const ghost = ref({ active: false, x: 0, y: 0, width: 0, height: 0, label: "" });
let ghostGrab = null;
let ghostMoved = false;

function stopGhostDrag() {
  window.removeEventListener("mousemove", onGhostMove);
  window.removeEventListener("mouseup", onGhostDrop);
  window.removeEventListener("blur", stopGhostDrag);
  ghostGrab = null;
  ghost.value.active = false;
}

function onRootMouseDown(event) {
  if (props.preview) return;
  if (!gestureHeld("canvas.duplicateDrag", event) || event.button !== 0) return;
  // 拦掉 Vue Flow 的拖拽，原节点保持不动
  event.preventDefault();
  event.stopPropagation();

  const rect = event.currentTarget.getBoundingClientRect();
  ghostGrab = {
    dx: event.clientX - rect.left,
    dy: event.clientY - rect.top,
    x: event.clientX,
    y: event.clientY,
  };
  ghostMoved = false;
  ghost.value = {
    active: true,
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    label: props.data.workflow || "复制节点",
  };
  window.addEventListener("mousemove", onGhostMove);
  window.addEventListener("mouseup", onGhostDrop);
  window.addEventListener("blur", stopGhostDrag);
}

function onGhostMove(event) {
  if (!ghostGrab) return;
  if (
    Math.abs(event.clientX - ghostGrab.x) > 3 ||
    Math.abs(event.clientY - ghostGrab.y) > 3
  ) {
    ghostMoved = true;
  }
  ghost.value.x = event.clientX - ghostGrab.dx;
  ghost.value.y = event.clientY - ghostGrab.dy;
}

function onGhostDrop() {
  const grab = ghostGrab;
  const moved = ghostMoved;
  const left = ghost.value.x;
  const top = ghost.value.y;
  stopGhostDrag();
  // Alt + 单击（没有拖动）不复制
  if (!grab || !moved) return;
  // 虚拟副本左上角换算成画布坐标，落成真实的兄弟节点
  const point = flow.screenToFlowCoordinate({ x: left, y: top });
  graph.duplicateNode(props.id, { x: point.x, y: point.y });
}

onBeforeUnmount(() => {
  stopGhostDrag();
  clearTimeout(actionTimer);
});

// 上游文本节点：按连线顺序取它们的文本，在面板里显示成只读框，运行时拼进提示词一起提交
const upstreamPrompts = computed(() => {
  const edgeList = graph?.edges?.value || [];
  const nodeMap = new Map((graph?.nodes?.value || []).map((node) => [node.id, node]));
  return edgeList
    .filter((edge) => edge.target === props.id && nodeMap.get(edge.source)?.type === "text")
    .map((edge) => {
      const source = nodeMap.get(edge.source);
      return {
        id: source.id,
        label: source.data?.label || "文本节点",
        text: source.data?.text || "",
      };
    });
});

// ---------------------------------------------------------------- 运行态
const {
  runState,
  previewFrame,
  culled,
  isBusy,
  isUploading,
  isWaiting,
  showProgress,
  queuedTitle,
  ringHasProgress,
  ringStyle,
  progressSub,
} = useNodeRunState({ props, graph });

// ---------------------------------------------------------------- 素材
const {
  ownMedia,
  inputMedia,
  index,
  stripItems,
  select,
  actionsRef,
  openPreviewPanel,
  cardStyle,
  onCardMouseDown,
  onThumbError,
  cardSrc,
  displaySrc,
  videoThumb,
  previewThumb,
  previewCard,
  closePreview,
  openPreview,
  fitPreview,
  isDragging,
  isOver,
  onStripDragStart,
  onStripDragOver,
  onStripDrop,
  onStripDragEnd,
  onStripClick,
  removeMediaAt,
  retryItem,
  fileInput,
  onEmptyMouseDown,
  onEmptyClick,
  onFilesPicked,
} = useNodeMedia({ props, graph });

// ---------------------------------------------------------------- 参数
const {
  fields,
  fetchFields,
  loadFields,
  valueOf,
  setValue,
  toNumber,
  ratioOf,
  optionsOf,
  mediaNames,
  loraFields,
  bboxFields,
  loraOpenOf,
  setLoraOpen,
  promptField,
  promptDraft,
  promptText,
  writePrompt,
  gridFields,
  isRandom,
  onRandomInput,
  toggleRandom,
  buildMediaRanks,
  bboxValue,
  bboxSizeOf,
  bboxBackground,
  saveBbox,
  resolveValue,
} = useNodeFields({ props, graph, ownMedia, inputMedia, displaySrc });

// ---------------------------------------------------------------- 运行 / 中断
const { runError, onRunClick, rerun } = useNodeRun({
  props,
  flow,
  graph,
  ownMedia,
  inputMedia,
  mediaNames,
  buildMediaRanks,
  resolveValue,
  fields,
  loadFields,
  upstreamPrompts,
  promptField,
  isBusy,
  isWaiting,
  isUploading,
  closePreview,
});

// ---------------------------------------------------------------- 面板交互
// 提示词框与参数网格在子组件里：元素引用由子组件暴露，光标插入和拖拽落点都要用
const promptBoxRef = ref(null);
const promptEl = computed(() => promptBoxRef.value?.getTextarea() || null);
const fieldsGridRef = ref(null);
const fieldsEl = computed(() => fieldsGridRef.value?.getFieldsEl() || null);

const {
  workflowNames,
  workflowListEl,
  panelEl,
  panelHover,
  enterHover,
  leaveHover,
  onPanelFocusOut,
  onPanelPointerDown,
  pickWorkflow,
  promptHeight,
  promptResizing,
  startPromptResize,
  fieldHeightOf,
  fieldResizing,
  startFieldResize,
  dragFieldId,
  dropIndex,
  canDropField,
  onFieldDragStart,
  onFieldGripPointerDown,
  onFieldLabelClick,
  onFieldsDragOver,
  onFieldsDragLeave,
  onFieldDrop,
  onFieldDragEnd,
  onPromptInput,
  onPromptKeyDown,
} = useNodePanel({
  props,
  emit,
  flow,
  graph,
  panelOpen,
  loadFields,
  fetchFields,
  fields,
  gridFields,
  promptField,
  promptDraft,
  promptText,
  writePrompt,
  setValue,
  runError,
  promptEl,
  fieldsEl,
});

// ---------------------------------------------------------------- 其他
// 右键菜单点了「重命名」：打开左上角的名称输入框
const titleRef = ref(null);
watch(
  () => graph?.renameRequest?.value,
  (id) => {
    if (!id || id !== props.id) return;
    graph.renameRequest.value = "";
    titleRef.value?.start();
  }
);

// 删除节点（相连的连线会一起删掉）；素材由每张卡片/缩略图右上角的按钮单独删除
function removeNode() {
  graph?.captureUndo?.(true);
  // 运行中/排队中删除节点，同时中断任务或把它从队列里撤掉
  if (isBusy.value) graph.abortPrompt(props.id);
  flow.removeNodes([props.id]);
}

// 正在拉线时（connectionStartHandle 非空），另一侧可落线的端口会亮起
const connecting = computed(() => !!flow.connectionStartHandle.value);

// 拉线方向：从输出口拉线只能落在别人的入口，从输入口拉线只能落在别人的出口，
// 所以拉线时只亮对向的端口——直观，也不会让用户以为落点在被拉起的同一侧
const connectDirection = computed(() => flow.connectionStartHandle.value?.type || null);
// 正在被拉起来的那个端口属于自己时，即使它是"同向"的也要保留，不然一拉线端口就消失了
const isConnectStart = computed(
  () => !!connectDirection.value && flow.connectionStartHandle.value?.nodeId === props.id
);

// 不拉线时选中节点两侧端口都显示；拉线时只显示能落线的一侧（起点保留自己那一侧）
const showInputPort = computed(() =>
  connectDirection.value
    ? connectDirection.value === "source" || isConnectStart.value
    : props.selected
);
const showOutputPort = computed(() =>
  connectDirection.value
    ? connectDirection.value === "target" || isConnectStart.value
    : props.selected
);

// 拉线时整块节点都是连接热区，其它节点悬停时给个提示；起点节点本身不提示
const connectHot = computed(() => {
  const startNode = flow.connectionStartHandle.value?.nodeId;
  return connecting.value && startNode != null && startNode !== props.id;
});

// 已经连出 / 连入的端口常驻显示
// 是否已连线：读取 useGraph 汇总好的 Set，
// 不要每个节点都 some() 扫一遍全部连线（N 个节点 × E 条连线）
const sourceConnected = computed(() => !!graph?.connectedSources?.value?.has(props.id));
const targetConnected = computed(() => !!graph?.connectedTargets?.value?.has(props.id));
</script>

<style scoped>
.workflow-node {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 454px;
  height: 226px;
  padding: 10px;
  border: 1px solid var(--c-line);
  border-radius: 20px;
  background: var(--c-panel-2);
  box-shadow: 0 6px 18px var(--c-shadow);
}
/* 选中态由 Vue Flow 挂在外部节点容器上，作用到最后一级 .workflow-node */
.vue-flow__node.selected .workflow-node {
  border-color: var(--c-accent);
}
/* 预览模式（工作流配置右侧）：不挂 Handle，用伪元素补出左右两个半圆端口，
   外观和画布上一致，但不参与连线 */
.workflow-node.is-preview::before,
.workflow-node.is-preview::after {
  content: "";
  position: absolute;
  top: 50%;
  width: 20px;
  height: 20px;
  margin-top: -10px;
  border-radius: 50%;
  background: var(--c-accent);
  pointer-events: none;
}
.workflow-node.is-preview::before {
  left: -10px;
  clip-path: inset(0 50% 0 0);
}
.workflow-node.is-preview::after {
  right: -10px;
  clip-path: inset(0 0 0 50%);
}
/* 预览模式下舞台高度是固定的，参数一多面板就会顶出可视区。
   超过上限时让面板内部滚动：节点本体保持可读大小，参数也不会丢 */
.workflow-node.is-preview .node-panel {
  max-height: var(--preview-panel-max, none);
  overflow-y: auto;
  /* 滚动条细一点，别在缩放后的面板里显得笨重 */
  scrollbar-width: thin;
  scrollbar-color: var(--c-line) transparent;
}
/* 面板是纵向 flex，限高后子项默认会被压扁而不是溢出——
   这样既滚不动、也量不到真实内容高度，所以一律关掉收缩 */
.workflow-node.is-preview .node-panel > * {
  flex-shrink: 0;
}
.workflow-node.is-preview .node-panel::-webkit-scrollbar {
  width: 6px;
}
.workflow-node.is-preview .node-panel::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--c-line);
}
/* 预处理派发的节点：左上角任务徽标，整体落在节点外框之上，避免遮挡素材 */
.node-title-abs {
  position: absolute;
  top: -24px;
  left: 12px;
  z-index: 5;
  max-width: calc(100% - 24px);
}
/* 拉线时整块节点都是连接热区，悬停给出可连接的视觉反馈 */
.workflow-node.is-connect-hot:hover {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 2px var(--c-accent-weak), 0 6px 18px var(--c-shadow);
}
.node-head {
  flex: 0 0 auto;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--c-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 空节点占位：整块只是布局容器，虚线框才是上传热区 */
.node-empty {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.node-upload {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 10px 16px;
  border: 1px dashed var(--c-line);
  border-radius: 10px;
  background: transparent;
  color: var(--c-muted);
  font-size: 12px;
  line-height: 1.3;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}
/* 鼠标进入节点任意位置就提示这里是上传热区，不用精确移到按钮上 */
.workflow-node:hover .node-upload,
.node-upload:hover {
  border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-line));
  background: var(--c-accent-weak);
  color: var(--c-text);
}
.node-upload svg {
  flex: 0 0 auto;
  opacity: 0.75;
}
.node-upload-hint {
  font-size: 11px;
  color: var(--c-muted);
}
/* 空节点点击上传用的隐藏 file input */
.node-file-input {
  display: none;
}
/* Alt/Option 拖动时的虚拟副本：跟随光标，不参与任何命中检测 */
.node-ghost {
  position: fixed;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--c-accent);
  border-radius: 20px;
  background: color-mix(in srgb, var(--c-accent) 8%, transparent);
  box-shadow: 0 18px 40px var(--c-shadow);
  pointer-events: none;
}
.node-ghost-label {
  padding: 0 10px;
  font-size: 12px;
  letter-spacing: 0.04em;
  color: color-mix(in srgb, var(--c-accent) 85%, transparent);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.node-input {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-input-bg);
  outline: none;
}
.node-input:focus {
  border-color: var(--c-accent);
}
/* 端口几何盒：20px，位置由 Vue Flow 负责（中心压在节点边框上） */
.vue-flow__handle.node-port {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}
/* 选中 / 拉线中 / 已连接 / 鼠标悬停节点时显示 */
.vue-flow__handle.node-port.is-on,
.vue-flow__handle.node-port.is-connected,
.workflow-node:hover .vue-flow__handle.node-port {
  opacity: 1;
}
/* 可见的半圆画在 ::before 上，尺寸与几何盒一致 */
.node-port::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 20px;
  height: 20px;
  transform: translate(-50%, -50%);
  box-sizing: border-box;
  /* border: 2px solid var(--c-panel-2); */
  border-radius: 50%;
  background: var(--c-accent);
}
/* 只留内侧半边，直径贴在节点边框上 */
.vue-flow__handle-left.node-port::before {
  clip-path: inset(0 50% 0 0);
}
.vue-flow__handle-right.node-port::before {
  clip-path: inset(0 0 0 50%);
}
/* 拉线热区：72×72，比半圆大，隐藏态不响应 */
.port-hit {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 72px;
  height: 72px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
/* 左右两侧热区整体向外偏移 20px，把遮挡节点内容的面积压到最小 */
.vue-flow__handle-left.node-port .port-hit {
  transform: translate(-50%, -50%) translateX(-20px);
}
.vue-flow__handle-right.node-port .port-hit {
  transform: translate(-50%, -50%) translateX(20px);
}
.vue-flow__handle.node-port.is-on .port-hit,
.vue-flow__handle.node-port.is-connected .port-hit,
.workflow-node:hover .vue-flow__handle.node-port .port-hit {
  pointer-events: all;
}
/* 拉线时只显示能落线的一侧（is-on 由拉线方向决定）：另一侧连"已连接"和悬停都不再亮，
   右侧出口在拉线过程中等于不存在，也就不会让人以为可以落在同一侧 */
.workflow-node.is-connecting .vue-flow__handle.node-port {
  opacity: 0;
  pointer-events: none;
}
.workflow-node.is-connecting .vue-flow__handle.node-port.is-on {
  opacity: 1;
}
.workflow-node.is-connecting .vue-flow__handle.node-port .port-hit {
  pointer-events: none;
}
.workflow-node.is-connecting .vue-flow__handle.node-port.is-on .port-hit {
  pointer-events: all;
}
/* 删除节点按钮：鼠标移入节点时出现在节点外围右上角，尺寸不随缩放变化 */
.node-delete {
  position: absolute;
  top: -17px;
  right: -17px;
  z-index: 20;
  width: 38px;
  height: 38px;
  padding: 0;
  transform-origin: top right;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--c-border-strong);
  border-radius: 50%;
  background: var(--c-surface-3);
  box-shadow: 0 4px 12px var(--c-shadow);
  color: var(--c-text);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.workflow-node:hover .node-delete {
  opacity: 1;
  pointer-events: all;
}
.node-delete:hover {
  color: var(--c-danger);
  border-color: var(--c-danger);
}
/* 右下角缩放把手：随节点缩放显示，抓住后拖动改变节点尺寸 */
.node-resize {
  position: absolute;
  right: 4px;
  bottom: 4px;
  z-index: 21;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 8px;
  color: color-mix(in srgb, var(--c-text) 50%, transparent);
  cursor: nwse-resize;
  opacity: 0;
  pointer-events: none;
  touch-action: none;
  transition: opacity 0.12s ease, color 0.12s ease, background 0.12s ease;
}
.workflow-node:hover .node-resize {
  opacity: 1;
  pointer-events: all;
}
.node-resize:hover {
  background: var(--c-accent-weak);
  color: var(--c-accent);
}
.node-resize:active {
  color: var(--c-accent);
}
/* 节点下方的操作面板：尺寸固定，始终与节点水平居中 */
.node-panel {
  position: absolute;
  left: calc(50% - 350px);
  top: calc(100% + 21px);
  width: 700px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--c-line);
  border-radius: 20px;
  background: var(--c-panel-2);
  box-shadow: 0 10px 24px var(--c-shadow);
  cursor: default;
  will-change: opacity, transform;
}
/* 面板出现 / 消失：自上而下淡入，向上淡出 */
.panel-fade-enter-active,
.panel-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.panel-fade-enter-from,
.panel-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
/* 面板里的媒体条：展示该节点全部素材，可拖动排序 */
.media-strip {
  display: flex;
  gap: 6px;
  padding: 6px;
  overflow-x: auto;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  background: var(--c-input-bg);
}
.strip-item {
  position: relative;
  flex: 0 0 auto;
  width: 60px;
  height: 60px;
  overflow: hidden;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  cursor: grab;
  transition: border-color 0.15s ease, opacity 0.15s ease, transform 0.15s ease;
}
.strip-item.is-active {
  border-color: var(--c-accent);
}
.strip-item.is-dragging {
  opacity: 0.35;
}
.strip-item.is-over {
  transform: translateY(-2px);
  border-color: var(--c-accent);
}
/* 悬停缩略图时的快速预览气泡：尺寸随资源比例，资源铺满整个框 */
.preview-bubble {
  position: fixed;
  z-index: 40;
  overflow: hidden;
  border: 1px solid var(--c-line-strong);
  border-radius: 14px;
  background: var(--c-surface);
  box-shadow: 0 18px 44px var(--c-shadow);
  pointer-events: none;
}
.preview-bubble img,
.preview-bubble video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}
.preview-bubble-audio {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--c-muted);
  font-size: 13px;
}
.preview-bubble-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 18px 10px 8px;
  overflow: hidden;
  color: #f4f4f8;
  font-size: 11px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
}
.strip-item img,
.strip-item video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  pointer-events: none;
}
/* 上游素材与自身素材之间的分隔线 */
.strip-sep {
  flex: 0 0 auto;
  width: 1px;
  align-self: stretch;
  margin: 2px;
  background: var(--c-line);
}
/* 上游素材标记 */
.strip-flag {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--c-accent);
  opacity: 0.8;
  pointer-events: none;
}
.strip-badge {
  position: absolute;
  right: 2px;
  bottom: 2px;
  padding: 0 2px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 8px;
  line-height: 12px;
  pointer-events: none;
}
/* 缩略图右上角的素材删除按钮 */
.strip-delete {
  position: absolute;
  top: 1px;
  right: 1px;
  z-index: 3;
  width: 16px;
  height: 16px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: rgba(15, 15, 20, 0.78);
  color: var(--c-text);
  cursor: pointer;
  opacity: 0.85;
  transition: opacity 0.12s ease, color 0.12s ease, background 0.12s ease;
}
.strip-item:hover .strip-delete {
  opacity: 1;
}
.strip-delete:hover {
  background: rgba(255, 107, 107, 0.85);
  color: #fff;
}
/* 面板左侧悬浮的工作流列表：位移 + 淡出；淡出比位移更快，收起时不会在面板上留下残影 */
.panel-workflows {
  position: absolute;
  top: 0;
  right: calc(100% + 10px);
  bottom: 0;
  width: 132px;
  padding: 2px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  opacity: 0;
  transform: translateX(18px);
  pointer-events: none;
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.1s ease-out;
}
.panel-workflows.is-open {
  opacity: 1;
  transform: translateX(0);
  pointer-events: auto;
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.16s ease-in;
}
.wf-pill {
  flex: 0 0 auto;
  padding: 6px 8px;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  background: var(--c-input-bg);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  line-height: 1.3;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease, background 0.12s ease;
}
.wf-pill:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
  background: var(--c-hover);
}
.wf-pill.is-active {
  color: var(--c-text);
  border-color: var(--c-accent);
  background: color-mix(in srgb, var(--c-text) 10%, transparent);
}
/* 上游文本节点的展示块，排在自身提示词框上方；和提示词框同底色，但不可编辑 */
.panel-upstream {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
}
.panel-text-empty {
  color: var(--c-muted);
}
/* 多 LoRA 加载器：整块占满面板宽度，一行一个 LoRA */
.panel-lora {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-input-bg);
}
.panel-bbox {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-input-bg);
}
.panel-lora-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.panel-lora-title {
  min-width: 0;
  font-size: 11px;
  color: var(--c-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 边界框：标题与尺寸 / 数量 / 操作提示排在同一行 */
.panel-bbox-head {
  justify-content: flex-start;
  flex-wrap: wrap;
  row-gap: 4px;
}
.panel-bbox-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--c-muted);
}
.panel-bbox-size {
  font-variant-numeric: tabular-nums;
  color: var(--c-text);
}
.panel-lora-add {
  flex: 0 0 auto;
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--accent-yellow);
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent-yellow) 16%, transparent);
  color: var(--accent-yellow);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.panel-lora-add:hover {
  background: var(--accent-yellow);
  color: var(--c-on-accent);
}
.panel-lora-empty {
  font-size: 11px;
  color: var(--c-muted);
}
.panel-lora-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.panel-lora-row.is-off .panel-lora-pick,
.panel-lora-row.is-off .panel-lora-num,
.panel-lora-row.is-off .panel-lora-words {
  opacity: 0.55;
}
.panel-lora-pick {
  flex: 1 1 auto;
  min-width: 0;
  max-width: none;
}
.panel-lora-num {
  flex: 0 0 auto;
  width: 58px;
}
.panel-lora-words {
  flex: 1 1 120px;
  min-width: 80px;
  width: auto;
}
.panel-lora-clip {
  flex: 0 0 auto;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}
.panel-lora-clip.is-on {
  color: var(--c-accent);
  border-color: var(--c-accent);
}
.panel-lora-remove {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}
.panel-lora-remove:hover {
  color: var(--c-danger);
}
.panel-hint {
  padding: 6px 0;
  font-size: 11px;
  color: var(--c-muted);
}
.strip-audio {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  font-size: 10px;
  color: var(--c-muted);
  background: var(--c-surface-3);
}
/* 视频封面还没生成时的占位块 */
.strip-thumb-placeholder {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  font-size: 14px;
  color: var(--c-muted);
  background: var(--c-surface-3);
}
</style>
