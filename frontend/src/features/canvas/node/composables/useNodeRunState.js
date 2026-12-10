// 节点运行态：状态由 useGraph 统一维护（不写进画布数据），这里只做派生：
// 边框进度环、计时文案、是否忙 / 是否在等上游、视口裁剪。
import { computed, onBeforeUnmount, ref, watch } from "vue";

export function useNodeRunState({ props, graph }) {
  const runState = computed(() => graph?.runStates?.[props.id] || null);

  // 采样中的实时预览帧（KJNodes Model Preview Override 通过 WebSocket 推来）
  const previewFrame = computed(() => {
    const frame = runState.value?.preview;
    return frame && runState.value?.status === "running" ? frame : null;
  });

  // 视口裁剪：视口外的节点不挂载素材/预览内容，省掉大量 DOM 与图片解码。
  // 素材引用与连线都在 useGraph 的 nodes/edges 上，和组件挂不挂载无关，
  // 所以上游不在视口时，下游依然能拿到它的图片。
  // 选中、运行中的节点始终保留，避免状态丢失
  const culled = computed(() => {
    if (props.selected) return false;
    const status = runState.value?.status;
    if (status && status !== "idle") return false;
    // 缩到 8% 以下时节点只剩几个像素，图片内容没有意义，
    // 一律不渲染，避免全览时几百张图同时解码
    if ((Number(graph?.viewport?.value?.zoom) || 1) < 0.08) return true;
    return graph?.visibleNodeIds ? !graph.visibleNodeIds.value.has(props.id) : false;
  });

  // 运行中或排队中：运行按钮切换成"中断"
  const isBusy = computed(
    () =>
      !!runState.value &&
      (runState.value.status === "running" || runState.value.status === "queued")
  );

  // 派生节点还在等上游素材上传：按钮显示"上传中"且不可点击
  const isUploading = computed(() => runState.value?.status === "uploading");

  // 上游节点还没生成完：当前节点处于"等待中"，上游结束后会自动提交
  const isWaiting = computed(() => runState.value?.status === "waiting");

  // 覆盖层：uploading（等素材上传）/ waiting（等上游）/ queued / running / error 都显示
  const showProgress = computed(() => {
    const status = runState.value?.status;
    return (
      status === "uploading" ||
      status === "waiting" ||
      status === "queued" ||
      status === "running" ||
      status === "error"
    );
  });

  // 计时：运行/排队期间每秒刷新一次，让等待有"在走"的感知
  const nowTick = ref(Date.now());
  let clockTimer = 0;
  watch(
    () => showProgress.value,
    (on) => {
      clearInterval(clockTimer);
      if (!on) return;
      nowTick.value = Date.now();
      clockTimer = setInterval(() => {
        nowTick.value = Date.now();
      }, 1000);
    },
    { immediate: true }
  );
  onBeforeUnmount(() => clearInterval(clockTimer));

  function formatClock(seconds) {
    const total = Math.max(0, Math.round(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  const elapsedText = computed(() => {
    const startedAt = Number(runState.value?.startedAt) || 0;
    if (!startedAt) return "";
    return formatClock((nowTick.value - startedAt) / 1000);
  });

  const queuedTitle = computed(() => {
    const position = Number(runState.value?.position) || 0;
    return position > 0 ? `队列第 ${position} 位` : "排队中";
  });

  // 边框进度条：用 ComfyUI 当前采样节点的真实步数（value / max）驱动
  const ringPercent = computed(() => {
    const max = Number(runState.value?.stepMax) || 0;
    if (max <= 0) return 0;
    const value = Math.min(Number(runState.value?.stepValue) || 0, max);
    return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
  });
  // 还没收到 progress 事件（排队/加载模型阶段）时先显示不定态流动
  const ringHasProgress = computed(() => (Number(runState.value?.stepMax) || 0) > 0);
  const ringStyle = computed(() => {
    if (!ringHasProgress.value) return {};
    // pathLength=100 把整圈归一化成 100，虚线长度即百分比，与节点尺寸无关
    return { strokeDasharray: `${ringPercent.value} ${100 - ringPercent.value}` };
  });

  // 排队/等待/运行都只显示状态 + 计时，运行中额外显示真实步数
  const progressSub = computed(() => {
    if (!elapsedText.value) return "";
    const waiting =
      runState.value?.status === "queued" || runState.value?.status === "waiting";
    const parts = [waiting ? `已等 ${elapsedText.value}` : `已用 ${elapsedText.value}`];
    if (runState.value?.status === "running" && ringHasProgress.value) {
      parts.push(`${runState.value.stepValue}/${runState.value.stepMax}`);
    }
    return parts.join(" · ");
  });

  return {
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
    elapsedText,
  };
}
