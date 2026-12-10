<template>
  <!-- 时间线：左侧轨道名，右侧刻度尺 + 轨道 + 片段 -->
  <div class="tl-timeline nodrag">
    <div class="tl-labels">
      <div class="tl-label-spacer" />
      <div
        v-for="track in tracks"
        :key="track.id"
        class="tl-label"
        :class="`is-${track.kind}`"
        :style="{ height: `${trackHeight(track)}px` }"
      >
        <span class="tl-label-id">{{ track.id.toUpperCase() }}</span>
        <!-- 视频轨：禁用后这条轨不参与预览与导出；音频轨：静音后不出声 -->
        <button
          class="tl-track-toggle"
          :class="{ 'is-off': trackOff(track) }"
          type="button"
          :title="trackToggleTip(track)"
          @pointerdown.stop
          @click.stop="$emit('toggle-track', track)"
        >
          <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
            <template v-if="track.kind === 'audio'">
              <path d="M4 9.5v5h3l4 3.2V6.3L7 9.5H4Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <path v-if="!track.muted" d="M15 9a4 4 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              <path v-else d="M15.5 9.5l4 5M19.5 9.5l-4 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </template>
            <template v-else>
              <path d="M3 7.5h10.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <path d="M15.5 10.5l5-2.8v8.6l-5-2.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              <path v-if="track.disabled" d="M3 20L20 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </template>
          </svg>
        </button>
        <span class="tl-track-resize" @pointerdown.stop.prevent="$emit('track-resize', track, $event)" />
      </div>
    </div>
    <div ref="scrollEl" class="tl-scroll" @wheel.prevent="$emit('wheel', $event)">
      <div class="tl-content" :style="{ width: `${contentWidth}px` }">
        <div class="tl-ruler" @pointerdown.prevent="$emit('scrub', $event)">
          <span
            v-for="tick in ticks"
            :key="tick.s"
            class="tl-tick"
            :style="{ left: `${tick.x}px` }"
          >
            <span class="tl-tick-label">{{ tick.label }}</span>
          </span>
          <span class="tl-head-cap" :style="{ left: `${playhead * pps}px` }" />
        </div>
        <div class="tl-tracks">
          <div
            v-for="track in tracks"
            :key="track.id"
            class="tl-track"
            :class="`is-${track.kind}`"
            :data-track-id="track.id"
            :style="{ height: `${trackHeight(track)}px` }"
            @pointerdown.self="$emit('blank-down', track, $event)"
          >
            <!-- 拖拽时的落点预览：告诉用户会放在哪条轨道、占多长 -->
            <div
              v-for="hint in dropHints.filter((entry) => entry.trackId === track.id)"
              :key="`hint-${hint.trackId}`"
              class="tl-drop"
              :style="{ left: `${hint.start * pps}px`, width: `${Math.max(8, hint.length * pps)}px` }"
            >
              <span v-if="hint.length * pps > 46" class="tl-drop-label">
                {{ formatTimecode(hint.length, fps) }}
              </span>
            </div>
            <div
              v-for="clip in track.clips"
              :key="clip.id"
              class="tl-clip"
              :class="{
                'is-selected': clip.id === selectedClipId,
                'is-audio': track.kind === 'audio',
                'is-track-off': trackOff(track),
              }"
              :style="clipStyle(clip)"
              @pointerdown.stop="$emit('clip-drag', clip, track, 'move', $event)"
            >
              <img
                v-if="track.kind === 'video'"
                class="tl-clip-thumb"
                :src="clipThumb(clip)"
                alt=""
                draggable="false"
              />
              <span class="tl-clip-name">{{ clipName(clip) }}</span>
              <button
                v-if="clip.pairId"
                class="tl-clip-link"
                :class="{ 'is-off': !clip.linked }"
                type="button"
                :title="clip.linked ? '解锁同步：视频与音频分开移动 / 删除' : '重新上锁：按当前相对位置一起移动'"
                @pointerdown.stop
                @click.stop="$emit('toggle-link', clip)"
              >
                <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
                  <path v-if="clip.linked" d="M9 15l6-6M8 7l1.5-1.5a4 4 0 0 1 5.7 5.7L14 12.5M10 11.5L8.5 13a4 4 0 0 0 5.7 5.7L16 17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
                  <path v-else d="M9 15l6-6M8 7l1.5-1.5a4 4 0 0 1 5.7 5.7L14 12.5M10 11.5L8.5 13a4 4 0 0 0 5.7 5.7L16 17M4 20L20 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
                </svg>
              </button>
              <span class="tl-trim is-left" @pointerdown.stop="$emit('clip-drag', clip, track, 'trim-l', $event)" />
              <span class="tl-trim is-right" @pointerdown.stop="$emit('clip-drag', clip, track, 'trim-r', $event)" />
            </div>
          </div>
          <span class="tl-playhead" :style="{ left: `${playhead * pps}px` }" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { formatTimecode } from "../../../utils/timeline.js";

defineProps({
  tracks: { type: Array, default: () => [] },
  playhead: { type: Number, default: 0 },
  // 每秒像素：缩放后所有位置都按它换算
  pps: { type: Number, required: true },
  contentWidth: { type: Number, required: true },
  ticks: { type: Array, default: () => [] },
  dropHints: { type: Array, default: () => [] },
  selectedClipId: { type: String, default: "" },
  fps: { type: Number, default: 30 },
  // 以下都是父级的纯函数：轨道高度 / 开关状态 / 提示文案 / 片段定位 / 片段名与封面
  trackHeight: { type: Function, required: true },
  trackOff: { type: Function, required: true },
  trackToggleTip: { type: Function, required: true },
  clipStyle: { type: Function, required: true },
  clipName: { type: Function, required: true },
  clipThumb: { type: Function, required: true },
});

