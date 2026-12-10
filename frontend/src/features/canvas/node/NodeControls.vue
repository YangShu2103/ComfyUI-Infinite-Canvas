<template>
  <button
    v-if="deleteVisible"
    class="ic-delete"
    type="button"
    title="删除节点"
    :style="deleteStyle"
    @pointerdown.stop
    @click.stop="$emit('delete')"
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

  <!-- 右下角拖拽缩放：只改节点自身尺寸 -->
  <div
    v-if="resizeVisible"
    class="ic-resize nodrag"
    title="拖动调整节点大小"
    @pointerdown.stop.prevent="$emit('resize-start', $event)"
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
</template>

<script setup>
import { computed } from "vue";
import { useVueFlow } from "@vue-flow/core";

defineProps({
  deleteVisible: { type: Boolean, default: false },
  resizeVisible: { type: Boolean, default: false },
});

defineEmits(["delete", "resize-start"]);

const flow = useVueFlow("canvas");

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
</script>

<style scoped>
.ic-delete {
  position: absolute;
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
  transition: color 0.12s ease, border-color 0.12s ease;
}

.ic-delete:hover {
  color: var(--c-danger);
  border-color: var(--c-danger);
}

.ic-resize {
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
  touch-action: none;
  transition: color 0.12s ease, background 0.12s ease;
}

.ic-resize:hover {
  background: var(--c-accent-weak);
  color: var(--c-accent);
}

.ic-resize:active {
  color: var(--c-accent);
}
</style>