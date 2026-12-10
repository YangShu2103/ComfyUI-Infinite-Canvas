<template>
  <div
    ref="editorEl"
    class="tl-editor nowheel"
    tabindex="0"
    data-own-keys
    @keydown="onKeyDown"
  >
    <!-- 预览：浮在节点上方，尺寸按项目比例受节点宽度 / 最大高度约束；未选中节点时隐藏 -->
    <div
      v-if="active"
      class="tl-preview-float nodrag"
      :style="previewStyle"
      title="点击播放 / 暂停"
      @click="togglePlay"
    >
      <canvas ref="previewEl" class="tl-preview" />
      <span v-if="!totalDuration" class="tl-stage-hint">把素材拖到下方轨道开始编辑</span>
      <button
        v-if="totalDuration"
        class="tl-preview-fs"
        type="button"
        title="全屏预览（F）"
        @click.stop="enterFullscreen"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M4 9V5h4M20 15v4h-4M20 9V5h-4M4 15v4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <!-- 传输条 -->
    <div class="tl-transport">
      <button
        class="tl-icon nodrag"
        type="button"
        title="在播放头处分割（S）"
        :disabled="!canSplit"
        @click="splitAtPlayhead"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <circle cx="6" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.7" />
          <circle cx="6" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="1.7" />
          <path d="M8 7.5L20 19M8 16.5L20 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
        </svg>
      </button>
      <button
        class="tl-icon nodrag"
        type="button"
        title="删除选中片段（Delete）"
        :disabled="!selectedClipId"
        @click="removeSelected"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <button
        class="tl-icon is-play nodrag"
        type="button"
        :title="playing ? '暂停（空格）' : '播放（空格）'"
        :disabled="!totalDuration"
        @click="togglePlay"
      >
        <svg v-if="!playing" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M8 5l11 7-11 7V5Z" fill="currentColor" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" />
        </svg>
      </button>
      <span class="tl-time">
        <b>{{ formatTimecode(playhead, fps) }}</b>
        <span class="tl-time-sep">/</span>
        {{ formatTimecode(totalDuration, fps) }}
      </span>
      <span class="tl-spacer" />
      <span class="tl-size">{{ tl.width }} × {{ tl.height }} · {{ fps }}fps</span>
    </div>

    <!-- 素材暂存池 + 拖拽影子 + 素材气泡预览 -->
    <TimelineBin
      :items="binItems"
      :fps="fps"
      :drop-hot="binHot"
      :is-own="isOwnBin"
      :thumb-of="binImage"
      :label-of="kindLabel"
      :duration-of="itemDuration"
      @add="addAtPlayhead"
      @remove="removeBinItem"
      @files="onFilesPicked"
      @drag-start="onBinDragStart"
      @drag-move="updateDropHints"
      @drag-end="onBinDragEnd"
    />

    <!-- 时间线：轨道名 + 刻度尺 + 轨道 + 片段 -->
    <TimelineTracks
      ref="tracksRef"
      :tracks="tl.tracks"
      :playhead="playhead"
      :pps="pps"
      :content-width="contentWidth"
      :ticks="ticks"
      :drop-hints="dropHints"
      :selected-clip-id="selectedClipId"
      :fps="fps"
      :track-height="trackHeight"
      :track-off="trackOff"
      :track-toggle-tip="trackToggleTip"
      :clip-style="clipStyle"
      :clip-name="clipName"
      :clip-thumb="clipThumb"
      @toggle-track="toggleTrack"
      @track-resize="startTrackResize"
      @wheel="onWheel"
      @scrub="startScrub"
      @blank-down="onTrackBlankDown"
      @clip-drag="startClipDrag"
      @toggle-link="toggleLink"
    />

    <!-- 底部操作条：导出按钮在右下角，样式与普通节点的「运行」一致 -->
    <div class="tl-footer">
      <div v-if="exportState.status === 'running'" class="tl-progress">
        <span class="tl-progress-track">
          <span
            class="tl-progress-fill"
            :style="{ width: `${Math.round(exportState.progress * 100)}%` }"
          />
        </span>
        <span class="tl-progress-text">
          {{ Math.round(exportState.progress * 100) }}%
          <template v-if="exportState.stage"> · {{ exportState.stage }}</template>
        </span>
      </div>
      <span v-else-if="exportState.status === 'done'" class="tl-footer-note">
        已生成下游节点
      </span>
      <span
        v-else-if="exportState.status === 'error'"
        class="tl-footer-note is-error"
        :title="exportState.message"
      >
        导出失败：{{ exportState.message }}
      </span>
      <span class="tl-spacer" />
      <button
        class="tl-run nodrag"
        :class="{ 'is-stop': exportState.status === 'running' }"
        type="button"
        :title="exportTitle"
        :disabled="!totalDuration && exportState.status !== 'running'"
        @click="toggleExport"
      >
        {{ exportState.status === "running" ? "取消" : "导出" }}
      </button>
    </div>

    <!-- 全屏预览：挂到 body，避免被画布缩放裁切；原生全屏不可用时退化成铺满窗口的浮层 -->
    <Teleport to="body">
      <div
        v-if="fullscreen"
        ref="fsEl"
        class="tl-fs"
        @click.self="exitFullscreen"
      >
        <canvas
          ref="fsCanvasEl"
          class="tl-fs-canvas"
          title="点击播放 / 暂停"
          @click="togglePlay"
        />
        <div class="tl-fs-bar" @click.stop>
          <button class="tl-fs-btn" type="button" :title="playing ? '暂停（空格）' : '播放（空格）'" @click="togglePlay">
            <svg v-if="!playing" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M8 5l11 7-11 7V5Z" fill="currentColor" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" />
            </svg>
          </button>
          <span class="tl-fs-time">
            <b>{{ formatTimecode(playhead, fps) }}</b>
            <span class="tl-time-sep">/</span>
            {{ formatTimecode(totalDuration, fps) }}
          </span>
          <span class="tl-fs-spacer" />
          <span class="tl-fs-size">{{ tl.width }} × {{ tl.height }} · {{ fps }}fps</span>
          <button class="tl-fs-btn is-text" type="button" @click="exitFullscreen">退出全屏（Esc）</button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  IMAGE_CLIP_LENGTH,
  IMAGE_MAX_LENGTH,
  clipLength,
  formatTimecode,
  newClipId,
  roundToFrame,
} from "../../utils/timeline.js";
import { keyOf } from "../../../../shared/utils/keys.js";
import { matchShortcut } from "../../../../shared/keyboard/keymap.js";
import { useMediaMeta } from "./timeline/useMediaMeta.js";
import { usePlayback } from "./timeline/usePlayback.js";
import { useTimelineExport } from "./timeline/useTimelineExport.js";
import TimelineBin from "./timeline/TimelineBin.vue";
import TimelineTracks from "./timeline/TimelineTracks.vue";

