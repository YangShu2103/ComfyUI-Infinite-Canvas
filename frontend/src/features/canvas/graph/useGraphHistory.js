// 撤销历史与画布存取：快照 / 回滚、导出 / 载入 / 重置。
// 画布里的写操作几乎都会调 captureUndo，所以这份状态必须留在 useGraph 的同一作用域内，
// 这里只把「怎么记录、怎么回放」抽出来，状态本身由调用方持有。
import { nextTick, toRaw } from "vue";
import { DEFAULT_VIEWPORT } from "./constants.js";
import { hydrateMediaItem, stripMediaItem } from "./mediaUtils.js";

export function useGraphHistory({
  flow,
  nodes,
  edges,
  viewport,
  layoutRevision,
  boxSelectedIds,
  baseData,
  snapshotMediaKeys,
  abortPrompt,
  // 核心状态里的可变量：loading 让画布同步监听跳过这一轮；seq 是节点 / 连线的自增序号
  getLoading,
  setLoading,
  getSeq,
  setSeq,
}) {
  // ------------------------------------------------------------ 撤销
  // 快照式撤销：操作前把整张画布（节点结构、节点数据、素材引用）存一份。
  // 素材只存引用不存文件，删除节点/素材也不回收 input 文件，统一交给资产管理面板处理。
  const UNDO_LIMIT = 40;
  let undoStack = [];
  let undoAt = 0;
  let restoring = false;

  function cloneMediaList(list) {
    return (list || [])
      .filter((item) => item && (item.ref?.filename || item.pending || item.url))
      .map((item) => {
        const { url, thumbUrl, blob, file, pending, error, ...rest } = item;
        return rest.ref ? { ...rest, ref: { ...rest.ref } } : rest;
      });
  }

  function snapshotGraph() {
    return {
      seq: getSeq(),
      nodes: nodes.value.map((item) => {
        // 快照只读数据，用 toRaw 绕开响应式代理，1000 个节点时能省掉大量 get 陷阱
        const node = toRaw(item);
        const data = toRaw(node.data) || {};
        const { media, inputMedia, ...rest } = data;
        return {
          id: node.id,
          type: node.type || "workflow",
          position: {
            x: Math.round(node.position?.x || 0),
            y: Math.round(node.position?.y || 0),
          },
          data: {
            // data 上除素材外的字段（params / randomFields / workflow 等）都是整体替换写入，
            // 从不就地修改，所以浅拷贝共享引用就够了：省掉每次新建节点时深克隆整张图。
            // 时间线例外：片段是就地修改的，快照必须深拷贝，否则撤销回不到旧状态
            ...rest,
            ...(rest.timeline ? { timeline: JSON.parse(JSON.stringify(rest.timeline)) } : {}),
            media: cloneMediaList(media),
            inputMedia: cloneMediaList(inputMedia),
          },
        };
      }),
      edges: edges.value.map((edge) => ({
        id: edge.id,
        type: edge.type || "canvas",
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle || null,
        targetHandle: edge.targetHandle || null,
        // 等待开关生成的依赖连线要保留标记，撤销/保存后才能继续识别
        ...(edge.data?.wait ? { data: { wait: true } } : {}),
      })),
    };
  }

  // force = true 用于明确的一次性操作（切换工作流、粘贴），不受输入合并窗口影响
  function captureUndo(force = false) {
    if (restoring || getLoading()) return;
    const now = Date.now();
    // 连续输入（提示词、滑块、数字框）合并成一步，避免每敲一个字都压一份
    if (!force && now - undoAt < 1200) return;
    undoAt = now;
    undoStack.push(snapshotGraph());
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }

  function restoreGraph(snapshot) {
    restoring = true;
    const restoredNodes = snapshot.nodes.map((node) => {
      const data = JSON.parse(JSON.stringify(node.data));
      const typed = node.type === "preprocess" ? {
        pool: (data.pool || []).map(hydrateMediaItem),
        shots: (data.shots || []).map((shot) => ({
          ...shot,
          media: (shot.media || []).map(hydrateMediaItem),
        })),
      } : {};
      return {
        id: node.id,
        type: node.type || "workflow",
        position: { ...node.position },
        data: {
          ...data,
          media: (node.data.media || []).map(hydrateMediaItem),
          inputMedia: (node.data.inputMedia || []).map(hydrateMediaItem),
          ...typed,
        },
      };
    });

    nodes.value = restoredNodes;
    edges.value = snapshot.edges.map((edge) => ({ ...edge }));
    setSeq({
      node: snapshot.seq?.node ?? getSeq().node,
      edge: snapshot.seq?.edge ?? getSeq().edge,
    });
    // 撤销/重做可能只改了坐标（节点 id 不变），要单独通知自动保存
    layoutRevision.value += 1;
    // 直接刷新媒体快照，避免还原这一轮被当成"素材变化"去同步下游
    snapshotMediaKeys();

    nextTick(() => {
      restoring = false;
    });
  }

  function undo() {
    if (restoring) return false;
    const snapshot = undoStack.pop();
    if (!snapshot) return false;

    // 撤销掉正在运行的节点前先中断，避免任务跑完找不到节点
    const kept = new Set(snapshot.nodes.map((node) => node.id));
    for (const node of nodes.value) {
      if (!kept.has(node.id)) abortPrompt(node.id);
    }

    undoAt = 0;
    restoreGraph(snapshot);
    return true;
  }

  // 切画布时撤销历史作废
  function flushUndo() {
    undoStack = [];
    undoAt = 0;
  }

  // ------------------------------------------------------------ 画布存取

  function exportCanvas() {
    return {
      nodes: nodes.value.map((item) => {
        // 保存只读数据：用 toRaw 避免随后 JSON.stringify 时逐个字段走代理
        const node = toRaw(item);
        const data = toRaw(node.data) || {};
        return {
          id: node.id,
          type: node.type || "workflow",
          position: { x: node.position.x, y: node.position.y },
          data: {
            ...data,
            // 还没传完的占位素材没有 ref，存下来也没法还原，直接跳过
            media: (data.media || [])
              .filter((mediaItem) => mediaItem && mediaItem.ref && mediaItem.ref.filename)
              .map(stripMediaItem),
            inputMedia: (data.inputMedia || [])
              .filter((mediaItem) => mediaItem && mediaItem.ref && mediaItem.ref.filename)
              .map(stripMediaItem),
            // 预处理节点的总素材区 / 分镜素材同样只存引用
            ...(node.type === "preprocess"
              ? {
                  pool: (data.pool || [])
                    .filter((mediaItem) => mediaItem && mediaItem.ref && mediaItem.ref.filename)
                    .map(stripMediaItem),
                  shots: (data.shots || []).map((shot) => ({
                    ...shot,
                    media: (shot.media || [])
                      .filter((mediaItem) => mediaItem && mediaItem.ref && mediaItem.ref.filename)
                      .map(stripMediaItem),
                  })),
                }
              : {}),
          },
        };
      }),
      edges: edges.value.map((edge) => ({
        id: edge.id,
        type: edge.type || "canvas",
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle || null,
        targetHandle: edge.targetHandle || null,
        ...(edge.data?.wait ? { data: { wait: true } } : {}),
      })),
      seq: getSeq(),
      viewport: {
        x: Math.round(viewport.value.x),
        y: Math.round(viewport.value.y),
        zoom: viewport.value.zoom,
      },
    };
  }

  function loadCanvas(canvas) {
    setLoading(true);
    boxSelectedIds.clear();
    flushUndo();
    const loadedNodes = (canvas.nodes || []).map((node) => {
      const data = node.data || {};
      // 旧画布把普通节点存成 "demo"（早期占位名）：统一映射成现在的 "workflow"，
      // 否则 nodeTypes 里找不到对应组件，旧文件加载后节点会渲染成空白
      const type = node.type === "demo" ? "workflow" : node.type || "workflow";
      return {
        id: String(node.id),
        type,
        position: {
          x: Math.round(node.position?.x || 0),
          y: Math.round(node.position?.y || 0),
        },
        data: {
          ...baseData(data.label || node.id),
          ...data,
          media: (data.media || []).map(hydrateMediaItem),
          inputMedia: (data.inputMedia || []).map(hydrateMediaItem),
          ...(type === "preprocess"
            ? {
                pool: (data.pool || []).map(hydrateMediaItem),
                shots: (data.shots || []).map((shot) => ({
                  ...shot,
                  media: (shot.media || []).map(hydrateMediaItem),
                })),
              }
            : {}),
        },
      };
    });

    // 旧画布没有节点名称：按类型补默认名，已有产物的直接用文件名（允许重名）
    const seqCounters = { workflow: 0, text: 0, preprocess: 0 };
    for (const node of loadedNodes) {
      if (node.data.title) continue;
      const kind = node.type === "text" ? "text" : node.type === "preprocess" ? "preprocess" : "workflow";
      if (kind === "workflow" && node.data.media?.length) {
        node.data.title = node.data.media[0].name || "节点";
        node.data.autoTitle = false;
        continue;
      }
      const prefix = kind === "text" ? "文本" : kind === "preprocess" ? "预处理" : "节点";
      seqCounters[kind] += 1;
      node.data.title = `${prefix}${seqCounters[kind]}`;
    }

    const loadedEdges = (canvas.edges || []).map((edge) => ({
      id: edge.id,
      type: edge.type || "canvas",
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle || null,
      targetHandle: edge.targetHandle || null,
      ...(edge.data?.wait ? { data: { wait: true } } : {}),
    }));

    nodes.value = loadedNodes;
    edges.value = loadedEdges;

    // 序号从文件里恢复，避免新节点 id 和已有节点冲突
    const seq = { node: Number(canvas.seq?.node) || 0, edge: Number(canvas.seq?.edge) || 0 };
    for (const node of loadedNodes) seq.node = Math.max(seq.node, Number(node.id) || 0);
    for (const edge of loadedEdges) {
      seq.edge = Math.max(seq.edge, Number(String(edge.id).replace(/^e/, "")) || 0);
    }
    setSeq(seq);

    snapshotMediaKeys();

    // 恢复上次的平移/缩放（旧画布没有 viewport 字段时回到默认视图）
    const saved = canvas.viewport || {};
    const zoom = Number(saved.zoom);
    const next = {
      x: Number(saved.x) || 0,
      y: Number(saved.y) || 0,
      zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : DEFAULT_VIEWPORT.zoom,
    };
    viewport.value = next;
    nextTick(() => {
      flow.setViewport(next);
      setLoading(false);
    });
  }

  function resetCanvas() {
    setLoading(true);
    boxSelectedIds.clear();
    flushUndo();
    nodes.value = [];
    edges.value = [];
    setSeq({ node: 0, edge: 0 });
    snapshotMediaKeys();
    viewport.value = { ...DEFAULT_VIEWPORT };
    nextTick(() => {
      flow.setViewport(DEFAULT_VIEWPORT);
      setLoading(false);
    });
  }

  return {
    captureUndo, flushUndo, undo, exportCanvas, loadCanvas, resetCanvas,
    // 回放期间画布同步监听要跳过，外部只读这一位
    isRestoring: () => restoring,
  };
}
