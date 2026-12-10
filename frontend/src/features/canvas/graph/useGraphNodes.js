// 节点创建与素材上传：命名、各种节点（提示词 / 时间线 / 预处理 / 产物）的落地，
// 文件上传的占位、进度、重试与等待。
import { computed, nextTick, reactive, ref } from "vue";
import { NODE_WIDTH, NODE_HEIGHT, PROMPT_WIDTH, PROMPT_HEIGHT, PREPROCESS_WIDTH, PREPROCESS_HEIGHT } from "./constants.js";
import { mediaUrl, guessKind, newId, mediaThumbUrl } from "./mediaUtils.js";
import { createTimeline } from "../utils/timeline.js";
import { defaultWorkflow } from "./workflowCache.js";

export function useGraphNodes({
  flow,
  nodes,
  baseData,
  pendingFiles,
  uploadInFlight,
  uploadWaiters,
  nextNodeSeq,
  captureUndo,
  fetchWorkflowFields,
}) {
  // ------------------------------------------------------------ 节点名称
  // 名称只是给人看的标签，允许重名；只有自动编号需要避开已有名字
  function titleTaken(name) {
    return nodes.value.some((node) => node.data?.title === name);
  }

  // 默认名按类型递增：节点1 / 预处理1 / 文本1…
  function nextTitle(prefix) {
    let i = 1;
    while (titleTaken(`${prefix}${i}`)) i += 1;
    return `${prefix}${i}`;
  }

  // 手动改名后不再被产物文件名覆盖
  function renameNode(nodeId, name) {
    // 必须走 Vue Flow 的 store：addNode() 用的是 flow.addNodes()，而 v-model 绑定的
    // nodes 要等到下一个 tick 才同步过来。如果这里查 nodes.value，刚建好的节点会查不到，
    // 改名静默失败（AI 助手「建节点 → 立刻按标题操作」就是这么断的）
    const node = flow.findNode(nodeId) || nodes.value.find((item) => item.id === nodeId);
    if (!node) return "";
    const clean = String(name || "").trim();
    if (!clean) return node.data.title || "";
    node.data.title = clean;
    node.data.autoTitle = false;
    return clean;
  }

  // 按 id 找节点：走 store，刚 addNode 的节点立刻能拿到
  function findNode(nodeId) {
    return flow.findNode(nodeId) || null;
  }

  // 按标题找节点：同样走 store，理由同上。
  // 标题为空 / 找不到都返回 null，调用方自己决定怎么报错
  function findNodeByTitle(title) {
    const clean = String(title || "").trim();
    if (!clean) return null;
    return flow.getNodes.value.find((node) => (node.data?.title || "") === clean) || null;
  }

  // 预处理节点：分镜各自保存素材、提示词、工作流与参数；
  // nodeId 指向该分镜派生出的下游节点，第二次运行复用同一个节点
  function createShot() {
    return {
      id: newId(),
      media: [],
      prompt: "",
      workflow: defaultWorkflow(),
      params: {},
      randomFields: {},
      // 等待开关：打开时等上一个分镜跑完再提交（第 1 个分镜没有这个开关）
      wait: false,
      // 已完成的任务自动上锁，下次运行默认跳过；改动提示词 / 参数 / 素材会自动解锁
      locked: false,
      // 参数面板是否收起：只影响显示，随画布保存，刷新后保持
      collapsed: false,
      nodeId: "",
    };
  }

  function preprocessData() {
    return {
      label: "预处理",
      // 总素材区是暂存池：上游 / 拖入的素材先落在这里，再手动拖进分镜
      pool: [],
      inputMedia: [],
      shots: [createShot()],
      w: PREPROCESS_WIDTH,
      h: PREPROCESS_HEIGHT,
    };
  }

  function addNode(position) {
    captureUndo();
    const id = String(nextNodeSeq());
    // 增量添加：整体替换 nodes 数组会让 Vue Flow 对全部节点重建图节点，
    // 且内部对无父节点的情况是 O(N²)，2000+ 节点时新建一个节点就要几百毫秒
    for (const node of flow.getNodes.value) {
      if (node.selected) node.selected = false;
    }
    flow.addNodes([
      {
        id,
        type: "workflow",
        selected: true,
        position: {
          x: Math.round(position.x - NODE_WIDTH / 2),
          y: Math.round(position.y - 36),
        },
        data: { ...baseData(`${id}`), title: nextTitle("节点") },
      },
    ]);
    // 新建后立即选中并展开参数面板，不用再点一下
    nextTick(() => {
      const created = flow.getNodes.value.find((node) => node.id === id);
      if (created) flow.addSelectedNodes([created]);
    });
    return id;
  }

  // 右键菜单「提示词节点」：在鼠标位置创建一个纯文本节点，只有右侧输出端口
  function spawnPromptNode(position) {
    captureUndo(true);
    const id = String(nextNodeSeq());
    const label = "文本节点";
    for (const node of flow.getNodes.value) {
      if (node.selected) node.selected = false;
    }
    flow.addNodes([
      {
        id,
        type: "text",
        selected: true,
        position: {
          x: Math.round(position.x - PROMPT_WIDTH / 2),
          y: Math.round(position.y - PROMPT_HEIGHT / 2),
        },
        data: {
          ...baseData(label),
          title: nextTitle("文本"),
          // 文本节点不参与出图，工作流留空
          workflow: "",
          text: "",
          w: PROMPT_WIDTH,
          h: PROMPT_HEIGHT,
        },
      },
    ]);
    nextTick(() => {
      const created = flow.getNodes.value.find((node) => node.id === id);
      if (created) flow.addSelectedNodes([created]);
    });
    return id;
  }

  // 从提示词面板拖到画布空白处：在落点新建文本节点并写入内容
  // name 有值时用提示词标题当节点名，否则沿用「文本n」
  function spawnPromptNodeAt(text, clientX, clientY, name = "") {
    const point = flow.screenToFlowCoordinate({ x: clientX, y: clientY });
    const id = spawnPromptNode(point);
    const node = flow.findNode(id);
    if (node) {
      node.data.text = text || "";
      if (name) {
        node.data.title = name;
        node.data.autoTitle = false;
      }
    }
    return id;
  }

  // 把一条提示词写进节点：文本节点直接替换正文，普通节点写进工作流的提示词字段
  // 字段定义不在节点数据里（由每个节点自己按工作流拉取），这里走同一份缓存
  // 参数统一从这里写：v-model 绑定的 nodes 与 Vue Flow store 里的节点
  // 有可能是两个对象，只写 store 的话，快照上报（读 nodes）会看不到刚设置的参数，
  // 助手就会得出「参数是空的、提示词没存上」的错误结论
  function writeParams(nodeId, params) {
    const node = flow.findNode(nodeId);
    if (node) node.data.params = params;
    const model = nodes.value.find((item) => item.id === nodeId);
    if (model && model !== node) model.data.params = params;
    return true;
  }

  async function setNodePrompt(nodeId, text) {
    const node = flow.findNode(nodeId);
    if (!node || !text) return false;
    if (node.type === "text") {
      node.data.text = text;
      return true;
    }
    if (node.type !== "workflow") return false;
    const fields = await fetchWorkflowFields(node.data.workflow);
    const field = fields.find((item) => item.type === "textarea" || item.type === "text");
    if (!field) return false;
    const params = { ...(node.data.params || {}) };
    params[field.nodeId] = { ...(params[field.nodeId] || {}), [field.key]: text };
    writeParams(nodeId, params);
    return true;
  }

  // 右键菜单「时间线节点」：在鼠标位置创建多轨时间线节点
  function spawnTimelineNode(position) {
    captureUndo(true);
    const id = String(nextNodeSeq());
    for (const node of flow.getNodes.value) {
      if (node.selected) node.selected = false;
    }
    flow.addNodes([
      {
        id,
        type: "timeline",
        selected: true,
        position: {
          x: Math.round(position.x - TIMELINE_WIDTH / 2),
          y: Math.round(position.y - 40),
        },
        data: { ...timelineData(), title: nextTitle("时间线") },
      },
    ]);
    nextTick(() => {
      const created = flow.getNodes.value.find((node) => node.id === id);
      if (created) flow.addSelectedNodes([created]);
    });
    return id;
  }

  // 右键菜单「预处理」：在鼠标位置创建预处理节点
  function spawnPreprocessNode(position) {
    captureUndo(true);
    const id = String(nextNodeSeq());
    for (const node of flow.getNodes.value) {
      if (node.selected) node.selected = false;
    }
    flow.addNodes([
      {
        id,
        type: "preprocess",
        selected: true,
        position: {
          x: Math.round(position.x - PREPROCESS_WIDTH / 2),
          y: Math.round(position.y - 40),
        },
        data: { ...preprocessData(), title: nextTitle("预处理") },
      },
    ]);
    nextTick(() => {
      const created = flow.getNodes.value.find((node) => node.id === id);
      if (created) flow.addSelectedNodes([created]);
    });
    return id;
  }

  // 时间线节点：素材池 + 多轨编辑，导出的成片派生到下游
  const TIMELINE_WIDTH = 1280;
  const TIMELINE_HEIGHT = 400;

  function timelineData() {
    return {
      label: "时间线",
      inputMedia: [],
      w: TIMELINE_WIDTH,
      h: TIMELINE_HEIGHT,
      timeline: createTimeline(),
    };
  }

  // 单个文件 -> 上传到 ComfyUI input 目录。用 XHR 是为了能感知上传是否还有进展；
  // 网络差的时候 30 秒没有任何进展就主动中断，交给调用方显示"失败 / 重试"
  function postMedia(file, kind) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.onload = () => {
        const name = file.name || (kind === "video" ? "视频" : "图片");
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/infinite_canvas/api/media");
        xhr.setRequestHeader("Content-Type", "application/json");

        let lastTick = Date.now();
        // 上传停滞检测：进度事件会刷新 lastTick
        const watchdog = setInterval(() => {
          if (Date.now() - lastTick > 30000) xhr.abort();
        }, 5000);
        const settle = (fn) => {
          clearInterval(watchdog);
          fn();
        };

        xhr.upload.onprogress = () => {
          lastTick = Date.now();
        };
        xhr.onerror = () => settle(() => reject(new Error("网络中断")));
        xhr.onabort = () => settle(() => reject(new Error("上传超时")));
        xhr.ontimeout = () => settle(() => reject(new Error("上传超时")));
        xhr.onload = () =>
          settle(() => {
            let ref = null;
            try {
              ref = JSON.parse(xhr.responseText);
            } catch {
              ref = null;
            }
            if (xhr.status < 200 || xhr.status >= 300 || !ref || !ref.filename) {
              reject(new Error("上传失败"));
              return;
            }
            resolve(ref);
          });

        xhr.send(JSON.stringify({ name, data: reader.result }));
      };
      reader.readAsDataURL(file);
    });
  }

  // 单个文件 -> 媒体项：先上传到 ComfyUI input 目录，再拿 /view 引用
  async function uploadFile(file, kind) {
    const name = file.name || (kind === "video" ? "视频" : "图片");
    try {
      const ref = await postMedia(file, kind);
      const itemId = newId();
      return {
        id: itemId,
        name,
        kind,
        ref: { filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "input" },
        url: mediaUrl(ref, itemId),
        thumbUrl: mediaThumbUrl(ref, 640, itemId),
      };
    } catch {
      // 接口不可用时退回本地预览（刷新后失效，但界面仍可用）
      return { id: newId(), name, kind, url: URL.createObjectURL(file), blob: file };
    }
  }

  // 拖入文件时先建"本地占位"媒体项：立刻用本地预览显示出来，
  // 再后台补传，卡片上显示进度；失败就停在"失败 / 点击重试"
  function makePlaceholder(file, kind) {
    const id = newId();
    // File 不放媒体项里：媒体项是 Vue 响应式对象，取 File 出来会被代理包一层，
    // FileReader/XHR 读代理会报 Illegal invocation；原始文件按 id 存在普通 Map 里
    pendingFiles.set(id, file);
    return {
      id,
      name: file.name || (kind === "video" ? "视频" : "图片"),
      kind,
      url: URL.createObjectURL(file),
      thumbUrl: "",
      pending: true,
      error: "",
    };
  }

  function filesToPlaceholders(files) {
    const items = [];
    for (const file of files) {
      let kind = "";
      if (file.type.startsWith("image/")) kind = "image";
      else if (file.type.startsWith("video/")) kind = "video";
      else if (file.type.startsWith("audio/")) kind = "audio";
      if (kind) items.push(makePlaceholder(file, kind));
    }
    return items;
  }

  // 同一个素材可能被拖到多个节点（各节点持有的是副本），上传落定时要按 id 同步过去，
  // 否则下游节点的副本会一直停在"上传中"（失败时也一样收不到错误）
  function syncItemCopies(item) {
    for (const node of nodes.value) {
      const all = [
        ...(node.data.media || []),
        ...(node.data.inputMedia || []),
        // 预处理节点：暂存池和分镜素材里可能各有一份同 id 的副本
        ...(node.data.pool || []),
        ...((node.data.shots || []).flatMap((shot) => shot.media || [])),
      ];
      for (const media of all) {
        if (media === item || !media || media.id !== item.id) continue;
        // 副本用的本地预览地址已经用不上了，换掉后回收
        if (media.url && media.url.startsWith("blob:") && media.url !== item.url) {
          const stale = media.url;
          setTimeout(() => URL.revokeObjectURL(stale), 1000);
        }
        media.ref = item.ref;
        media.url = item.url;
        media.thumbUrl = item.thumbUrl;
        media.pending = false;
        media.error = item.error || "";
      }
    }
  }

  async function doUpload(item, file) {
    try {
      const ref = await postMedia(file, item.kind);
      pendingFiles.delete(item.id);
      const localUrl = item.url;
      item.ref = { filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "input" };
      item.url = mediaUrl(item.ref, item.id);
      item.thumbUrl = mediaThumbUrl(item.ref, 640, item.id);
      item.pending = false;
      item.error = "";
      syncItemCopies(item);
      // 服务端地址已经换上了，延迟释放本地预览（避免正在播放的视频被立刻打断）
      if (localUrl && localUrl.startsWith("blob:")) {
        setTimeout(() => URL.revokeObjectURL(localUrl), 1000);
      }
    } catch (err) {
      item.pending = false;
      item.error = (err && err.message) || "上传失败";
      syncItemCopies(item);
      throw err;
    }
  }

  // 上传落定后，唤醒所有不再被它挡住的等待者
  function flushUploadWaiters() {
    if (!uploadWaiters.length) return;
    const rest = [];
    for (const waiter of uploadWaiters) {
      if (waiter.ids.some((id) => uploadInFlight.has(id))) rest.push(waiter);
      else waiter.resolve();
    }
    uploadWaiters = rest;
  }

  function runUpload(item) {
    const file = pendingFiles.get(item.id);
    if (!file || uploadInFlight.has(item.id)) return Promise.resolve();
    uploadInFlight.add(item.id);
    const task = doUpload(item, file).finally(() => {
      uploadInFlight.delete(item.id);
      flushUploadWaiters();
    });
    return task;
  }

  // 运行前等在途上传落定：传 ids 就只等这些素材（含从别的节点复制过来的同 id 副本），
  // 不传则等全部。这样点运行不用手动等上传，也不会被画布上无关的上传拖住
  function waitForUploads(ids) {
    const watching = ids && ids.length ? ids.filter((id) => uploadInFlight.has(id)) : [...uploadInFlight];
    if (!watching.length) return Promise.resolve();
    return new Promise((resolve) => uploadWaiters.push({ ids: watching, resolve }));
  }

  // 失败后点一下卡片重试（原始文件还留在 pendingFiles 里）
  function retryUpload(item) {
    if (!item || !pendingFiles.has(item.id) || item.pending) return;
    if (uploadInFlight.has(item.id)) return;
    item.pending = true;
    item.error = "";
    runUpload(item).catch(() => {});
  }

  // 执行结果（后端返回的 /view 引用）-> 媒体项，不需要再下载
  function itemsFromRefs(refs) {
    return (refs || [])
      .filter((ref) => ref && ref.filename)
      .map((ref) => {
        const itemId = newId();
        return {
          id: itemId,
          name: ref.name || ref.filename,
          kind: ref.kind || guessKind(ref.filename),
          ref: { filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "output" },
          url: mediaUrl(ref, itemId),
          thumbUrl: mediaThumbUrl(ref, 640, itemId),
        };
      });
  }

  return {
    addNode, createShot, filesToPlaceholders, findNode, findNodeByTitle, itemsFromRefs,
    nextTitle, renameNode, retryUpload, runUpload, setNodePrompt, spawnPreprocessNode,
    spawnPromptNode, spawnPromptNodeAt, spawnTimelineNode, uploadFile, waitForUploads, writeParams,
  };
}
