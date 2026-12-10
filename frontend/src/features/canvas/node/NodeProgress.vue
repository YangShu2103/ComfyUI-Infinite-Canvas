<template>
  <!-- 生成中：沿边框绘制的真实任务进度（ComfyUI 采样步数），未收到进度前显示不定态流动 -->
  <svg
    v-if="runState?.status === 'running'"
    class="node-ring"
    :class="{ 'is-indeterminate': !ringHasProgress }"
    aria-hidden="true"
  >
    <rect
      class="node-ring-track"
      width="100%"
      height="100%"
      rx="19"
      ry="19"
      pathLength="100"
    />
    <rect
      class="node-ring-bar"
      width="100%"
      height="100%"
      rx="19"
      ry="19"
      pathLength="100"
      :style="ringStyle"
    />
  </svg>

  <!-- 运行态：整体流光背景 + 上下布局（图标在上，文字在下），不显示假百分比 -->
  <div v-if="show" class="node-progress" :class="{ 'has-preview': previewFrame }">
    <!-- 采样中的实时预览：KJNodes Model Preview Override 推来的帧 -->
    <template v-if="previewFrame">
      <!-- 和普通素材一样用居中卡片呈现，而不是铺满整个节点 -->
      <div class="node-preview-card">
        <video
          v-if="previewFrame.mime === 'video/mp4'"
          class="node-preview-media"
          :src="previewFrame.url"
          autoplay
          muted
          loop
          playsinline
        />
        <img
          v-else
          class="node-preview-media"
          :src="previewFrame.url"
          alt="实时预览"
          draggable="false"
        />
        <div class="node-preview-hud">
          <span class="node-preview-badge">实时预览</span>
          <span v-if="progressSub" class="node-preview-step">{{ progressSub }}</span>
        </div>
      </div>
    </template>
    <div v-else-if="runState?.status === 'error'" class="node-progress-body">
      <span class="node-progress-icon is-error">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="M12 7v6M12 16.5v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
      </span>
      <span class="node-progress-label is-error" :title="runState.error">
        {{ runState.error }}
      </span>
    </div>
    <div v-else class="node-progress-body">
      <span class="node-progress-icon">
        <span class="node-progress-spinner" />
      </span>
      <span class="node-progress-label is-small">
        {{
          runState?.status === "waiting"
            ? "等待中"
            : runState?.status === "uploading"
              ? "文件上传中…"
              : runState?.status === "queued"
                ? queuedTitle
                : "生成中"
        }}
      </span>
      <span v-if="progressSub && runState?.status !== 'uploading'" class="node-progress-sub">
        {{ progressSub }}
      </span>
    </div>
  </div>
</template>

<script setup>
defineProps({
  // 覆盖层是否显示（运行态且没被视口裁掉）
  show: { type: Boolean, default: false },
  runState: { type: Object, default: null },
  // 采样中的实时预览帧
  previewFrame: { type: Object, default: null },
  progressSub: { type: String, default: "" },
  queuedTitle: { type: String, default: "" },
  ringHasProgress: { type: Boolean, default: false },
  ringStyle: { type: Object, default: () => ({}) },
});
</script>

<style scoped>
/* 生成中：沿边框绘制的任务进度环 */
.node-ring {
  position: absolute;
  inset: 0;
  /* 绝对定位的 SVG 是替换元素，必须显式给宽高，否则会退回 300×150 的默认尺寸 */
  width: 100%;
  height: 100%;
  z-index: 12;
  overflow: visible;
  pointer-events: none;
}
.node-ring rect {
  fill: none;
  stroke-width: 3;
}
/* 底层常亮的细环，作为进度槽 */
.node-ring-track {
  stroke: color-mix(in srgb, var(--c-accent) 20%, transparent);
}
/* 进度段：stroke-dasharray 由组件按百分比写入（pathLength=100 → 单位就是百分比） */
.node-ring-bar {
  stroke: var(--c-accent);
  stroke-linecap: round;
  filter: drop-shadow(0 0 5px color-mix(in srgb, var(--c-accent) 70%, transparent));
  transition: stroke-dasharray 0.35s ease-out;
}
/* 还没收到真实进度时：一小段光带绕圈，表示"已开始但进度未知" */
.node-ring.is-indeterminate .node-ring-bar {
  stroke-dasharray: 14 86;
  animation: node-ring-flow 1.4s linear infinite;
}
@keyframes node-ring-flow {
  to {
    stroke-dashoffset: -100;
  }
}
@media (prefers-reduced-motion: reduce) {
  .node-ring.is-indeterminate .node-ring-bar {
    animation: none;
  }
}
/* 运行态：不铺满颜色，只在中心做一层缓慢呼吸的黄色光晕 */
.node-progress {
  position: absolute;
  inset: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}
.node-progress::before {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(
    circle at center,
    color-mix(in srgb, var(--c-accent) 13%, transparent),
    transparent 48%
  );
  animation: node-queued-pulse 1.6s ease-in-out infinite;
}
/* 有实时预览时画面铺满节点，不再叠中心光晕 */
.node-progress.has-preview::before {
  display: none;
}
/* 有实时预览时留出与素材区一致的 10px 内边距 */
.node-progress.has-preview {
  padding: 10px;
  box-sizing: border-box;
}
/* 实时预览沿用普通素材卡片的居中样式：84% 宽、圆角、描边与投影 */
.node-preview-card {
  position: relative;
  width: 84%;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--c-line);
  border-radius: 14px;
  background: var(--c-input-bg);
  box-shadow: 0 10px 24px var(--c-shadow);
}
.node-preview-media {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.node-preview-hud {
  position: absolute;
  left: 50%;
  bottom: 10px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, #000 55%, transparent);
  color: #fff;
  font-size: 11px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  backdrop-filter: blur(4px);
  transform: translateX(-50%);
}
.node-preview-badge {
  font-weight: 600;
  color: color-mix(in srgb, var(--c-accent) 80%, #fff);
}
.node-preview-step {
  opacity: 0.82;
}
.node-progress-spinner {
  position: relative;
  z-index: 1;
  width: 26px;
  height: 26px;
  border: 2px solid color-mix(in srgb, var(--c-accent) 20%, transparent);
  border-top-color: var(--c-accent);
  border-radius: 50%;
  animation: node-spin 0.9s linear infinite;
}
@keyframes node-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes node-queued-pulse {
  0%,
  100% {
    opacity: 0.75;
  }
  50% {
    opacity: 1;
  }
}
.node-progress-label {
  position: relative;
  z-index: 1;
  font-size: 20px;
  font-weight: 600;
  color: var(--c-text);
  font-variant-numeric: tabular-nums;
  text-shadow: 0 2px 10px var(--c-text-halo);
}
.node-progress-label.is-error {
  max-width: 90%;
  font-size: 12px;
  font-weight: 400;
  color: var(--c-danger);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.node-progress-body {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 92%;
  padding: 0 8px;
}
.node-progress-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  color: var(--c-muted);
}
.node-progress-icon.is-error {
  color: var(--c-danger);
}
.node-progress-label.is-small {
  font-size: 14px;
  font-weight: 500;
}
.node-progress-sub {
  font-size: 11px;
  line-height: 1.4;
  color: var(--c-muted);
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
  /* 不能加 overflow:hidden：它会把 text-shadow 裁在盒内，形成一圈边界锐利的暗块 */
  text-shadow: 0 1px 5px var(--c-text-halo);
}
</style>
