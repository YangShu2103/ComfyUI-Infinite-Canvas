import { computed, onBeforeUnmount, ref } from "vue";
import { useVueFlow } from "@vue-flow/core";

/**
 * 节点外壳的公共逻辑：尺寸、端口显隐、删除、拖拽缩放、素材投放高亮。
 * 四种节点（工作流 / 文本 / 预处理 / 时间线）只保留各自的业务逻辑，
 * 这里的行为必须保持一致，不要在各节点里再写一份分支。
 *
 * @param {object} props 节点的 props（id / data / selected）
 * @param {object} graph 注入的 canvasGraph
 * @param {object} options
 * @param {number} [options.minW] 最小宽度
 * @param {number} [options.minH] 最小高度
 * @param {number} [options.defaultW] 默认宽度
 * @param {number} [options.defaultH] 默认高度
 * @param {boolean} [options.passiveInput] 左侧入口只作为产物来源标记，不参与手动接线
 * @param {Function} [options.beforeRemove] 删除前的额外处理（如中断正在跑的任务）
 */
export function useNodeShell(props, graph, options = {}) {
  const {
    minW = 400,
    minH = 225,
    defaultW = 454,
    defaultH = 226,
    passiveInput = false,
    beforeRemove = null,
  } = options;

  const flow = useVueFlow("canvas");

  // 悬停态：各节点用来显隐删除按钮 / 缩放柄，以及节点内部的悬停效果
  const hovered = ref(false);

  // ---------------------------------------------------------------- 尺寸
  const nodeW = computed(() => Math.max(minW, Number(props.data.w) || defaultW));
  const nodeH = computed(() => Math.max(minH, Number(props.data.h) || defaultH));

  let resizeSession = null;

  function startResize(event) {
    if (event.button !== 0) return;
    graph?.captureUndo?.(true);
    resizeSession = {
      x: event.clientX,
      y: event.clientY,
      w: nodeW.value,
      h: nodeH.value,
      zoom: flow.viewport.value.zoom || 1,
    };
    window.addEventListener("pointermove", onResizeMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("blur", stopResize);
  }

  function onResizeMove(event) {
    if (!resizeSession) return;
    const zoom = resizeSession.zoom || 1;
    props.data.w = Math.round(
      Math.max(minW, resizeSession.w + (event.clientX - resizeSession.x) / zoom)
    );
    props.data.h = Math.round(
      Math.max(minH, resizeSession.h + (event.clientY - resizeSession.y) / zoom)
    );
  }

  function stopResize() {
    resizeSession = null;
    window.removeEventListener("pointermove", onResizeMove);
    window.removeEventListener("pointerup", stopResize);
    window.removeEventListener("blur", stopResize);
  }

  onBeforeUnmount(stopResize);

  // ---------------------------------------------------------------- 端口
  // 正在拉线时（connectionStartHandle 非空），另一侧可落线的端口会亮起
  const connecting = computed(() => !!flow.connectionStartHandle.value);

  // 拉线方向：从输出口拉线只能落在别人的入口，从输入口拉线只能落在别人的出口，
  // 所以拉线时只亮对向的端口——直观，也不会让用户以为落点在被拉起的同一侧
  const connectDirection = computed(() => flow.connectionStartHandle.value?.type || null);
  // 正在被拉起来的那个端口属于自己时，即使它是"同向"的也要保留，不然一拉线端口就消失了
  const isConnectStart = computed(
    () => !!connectDirection.value && flow.connectionStartHandle.value?.nodeId === props.id
  );

  // 是否已连线：读取 useGraph 汇总好的 Set，
  // 不要每个节点都 some() 扫一遍全部连线（N 个节点 × E 条连线）
  const sourceConnected = computed(() => !!graph?.connectedSources?.value?.has(props.id));
  const targetConnected = computed(() => !!graph?.connectedTargets?.value?.has(props.id));

  // 不拉线时选中节点两侧端口都显示；拉线时只显示能落线的一侧（起点保留自己那一侧）
  const showInputPort = computed(() => {
    // 被动入口只在已有连线时露出，拉线过程中也不参与
    if (passiveInput) return targetConnected.value;
    return connectDirection.value
      ? connectDirection.value === "source" || isConnectStart.value
      : props.selected;
  });
  const showOutputPort = computed(() => {
    if (connectDirection.value) {
      return connectDirection.value === "target" || isConnectStart.value;
    }
    return props.selected || (passiveInput && sourceConnected.value);
  });

  // ---------------------------------------------------------------- 删除 / 投放
  // 删除节点（相连的连线会一起删掉）；素材由每张卡片/缩略图右上角的按钮单独删除
  function removeNode() {
    graph?.captureUndo?.(true);
    beforeRemove?.();
    flow.removeNodes([props.id]);
  }

  // 正拖着别的节点停在本节点上：高亮 + 提示可以松手添加素材
  const dropTarget = computed(() => graph?.mediaDropTarget?.value === props.id);

  return {
    hovered,
    nodeW,
    nodeH,
    startResize,
    stopResize,
    connecting,
    sourceConnected,
    targetConnected,
    showInputPort,
    showOutputPort,
    removeNode,
    dropTarget,
  };
}