const props = defineProps({
  nodeId: { type: String, required: true },
  data: { type: Object, required: true },
  // 只有选中的节点才显示浮动预览
  active: { type: Boolean, default: false },
});

const graph = inject("canvasGraph");

const editorEl = ref(null);
const tracksRef = ref(null);
const previewEl = ref(null);
const fsEl = ref(null);
const fsCanvasEl = ref(null);

const tl = computed(() => props.data.timeline);

// 项目帧率：拖入第一个视频时自动探测，所有时间都对齐到这个帧率上
const fps = computed(() => Math.max(1, Math.round(Number(tl.value.fps) || 30)));

// 画布缩放系数：节点内部的像素要换算成屏幕像素，否则拖动和点击会按比例偏移
const viewScale = computed(() => Number(graph?.viewport?.value?.zoom) || 1);

// Shift 拖素材时指针落在本节点的素材暂存区：和原生拖放一样点亮热区
const binHot = computed(() => {
  const zone = graph?.mediaDragZone?.value;
  return !!zone && zone.kind === "timeline" && zone.nodeId === props.nodeId;
});

// 轨道高度：默认 46px，拖下边缘只能往高里调，高度存在轨迹对象上跟着画布一起存盘
const TRACK_MIN_H = 46;
// 节点最小高度：和时间线节点自身的下限一致，轨道拉高时节点跟着长高
const NODE_MIN_H = 380;

function trackHeight(track) {
  return Math.max(TRACK_MIN_H, Math.round(Number(track.h) || TRACK_MIN_H));
}

let trackResize = null;

function startTrackResize(track, event) {
  if (event.button !== 0) return;
  graph?.captureUndo?.(true);
  trackResize = { track, y: event.clientY, h: trackHeight(track), zoom: viewScale.value };
  window.addEventListener("pointermove", onTrackResize);
  window.addEventListener("pointerup", stopTrackResize);
  window.addEventListener("blur", stopTrackResize);
}

// 轨道长高多少，节点就长高多少：时间线区域不会被压出纵向滚动条
function onTrackResize(event) {
  if (!trackResize) return;
  const dy = (event.clientY - trackResize.y) / (trackResize.zoom || 1);
  const next = Math.max(TRACK_MIN_H, Math.round(trackResize.h + dy));
  const diff = next - trackHeight(trackResize.track);
  if (!diff) return;
  trackResize.track.h = next;
  props.data.h = Math.max(NODE_MIN_H, (Number(props.data.h) || NODE_MIN_H) + diff);
}

function stopTrackResize() {
  trackResize = null;
  window.removeEventListener("pointermove", onTrackResize);
  window.removeEventListener("pointerup", stopTrackResize);
  window.removeEventListener("blur", stopTrackResize);
}

// 轨道开关：视频轨禁用 / 音频轨静音，两种状态都不进预览，也不进导出
function trackOff(track) {
  return track.kind === "audio" ? !!track.muted : !!track.disabled;
}

function trackToggleTip(track) {
  if (track.kind === "audio") return track.muted ? "取消静音" : "静音这条音轨";
  return track.disabled ? "启用这条视频轨" : "禁用这条视频轨（不参与预览和合成）";
}

function toggleTrack(track) {
  graph?.captureUndo?.(true);
  if (track.kind === "audio") track.muted = !track.muted;
  else track.disabled = !track.disabled;
  syncAll(playhead.value);
  scheduleDraw();
}

// 浮动预览的尺寸：宽度跟随节点，但有上限；高度也有上限，竖屏素材不会糊满整屏
const MAX_PREVIEW_WIDTH = 1080;
const MAX_PREVIEW_HEIGHT = 720;

const previewStyle = computed(() => {
  const width = Math.max(1, Number(tl.value.width) || 1280);
  const height = Math.max(1, Number(tl.value.height) || 720);
  const nodeWidth = Math.max(240, Number(props.data.w) || 720);
  const maxWidth = Math.min(MAX_PREVIEW_WIDTH, Math.max(200, nodeWidth - 20));
  const scale = Math.min(maxWidth / width, MAX_PREVIEW_HEIGHT / height);
  return {
    width: `${Math.round(width * scale)}px`,
    height: `${Math.round(height * scale)}px`,
  };
});

// ---------------------------------------------------------------- 时间线视图
const zoom = ref(1);
// 基准像素/秒：默认 720 宽的节点正好放下 20 秒
const PPS_BASE = 32;
const pps = computed(() => PPS_BASE * zoom.value);
const playhead = ref(0);
const selectedClipId = ref("");
const playing = ref(false);
const dropHints = ref([]);

// 横向滚动容器在 TimelineTracks 里，缩放 / 滚轮换算直接操作它
const scrollEl = computed(() => tracksRef.value?.getScrollEl() || null);

const binItems = computed(() => {
  const seen = new Set();
  const list = [];
  for (const item of [...(props.data.inputMedia || []), ...(props.data.media || [])]) {
    if (!item || !item.id || seen.has(item.id)) continue;
    if (!item.url && !item.thumbUrl && !item.ref?.filename) continue;
    seen.add(item.id);
    list.push(item);
  }
  return list;
});

// 自身素材的 id：只有这些能删，上游连进来的只读
const ownBinIds = computed(() => new Set((props.data.media || []).map((item) => item.id)));

function isOwnBin(item) {
  return ownBinIds.value.has(item.id);
}

function itemById(mediaId) {
  return binItems.value.find((item) => item.id === mediaId) || null;
}

const { metaOf, ensureMeta, hasVideoClip } = useMediaMeta({ tl, itemById });

function clipItem(clip) {
  return itemById(clip.mediaId);
}