defineEmits([
  "toggle-track",
  "track-resize",
  "wheel",
  "scrub",
  "blank-down",
  "clip-drag",
  "toggle-link",
]);

// 横向滚动容器：父级的缩放 / 纵向滚轮换算要直接操作它
const scrollEl = ref(null);

defineExpose({ getScrollEl: () => scrollEl.value });
</script>

<style scoped>
/* ---------------------------------------------------------------- 时间线 */
.tl-timeline {
  position: relative;
  display: flex;
  /* 底部多了导出条：时间线吸收剩余高度，节点默认高度下不会挤出去 */
  flex: 1 1 206px;
  min-height: 0;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-surface-2);
  overflow: hidden;
}

.tl-labels {
  flex: 0 0 56px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--c-line);
  background: var(--c-surface-2);
}

.tl-label-spacer {
  height: 22px;
  border-bottom: 1px solid var(--c-line);
}

.tl-label {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0 2px;
  height: 46px;
  border-bottom: 1px solid var(--c-line);
  color: var(--c-muted);
  font-size: 9px;
  letter-spacing: 0.04em;
}

.tl-label-id {
  font-size: 9px;
}

/* 轨道开关：视频轨禁用 / 音频轨静音 */
.tl-track-toggle {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.tl-track-toggle:hover {
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
  color: var(--c-text);
}

.tl-track-toggle.is-off {
  color: var(--c-danger);
}

.tl-track-toggle.is-off:hover {
  background: var(--c-danger-soft);
  color: var(--c-danger);
}

/* 被禁用 / 静音的轨道上的片段压暗，一眼能看出不参与合成 */
.tl-clip.is-track-off {
  opacity: 0.42;
}

.tl-label.is-audio {
  color: var(--c-muted-2);
}

.tl-scroll {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.tl-content {
  position: relative;
}

.tl-ruler {
  position: relative;
  height: 22px;
  border-bottom: 1px solid var(--c-line);
  cursor: ew-resize;
}

.tl-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--c-line);
}

.tl-tick-label {
  position: absolute;
  left: 3px;
  top: 3px;
  color: var(--c-muted-2);
  font-size: 9px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.tl-head-cap {
  position: absolute;
  top: 0;
  width: 9px;
  height: 9px;
  margin-left: -4px;
  border-radius: 2px 2px 4px 4px;
  background: var(--accent-yellow);
  pointer-events: none;
}

.tl-tracks {
  position: relative;
}

.tl-track {
  position: relative;
  height: 46px;
  border-bottom: 1px solid var(--c-line);
  background: color-mix(in srgb, var(--c-text) 3%, transparent);
}

.tl-track.is-audio {
  background: color-mix(in srgb, var(--c-text) 1.5%, transparent);
}

/* 轨道名下边缘的拖拽条：只有这一列能改轨道高度（只放大，高度落在 track.h 上） */
.tl-track-resize {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -3px;
  z-index: 4;
  height: 7px;
  cursor: ns-resize;
}

.tl-track-resize:hover {
  background: color-mix(in srgb, var(--c-accent) 30%, transparent);
}

.tl-clip {
  position: absolute;
  top: 4px;
  bottom: 4px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-surface-3);
  overflow: hidden;
  cursor: grab;
  user-select: none;
}

.tl-clip.is-audio {
  background: color-mix(in srgb, var(--c-accent) 18%, var(--c-surface-3));
}

.tl-clip.is-selected {
  border-color: var(--accent-yellow);
  box-shadow: 0 0 0 1px var(--accent-yellow);
  z-index: 3;
}

/* 拖拽落点预览 */
.tl-drop {
  position: absolute;
  top: 4px;
  bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--accent-yellow);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent-yellow) 18%, transparent);
  pointer-events: none;
  /* 高于片段：拖动已有片段时，落点预览要能盖在目标区间的旧片段上 */
  z-index: 4;
}

.tl-drop-label {
  color: var(--accent-yellow);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tl-clip-thumb {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.6;
  pointer-events: none;
}

.tl-clip-name {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 3px;
  color: #fff;
  font-size: 9px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
  pointer-events: none;
}

.tl-clip-link {
  position: absolute;
  /* 让开右侧 7px 的裁剪把手，避免挡住拖拽裁剪 */
  right: 12px;
  top: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  cursor: pointer;
}

.tl-clip-link:hover {
  background: rgba(0, 0, 0, 0.75);
}

/* 已解锁：图标压暗，点一下按当前相对位置重新上锁 */
.tl-clip-link.is-off {
  opacity: 0.6;
}

.tl-trim {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 7px;
  cursor: ew-resize;
}

.tl-trim.is-left {
  left: 0;
}

.tl-trim.is-right {
  right: 0;
}

.tl-clip:hover .tl-trim {
  background: color-mix(in srgb, var(--accent-yellow) 45%, transparent);
}

.tl-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  margin-left: -0.5px;
  background: var(--accent-yellow);
  pointer-events: none;
  z-index: 4;
}
</style>
