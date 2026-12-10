// 复制 / 粘贴 / 打包 / 删除：节点复制、剪贴板信封（画布内与系统剪贴板互通）、
// Shift+G 打包成预处理节点、Delete 删除，以及它们用到的全局监听。
import { NODE_GAP_Y, NODE_WIDTH, NODE_HEIGHT } from "./constants.js";
import { nextTick } from "vue";
import { matchShortcut } from "../../../shared/keyboard/keymap.js";
import { defaultWorkflow } from "./workflowCache.js";
import { newId, hydrateMediaItem, stripMediaItem } from "./mediaUtils.js";

export function useGraphClipboard({
  flow,
  nodes,
  edges,
  boxSelectedIds,
  runStates,
  baseData,
  spawnPromptNodeAt,
  placeClearBelow,
  importMedia,
  addEdge,
  inheritMedia,
  captureUndo,
  undo,
  nextNodeSeq,
  abortPrompt,
}) {
  // ------------------------------------------------------------ 节点复制
  // 按住 Alt / Option 拖动节点时会拖出一个虚拟副本，松手处才落成真实的兄弟节点，
  // 原节点不动；工作流、参数（含提示词）、上游连线和素材一起复制

  function duplicateNode(sourceId, position) {
    const source = nodes.value.find((item) => item.id === sourceId);
    if (!source) return null;

    captureUndo(true);
    const id = String(nextNodeSeq());
    // 和新建节点一样走增量添加：整体替换 nodes 数组会让 Vue Flow 重建全部图节点，
    // 且内部对无父节点的匹配是 O(N²)，2000+ 节点时复制一次要几百毫秒
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: { x: Math.round(position.x), y: Math.round(position.y) },
        data: {
          ...baseData(`${id}`),
          title: source.data.title || "节点",
          autoTitle: false,
          workflow: source.data.workflow || defaultWorkflow(),
          params: JSON.parse(JSON.stringify(source.data.params || {})),
          randomFields: JSON.parse(JSON.stringify(source.data.randomFields || {})),
          // 副本沿用原节点拖过的尺寸，不再退回默认的 400×260
          w: source.data.w,
          h: source.data.h,
          // 素材沿用引用，但 id 要重新生成，避免和原节点在同一目标节点上被去重；
          // 还在上传的素材保留原 id，上传落定后按 id 把引用同步到副本
          media: (source.data.media || []).map((item) => ({
            ...item,
            id: item.pending || !item.ref ? item.id : newId(),
          })),
          index: 0,
          inputMedia: (source.data.inputMedia || []).map((item) => ({
            ...item,
            id: item.pending || !item.ref ? item.id : newId(),
          })),
        },
      },
    ]);

    // 上游连线一起复制，副本的运行条件和原节点一致
    for (const edge of edges.value.filter((item) => item.target === sourceId)) {
      addEdge(edge.source, edge.sourceHandle, id, edge.targetHandle);
    }

    return id;
  }

  // ------------------------------------------------------------ 复制 / 粘贴
  // Ctrl/Cmd + C 记住选中的节点（支持多选），Ctrl/Cmd + V 在鼠标位置生成副本；
  // 鼠标不在画布上时退回「选中节点下方空白处」。
  // 与 Alt 拖拽复制不同：这里不复制上游连线，也不带上游媒体，
  // 选中节点之间的内部连线会一起复制
  let clipboard = null;
  // 鼠标最后停在画布上的屏幕坐标，粘贴时再换算成画布坐标（期间画布可能被平移缩放）
  let pastePointer = null;
  // Ctrl/Cmd + V 的 paste 事件是否已经处理过，避免和 keydown 的兜底逻辑重复粘贴
  let pasteHandled = false;
  // 兜底定时器：系统剪贴板为空时浏览器不会派发 paste 事件，等一会儿再粘内部节点
  let pasteFallback = 0;

  function setPastePointer(x, y) {
    pastePointer = { x, y };
  }

  function clearPastePointer() {
    pastePointer = null;
  }

  function copyNodes(list) {
    const selected = (list || []).filter(Boolean);
    if (!selected.length) return 0;

    clipboard = {
      nodes: selected.map((picked) => {
        const source = nodes.value.find((node) => node.id === picked.id) || picked;
        const { media, inputMedia, ...rest } = source.data || {};
        const data = JSON.parse(JSON.stringify(rest));
        data.media = (media || []).map((item) => {
          const clean = stripMediaItem(item);
          // 还在上传的素材保留原 id，上传落定后按 id 同步到副本
          if (item.pending || !item.ref) {
            clean.id = item.id;
            clean.url = item.url;
          } else {
            clean.id = newId();
          }
          return clean;
        });
        // 预处理节点：副本要带自己的暂存池和分镜，分镜的下游节点重新派发
        if (source.type === "preprocess") {
          const copyMedia = (list) =>
            (list || []).map((item) => {
              const clean = stripMediaItem(item);
              if (item.pending || !item.ref) {
                clean.id = item.id;
                clean.url = item.url;
              } else {
                clean.id = newId();
              }
              return clean;
            });
          data.pool = copyMedia(data.pool);
          data.shots = (data.shots || []).map((shot) => ({
            ...shot,
            id: newId(),
            nodeId: "",
            media: copyMedia(shot.media),
          }));
        } else {
          // 分镜派生出来的普通节点被复制后，不能再当成某个分镜的节点
          delete data.fromPreprocess;
          delete data.preprocessId;
          data.shotId = "";
        }
        return {
          from: source.id,
          type: source.type || "workflow",
          position: {
            x: Math.round(source.position?.x || 0),
            y: Math.round(source.position?.y || 0),
          },
          data,
        };
      }),
      edges: edges.value
        .filter(
          (edge) =>
            selected.some((node) => node.id === edge.source) &&
            selected.some((node) => node.id === edge.target)
        )
        .map((edge) => ({
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle || null,
          targetHandle: edge.targetHandle || null,
        })),
    };
    return clipboard.nodes.length;
  }

  function copySelection() {
    return copyNodes(flow.getSelectedNodes?.value || []);
  }

  // 复制节点时顺手把「可读文本 + 画布标记」写进系统剪贴板：
  // - text/plain 放节点的可读内容，贴到别的软件里是有意义的文字，而不是一串哨兵
  // - text/html 带上 data-infinite-canvas="nodes"，粘贴时靠它判断「最近一次复制发生在画布内」
  // 用隐藏的 contenteditable + execCommand，而不是 navigator.clipboard：
  // 后者只在 secure context 存在，用 http://192.168.x.x:8188 访问 ComfyUI 时是 undefined
  const NODE_CLIP_ATTR = "data-infinite-canvas";
  const NODE_CLIP_PATTERN = /data-infinite-canvas\s*=\s*["']?nodes/i;
  // 最后一次写进剪贴板的可读文本。Chrome 复制 contenteditable 时会重新生成 HTML、
  // 把 data-* 属性整个剥掉（实测），所以标记不能只靠属性，还要靠这段文本做指纹比对
  let lastCopiedText = "";

  // 只用于判断「剪贴板里是不是我们刚写进去的内容」，忽略空白差异
  function clipFingerprint(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  // 剪贴板里的可读文本：文本节点取正文，其它节点取标题（提示词要异步拉字段，复制时拿不到）。
  // 返回按行拆好的数组：写剪贴板时逐行成块，text/plain 里才能保住换行
  // （整段塞进一个 div 的话，换行在序列化后会被压成空格）
  function clipboardTextLines() {
    const lines = [];
    for (const entry of clipboard?.nodes || []) {
      const data = entry.data || {};
      const body = String(data.text || "").trim();
      const title = String(data.title || "").trim();
      const content = body || title;
      if (!content) continue;
      // 节点之间空一行，和节点内部的空行区分开
      if (lines.length) lines.push("");
      lines.push(...content.split(/\r?\n/).map((line) => line.trimEnd()));
    }
    // 极端情况下（节点既没正文也没标题）也要留点内容，否则剪贴板为空、paste 事件不会派发
    if (!lines.length) lines.push(`已复制 ${clipboard?.nodes?.length || 0} 个节点`);
    return lines;
  }

  function writeClipboardEnvelope() {
    try {
      const lines = clipboardTextLines();
      const host = document.createElement("div");
      host.setAttribute("contenteditable", "true");
      host.style.cssText =
        "position:fixed;top:-1000px;left:-1000px;width:1px;height:1px;overflow:hidden;opacity:0;";
      const payload = document.createElement("div");
      payload.setAttribute(NODE_CLIP_ATTR, "nodes");
      for (const line of lines) {
        const row = document.createElement("div");
        // 空行用 <br> 占位，否则空 div 会被序列化成一个没有高度的空块
        if (line) row.textContent = line;
        else row.appendChild(document.createElement("br"));
        payload.appendChild(row);
      }
      host.appendChild(payload);
      document.body.appendChild(host);

      const range = document.createRange();
      range.selectNodeContents(host);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand("copy");
      selection?.removeAllRanges();
      document.body.removeChild(host);

      // 剪贴板 text/plain 就是这些行用换行连起来，粘贴时拿它认自己写的内容
      lastCopiedText = lines.join("\n");
    } catch {
      // 写不进剪贴板就退回内存快照，粘贴时靠兜底逻辑
    }
  }

  function pasteClipboard(options = {}) {
    if (!clipboard || !clipboard.nodes.length) return 0;

    captureUndo(true);
    // 和下游节点同一套落位逻辑：整块选区往下找一块没被占用的空位，避免盖住已有节点
    const box = clipboard.nodes.reduce(
      (acc, entry) => {
        const w = Math.max(NODE_WIDTH, Number(entry.data?.w) || NODE_WIDTH);
        const h = Math.max(NODE_HEIGHT, Number(entry.data?.h) || NODE_HEIGHT);
        return {
          minX: Math.min(acc.minX, entry.position.x),
          minY: Math.min(acc.minY, entry.position.y),
          maxX: Math.max(acc.maxX, entry.position.x + w),
          maxY: Math.max(acc.maxY, entry.position.y + h),
        };
      },
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    );
    const boxW = box.maxX - box.minX;
    const boxH = box.maxY - box.minY;
    let offsetX = 0;
    let offsetY = 0;
    // 右键「复制节点」等场景直接给固定偏移，不走鼠标落点
    if (Number.isFinite(options.dx) || Number.isFinite(options.dy)) {
      offsetX = Number(options.dx) || 0;
      offsetY = Number(options.dy) || 0;
    } else if (pastePointer) {
      // 鼠标在画布上：整块选区的中心对准光标
      const point = flow.screenToFlowCoordinate(pastePointer);
      offsetX = point.x - (box.minX + boxW / 2);
      offsetY = point.y - (box.minY + boxH / 2);
    } else {
      // 鼠标不在画布上：沿用原来的落位，整块选区往下找一块没被占用的空位
      const top = placeClearBelow(box.minX, box.minY + boxH + NODE_GAP_Y, boxW, boxH);
      offsetY = top - box.minY;
    }
    const created = [];
    const idMap = new Map();

    for (const entry of clipboard.nodes) {
      const id = String(nextNodeSeq());
      idMap.set(entry.from, id);
      const data = JSON.parse(JSON.stringify(entry.data));
      created.push({
        id,
        type: entry.type || "workflow",
        selected: true,
        position: {
          x: Math.round(entry.position.x + offsetX),
          y: Math.round(entry.position.y + offsetY),
        },
        data: {
          ...baseData(`${id}`),
          ...data,
          media: (entry.data.media || []).map(hydrateMediaItem),
          inputMedia: [],
          ...(entry.type === "preprocess"
            ? {
                pool: (data.pool || []).map(hydrateMediaItem),
                shots: (data.shots || []).map((shot) => ({
                  ...shot,
                  media: (shot.media || []).map(hydrateMediaItem),
                })),
              }
            : {}),
        },
      });
    }

    // 清掉旧选中，再增量追加新节点（整体替换数组会让 Vue Flow 重建全部图节点，
    // 且内部对无父节点的匹配是 O(N²)，2000+ 节点时粘贴一次要几百毫秒）
    flow.removeSelectedNodes();
    flow.addNodes(created);

    // 一次粘贴多个节点按"框选"处理：只高亮，不逐个展开参数面板。
    // 之后单独点其中某个节点时，rememberNode 会把它移出集合、面板正常展开
    if (created.length > 1) {
      for (const node of created) boxSelectedIds.add(node.id);
    }

    // 内部连线按新 id 重建，并让上游媒体重新同步到下游
    for (const edge of clipboard.edges || []) {
      const source = idMap.get(edge.source);
      const target = idMap.get(edge.target);
      if (!source || !target) continue;
      addEdge(source, edge.sourceHandle, target, edge.targetHandle);
      inheritMedia(source, target);
    }

    nextTick(() => {
      const instances = [...idMap.values()]
        .map((id) => flow.getNodes.value.find((node) => node.id === id))
        .filter(Boolean);
      if (instances.length) flow.addSelectedNodes(instances);
    });

    return created.length;
  }

  // 右键「复制节点」：复用 Ctrl+C / Ctrl+V 的剪贴板路径，副本相对原位往右下错开
  function duplicateNodeCopy(id, dx = 40, dy = 40) {
    const node = nodes.value.find((item) => item.id === id);
    if (!node) return 0;
    if (!copyNodes([node])) return 0;
    return pasteClipboard({ dx, dy });
  }

  // 右键「删除节点」：运行中 / 排队中的任务先中断，再连同连线一起删掉
  function deleteNode(id) {
    const node = nodes.value.find((item) => item.id === id);
    if (!node) return;
    captureUndo(true);
    const status = runStates[id]?.status;
    if (status === "running" || status === "queued") abortPrompt(id);
    flow.removeNodes([id]);
  }

  // ------------------------------------------------------------ Shift + G 打包
  // 把框选的节点合并成一个只收集素材的节点：新节点落位在选区中心，
  // 素材按画布位置从上到下、从左到右排列，同名去重；原节点连同上下游连线一起删除
  function packSelection() {
    // 文本节点只传提示词、预处理节点是批量派发容器，打包时都跳过并保留它们
    const selected = (flow.getSelectedNodes?.value || []).filter(
      (node) => node && node.type !== "text" && node.type !== "preprocess"
    );
    if (selected.length < 2) return "";

    captureUndo(true);

    const ordered = [...selected].sort((a, b) => {
      const ay = Number(a.position?.y) || 0;
      const by = Number(b.position?.y) || 0;
      if (ay !== by) return ay - by;
      return (Number(a.position?.x) || 0) - (Number(b.position?.x) || 0);
    });

    const media = [];
    const seen = new Set();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of ordered) {
      const x = Number(node.position?.x) || 0;
      const y = Number(node.position?.y) || 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + (Number(node.data?.w) || NODE_WIDTH));
      maxY = Math.max(maxY, y + (Number(node.data?.h) || NODE_HEIGHT));
      for (const item of node.data?.media || []) {
        const key = item.name || item.ref?.filename || item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        // 上传中的素材保留原 id，落定后还能按 id 同步到新节点
        media.push({ ...item, id: item.pending || !item.ref ? item.id : newId() });
      }
    }

    const id = String(nextNodeSeq());
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: {
          x: Math.round((minX + maxX) / 2 - NODE_WIDTH / 2),
          y: Math.round((minY + maxY) / 2 - NODE_HEIGHT / 2),
        },
        // 打包节点不继承工作流与参数，只作为素材收集箱
        data: { ...baseData("素材包"), title: "素材包", autoTitle: false, workflow: "", media, index: 0 },
      },
    ]);

    const ids = new Set(ordered.map((node) => node.id));
    const edgeIds = edges.value
      .filter((edge) => ids.has(edge.source) || ids.has(edge.target))
      .map((edge) => edge.id);
    if (edgeIds.length) flow.removeEdges(edgeIds);
    flow.removeNodes([...ids]);
    for (const removed of ids) boxSelectedIds.delete(removed);

    // 打包后不保留任何选中状态：新节点若被选中会带着框选高亮并自动展开参数面板
    flow.removeSelectedNodes();

    return id;
  }

  // 输入框里按 Shift+G 是正常输入字母，不拦截
  function isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    return !!target.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable='']"
    );
  }

  // 面板 / 参数面板 / 弹窗这类「不是画布」的界面区域
  const UI_SURFACE_SELECTOR =
    ".agent-panel, .node-panel, .float-window, .library-dock, .canvas-tabbar, .canvas-menu, [role='dialog']";

  function isUiSurface(target) {
    if (!(target instanceof Element)) return false;
    return !!target.closest(UI_SURFACE_SELECTOR);
  }

  // 画布之外还有一段活着的文本选区。
  // 在 agent 面板里用鼠标拖选文字时，浏览器不会把焦点交给那个 div，document.activeElement
  // 仍是 body，keydown 的 target 也就是 body —— isTypingTarget 认不出来，
  // 只能靠选区锚点落没落在画布外来判断。
  // 这和「节点选中」是两回事：框选节点时 getSelection() 是折叠的，不会误判。
  function hasForeignSelection() {
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
    const anchor = selection.anchorNode;
    const el = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
    if (!el) return false;
    return !el.closest(".vue-flow");
  }

  function onCopyPasteKey(event) {
    if (event.defaultPrevented || event.isComposing) return;
    // 面板里选中的文字要能正常复制 / 撤销，不能拿来复制节点：
    // 这里一旦放过去，writeClipboardEnvelope 会清掉用户的选区再把节点文本写进剪贴板。
    // 焦点在弹窗 / 面板里（比如确认对话框的按钮上）时也不该动到画布
    if (isTypingTarget(event.target) || hasForeignSelection() || isUiSurface(event.target)) return;

    const action = matchShortcut(event, "canvas");
    if (action === "canvas.undo") {
      if (undo()) event.preventDefault();
      return;
    }
    if (action === "canvas.copy") {
      if (copySelection()) {
        writeClipboardEnvelope();
        event.preventDefault();
      }
      return;
    }
    if (action !== "canvas.paste") return;

    // Ctrl/Cmd + V 交给 paste 事件处理：需要先看系统剪贴板里有没有图片。
    // 这里不能 preventDefault，否则原生 paste 事件不会触发；
    // paste 事件是浏览器异步派发的，等它先处理，没来（剪贴板为空）才兜底粘贴节点
    pasteHandled = false;
    clearTimeout(pasteFallback);
    pasteFallback = setTimeout(() => {
      pasteFallback = 0;
      if (!pasteHandled) pasteClipboard();
    }, 500);
  }

  window.addEventListener("keydown", onCopyPasteKey);

  // 系统剪贴板里的图片（截图、从其它软件复制的图）：Ctrl/Cmd + V 直接在鼠标位置建节点。
  // 文字内容建文本节点；都没有时粘贴画布里复制的节点
  function clipboardImageFiles(data) {
    const files = [];
    for (const item of Array.from(data?.items || [])) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile?.();
      if (file && String(file.type || "").startsWith("image/")) files.push(file);
    }
    return files;
  }

  async function onSystemPaste(event) {
    if (isTypingTarget(event.target) || hasForeignSelection()) return;
    const data = event.clipboardData;
    if (!data) return;
    // paste 事件到了：取消 keydown 的兜底粘贴，保证一次 Ctrl+V 只粘一次
    pasteHandled = true;
    clearTimeout(pasteFallback);
    pasteFallback = 0;

    const html = String(data.getData?.("text/html") || "");
    const plain = String(data.getData?.("text/plain") || "");
    // 最近一次复制发生在画布内？两种信号任选其一：
    // 1) html 信封里的标记（Firefox / Safari 会保留 data-*，Chrome 会剥掉）
    // 2) text/plain 与最后一次写进去的可读文本一致（Chrome 上的主信号）
    const fromCanvasCopy =
      NODE_CLIP_PATTERN.test(html) ||
      (!!lastCopiedText && clipFingerprint(plain) === clipFingerprint(lastCopiedText));
    // 鼠标不在画布上时贴到视口中心
    const point = pastePointer || {
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    };

    if (fromCanvasCopy) {
      // 内存快照还在就粘节点；快照没了（刷新过页面、换了标签页）降级成下面的文本分支
      if (pasteClipboard()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    const images = clipboardImageFiles(data);
    if (images.length && !fromCanvasCopy) {
      event.preventDefault();
      event.stopPropagation();
      await importMedia(point.x, point.y, images);
      return;
    }

    // 系统剪贴板里是文字：在鼠标位置建一个文本节点，把文字带进去
    if (plain.trim()) {
      event.preventDefault();
      event.stopPropagation();
      spawnPromptNodeAt(plain.trim(), point.x, point.y);
      return;
    }

    if (pasteClipboard()) event.preventDefault();
  }

  window.addEventListener("paste", onSystemPaste, true);

  // 打包选中节点（默认 Shift + G）：把框选的节点打包成一个素材节点
  function onPackKey(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (isTypingTarget(event.target) || hasForeignSelection() || isUiSurface(event.target)) return;
    if (matchShortcut(event, "canvas") !== "canvas.pack") return;
    if (packSelection()) event.preventDefault();
  }
  window.addEventListener("keydown", onPackKey);

  // Vue Flow 自带的 Backspace / Delete 删除节点不走这里，先抢在它之前存一份快照，
  // 这样键盘删除也能撤销。
  // 必须挂在 document 的 capture 阶段：Vue Flow 的删除键监听在 document 冒泡阶段，
  // 而且它会 e.preventDefault()（目标不是 BUTTON / A 时），挂到 window 冒泡上会被
  // defaultPrevented 直接挡掉 —— 快照永远存不下来，删除也就撤不回去。
  // 顺带把「面板 / 弹窗里按删除键」一起截住：Vue Flow 的守卫只看 event.target
  // （isInputDOMNode），在面板里选中文字按 Backspace 会把选中的画布节点删掉。
  function onDeleteKey(event) {
    if (event.defaultPrevented || event.isComposing) return;
    // 输入框里的删除键照常（否则面板输入框里删不了字），也不用管画布
    if (isTypingTarget(event.target)) return;
    if (matchShortcut(event, "canvas") !== "canvas.delete") return;
    // 自己管按键的编辑器（边界框画布、时间轴）：它们就长在节点面板里，
    // 这里要是先 stopPropagation，事件根本到不了它们的处理函数 —— Delete 就删不掉画框了
    if (event.target instanceof Element && event.target.closest("[data-own-keys]")) return;
    // 焦点在面板 / 参数面板 / 弹窗里，或画布外还有文本选区：这次按键不该动画布
    if (hasForeignSelection() || isUiSurface(event.target)) {
      event.stopPropagation();
      return;
    }
    const selected = flow.getSelectedNodes?.value || [];
    if (!selected.length) return;
    captureUndo(true);
  }
  document.addEventListener("keydown", onDeleteKey, true);

  // 按住 Shift 拖动节点：节点本体不动，跟手的是一个"素材影子"；
  // 影子落到时间轴 / 预处理节点上时高亮对方，松手把素材加进去。
  // 普通拖动照旧移动节点位置，不会误加素材

  return {
    duplicateNode, duplicateNodeCopy, deleteNode, setPastePointer, clearPastePointer,
    copySelection, pasteClipboard, packSelection, isTypingTarget, isUiSurface,
    onCopyPasteKey, onDeleteKey, onPackKey, onSystemPaste,
  };
}