// 从暂存区删掉自身素材；时间线上用到它的片段一起清掉，否则会留下没画面的空片段
function removeBinItem(item) {
  const media = props.data.media || [];
  const at = media.findIndex((entry) => entry.id === item.id);
  if (at < 0) return;
  graph?.captureUndo?.(true);
  props.data.media = media.filter((_, i) => i !== at);
  for (const track of tl.value.tracks) {
    const rest = track.clips.filter((clip) => clip.mediaId !== item.id);
    if (rest.length !== track.clips.length) track.clips = rest;
  }
  prunePairs();
  if (selectedClipId.value && !allClips.value.some(({ clip }) => clip.id === selectedClipId.value)) {
    selectedClipId.value = "";
  }
}

const allClips = computed(() =>
  tl.value.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track })))
);

const totalDuration = computed(() => {
  let end = 0;
  for (const { clip } of allClips.value) {
    end = Math.max(end, Number(clip.start) + clipLength(clip));
  }
  return end;
});

const availableWidth = ref(0);
// 时间线滚动区的可视宽度：内容宽度按它铺满，素材更长时再延长
let widthObserver = null;

// 时间轴始终铺满可视宽度：内容宽度直接等于可视宽度，不会在右侧留出空白断口；
// 素材更长时按实际时长延长，出现横向滚动
const contentSeconds = computed(() => {
  const minSeconds = 20;
  const fitSeconds = availableWidth.value ? availableWidth.value / pps.value : 0;
  return Math.max(minSeconds, fitSeconds, Math.ceil(totalDuration.value + 3));
});
const contentWidth = computed(() => contentSeconds.value * pps.value);

const selectedClip = computed(
  () => allClips.value.find((entry) => entry.clip.id === selectedClipId.value)?.clip || null
);

const canSplit = computed(() => {
  const clip = selectedClip.value;
  if (!clip) return false;
  const gap = 0.5 / fps.value;
  return playhead.value > clip.start + gap && playhead.value < clip.start + clipLength(clip) - gap;
});

const tickStep = computed(() => (pps.value >= 70 ? 1 : pps.value >= 26 ? 2 : 5));
const ticks = computed(() => {
  const step = tickStep.value;
  const list = [];
  for (let second = 0; second <= contentSeconds.value + 1e-6; second += step) {
    list.push({ s: second, x: second * pps.value, label: formatTimecode(second) });
  }
  // 末尾补一个无标签刻度，保证刻度尺一直画到最右边，不会留出断口
  const last = list[list.length - 1];
  if (!last || last.s < contentSeconds.value - 1e-6) {
    list.push({ s: contentSeconds.value, x: contentSeconds.value * pps.value, label: "" });
  }
  return list;
});

watch(totalDuration, (value) => {
  if (playhead.value > value) playhead.value = value;
});

function setZoom(value) {
  const next = Math.min(6, Math.max(0.5, value));
  if (next === zoom.value || !scrollEl.value) {
    zoom.value = next;
    return;
  }
  const anchor = playhead.value * pps.value - scrollEl.value.scrollLeft;
  zoom.value = next;
  nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollLeft = Math.max(0, playhead.value * pps.value - anchor);
  });
}

