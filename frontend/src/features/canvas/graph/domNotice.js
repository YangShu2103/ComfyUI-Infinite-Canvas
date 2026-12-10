// 完成通知：语音提示（WebAudio 合成）与标签栏标题闪烁。
// 页面通常嵌在 ComfyUI 的 iframe 里，标题要改父页面的，标签栏才会跟着闪。
// ------------------------------------------------------------ 完成通知
// 任务跑完时：页面在后台就闪标题，同时播放两声提示音（WebAudio 合成，不依赖音频文件）
// 本页面通常被嵌在 ComfyUI 的 iframe 里，标题要改父页面的，标签栏才会跟着闪
function hostDocument() {
  try {
    return window.top.document;
  } catch {
    return document;
  }
}
const hostDoc = hostDocument();
let baseTitle = hostDoc.title || "Infinite Canvas";
let titleTimer = 0;
let audioCtx = null;

function audioContext() {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  audioCtx = new Ctor();
  return audioCtx;
}

function unlockAudio() {
  const ctx = audioContext();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
}

function playDoneSound() {
  const ctx = audioContext();
  if (!ctx) return;
  const play = () => {
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.16, now + i * 0.18 + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.18);
      osc.stop(now + i * 0.18 + 0.32);
    });
  };
  if (ctx.state === "suspended") ctx.resume().then(play).catch(() => {});
  else play();
}

function stopTitleFlash() {
  if (!titleTimer) return;
  clearInterval(titleTimer);
  titleTimer = 0;
  hostDoc.title = baseTitle;
}

// 只在标签页不可见时闪（用户正看着画布就不打扰）
function flashTitle() {
  if (!hostDoc.hidden) return;
  clearInterval(titleTimer);
  let on = false;
  titleTimer = setInterval(() => {
    on = !on;
    hostDoc.title = on ? "● 完成" : baseTitle;
  }, 900);
}

function notifyDone() {
  playDoneSound();
  flashTitle();
}

// 第一次交互时解锁音频，避免完成提示音被浏览器自动播放策略拦截
window.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });
hostDoc.addEventListener("visibilitychange", () => {
  if (!hostDoc.hidden) stopTitleFlash();
});

export { notifyDone };
