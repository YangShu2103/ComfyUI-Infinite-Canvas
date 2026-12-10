<template>
  <div
    class="tl-node ic-node"
    :class="{ 'is-connecting': connecting }"
    :style="{ width: `${nodeW}px`, height: `${nodeH}px` }"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
  >
    <NodeTitle class="tl-name" :title="data.title || '时间线'" @rename="renameNode" />

    <NodePorts
      :output="false"
      :show-input="showInputPort"
      :input-connected="targetConnected"
    />

    <!-- 悬停时的删除按钮 + 始终可拖拽的缩放柄，和其余节点共用一套外壳 -->
    <NodeControls
      :delete-visible="hovered || selected"
      :resize-visible="hovered || selected"
      @delete="removeNode"
      @resize-start="startResize"
    />

    <!-- 顶部细条：唯一的拖动节点区域，避免和时间线内部操作抢事件 -->
    <header class="tl-head">
      <span class="tl-head-title">时间线</span>
      <span class="tl-head-count">{{ clipCount }} 个片段</span>
    </header>

    <TimelineEditor v-if="!culled" :node-id="id" :data="data" :active="selected" />
    <div v-else class="tl-culled">时间线</div>

    <NodePorts
      :input="false"
      :show-output="showOutputPort"
      :output-connected="sourceConnected"
    />
  </div>
</template>

<script setup>
import { computed, inject } from "vue";
import NodeTitle from "./NodeTitle.vue";
import NodePorts from "./NodePorts.vue";
import NodeControls from "./NodeControls.vue";
import TimelineEditor from "./editors/TimelineEditor.vue";
import { useNodeShell } from "./composables/useNodeShell.js";
import { createTimeline } from "../utils/timeline.js";

const props = defineProps({
  id: { type: String, required: true },
  data: { type: Object, required: true },
  selected: { type: Boolean, default: false },
});

const graph = inject("canvasGraph");

// 旧画布里的时间线节点可能没有 timeline 字段，挂载时补一份空结构
if (!props.data.timeline) props.data.timeline = createTimeline();

// 旧片段用 linkId 表示"配对 + 锁定"，迁移成 pairId（身份）+ linked（是否联动）
for (const track of props.data.timeline.tracks || []) {
  for (const clip of track.clips || []) {
    if (clip.linkId == null) continue;
    if (!clip.pairId) clip.pairId = clip.linkId;
    clip.linked = true;
    delete clip.linkId;
  }
}

const clipCount = computed(() =>
  (props.data.timeline?.tracks || []).reduce(
    (total, track) => total + (track.clips?.length || 0),
    0
  )
);

function renameNode(name) {
  graph?.renameNode?.(props.id, name);
}

// ---------------------------------------------------------------- 外壳
// 端口 / 悬停 / 删除 / 缩放统一走 useNodeShell
const {
  hovered,
  nodeW,
  nodeH,
  startResize,
  connecting,
  sourceConnected,
  targetConnected,
  showInputPort,
  showOutputPort,
  removeNode,
} = useNodeShell(props, graph, {
  minW: 720,
  minH: 380,
  defaultW: 1280,
  defaultH: 400,
});

// ---------------------------------------------------------------- 裁剪
// 时间线内容很密，缩得太小就只剩外框，不参与渲染
const culled = computed(() => {
  if (props.selected) return false;
  if ((Number(graph?.viewport?.value?.zoom) || 1) < 0.3) return true;
  return graph?.visibleNodeIds ? !graph.visibleNodeIds.value.has(props.id) : false;
});
</script>

<style scoped>
.tl-node {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 720px;
  height: 620px;
  padding: 10px;
  box-sizing: border-box;
  border: 1px solid var(--c-line);
  border-radius: 20px;
  background: var(--c-panel-2);
  box-shadow: 0 6px 18px var(--c-shadow);
}

.vue-flow__node.selected .tl-node {
  border-color: var(--c-accent);
}

.tl-name {
  position: absolute;
  top: -24px;
  left: 12px;
  z-index: 5;
  max-width: calc(100% - 24px);
}

.tl-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex: 0 0 auto;
  height: 18px;
  padding: 0 2px;
  cursor: grab;
  user-select: none;
}

.tl-head-title {
  color: var(--c-text);
  font-size: 11px;
  font-weight: 600;
}

.tl-head-count {
  color: var(--c-muted-2);
  font-size: 10px;
}

.tl-culled {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--c-muted);
  font-size: 12px;
}

/* 端口 / 删除 / 缩放由 NodePorts、NodeControls 统一渲染 */
</style>
