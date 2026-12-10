// 时间线预览与播放：把播放头位置上的轨道画面画到 canvas，并让视频 / 音频元素跟着播放头对齐。
// 画布的像素尺寸按项目分辨率，显示尺寸交给 CSS 约束。
import { nextTick, ref, watch } from "vue";
import { clipLength } from "../../../utils/timeline.js";
import { keyOf } from "../../../../../shared/utils/keys.js";
import { matchShortcut } from "../../../../../shared/keyboard/keymap.js";

// 播放时以 performance.now 为主时钟，媒体元素只做小幅速率纠偏（视频静音、音频保持音调），
// 漂移超过阈值才 seek，避免频繁跳帧和咔哒声
const AUDIO_LEAD = 0.12;

export function usePlayback({
  tl,
  playhead,
  playing,
  active,
  clipItem,
  totalDuration,
  previewEl,
  fsEl,
  fsCanvasEl,
  focusEditor,
}) {
  const videoEls = new Map();
  const imageEls = new Map();
  // 音频元素按片段缓存：同一素材在时间线上出现多次时，各段独立走时间
  const audioEls = new Map();
  let drawRaf = 0;
  let rafId = 0;
  let baseTime = 0;
  let basePlayhead = 0;

  const fullscreen = ref(false);
  // 是否真的进了浏览器原生全屏：iframe 未开 allowfullscreen 时会失败，退化为铺满窗口的浮层
  let nativeFs = false;

  function topVideoClipAt(time) {
    for (const track of tl.value.tracks) {
      if (track.kind !== "video" || track.disabled) continue;
      for (const clip of track.clips) {
        if (time >= clip.start && time < clip.start + clipLength(clip)) return clip;
      }
    }
    return null;
  }

  function imageFor(item) {
    let image = imageEls.get(item.id);
    if (!image) {
      image = new Image();
      image.onload = scheduleDraw;
      image.src = item.url || item.thumbUrl;
      imageEls.set(item.id, image);
    }
    return image;
  }

  function videoFor(item) {
    let el = videoEls.get(item.id);
    if (!el) {
      el = document.createElement("video");
      el.preload = "auto";
      el.muted = true;
      el.playsInline = true;
      el.src = item.url;
      el.addEventListener("seeked", scheduleDraw);
      el.addEventListener("loadeddata", scheduleDraw);
      videoEls.set(item.id, el);
    }
    return el;
  }

  function drawContain(ctx, source, width, height, cw, ch) {
    if (!width || !height) return;
    const scale = Math.min(cw / width, ch / height);
    const w = width * scale;
    const h = height * scale;
    ctx.drawImage(source, (cw - w) / 2, (ch - h) / 2, w, h);
  }

  // 同一个时间点可以画到节点上方的小预览，也可以画到全屏浮层的大预览
  function drawInto(canvas, time) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const clip = topVideoClipAt(time);
    const item = clip ? clipItem(clip) : null;
    let source = null;
    let sourceW = 0;
    let sourceH = 0;

    if (item?.kind === "video") {
      const el = videoFor(item);
      // seek 过程中 readyState 会掉回 1、画面还不可用：这时先保留上一帧，
      // 等 seeked 再重画。否则快速换帧 / 拖播放头时画布会闪一下黑
      if (el.seeking || el.readyState < 2 || !el.videoWidth) return;
      source = el;
      sourceW = el.videoWidth;
      sourceH = el.videoHeight;
    } else if (item) {
      const image = imageFor(item);
      if (!image.complete || !image.naturalWidth) return;
      source = image;
      sourceW = image.naturalWidth;
      sourceH = image.naturalHeight;
    }

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (source) drawContain(ctx, source, sourceW, sourceH, canvas.width, canvas.height);
  }

  function draw(time) {
    drawInto(previewEl.value, time);
    if (fullscreen.value) drawInto(fsCanvasEl.value, time);
  }

  function scheduleDraw() {
    if (drawRaf) return;
    drawRaf = requestAnimationFrame(() => {
      drawRaf = 0;
      draw(playhead.value);
    });
  }

  function sizeCanvas() {
    const canvas = previewEl.value;
    if (!canvas) return;
    canvas.width = Math.max(2, Number(tl.value.width) || 1280);
    canvas.height = Math.max(2, Number(tl.value.height) || 720);
    sizeFsCanvas();
    scheduleDraw();
  }

  // 全屏画布按项目分辨率做后备缓冲，显示尺寸由 CSS 约束（保持比例、不超出屏幕）
  function sizeFsCanvas() {
    const canvas = fsCanvasEl.value;
    if (!canvas) return;
    canvas.width = Math.max(2, Number(tl.value.width) || 1280);
    canvas.height = Math.max(2, Number(tl.value.height) || 720);
    scheduleDraw();
  }

  function seekTo(el, time) {
    try {
      el.currentTime = Math.max(0, time);
    } catch {
      // 元数据还没就绪，下一帧再试
    }
  }

  // drift = 实际位置 − 目标位置：超前就放慢，落后就加快
  function correctRate(el, drift) {
    if (Math.abs(drift) < 0.04) {
      if (el.playbackRate !== 1) el.playbackRate = 1;
      return;
    }
    const rate = Math.min(1.08, Math.max(0.92, 1 - drift * 0.4));
    if (Math.abs(el.playbackRate - rate) > 0.005) el.playbackRate = rate;
  }

  // 视频：只同步当前时间点附近的素材，避免所有素材同时解码
  function syncVideo(time) {
    const activeClips = new Map();
    for (const track of tl.value.tracks) {
      if (track.kind !== "video" || track.disabled) continue;
      for (const clip of track.clips) {
        if (time >= clip.start && time < clip.start + clipLength(clip)) {
          activeClips.set(clip.mediaId, clip);
        }
      }
    }
    for (const [id, el] of videoEls) {
      const clip = activeClips.get(id);
      if (!clip) {
        if (!el.paused) el.pause();
        continue;
      }
      const target = clip.in + (time - clip.start);
      if (!playing.value) {
        el.playbackRate = 1;
        if (Math.abs(el.currentTime - target) > 0.02) seekTo(el, target);
        if (!el.paused) el.pause();
        continue;
      }
      if (el.readyState < 2) continue;
      const drift = el.currentTime - target;
      if (Math.abs(drift) > 0.3) {
        seekTo(el, target);
        el.playbackRate = 1;
      } else {
        correctRate(el, drift);
      }
      if (el.paused) el.play?.().catch(() => {});
    }
  }

  function audioEntryFor(clip) {
    const item = clipItem(clip);
    if (!item || !item.url) return null;
    let entry = audioEls.get(clip.id);
    if (entry && entry.mediaId === clip.mediaId) return entry;
    if (entry) {
      entry.el.pause();
      entry.el.removeAttribute("src");
      entry.el.load?.();
    }
    const el = document.createElement("audio");
    el.preload = "auto";
    el.src = item.url;
    entry = { el, mediaId: clip.mediaId };
    audioEls.set(clip.id, entry);
    return entry;
  }

  // 音频：音频轨上的片段（独立音频文件或视频拆出来的声音）按时间点对位播放
  function syncAudio(time) {
    const live = new Set();
    const existing = new Set();
    for (const track of tl.value.tracks) {
      if (track.kind !== "audio" || track.muted) continue;
      for (const clip of track.clips) {
        existing.add(clip.id);
        const end = clip.start + clipLength(clip);
        // 起播前留一点提前量，先把位置摆好，到点直接出声
        if (time < clip.start - AUDIO_LEAD || time >= end) continue;
        const entry = audioEntryFor(clip);
        if (!entry) continue;
        const { el } = entry;

        if (time < clip.start) {
          if (playing.value && el.readyState >= 2) {
            live.add(clip.id);
            if (el.paused && Math.abs(el.currentTime - clip.in) > 0.02) seekTo(el, clip.in);
          }
          continue;
        }

        live.add(clip.id);
        const target = Math.max(0, clip.in + (time - clip.start));
        if (!playing.value) {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - target) > 0.02) seekTo(el, target);
          continue;
        }
        if (el.readyState < 2) continue;
        const drift = el.currentTime - target;
        if (Math.abs(drift) > 0.25) {
          seekTo(el, target);
          el.playbackRate = 1;
        } else {
          correctRate(el, drift);
        }
        if (el.paused) el.play().catch(() => {});
      }
    }
    // 离开区间的音频一律静音，避免换段后旧声音还在响；片段被删掉的就回收掉
    for (const [id, entry] of audioEls) {
      if (!existing.has(id)) {
        entry.el.pause();
        entry.el.removeAttribute("src");
        audioEls.delete(id);
        continue;
      }
      if (!live.has(id) && !entry.el.paused) entry.el.pause();
    }
  }

  function syncAll(time) {
    syncVideo(time);
    syncAudio(time);
  }

  function togglePlay() {
    if (playing.value) stopPlayback();
    else startPlayback();
  }

  function startPlayback() {
    if (totalDuration.value <= 0) return;
    if (playhead.value >= totalDuration.value - 0.05) playhead.value = 0;
    playing.value = true;
    basePlayhead = playhead.value;
    baseTime = performance.now();
    // 在用户手势的调用栈里先把音频拉起来，避免自动播放策略拦掉后面的 play()
    syncAll(playhead.value);
    scheduleDraw();
    const tick = () => {
      if (!playing.value) return;
      playhead.value = basePlayhead + (performance.now() - baseTime) / 1000;
      if (playhead.value >= totalDuration.value) {
        playhead.value = totalDuration.value;
        stopPlayback();
        return;
      }
      syncAll(playhead.value);
      scheduleDraw();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopPlayback() {
    playing.value = false;
    cancelAnimationFrame(rafId);
    for (const el of videoEls.values()) el.pause?.();
    for (const entry of audioEls.values()) entry.el.pause();
    syncAll(playhead.value);
    scheduleDraw();
  }

  async function enterFullscreen() {
    if (fullscreen.value) return;
    fullscreen.value = true;
    await nextTick();
    sizeFsCanvas();
    scheduleDraw();
    window.addEventListener("keydown", onFullscreenKey, true);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    const el = fsEl.value;
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
        nativeFs = true;
      } catch {
        nativeFs = false;
      }
    }
  }

  function exitFullscreen() {
    if (!fullscreen.value) return;
    fullscreen.value = false;
    nativeFs = false;
    window.removeEventListener("keydown", onFullscreenKey, true);
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    focusEditor();
  }

  // 用户用浏览器自身的 Esc 退出原生全屏时，浮层也一起关掉
  function onFullscreenChange() {
    if (!document.fullscreenElement && nativeFs) {
      nativeFs = false;
      fullscreen.value = false;
      window.removeEventListener("keydown", onFullscreenKey, true);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      focusEditor();
    }
  }

  // 全屏浮层挂在 body 上，编辑器自身的按键收不到，单独监听
  function onFullscreenKey(event) {
    if (keyOf(event) === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      exitFullscreen();
      return;
    }
    if (matchShortcut(event, "timeline") === "timeline.play") {
      event.preventDefault();
      event.stopPropagation();
      togglePlay();
    }
  }

  // 标签页切到后台时 rAF 会被暂停，但音频还在播；直接停下，回来不会音画错位
  function onVisibilityChange() {
    if (document.hidden && playing.value) stopPlayback();
  }

  function dispose() {
    playing.value = false;
    cancelAnimationFrame(rafId);
    exitFullscreen();
    for (const el of videoEls.values()) {
      el.pause?.();
      el.removeAttribute("src");
    }
    videoEls.clear();
    for (const entry of audioEls.values()) {
      entry.el.pause();
      entry.el.removeAttribute("src");
    }
    audioEls.clear();
    cancelAnimationFrame(drawRaf);
    drawRaf = 0;
  }

  watch(
    playhead,
    (time) => {
      if (!playing.value) {
        syncAll(time);
        scheduleDraw();
      }
    },
    { flush: "post" }
  );

  watch(() => [tl.value.width, tl.value.height], sizeCanvas);

  // 取消选中节点时收起预览，同时停止播放，避免看不见画面还在跑
  watch(active, (value) => {
    if (!value) {
      if (fullscreen.value) exitFullscreen();
      if (playing.value) stopPlayback();
      return;
    }
    nextTick(() => {
      sizeCanvas();
      syncAll(playhead.value);
    });
  });

  return {
    fullscreen,
    draw,
    scheduleDraw,
    sizeCanvas,
    sizeFsCanvas,
    syncAll,
    togglePlay,
    startPlayback,
    stopPlayback,
    enterFullscreen,
    exitFullscreen,
    onVisibilityChange,
    dispose,
  };
}
