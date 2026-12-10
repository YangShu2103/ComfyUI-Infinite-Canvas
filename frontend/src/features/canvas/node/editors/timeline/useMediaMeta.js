// 素材元数据探测：时长 / 尺寸 / 有无音轨 / 帧率，按素材 id 缓存进 tl.mediaMeta。
// 探测走临时的 video / audio / Image 元素，结果复用，拖拽落点预览也能拿到真实时长。
import { computed } from "vue";

function finiteDuration(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 && seconds < 86400 ? seconds : 0;
}

function detectAudio(el) {
  if (typeof el.mozHasAudio === "boolean") return el.mozHasAudio;
  if (el.audioTracks && typeof el.audioTracks.length === "number") return el.audioTracks.length > 0;
  if (typeof el.webkitAudioDecodedByteCount === "number" && el.webkitAudioDecodedByteCount > 0) return true;
  // Chrome 在元数据阶段读不到音轨信息（解码前字节数为 0），先按有声音处理，
  // 保证带音轨的视频拖上时间线时一定自动分出音频轨；导出阶段再由后端精确探测
  return true;
}

// 帧率没法从元数据里直接读：播放几帧，用相邻帧 mediaTime 的差值估帧率，
// 23.976 / 29.97 / 59.94 会取整成 24 / 30 / 60；估不出来返回 0（回退 30）
function detectFps(el) {
  return new Promise((resolve) => {
    if (typeof el.requestVideoFrameCallback !== "function") {
      resolve(0);
      return;
    }
    const times = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.pause?.();
      const deltas = [];
      for (let i = 1; i < times.length; i += 1) {
        const delta = times[i] - times[i - 1];
        if (delta > 0.001 && delta < 1) deltas.push(delta);
      }
      if (deltas.length < 2) {
        resolve(0);
        return;
      }
      deltas.sort((a, b) => a - b);
      const median = deltas[Math.floor(deltas.length / 2)];
      const raw = 1 / median;
      resolve(raw >= 5 && raw <= 120 ? Math.round(raw) : 0);
    };
    const onFrame = (now, meta) => {
      times.push(meta.mediaTime);
      if (times.length < 5) el.requestVideoFrameCallback(onFrame);
      else finish();
    };
    el.muted = true;
    const started = el.play();
    if (started?.then) started.then(() => el.requestVideoFrameCallback(onFrame)).catch(finish);
    else finish();
    // 网络慢 / 播放被拦截：最多等 1.5 秒，估不出来就用默认 30
    setTimeout(finish, 1500);
  });
}

export function useMediaMeta({ tl, itemById }) {
  const mediaMeta = computed(() => tl.value.mediaMeta || {});
  const probing = new Map();

  function metaOf(item) {
    return item ? mediaMeta.value[item.id] : null;
  }

  function hasVideoClip() {
    return tl.value.tracks.some((track) =>
      track.clips.some((clip) => itemById(clip.mediaId)?.kind === "video")
    );
  }

  function ensureMeta(item) {
    const cached = mediaMeta.value[item.id];
    if (cached) return Promise.resolve(cached);
    if (probing.has(item.id)) return probing.get(item.id);

    const task = new Promise((resolve) => {
      if (item.kind === "image") {
        const image = new Image();
        image.onload = () =>
          resolve({ duration: 0, width: image.naturalWidth, height: image.naturalHeight, hasAudio: false });
        image.onerror = () => resolve({ duration: 0, width: 0, height: 0, hasAudio: false });
        image.src = item.url || item.thumbUrl;
        return;
      }
      if (item.kind === "video") {
        // 只有时间线里还没有视频时才需要探测帧率，后续素材直接复用项目帧率
        const wantFps = !hasVideoClip();
        const el = document.createElement("video");
        el.preload = "metadata";
        el.muted = true;
        el.playsInline = true;
        // 帧率探测要靠 requestVideoFrameCallback 拿到“已上屏”的帧，
        // 元素必须挂在 DOM 上，所以放一个 2px、透明的探针在视口外
        el.style.cssText =
          "position:fixed;left:-10px;top:-10px;width:2px;height:2px;opacity:0.01;pointer-events:none";
        if (wantFps) document.body.appendChild(el);
        let settled = false;
        const finish = (probedFps = 0) => {
          if (settled) return;
          settled = true;
          const meta = {
            duration: finiteDuration(el.duration),
            width: el.videoWidth,
            height: el.videoHeight,
            hasAudio: detectAudio(el),
            fps: probedFps,
          };
          el.pause?.();
          el.remove();
          resolve(meta);
        };
        el.addEventListener(
          "loadedmetadata",
          () => {
            if (!wantFps) {
              finish(0);
              return;
            }
            detectFps(el).then(finish, () => finish(0));
          },
          { once: true }
        );
        el.addEventListener("error", () => finish(0), { once: true });
        setTimeout(() => finish(0), 8000);
        el.src = item.url;
        return;
      }
      const el = document.createElement("audio");
      el.preload = "metadata";
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve({ duration: finiteDuration(el.duration), width: 0, height: 0, hasAudio: true });
      };
      el.addEventListener("loadedmetadata", done, { once: true });
      el.addEventListener("error", done, { once: true });
      setTimeout(done, 8000);
      el.src = item.url;
    }).then((meta) => {
      mediaMeta.value[item.id] = meta;
      probing.delete(item.id);
      return meta;
    });

    probing.set(item.id, task);
    return task;
  }

  return { mediaMeta, metaOf, ensureMeta, hasVideoClip };
}