function onWheel(event) {
  if (event.ctrlKey || event.altKey) {
    const rect = scrollEl.value.getBoundingClientRect();
    const offset = (event.clientX - rect.left) / viewScale.value;
    const time = (scrollEl.value.scrollLeft + offset) / pps.value;
    const next = Math.min(6, Math.max(0.5, zoom.value * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    zoom.value = next;
    nextTick(() => {
      scrollEl.value.scrollLeft = Math.max(0, time * pps.value - offset);
    });
    return;
  }
  scrollEl.value.scrollLeft += event.deltaY || event.deltaX;
}

// ---------------------------------------------------------------- 片段数据
function itemDuration(item) {
  return metaOf(item)?.duration || 0;
}

// 素材从上游连进来时不会经过拖拽落点，这里补上帧率探测：
// 时间线里还没有视频片段时，项目帧率跟着第一个视频素材走
watch(
  binItems,
  (items) => {
    if (hasVideoClip()) return;
    const video = items.find((item) => item.kind === "video");
    if (!video) return;
    ensureMeta(video)
      .then((meta) => {
        if (meta?.fps && !hasVideoClip()) tl.value.fps = meta.fps;
      })
      .catch(() => {});
  },
  { immediate: true }
);

function clipName(clip) {
  return clipItem(clip)?.name || "片段";
}

function binThumb(item) {
  if (!item) return "";
  return item.thumbUrl || item.url || "";
}

// 能安全塞进 <img> 的封面：音频没有可渲染的缩略图，上传中的视频只有 blob 地址，
// 直接塞进 <img> 都会闪出裂图图标，这些情况走文字占位
function binImage(item) {
  if (!item || item.kind === "audio") return "";
  if (item.thumbUrl) return item.thumbUrl;
  if (item.pending) return item.kind === "image" ? item.url || "" : "";
  return item.url || "";
}

function clipThumb(clip) {
  return binThumb(clipItem(clip));
}

function kindLabel(kind) {
  if (kind === "video") return "视频";
  if (kind === "audio") return "音频";
  return "图片";
}

function trackOf(clip) {
  return tl.value.tracks.find((track) => track.clips.some((item) => item.id === clip.id)) || null;
}

// 配对组：同一个 pairId 的片段（视频 + 自动分出的音频）。pairId 只是身份，linked 决定要不要联动
function pairGroup(clip) {
  if (!clip?.pairId) return [clip];
  const group = [];
  for (const track of tl.value.tracks) {
    for (const item of track.clips) {
      if (item.pairId === clip.pairId) group.push(item);
    }
  }
  return group.length ? group : [clip];
}

function linkedGroup(clip) {
  if (!clip?.pairId || !clip.linked) return [clip];
  return pairGroup(clip);
}

// 配对残留清理：同 pairId 只剩一个片段时（另一半被删 / 被覆盖），把配对身份去掉，
// 剩下那一半的锁按钮才真正消失
function prunePairs() {
  const counts = new Map();
  for (const track of tl.value.tracks) {
    for (const clip of track.clips) {
      if (!clip.pairId) continue;
      counts.set(clip.pairId, (counts.get(clip.pairId) || 0) + 1);
    }
  }
  for (const track of tl.value.tracks) {
    for (const clip of track.clips) {
      if (!clip.pairId || counts.get(clip.pairId) >= 2) continue;
      delete clip.pairId;
      delete clip.linked;
    }
  }
}

function trackAccepts(track, kind) {
  if (track.kind === "audio") return kind === "audio" || kind === "video";
  return kind === "image" || kind === "video";
}

// 所有时间一律对齐整帧：拖拽、裁剪、吸附、分割之后都不会出现半帧
function roundTime(value) {
  return roundToFrame(value, fps.value);
}

function snapTime(value, ignoreIds) {
  const threshold = 7 / pps.value;
  let best = value;
  let bestGap = threshold;
  const candidates = [0, playhead.value];
  for (const { clip } of allClips.value) {
    if (ignoreIds?.has(clip.id)) continue;
    candidates.push(clip.start, clip.start + clipLength(clip));
  }
  for (const candidate of candidates) {
    const gap = Math.abs(candidate - value);
    if (gap < bestGap) {
      bestGap = gap;
      best = candidate;
    }
  }
  return roundTime(best);
}

// 播放头吸附：拖动时贴近片段首尾和 0 秒，方便精确对齐剪辑点
function snapPlayhead(value) {
  const threshold = 7 / pps.value;
  let best = value;
  let bestGap = threshold;
  const candidates = [0];
  for (const { clip } of allClips.value) {
    candidates.push(clip.start, clip.start + clipLength(clip));
  }
  for (const candidate of candidates) {
    const gap = Math.abs(candidate - value);
    if (gap < bestGap) {
      bestGap = gap;
      best = candidate;
    }
  }
  return roundTime(best);
}

// 视频轨不允许重叠：依次与已占用区间比较，被挡住就顺延到它后面
function settleOverlap(track, clip) {
  if (track.kind !== "video") return;
  for (let guard = 0; guard < 200; guard += 1) {
    const hit = track.clips.find(
      (other) =>
        other.id !== clip.id &&
        clip.start < other.start + clipLength(other) &&
        clip.start + clipLength(clip) > other.start
    );
    if (!hit) return;
    clip.start = roundTime(hit.start + clipLength(hit));
  }
}

function clipStyle(clip) {
  return {
    left: `${clip.start * pps.value}px`,
    width: `${Math.max(8, clipLength(clip) * pps.value)}px`,
  };
}

// 覆盖式落点：把被 [start, end) 压住的片段裁成应有的样子（完全盖住就删除，
// 压住一头就裁掉那一头，压在中间就裂成两段）。链接组（视频 + 自动分出的音频）
// 整体处理，所以裁完之后仍然音画对齐。
function overwriteRange(trackIds, start, end, keepIds) {
  const eps = 1e-4;
  const minLen = 0.5 / fps.value;
  const groups = [];
  const seen = new Set();

  for (const trackId of trackIds) {
    const track = tl.value.tracks.find((entry) => entry.id === trackId);
    if (!track) continue;
    for (const clip of track.clips) {
      if (keepIds?.has(clip.id)) continue;
      const clipEnd = clip.start + clipLength(clip);
      if (clipEnd <= start + eps || clip.start >= end - eps) continue;
      const key = clip.linked && clip.pairId ? clip.pairId : `solo:${clip.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      groups.push(linkedGroup(clip));
    }
  }

  for (const group of groups) {
    const head = group[0];
    const s = head.start;
    const e = head.start + clipLength(head);
    // 不足一帧的残段直接丢掉，避免留下点不到的碎片
    const keepLeft = s < start - eps && start - s >= minLen;
    const keepRight = e > end + eps && e - end >= minLen;

    if (!keepLeft && !keepRight) {
      const ids = new Set(group.map((clip) => clip.id));
      for (const track of tl.value.tracks) {
        track.clips = track.clips.filter((clip) => !ids.has(clip.id));
      }
      continue;
    }

    if (keepLeft && !keepRight) {
      for (const clip of group) clip.out = roundTime(clip.in + (start - s));
      continue;
    }

    if (!keepLeft && keepRight) {
      for (const clip of group) {
        clip.start = roundTime(end);
        clip.in = roundTime(clip.in + (end - s));
      }
      continue;
    }

    // 中间被压住：左半保留，右半复制成新片段并共用新的 pairId（解锁状态就各自独立）
    const newPair = head.linked && head.pairId ? `p${Math.random().toString(36).slice(2, 8)}` : null;
    const rights = [];
    for (const clip of group) {
      const track = trackOf(clip);
      rights.push({
        track,
        clip: {
          id: newClipId(),
          mediaId: clip.mediaId,
          start: roundTime(end),
          in: roundTime(clip.in + (end - s)),
          out: clip.out,
          pairId: newPair,
          linked: !!newPair,
        },
      });
      clip.out = roundTime(clip.in + (start - s));
    }
    for (const { track, clip } of rights) {
      if (track) track.clips.push(clip);
    }
  }
  prunePairs();
}

// ---------------------------------------------------------------- 添加片段
async function dropItem(item, trackId, time) {
  const track = tl.value.tracks.find((entry) => entry.id === trackId);
  if (!track || !trackAccepts(track, item.kind)) return;
  const meta = await ensureMeta(item);
  if (!meta) return;

  graph?.captureUndo?.(true);

  // 项目尺寸跟随第一个素材
  if (!allClips.value.length && meta.width && meta.height) {
    tl.value.width = meta.width;
    tl.value.height = meta.height;
  }

  // 项目帧率跟随第一个视频；后面的素材按时间重采样，不再改项目帧率
  if (meta.fps) tl.value.fps = meta.fps;

  const length =
    item.kind === "image" ? IMAGE_CLIP_LENGTH : Math.max(0.2, meta.duration || IMAGE_CLIP_LENGTH);
  const start = snapTime(roundTime(time ?? playhead.value), null);
  const end = roundTime(start + length);

  const makeClip = (pairId) => ({
    id: newClipId(),
    mediaId: item.id,
    start,
    in: 0,
    out: roundTime(length),
    pairId,
    linked: !!pairId,
  });

  // 视频落到音频轨：只取它的声音
  if (track.kind === "audio") {
    const clip = makeClip(null);
    track.clips.push(clip);
    selectedClipId.value = clip.id;
    // 覆盖落点：同一条轨道上被压住的部分裁掉，不再往后顺延
    overwriteRange([track.id], start, end, new Set([clip.id]));
    focusEditor();
    syncAll(playhead.value);
    scheduleDraw();
    return;
  }

  const videoClip = makeClip(null);
  track.clips.push(videoClip);
  const keepIds = new Set([videoClip.id]);
  const coverTracks = [track.id];

  // 带音轨的视频自动在配对的音频轨生成片段：V2 → A2，V1 → A1
  if (item.kind === "video" && meta.hasAudio) {
    const audioId = track.id === "v2" ? "a2" : "a1";
    const audioTrack =
      tl.value.tracks.find((entry) => entry.id === audioId) ||
      tl.value.tracks.find((entry) => entry.kind === "audio");
    if (audioTrack) {
      const pairId = `p${Math.random().toString(36).slice(2, 8)}`;
      const audioClip = {
        id: newClipId(),
        mediaId: item.id,
        start,
        in: 0,
        out: roundTime(length),
        pairId,
        linked: true,
      };
      videoClip.pairId = pairId;
      videoClip.linked = true;
      audioTrack.clips.push(audioClip);
      keepIds.add(audioClip.id);
      coverTracks.push(audioTrack.id);
    }
  }

  // 新片段停在落点，把目标轨 / 配对音频轨上被覆盖的旧内容裁掉
  overwriteRange(coverTracks, start, end, keepIds);

  selectedClipId.value = videoClip.id;
  focusEditor();
  syncAll(playhead.value);
  scheduleDraw();
}

function addAtPlayhead(item) {
  const meta = mediaOfKind(item);
  const track = meta || tl.value.tracks.find((entry) => entry.kind === "video");
  if (track) dropItem(item, track.id, playhead.value);
}

function mediaOfKind(item) {
  if (item.kind === "audio") return tl.value.tracks.find((entry) => entry.kind === "audio");
  return tl.value.tracks.find((entry) => entry.kind === "video");
}

// 从外部拖入 / 点加号上传，走节点已有的上传队列，素材会进入 data.media
function onFilesPicked(files) {
  if (files.length) graph?.appendMedia?.(props.nodeId, files);
}

// ---------------------------------------------------------------- 素材池拖拽
// 指针落点：优先命中轨道行；拖到轨道左侧（标签区 / 轨道起点之前的留白）时，
// 按纵向位置找到对应轨道，并把时间归到 0，避免想放在开头却丢失落点
function dropPointAt(clientX, clientY) {
  const element = document.elementFromPoint(clientX, clientY);
  const hit = element instanceof Element ? element.closest("[data-track-id]") : null;
  let row = hit;
  let rect = row ? row.getBoundingClientRect() : null;
  if (!row && editorEl.value) {
    for (const candidate of editorEl.value.querySelectorAll("[data-track-id]")) {
      const box = candidate.getBoundingClientRect();
      if (clientY >= box.top && clientY <= box.bottom) {
        row = candidate;
        rect = box;
        break;
      }
    }
  }
  if (!row || !rect) return null;
  const track = tl.value.tracks.find((entry) => entry.id === row.dataset.trackId);
  if (!track) return null;
  const time =
    clientX <= rect.left ? 0 : (clientX - rect.left) / (pps.value * viewScale.value);
  return { track, rect, time };
}

function hintLength(item) {
  if (item.kind === "image") return IMAGE_CLIP_LENGTH;
  return itemDuration(item) || IMAGE_CLIP_LENGTH;
}

// 拖拽时的落点预览：目标轨道显示将要放置的区间，视频还会在配对音频轨显示
function updateDropHints(item, event) {
  const point = dropPointAt(event.clientX, event.clientY);
  if (!point || !trackAccepts(point.track, item.kind)) {
    dropHints.value = [];
    return;
  }
  const track = point.track;
  const trackId = track.id;
  const start = snapTime(Math.max(0, point.time), null);
  const length = hintLength(item);
  const hints = [{ trackId, start, length }];
  if (item.kind === "video" && track.kind === "video") {
    const audioId = track.id === "v2" ? "a2" : "a1";
    if (tl.value.tracks.some((entry) => entry.id === audioId)) {
      hints.push({ trackId: audioId, start, length });
    }
  }
  dropHints.value = hints;
}

// 拖起素材：先探元数据（落点预览要显示真实时长），并拦掉松手时派给画布的 click
function onBinDragStart(item) {
  suppressCanvasClick();
  ensureMeta(item).catch(() => {});
}

function onBinDragEnd(item, event) {
  dropHints.value = [];
  const point = dropPointAt(event.clientX, event.clientY);
  if (!point) return;
  dropItem(item, point.track.id, point.time);
}

// ---------------------------------------------------------------- 片段拖动 / 裁剪
let drag = null;

function selectClip(clip) {
  selectedClipId.value = clip.id;
  editorEl.value?.focus?.({ preventScroll: true });
}

// 指针落在片段内的横向偏移（秒）：按片段元素的显示宽度折算，画布缩放也会算进去
function clickOffset(clip, event) {
  const rect = event.currentTarget?.getBoundingClientRect?.();
  if (!rect || !rect.width) return 0;
  return (event.clientX - rect.left) / (pps.value * viewScale.value);
}

function startClipDrag(clip, track, mode, event) {
  if (event.button !== 0) return;
  event.preventDefault();
  suppressCanvasClick();
  selectClip(clip);
  graph?.captureUndo?.(true);
  const group = linkedGroup(clip);
  const trackMap = new Map();
  for (const member of group) trackMap.set(member.id, trackOf(member));
  const origin = new Map();
  for (const member of group) {
    origin.set(member.id, { start: member.start, in: member.in, out: member.out });
  }
  drag = {
    mode,
    clip,
    track,
    startX: event.clientX,
    startY: event.clientY,
    // 单击（没拖动）时播放头落到点击位置：按片段左边缘 + 指针偏移换算
    clickTime: clip.start + clickOffset(clip, event),
    origin,
    group,
    trackMap,
    ids: new Set(group.map((member) => member.id)),
    length: clipLength(clip),
    // 移动模式下先只记录目标位置、显示落点预览，松手才真正落位并覆盖
    moved: false,
    plan: null,
    targetStart: null,
  };
  window.addEventListener("pointermove", onClipMove);
  window.addEventListener("pointerup", endClipDrag);
}

function onClipMove(event) {
  if (!drag) return;
  const dx = (event.clientX - drag.startX) / (pps.value * viewScale.value);

  if (drag.mode === "move") {
    // 没真正移动就当成单击：松手时把播放头放到片段开头
    if (!drag.moved) {
      const far =
        Math.abs(event.clientX - drag.startX) > 3 || Math.abs(event.clientY - drag.startY) > 3;
      if (!far) return;
      drag.moved = true;
    }
    const origin = drag.origin.get(drag.clip.id);
    const minStart = Math.min(
      ...drag.group.map((member) => drag.origin.get(member.id).start)
    );
    const delta = Math.max(dx, -minStart);
    const desired = roundTime(origin.start + delta);
    const point = dropPointAt(event.clientX, event.clientY);
    // 拖到轨道起点左侧（标签区 / 轨道前留白）时按 0 秒落位
    const atStart = !!point && event.clientX <= point.rect.left;
    const start = atStart ? 0 : Math.max(0, snapTime(desired, drag.ids));
    drag.targetStart = start;
    drag.plan = point ? moveTrackPlan(point.track) : null;
    // 落点预览沿用拖拽素材时的样式：目标轨（视频还会带上配对音频轨）。
    // 锁定后两半的相对位置可能已经被改过，影子要按各自的实际偏移画，不能都对齐到同一时间
    dropHints.value = drag.plan
      ? [...drag.plan.entries()].map(([memberId, trackId]) => {
          const base = drag.origin.get(memberId);
          const move = start - origin.start;
          return {
            trackId,
            start: Math.max(0, roundTime(base.start + move)),
            length: Math.max(0, base.out - base.in),
          };
        })
      : [];
    return;
  }

  const origin = drag.origin.get(drag.clip.id);
  const minimum = 0.1;

  if (drag.mode === "trim-l") {
    let delta = Math.max(dx, -origin.in, -origin.start);
    delta = Math.min(delta, drag.length - minimum);
    const snapped = snapTime(origin.start + delta, drag.ids);
    delta = Math.min(Math.max(snapped - origin.start, -origin.in, -origin.start), drag.length - minimum);
    // 视频轨不能盖住左边的片段
    const videoTrack = drag.trackMap.get(drag.clip.id);
    if (videoTrack?.kind === "video") {
      const previousEnd = previousClipEnd(videoTrack, drag.ids, origin.start);
      if (origin.start + delta < previousEnd) delta = previousEnd - origin.start;
    }
    for (const member of drag.group) {
      const base = drag.origin.get(member.id);
      member.start = roundTime(base.start + delta);
      member.in = roundTime(base.in + delta);
    }
    return;
  }

  // trim-r：限制在源素材时长与轨道右侧相邻片段之间
  let delta = Math.max(dx, minimum - drag.length);
  const sourceLimit = clipSourceLimit(drag.clip);
  if (sourceLimit) delta = Math.min(delta, sourceLimit - origin.out);

  const snappedEnd = snapTime(origin.start + origin.out + delta, drag.ids);
  delta = snappedEnd - (origin.start + origin.out);
  if (sourceLimit) delta = Math.min(delta, sourceLimit - origin.out);

  for (const member of drag.group) {
    const base = drag.origin.get(member.id);
    member.out = roundTime(base.out + delta);
  }

  // 结束后再按各轨道右侧邻居收一次，避免拖出重叠
  for (const member of drag.group) {
    const track = drag.trackMap.get(member.id);
    if (!track || track.kind !== "video") continue;
    const nextStart = nextClipStart(track, drag.ids, member.start);
    if (nextStart < Infinity && member.start + clipLength(member) > nextStart) {
      member.out = roundTime(member.in + Math.max(minimum, nextStart - member.start));
    }
  }
}

// 源素材最长能拉到多少（秒）；图片给一个上限，避免无限拉长
function clipSourceLimit(clip) {
  const item = clipItem(clip);
  if (!item) return 0;
  if (item.kind === "image") return IMAGE_MAX_LENGTH;
  return itemDuration(item);
}

function nextClipStart(track, ignoreIds, afterStart) {
  let next = Infinity;
  for (const other of track.clips) {
    if (ignoreIds?.has(other.id)) continue;
    if (other.start >= afterStart - 0.001) next = Math.min(next, other.start);
  }
  return next;
}

function previousClipEnd(track, ignoreIds, beforeStart) {
  let end = 0;
  for (const other of track.clips) {
    if (ignoreIds?.has(other.id)) continue;
    const otherEnd = other.start + clipLength(other);
    if (otherEnd <= beforeStart + 0.001) end = Math.max(end, otherEnd);
  }
  return end;
}

// 移动片段的目标轨道：视频组里视频进目标视频轨，链接的音频跟到配对音频轨；
// 从音频轨拖起时反过来，视频跟着到配对视频轨。拖到不兼容的轨道上视为无效
function moveTrackPlan(targetTrack) {
  if (!targetTrack) return null;
  const grabbed = drag.trackMap.get(drag.clip.id);
  if (!grabbed) return null;
  const plan = new Map();
  if (grabbed.kind === "audio") {
    if (targetTrack.kind !== "audio") return null;
    const pairedVideo = trackById(targetTrack.id === "a2" ? "v2" : "v1");
    for (const member of drag.group) {
      const memberTrack = drag.trackMap.get(member.id);
      if (!memberTrack) return null;
      if (memberTrack.kind === "audio") plan.set(member.id, targetTrack.id);
      else {
        if (!pairedVideo) return null;
        plan.set(member.id, pairedVideo.id);
      }
    }
    return plan;
  }
  if (targetTrack.kind !== "video") return null;
  const pairedAudio = trackById(targetTrack.id === "v2" ? "a2" : "a1");
  for (const member of drag.group) {
    const memberTrack = drag.trackMap.get(member.id);
    if (!memberTrack) return null;
    if (memberTrack.kind === "audio") {
      if (!pairedAudio) return null;
      plan.set(member.id, pairedAudio.id);
    } else {
      plan.set(member.id, targetTrack.id);
    }
  }
  return plan;
}

function trackById(id) {
  return tl.value.tracks.find((entry) => entry.id === id) || null;
}

// 松手后真正落位：整组移动到目标轨道 / 目标时间，再把压住的旧片段裁掉（向前向后都覆盖）
function applyClipMove(state) {
  const base = state.origin.get(state.clip.id).start;
  const delta = state.targetStart - base;
  // 覆盖范围按各自的落点算：锁定后两半的相对位置可能不是对齐的
  const covers = [];
  for (const member of state.group) {
    const from = state.trackMap.get(member.id);
    const to = trackById(state.plan.get(member.id));
    const origin = state.origin.get(member.id);
    if (!from || !to || !origin) continue;
    member.start = roundTime(origin.start + delta);
    if (from.id !== to.id) {
      from.clips = from.clips.filter((clip) => clip.id !== member.id);
      to.clips.push(member);
    }
    covers.push({
      trackId: to.id,
      start: roundTime(origin.start + delta),
      end: roundTime(origin.start + delta) + (origin.out - origin.in),
    });
  }
  const keepIds = new Set(state.group.map((member) => member.id));
  for (const { trackId, start, end } of covers) {
    overwriteRange([trackId], start, roundTime(end), keepIds);
  }
}

// 单击片段：播放头到点击位置；200ms 内在同一片段上再点一次：到片段末尾
let lastClick = { clipId: "", time: 0 };

function endClipDrag() {
  const state = drag;
  drag = null;
  window.removeEventListener("pointermove", onClipMove);
  window.removeEventListener("pointerup", endClipDrag);
  if (state?.mode === "move") {
    if (state.moved && state.plan) applyClipMove(state);
    else if (!state.moved) {
      const now = performance.now();
      const again = lastClick.clipId === state.clip.id && now - lastClick.time < 200;
      lastClick = { clipId: state.clip.id, time: again ? 0 : now };
      setPlayheadTime(again ? state.clip.start + state.length : state.clickTime);
    }
  }
  dropHints.value = [];
  syncAll(playhead.value);
  scheduleDraw();
}

// ---------------------------------------------------------------- 删除 / 分割 / 同步锁
function removeSelected() {
  const clip = selectedClip.value;
  if (!clip) return;
  graph?.captureUndo?.(true);
  const ids = new Set(linkedGroup(clip).map((member) => member.id));
  for (const track of tl.value.tracks) {
    track.clips = track.clips.filter((member) => !ids.has(member.id));
  }
  prunePairs();
  selectedClipId.value = "";
  syncAll(playhead.value);
  scheduleDraw();
}

function splitAtPlayhead() {
  const clip = selectedClip.value;
  if (!clip) return;
  const time = playhead.value;
  const offset = time - clip.start;
  const minLen = 1 / fps.value;
  if (offset < minLen - 1e-6 || clipLength(clip) - offset < minLen - 1e-6) return;

  graph?.captureUndo?.(true);
  const group = linkedGroup(clip);
  const newPairId = group.length > 1 ? `p${Math.random().toString(36).slice(2, 8)}` : null;
  for (const member of group) {
    const track = trackOf(member);
    if (!track) continue;
    const right = {
      id: newClipId(),
      mediaId: member.mediaId,
      start: roundTime(time),
      in: roundTime(member.in + offset),
      out: member.out,
      pairId: newPairId,
      linked: !!newPairId,
    };
    member.out = roundTime(member.in + offset);
    track.clips.push(right);
    settleOverlap(track, right);
  }
  prunePairs();
  syncAll(playhead.value);
  scheduleDraw();
}

// 同步锁：解锁后视频和音频各自移动 / 删除；再点一次按当前相对位置重新锁上
function toggleLink(clip) {
  const group = pairGroup(clip);
  if (group.length < 2) return;
  graph?.captureUndo?.(true);
  const next = !clip.linked;
  for (const member of group) member.linked = next;
}

// ---------------------------------------------------------------- 播放头
function timeFromClientX(element, clientX) {
  return (clientX - element.getBoundingClientRect().left) / (pps.value * viewScale.value);
}

function setPlayheadTime(time) {
  const clamped = Math.min(contentSeconds.value, Math.max(0, time));
  playhead.value = roundTime(clamped);
}

function focusEditor() {
  editorEl.value?.focus?.({ preventScroll: true });
}

// 时间线内部拖动（播放头 / 片段 / 素材）松手落在画布上时，浏览器会把 click 派给
// Vue Flow 的空白处，节点被取消选中、浮动预览跟着消失。这里拦掉紧随其后的一次 click
function suppressCanvasClick() {
  const stop = (event) => {
    window.removeEventListener("click", stop, true);
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", stop, true);
  window.addEventListener(
    "pointerup",
    (upEvent) => {
      // 松手还在节点里就是普通点击，撤销拦截
      if (editorEl.value?.contains(upEvent.target)) {
        window.removeEventListener("click", stop, true);
        return;
      }
      setTimeout(() => window.removeEventListener("click", stop, true), 0);
    },
    { once: true, capture: true }
  );
}

function startScrub(event) {
  focusEditor();
  suppressCanvasClick();
  const rail = event.currentTarget;
  const move = (moveEvent) =>
    setPlayheadTime(snapPlayhead(timeFromClientX(rail, moveEvent.clientX)));
  setPlayheadTime(snapPlayhead(timeFromClientX(rail, event.clientX)));
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), {
    once: true,
  });
}

function onTrackBlankDown(track, event) {
  if (event.target !== event.currentTarget) return;
  focusEditor();
  selectedClipId.value = "";
  setPlayheadTime(snapPlayhead(timeFromClientX(event.currentTarget, event.clientX)));
}

// ---------------------------------------------------------------- 预览 / 播放 / 全屏
const {
  fullscreen,
  scheduleDraw,
  sizeCanvas,
  syncAll,
  togglePlay,
  stopPlayback,
  enterFullscreen,
  exitFullscreen,
  onVisibilityChange,
  dispose: disposePlayback,
} = usePlayback({
  tl,
  playhead,
  playing,
  active: () => props.active,
  clipItem,
  totalDuration,
  previewEl,
  fsEl,
  fsCanvasEl,
  focusEditor,
});

// ---------------------------------------------------------------- 导出
const { exportState, exportTitle, toggleExport, stopExportPoll, resume: resumeExport } =
  useTimelineExport({
    nodeId: props.nodeId,
    graph,
    tl,
    totalDuration,
    trackOff,
    clipItem,
    clipName,
  });

// ---------------------------------------------------------------- 键盘
function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function onKeyDown(event) {
  if (isTypingTarget(event.target)) return;
  // Esc 是锁定的退出键，不走注册表（注册表里 bindable=false）
  if (keyOf(event) === "Escape") {
    selectedClipId.value = "";
    return;
  }

  const action = matchShortcut(event, "timeline");
  if (!action) return;

  if (action === "timeline.delete") {
    if (!selectedClip.value) return;
    event.preventDefault();
    event.stopPropagation();
    removeSelected();
    return;
  }
  if (action === "timeline.play") {
    event.preventDefault();
    event.stopPropagation();
    togglePlay();
    return;
  }
  if (action === "timeline.split") {
    event.preventDefault();
    event.stopPropagation();
    splitAtPlayhead();
    return;
  }
  if (action === "timeline.fullscreen") {
    event.preventDefault();
    event.stopPropagation();
    if (fullscreen.value) exitFullscreen();
    else enterFullscreen();
    return;
  }
  if (
    action === "timeline.prevFrame" ||
    action === "timeline.nextFrame" ||
    action === "timeline.prevSecond" ||
    action === "timeline.nextSecond"
  ) {
    event.preventDefault();
    event.stopPropagation();
    const back = action === "timeline.prevFrame" || action === "timeline.prevSecond";
    const step = action.endsWith("Second") ? 1 : 1 / fps.value;
    setPlayheadTime(playhead.value + (back ? -step : step));
  }
}

// 拖入新素材（外部文件 / 资产库）时，节点自己的媒体变化，素材池要跟着刷新
watch(
  () => (props.data.media || []).length + (props.data.inputMedia || []).length,
  () => nextTick(scheduleDraw)
);

onMounted(() => {
  sizeCanvas();
  syncAll(playhead.value);
  document.addEventListener("visibilitychange", onVisibilityChange);
  // 之前有没跑完的导出：接着轮询
  resumeExport();
  if (scrollEl.value) {
    availableWidth.value = scrollEl.value.clientWidth;
    widthObserver = new ResizeObserver(() => {
      if (scrollEl.value) availableWidth.value = scrollEl.value.clientWidth;
    });
    widthObserver.observe(scrollEl.value);
  }
});

onBeforeUnmount(() => {
  if (widthObserver) widthObserver.disconnect();
  document.removeEventListener("visibilitychange", onVisibilityChange);
  stopExportPoll();
  stopPlayback();
  stopTrackResize();
  endClipDrag();
  disposePlayback();
});
</script>

<style scoped>
.tl-editor {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
  outline: none;
}

/* ---------------------------------------------------------------- 预览 */
/* 预览脱离节点主体，浮在节点上方：宽度不超过节点，高度也有上限
   （竖屏素材不会把整块面板撑得很高） */
.tl-preview-float {
  position: absolute;
  left: 50%;
  /* 节点内容顶部 = padding 10 + 标题条 18，再往上留 8 的缝 */
  bottom: calc(100% + 36px);
  transform: translateX(-50%);
  z-index: 8;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: #000;
  box-shadow: 0 10px 28px var(--c-shadow);
  overflow: hidden;
  cursor: pointer;
}

.tl-preview {
  display: block;
  width: 100%;
  height: 100%;
}

.tl-stage-hint {
  position: absolute;
  color: rgba(255, 255, 255, 0.55);
  font-size: 11px;
  pointer-events: none;
}

/* 预览右上角的全屏按钮：悬停才出现，不干扰画面 */
.tl-preview-fs {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  opacity: 0;
  transition: opacity 0.15s;
  cursor: pointer;
}

.tl-preview-float:hover .tl-preview-fs {
  opacity: 1;
}

.tl-preview-fs:hover {
  background: rgba(0, 0, 0, 0.8);
}

/* ---------------------------------------------------------------- 传输条 */
.tl-transport {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  height: 28px;
  padding: 0 2px;
  color: var(--c-muted);
}

.tl-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 26px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-text);
  cursor: pointer;
}

.tl-icon:hover:not(:disabled) {
  background: var(--c-hover);
}

.tl-icon:disabled {
  opacity: 0.35;
  cursor: default;
}

.tl-icon.is-play {
  width: 30px;
  color: var(--c-text);
}

.tl-time {
  flex: 0 0 auto;
  margin-left: 2px;
  font-size: 11px;
  color: var(--c-muted);
  font-variant-numeric: tabular-nums;
}

.tl-time b {
  color: var(--c-text);
  font-weight: 600;
}

.tl-time-sep {
  margin: 0 3px;
}

.tl-spacer {
  flex: 1;
}

.tl-size {
  font-size: 10px;
  color: var(--c-muted-2);
  font-variant-numeric: tabular-nums;
}

/* 底部操作条：进度在左，导出按钮在右下角（与普通节点的「运行」同款） */
.tl-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  height: 28px;
  padding: 0 2px;
}

.tl-run {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 18px;
  border: 1px solid var(--accent-yellow);
  border-radius: 999px;
  background: var(--accent-yellow);
  color: var(--c-on-accent);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition: box-shadow 0.18s ease, background-color 0.18s ease, color 0.18s ease;
}

.tl-run:hover:not(:disabled) {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-accent) 18%, transparent);
}

.tl-run:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 导出中：按钮变成「取消」，切危险色，和「运行 / 中断」的区分方式一致 */
.tl-run.is-stop {
  border-color: var(--c-danger);
  background: transparent;
  color: var(--c-danger);
}

.tl-run.is-stop:hover {
  background: var(--c-danger-soft);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-danger) 20%, transparent);
}

.tl-progress {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 0 1 auto;
  margin-left: 2px;
}

.tl-progress-track {
  position: relative;
  flex: 0 0 120px;
  height: 4px;
  border-radius: 2px;
  background: var(--c-line);
  overflow: hidden;
}

.tl-progress-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 2px;
  background: var(--accent-yellow);
  transition: width 0.2s linear;
}

.tl-progress-text {
  font-size: 10px;
  color: var(--c-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.tl-footer-note {
  font-size: 10px;
  color: var(--c-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tl-footer-note.is-error {
  color: var(--c-danger);
}

/* ---------------------------------------------------------------- 全屏预览 */
.tl-fs {
  position: fixed;
  inset: 0;
  z-index: 5000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
}

.tl-fs-canvas {
  display: block;
  max-width: 100vw;
  max-height: calc(100vh - 64px);
  width: auto;
  height: auto;
  cursor: pointer;
}

.tl-fs-bar {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 330px;
  padding: 6px 10px;
  border-radius: 10px;
  background: rgba(20, 20, 26, 0.82);
  backdrop-filter: blur(8px);
  color: #e6e6ea;
  font-size: 12px;
}

.tl-fs-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  min-width: 26px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tl-fs-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.tl-fs-btn.is-text {
  color: #cfcfd6;
}

.tl-fs-time {
  color: #9c9caa;
  font-variant-numeric: tabular-nums;
}

.tl-fs-time b {
  color: #fff;
  font-weight: 600;
}

.tl-fs-spacer {
  flex: 1;
}

.tl-fs-size {
  color: #6f6f7c;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
</style>
