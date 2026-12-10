<template>
  <!-- Shift 拖动节点时的素材影子：和资产库多图拖拽同一套堆叠卡片 + 数量角标 -->
  <Teleport to="body">
    <div
      v-if="drag"
      class="media-drag-ghost"
      :style="{ left: `${drag.x}px`, top: `${drag.y}px` }"
    >
      <div class="media-drag-stack" :style="stackStyle">
        <span
          v-for="(thumb, i) in drag.thumbs"
          :key="i"
          class="media-drag-card"
          :style="{ left: `${i * 7}px`, top: `${i * 7}px` }"
        >
          <img v-if="thumb" :src="thumb" alt="" />
          <svg v-else viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path d="M4.5 18l5-5 4 4 2.5-2.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
          </svg>
        </span>
        <span v-if="drag.count > 1" class="media-drag-count">{{ drag.count }}</span>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed } from "vue";

// 单独成一个组件：拖动时只有这里跟着坐标重渲染，
// 放在 App.vue 里会让整个画布随指针每次移动都重渲染，影子就明显滞后
const props = defineProps({
  drag: { type: Object, default: null },
});

// 影子叠几张卡片，容器就跟着放大，右下角角标才能贴住最上面那张
const stackStyle = computed(() => {
  const layers = Math.max(1, props.drag?.thumbs?.length || 1);
  const size = 96 + (layers - 1) * 7;
  return { width: `${size}px`, height: `${size}px` };
});
</script>

<style scoped>
.media-drag-ghost {
  position: fixed;
  z-index: 9999;
  pointer-events: none;
  /* 和原生拖拽影像的热点一致：卡片中心（96 / 2）压在光标上，否则影子会整体偏移 */
  transform: translate(-48px, -48px);
}

.media-drag-stack {
  position: relative;
}

.media-drag-card {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  height: 96px;
  overflow: hidden;
  border-radius: 10px;
  background: var(--c-panel-2);
  color: var(--c-muted);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
}

.media-drag-card img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.media-drag-count {
  position: absolute;
  right: 0;
  bottom: 0;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--c-accent);
  color: var(--c-on-accent);
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
}
</style>