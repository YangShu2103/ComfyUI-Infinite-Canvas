import { computed, nextTick, onScopeDispose, reactive, ref, toRaw, watch } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { matchShortcut, gestureHeld, gestureKeyCode, flowKeyCodes } from "../../shared/keyboard/keymap.js";
import { createTimeline } from "../../shared/utils/timeline.js";
import { cachedWorkflowFields, loadWorkflowFields } from "../workflow/useWorkflowFields.js";

// 默认节点按 16:9 出图：宽度 454、高度 226，使素材卡片区域（内容区 × 84%）正好 16:9，
// 这样跑出 16:9 的图时节点尺寸不会再跳动
const NODE_WIDTH = 454;
const NODE_HEIGHT = 226;
// 纵向排布间距：给节点悬停操作条留出空间，上下游节点、粘贴副本都用这个间距
const NODE_GAP_Y = 72;
// 内容区相对节点外框的内缩：左右/上下各 10px 内边距 + 1px 边框
const NODE_PADDING = 22;
const MAX_NODE_H = 900;
// 自适应尺寸的容忍比例：分辨率按 8/16/32 对齐会让比例有 1% 左右的偏差，
// 差在 2% 以内视为同一比例，不调整节点尺寸；16:10、4:3 这类真实差异仍会生效
const FIT_TOLERANCE_RATIO = 0.02;
const FIT_TOLERANCE_MIN = 3;
// 节点里当前素材卡片只占内容区宽度的 84%（两侧留出堆叠卡片的错位空间），
// 自适应尺寸要按卡片实际显示区域算，否则图片会被居中裁切
const CARD_WIDTH_RATIO = 0.84;
const DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 0.7 };
// 预处理节点默认尺寸：总素材区 + 约 2.2 个任务可见
const PREPROCESS_WIDTH = 620;
const PREPROCESS_HEIGHT = 880;
// 文本节点默认尺寸：标题 + 一块够写长提示词的输入框
const PROMPT_WIDTH = 460;
const PROMPT_HEIGHT = 280;

// ComfyUI 的 /view 地址：素材存在 input 目录，产物存在 output 目录，前端只存引用
// version 是缓存标识：同名文件被重新生成时 filename 不变，靠它绕开浏览器缓存的旧视频 / 旧图
function mediaUrl(ref, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "input",
  });
  if (version) params.set("v", String(version));
  return `/view?${params.toString()}`;
}

function guessKind(filename) {
  if (/\.(png|jpe?g|webp|gif|bmp|tiff)$/i.test(filename || "")) return "image";
  if (/\.(mp4|webm|mov|mkv|avi)$/i.test(filename || "")) return "video";
  if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(filename || "")) return "audio";
  return "image";
}

function newId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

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

// 工作流列表顺序由「工作流配置」维护，新节点默认用列表里的第一个
let workflowNames = [];
let workflowsLoaded = false;

async function loadWorkflowNames(force = false) {
  if (workflowsLoaded && !force) return workflowNames;
  try {
    const response = await fetch("/infinite_canvas/api/workflows");
    const data = await response.json();
    workflowNames = (data.workflows || []).map((item) => item.name);
  } catch {
    workflowNames = [];
  }
  workflowsLoaded = true;
  return workflowNames;
}

function defaultWorkflow() {
  return workflowNames[0] || "";
}

// agent 建节点前调用：确保工作流列表已加载，返回可用工作流名
async function ensureWorkflows() {
  await loadWorkflowNames(true);
  return workflowNames[0] || "";
}

// 配置页调整顺序后，下一次建节点直接用新顺序
if (typeof window !== "undefined") {
  window.addEventListener("infinite-canvas:workflows-changed", () => {
    loadWorkflowNames(true);
  });
}
loadWorkflowNames();

// 缩略图地址：后端按 ref 生成并缓存 WebP，只用于节点/面板展示；执行、下载、预览仍用原图
// size 是缩略图最长边档位（320 / 640 / 960），节点卡片会放大，所以默认用 640
// version 是缓存标识：同名文件被重新生成时 filename 不变，靠它让浏览器换掉旧缩略图
function mediaThumbUrl(ref, size = 640, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "input",
    size: String(size),
    // 缩略图接口升级（保留 alpha）后用它刷掉浏览器里 immutable 缓存的旧图
    tv: "2",
  });
  if (version) params.set("v", String(version));
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

// 序列化时去掉运行时字段（url / thumbUrl 由 ref 推导，file 是上传中的本地文件，
// pending / error 只代表这一次上传的状态）
function stripMediaItem(item) {
  const { url, thumbUrl, blob, file, pending, error, ...rest } = item;
  return rest;
}

// 反序列化时根据 ref 还原 /view 地址与原图缩略图地址（JSON 里只存引用，不存完整 URL）
function hydrateMediaItem(item) {
  if (!item) return item;
  if (!item.ref || !item.ref.filename) return item;
  return { ...item, url: mediaUrl(item.ref, item.id), thumbUrl: mediaThumbUrl(item.ref, 640, item.id) };
}

// 素材指纹：除了 id 还带上文件名。
// 裁剪/扩图回写时是就地替换，id 保持不变但内容已经变了
function mediaKeyOf(node) {
  return (node.data?.media || [])
    .map((item) => `${item.id}/${item.ref?.filename || ""}`)
    .join(",");
}

export function useGraph() {
  const flow = useVueFlow("canvas");

  const nodes = ref([]);
  const edges = ref([]);
  // 画布的平移/缩放，与节点坐标一起保存，刷新后回到上次看到的位置
  const viewport = ref({ ...DEFAULT_VIEWPORT });
  // 坐标变更版本号：只在拖动结束/撤销重做时自增，供自动保存判断是否需要落盘
  const layoutRevision = ref(0);
  // Shift 拖拽框选出来的节点只高亮，不展开参数面板（否则一次框选会刷出一排面板）
  const boxSelectedIds = reactive(new Set());

  let nodeSeq = 0;
  let edgeSeq = 0;
  // 上传中的原始文件（不进 Vue 响应式数据，避免 File 被代理后 FileReader 报错）
  const pendingFiles = new Map();
  // 正在进行的上传 id 集合 + 空闲时的回调，运行工作流前用它等待素材就绪
  const uploadInFlight = new Set();
  let uploadWaiters = [];
  let connectStart = null;
  // 拉线预览的吸附点：整块节点都是连接热区，预览线要吸到节点的默认端口
  // （从输出口拉线吸目标的左侧入口，从输入口拉线吸目标的右侧出口）
  const connectSnap = ref(null);
  // 加载画布时整体替换 nodes/edges，需要让同步/回收的监听跳过这一轮
  let loading = false;
  // Vue Flow 允许落在端口附近就吸附连接，此时 mouseup 的 target 可能是画布，
  // 用 connect 事件先行标记，避免把有效连接误判成"在空白处松手"
  let justConnected = false;

  function baseData(label) {
    return {
      label,
      // 节点名称：左上角展示、可单击改名；autoTitle 为 true 时允许被产物文件名覆盖
      title: "",
      autoTitle: true,
      // 没指定工作流的新节点默认用列表第一条
      workflow: defaultWorkflow(),
      // 工作流暴露字段的值：{ 节点id: { 输入名: 值 } }
      params: {},
      // 哪些随机数字段处于"每次运行刷新"模式：{ 字段id: true }
      randomFields: {},
      // 多 LoRA 加载器是否展开：{ 字段id: true }，只影响显示，随画布保存
      loraOpen: {},
      inputMedia: [],
    };
  }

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
    nodeSeq += 1;
    const id = String(nodeSeq);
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
        data: { ...baseData(`${nodeSeq}`), title: nextTitle("节点") },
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
    nodeSeq += 1;
    const id = String(nodeSeq);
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
    nodeSeq += 1;
    const id = String(nodeSeq);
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
    nodeSeq += 1;
    const id = String(nodeSeq);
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

  // ------------------------------------------------------------ 节点自适应尺寸
  // 让「素材实际显示区域」（84% 宽度 × 内容区高度）严格等于素材宽高比：
  // 以节点当前宽度为基准算高度，高度落在 [225, 900] 之间；
  // 宽幅素材算出来低于最小高度时，反过来补足宽度，保证不裁切也不留黑边
  function measureImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  // 视频拿不到封面时，直接读视频元数据取比例
  function measureVideo(url) {
    return new Promise((resolve) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.onloadedmetadata = () =>
        resolve(video.videoWidth && video.videoHeight ? { w: video.videoWidth, h: video.videoHeight } : null);
      video.onerror = () => resolve(null);
      video.src = url;
    });
  }

  // 按比例把节点调整到素材宽高比；已经是这个比例就不动（容忍 2%）
  function applyNodeRatio(nodeId, w, h) {
    if (!w || !h) return false;
    // 素材加载期间节点可能已被删除；时间线 / 预处理 / 文本节点有自己的布局，不能被素材比例改尺寸
    const node = flow.findNode(nodeId);
    if (!node || node.type !== "workflow") return false;

    const ratio = h / w;
    let width = Math.max(NODE_WIDTH, Number(node.data.w) || NODE_WIDTH);
    // 卡片宽度只有内容区的 84%，按这个宽度算高度才能保证卡片区域正好是素材比例
    let height = Math.round(NODE_PADDING + (width - NODE_PADDING) * CARD_WIDTH_RATIO * ratio);

    if (height > MAX_NODE_H) {
      // 超长竖图 / 竖屏视频：高度封顶，宽度保持不缩
      height = MAX_NODE_H;
    } else if (height < NODE_HEIGHT) {
      // 宽幅素材：保持最小高度，反过来补足宽度
      height = NODE_HEIGHT;
      width = Math.round((height - NODE_PADDING) / (CARD_WIDTH_RATIO * ratio) + NODE_PADDING);
    }

    const nextWidth = Math.max(NODE_WIDTH, width);
    const curWidth = Number(node.data.w) || NODE_WIDTH;
    const curHeight = Number(node.data.h) || NODE_HEIGHT;
    const widthTolerance = Math.max(FIT_TOLERANCE_MIN, curWidth * FIT_TOLERANCE_RATIO);
    const heightTolerance = Math.max(FIT_TOLERANCE_MIN, curHeight * FIT_TOLERANCE_RATIO);
    if (Math.abs(nextWidth - curWidth) <= widthTolerance && Math.abs(height - curHeight) <= heightTolerance) {
      return false;
    }

    node.data.w = nextWidth;
    node.data.h = height;
    return true;
  }

  // 新建 / 首次拿到素材时按第一张（图片或视频）的比例撑开节点
  async function fitNodeToFirstMedia(nodeId, items) {
    const first = (items || []).find(
      (item) => item && (item.kind === "image" || item.kind === "video") && (item.thumbUrl || item.url)
    );
    if (!first) return false;
    // 缩略图（webp 封面）保留原比例，视频也优先用它量
    let size = await measureImage(first.thumbUrl || first.url);
    if (!size) {
      // 封面还没生成 / 生成失败：图片退回原图，视频读元数据
      size = first.kind === "video" ? await measureVideo(first.url || "") : await measureImage(first.url || "");
    }
    if (!size) return false;
    return applyNodeRatio(nodeId, size.w, size.h);
  }


  // 一次拖入的多个文件放进同一个节点，节点内用堆叠卡片切换
  // 先把本地占位塞进节点（立刻可见），上传在后台跑，卡片上显示进度
  function addMediaNode(position, files) {
    const media = filesToPlaceholders(files);
    if (!media.length) return null;

    captureUndo();
    nodeSeq += 1;
    const id = String(nodeSeq);
    nodes.value = [
      ...nodes.value,
      {
        id,
        type: "workflow",
        position: {
          x: Math.round(position.x - NODE_WIDTH / 2),
          y: Math.round(position.y - NODE_HEIGHT / 2),
        },
        data: {
          ...baseData(`${nodeSeq}`),
          title: media[0]?.name || "节点",
          autoTitle: false,
          media,
          index: 0,
        },
      },
    ];
    // 从 nodes 里取回来的是响应式代理，状态更新才会触发渲染
    nodes.value
      .find((node) => node.id === id)
      ?.data.media.forEach((item) => runUpload(item).catch(() => {}));
    // 拖入多张时以第一张的宽高比撑开节点，避免竖图显示不全
    fitNodeToFirstMedia(id, media);
    return id;
  }

  // 同名素材只保留一份：后加入的重复文件直接忽略
  function uniqueByName(existing, items) {
    const names = new Set((existing || []).map((item) => item.name));
    return (items || []).filter((item) => {
      if (!item || names.has(item.name)) return false;
      names.add(item.name);
      return true;
    });
  }

  // 往已有节点上继续追加素材（同样先放本地占位，后台补传）
  function appendMedia(nodeId, files) {
    // 和 renameNode 一样必须走 store：addNode() 刚建好的节点还在 flow 里，
    // nodes.value 要等下一个 tick 才同步，查这里会「节点不见了」
    const node = flow.findNode(nodeId) || nodes.value.find((item) => item.id === nodeId);
    if (!node) return false;
    // 预处理节点：素材先落到总素材区，由用户手动拖进分镜
    if (node.type === "preprocess") {
      const items = uniqueByName(node.data.pool, filesToPlaceholders(files));
      if (!items.length) return false;
      captureUndo();
      node.data.pool = [...(node.data.pool || []), ...items];
      items.forEach((item) => runUpload(item).catch(() => {}));
      return true;
    }
    const items = filesToPlaceholders(files);
    if (!items.length) return false;
    captureUndo();
    const media = node.data.media || [];
    const wasEmpty = !media.length;
    node.data.media = [...media, ...items];
    if (wasEmpty) node.data.index = 0;
    node.data.media.slice(media.length).forEach((item) => runUpload(item).catch(() => {}));
    // 只有在节点本来是空的时候才按这批素材的第一次比例定尺寸
    if (wasEmpty) fitNodeToFirstMedia(nodeId, items);
    return true;
  }

  // 清空 / 替换节点自身的素材：重新运行前丢弃旧产物用。
  // 和 writeParams 一样要写两份（store 与 v-model），否则快照和面板看到的是旧素材
  function setNodeMedia(nodeId, items) {
    const node = flow.findNode(nodeId) || nodes.value.find((item) => item.id === nodeId);
    if (!node) return false;
    const next = Array.isArray(items) ? items : [];
    node.data.media = next;
    node.data.index = 0;
    const model = nodes.value.find((item) => item.id === nodeId);
    if (model && model !== node) {
      model.data.media = next;
      model.data.index = 0;
    }
    return true;
  }

  // 直接把已构造好的媒体项追加到节点（执行产物走这里，不再经过上传）
  function appendItems(nodeId, items) {
    if (!items || !items.length) return false;

    // 同 appendMedia：刚 addNode 出来的节点只在 flow 的 store 里，nodes.value 还没同步
    const node = flow.findNode(nodeId) || nodes.value.find((item) => item.id === nodeId);
    if (!node) return false;
    if (node.type === "preprocess") {
      const added = uniqueByName(node.data.pool, items);
      if (!added.length) return false;
      node.data.pool = [...(node.data.pool || []), ...added];
      return true;
    }
    const media = node.data.media || [];
    const wasEmpty = !media.length;
    node.data.media = [...media, ...items];
    if (wasEmpty) node.data.index = 0;
    // 空节点落首个产物时按它的比例定尺寸；已有素材时保持原有比例不变
    if (wasEmpty) fitNodeToFirstMedia(nodeId, items);
    return true;
  }

  // 把系统文件直接拖进预处理节点的某个分镜：先放本地占位卡片，再后台上传；
  // 同名文件不重复加，同时往暂存池补一份，方便复用
  function appendFilesToShot(preprocessId, shotId, files) {
    const node = nodes.value.find((item) => item.id === preprocessId);
    if (!node || node.type !== "preprocess") return false;
    const shot = (node.data.shots || []).find((item) => item.id === shotId);
    if (!shot) return false;
    const items = uniqueByName(shot.media, filesToPlaceholders(files));
    if (!items.length) return false;
    const poolAdds = uniqueByName(node.data.pool, items);
    captureUndo();
    node.data.pool = [...(node.data.pool || []), ...poolAdds];
    node.data.shots = (node.data.shots || []).map((entry) =>
      entry.id === shotId
        ? { ...entry, media: [...(entry.media || []), ...items], locked: false }
        : entry
    );
    items.forEach((item) => runUpload(item).catch(() => {}));
    return true;
  }

  // 从 (x, y) 开始往下找一块没被占用的空位：命中已有节点就整块往下挪一行，
  // skipId 用于跳过发起这次排布的那个节点本身
  function placeClearBelow(x, y, width, height, skipId = null) {
    const hit = (node) => {
      if (node.id === skipId) return false;
      const w = Math.max(NODE_WIDTH, Number(node.data?.w) || NODE_WIDTH);
      const h = Math.max(NODE_HEIGHT, Number(node.data?.h) || NODE_HEIGHT);
      const nx = Number(node.position?.x) || 0;
      const ny = Number(node.position?.y) || 0;
      return x < nx + w && nx < x + width && y < ny + h && ny < y + height;
    };
    // 用 store 里的节点做占用检测：addNode() 刚建好的节点还在 store 里，
    // nodes.value 要等下一个 tick 才同步，否则连着建两个会算成同一块空位
    const occupied = flow.getNodes.value || nodes.value;
    for (let guard = 0; guard < 200 && occupied.some(hit); guard += 1) {
      y += height + NODE_GAP_Y;
    }
    return y;
  }

  // 当前视窗的中心点（flow 坐标）。
  // 注意：flow.viewportRef 指向的是 .vue-flow__viewport（被 translate/scale 改过的
  // 内容层），它的 rect 会随内容大小变化，不能拿来当「可见区域」。
  // 这里用 Vue Flow 自己量出来的容器尺寸 + 外层容器原点，再扣掉左侧浮层（对话面板）占的宽度。
  function viewportCenter() {
    let outerRect = null;
    try {
      const el = flow.viewportRef?.value || flow.viewportRef;
      outerRect = el?.closest?.(".vue-flow")?.getBoundingClientRect() || null;
    } catch {
      outerRect = null;
    }
    const dims = flow.dimensions?.value || {};
    const originLeft = outerRect?.left || 0;
    const originTop = outerRect?.top || 0;
    const width = dims.width || outerRect?.width || window.innerWidth;
    const height = dims.height || outerRect?.height || window.innerHeight;

    // 对话面板是浮在画布上的：把被它盖住的左边一条排除，取真正看得见的那块的中心
    let left = originLeft;
    let visible = width;
    try {
      const panel = document.querySelector(".agent-panel");
      if (panel) {
        const pr = panel.getBoundingClientRect();
        const covered = pr.right - originLeft;
        if (covered > 0 && covered < width) {
          left = originLeft + covered;
          visible = width - covered;
        }
      }
    } catch {
      /* 面板取不到就按整块算 */
    }

    return flow.screenToFlowCoordinate({
      x: left + visible / 2,
      y: originTop + height / 2,
    });
  }

  // 在「当前视窗」里给新节点找一块空位：先试视窗中心，中间被占了就往右挪，
  // 右边一排也满了再往下挪一行。返回 addNode() 需要的位置（中心偏上）。
  function slotInView(width = NODE_WIDTH, height = NODE_HEIGHT) {
    const center = viewportCenter();
    const left = Math.round(center.x - width / 2);
    const top = Math.round(center.y - height / 2);
    const occupied = flow.getNodes.value || nodes.value;
    const taken = (x, y) =>
      occupied.some((node) => {
        const w = Math.max(NODE_WIDTH, Number(node.data?.w) || NODE_WIDTH);
        const h = Math.max(NODE_HEIGHT, Number(node.data?.h) || NODE_HEIGHT);
        const nx = Number(node.position?.x) || 0;
        const ny = Number(node.position?.y) || 0;
        return x < nx + w && nx < x + width && y < ny + h && ny < y + height;
      });
    const stepX = width + NODE_GAP_Y;
    const stepY = height + NODE_GAP_Y;
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        const x = Math.round(left + col * stepX);
        const y = Math.round(top + row * stepY);
        if (!taken(x, y)) return { x: x + Math.round(width / 2), y: y + 36 };
      }
    }
    return { x: left + Math.round(width / 2), y: top + 36 };
  }

  // 下游节点的落位：第一个紧贴源节点右侧，之后在同一列里往下排开。
  // 横向一直排会把画布拉成一条长龙，纵向一列更像"同一个节点的多次产出"。
  // 依然做占用检测，避免压住放大过的上游节点或已有节点
  function placeChildOf(source) {
    const gap = NODE_WIDTH / 2;
    const sourceW = Math.max(NODE_WIDTH, Number(source.data?.w) || NODE_WIDTH);
    const x = Math.round(source.position.x + sourceW + gap);
    const y = placeClearBelow(x, Math.round(source.position.y), NODE_WIDTH, NODE_HEIGHT, source.id);
    return { x, y };
  }

  // 以当前节点为输入派生一个下游节点（右侧一列，自动向下排开）：自动连线 + 继承自身媒体
  // items 为新节点自身的首批素材（运行产物）
  // options.inherit = false 时不把上游媒体塞进 inputMedia（时间线导出产物走这里）
  function spawnChildNode(sourceId, items = [], options = {}) {
    const source = nodes.value.find((item) => item.id === sourceId);
    if (!source) return null;

    // 继承的素材在创建时就带上，避免新建后再改 data 被 v-model 同步覆盖
    const inherited =
      options.inherit === false
        ? []
        : (source.data.media || []).map((item) => ({ ...item, sourceId }));
    const slot = placeChildOf(source);

    nodeSeq += 1;
    const id = String(nodeSeq);
    nodes.value = [
      ...nodes.value,
      {
        id,
        type: "workflow",
        position: slot,
        data: {
          ...baseData(`${nodeSeq}`),
          // 带产物派生时直接用产物文件名；空节点按「节点n」
          title: items.length ? items[0].name || "节点" : nextTitle("节点"),
          autoTitle: !items.length,
          // 生成参数沿用上游节点
          params: JSON.parse(JSON.stringify(source.data.params || {})),
          randomFields: JSON.parse(JSON.stringify(source.data.randomFields || {})),
          workflow: source.data.workflow || defaultWorkflow(),
          media: items,
          index: 0,
          inputMedia: inherited,
        },
      },
    ];

    addEdge(sourceId, null, id, null);
    if (items.length) fitNodeToFirstMedia(id, items);
    return id;
  }

  // 从屏幕坐标拖入文件：转画布坐标后建节点
  async function importMedia(clientX, clientY, files) {
    return addMediaNode(
      flow.screenToFlowCoordinate({ x: clientX, y: clientY }),
      files
    );
  }

  function addEdge(source, sourceHandle, target, targetHandle) {
    edgeSeq += 1;
    edges.value = [
      ...edges.value,
      {
        id: `e${edgeSeq}`,
        type: "canvas",
        source,
        sourceHandle: sourceHandle || null,
        target,
        targetHandle: targetHandle || null,
      },
    ];
  }

  // 节点输出给下游时只带自身媒体（不含它自己的上游输入）
  function inheritMedia(sourceId, targetId) {
    const source = flow.findNode(sourceId);
    const target = flow.findNode(targetId);
    if (!source || !target) return;

    const own = source.data.media || [];
    if (!own.length) return;

    const existing = target.data.inputMedia || [];
    const seen = new Set(existing.map((item) => item.id));
    const added = [];
    for (const item of own) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      // sourceId 用于断开连线时精确回收
      added.push({ ...item, sourceId });
    }
    if (!added.length) return;

    target.data.inputMedia = [...existing, ...added];
  }

  // 断开连线后，把这条上游贡献的媒体从下游移除
  function dropInputMedia(targetId, sourceId) {
    if (edges.value.some((edge) => edge.target === targetId && edge.source === sourceId)) {
      return;
    }
    const node = nodes.value.find((item) => item.id === targetId);
    if (!node) return;

    const list = node.data.inputMedia || [];
    const kept = list.filter((item) => item.sourceId !== sourceId);
    if (kept.length !== list.length) node.data.inputMedia = kept;
  }

  // 监听连线被删除（手动删除校验，节点删除也会触发）。
  // 不能用 deep watch：拖动节点时 Vue Flow 每帧都在改连线的 sourceX/sourceY，
  // deep 会把全部连线深遍历一遍；只比较 id 拼接出的签名即可
  const edgeEnds = new Map();
  const edgeSignature = computed(() => edges.value.map((edge) => edge.id).join(","));
  watch(edgeSignature, () => {
    const alive = new Set();
    for (const edge of edges.value) {
      alive.add(edge.id);
      edgeEnds.set(edge.id, { source: edge.source, target: edge.target });
    }
    for (const [id, ends] of [...edgeEnds]) {
      if (alive.has(id)) continue;
      edgeEnds.delete(id);
      if (loading || restoring) continue;
      dropInputMedia(ends.target, ends.source);
    }
  });

  // 上游自身媒体被重排/删除/追加后，同步给所有直接下游
  function syncDownstream(sourceId) {
    const source = nodes.value.find((item) => item.id === sourceId);
    if (!source) return;

    const own = (source.data.media || []).map((item) => ({ ...item, sourceId }));
    const targets = new Set(
      edges.value.filter((edge) => edge.source === sourceId).map((edge) => edge.target)
    );

    for (const targetId of targets) {
      const target = nodes.value.find((item) => item.id === targetId);
      if (!target) continue;

      // 用最新自身媒体替换该来源原来占的那一段，其他来源的位置保持不变
      const kept = [];
      let at = -1;
      for (const item of target.data.inputMedia || []) {
        if (item.sourceId === sourceId) {
          if (at === -1) at = kept.length;
          continue;
        }
        kept.push(item);
      }
      if (at === -1) at = kept.length;

      target.data.inputMedia = [...kept.slice(0, at), ...own, ...kept.slice(at)];
    }
  }

  // 自身媒体的 id 序列快照：序列一变就说明被重排/删除/追加，通知下游
  const mediaKeys = new Map();

  function snapshotMediaKeys() {
    mediaKeys.clear();
    for (const node of nodes.value) {
      mediaKeys.set(node.id, mediaKeyOf(node));
    }
  }

  // 只比较素材指纹：拖拽时节点 position 每帧都在变，
  // deep watch 会把所有节点的 data（素材、参数）整体深遍历一遍
  const mediaSignature = computed(() => {
    return nodes.value
      .map((node) => `${node.id}:${mediaKeyOf(node)}`)
      .join("|");
  });
  watch(mediaSignature, () => {
    if (loading || restoring) return;
    const alive = new Set();
    for (const node of nodes.value) {
      alive.add(node.id);
      const key = mediaKeyOf(node);
      const prev = mediaKeys.get(node.id);
      mediaKeys.set(node.id, key);
      if (prev !== undefined && prev !== key) syncDownstream(node.id);
    }

    // 节点被删掉后清掉快照
    for (const id of [...mediaKeys.keys()]) {
      if (!alive.has(id)) mediaKeys.delete(id);
    }
  });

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
      seq: { node: nodeSeq, edge: edgeSeq },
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
    if (restoring || loading) return;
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
    nodeSeq = snapshot.seq?.node ?? nodeSeq;
    edgeSeq = snapshot.seq?.edge ?? edgeSeq;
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
      seq: { node: nodeSeq, edge: edgeSeq },
      viewport: {
        x: Math.round(viewport.value.x),
        y: Math.round(viewport.value.y),
        zoom: viewport.value.zoom,
      },
    };
  }

  function loadCanvas(canvas) {
    loading = true;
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
    nodeSeq = Number(canvas.seq?.node) || 0;
    edgeSeq = Number(canvas.seq?.edge) || 0;
    for (const node of loadedNodes) nodeSeq = Math.max(nodeSeq, Number(node.id) || 0);
    for (const edge of loadedEdges) {
      edgeSeq = Math.max(edgeSeq, Number(String(edge.id).replace(/^e/, "")) || 0);
    }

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
      loading = false;
    });
  }

  function resetCanvas() {
    loading = true;
    boxSelectedIds.clear();
    flushUndo();
    nodes.value = [];
    edges.value = [];
    nodeSeq = 0;
    edgeSeq = 0;
    snapshotMediaKeys();
    viewport.value = { ...DEFAULT_VIEWPORT };
    nextTick(() => {
      flow.setViewport(DEFAULT_VIEWPORT);
      loading = false;
    });
  }

  // ------------------------------------------------------------ 视图操作
  // 纸飞机按钮：恢复默认缩放，并把指定节点（没传就取当前选中的）居中
  function focusNode(nodeId) {
    const zoom = DEFAULT_VIEWPORT.zoom;
    let id = nodeId;
    if (!id) {
      // getSelectedNodes 是 computed，取 .value 而不是当函数调用（否则抛 TypeError）
      const picked = flow.getSelectedNodes?.value || [];
      id = picked.length ? picked[0].id : null;
    }
    const node = id && flow.findNode ? flow.findNode(id) : null;
    if (!node) {
      flow.setViewport({ ...DEFAULT_VIEWPORT });
      return;
    }

    const pos = node.computedPosition || node.position || { x: 0, y: 0 };
    const size = node.dimensions || { width: 0, height: 0 };
    // 视口容器尺寸：Vue Flow 这里可能给的是 ref，也可能直接是 DOM 元素
    const raw = flow.viewportRef;
    const el = raw && raw.value !== undefined ? raw.value : raw;
    const width = (el && el.clientWidth) || window.innerWidth;
    const height = (el && el.clientHeight) || window.innerHeight;
    flow.setViewport({
      x: Math.round(width / 2 - (pos.x + size.width / 2) * zoom),
      y: Math.round(height / 2 - (pos.y + size.height / 2) * zoom),
      zoom,
    });
  }

  // 全览：把包含所有节点的区域缩放到视口里
  function fitCanvas() {
    flow.fitView({ padding: 0.18, includeHiddenNodes: false });
  }

  // 搜索框：按节点名称查找，回车依次跳到下一个匹配项并选中
  let lastSearch = "";
  let searchCursor = 0;
  function locateByTitle(keyword) {
    const query = String(keyword || "").trim().toLowerCase();
    if (!query) return false;
    if (query !== lastSearch) {
      lastSearch = query;
      searchCursor = 0;
    }
    const matches = nodes.value.filter((node) =>
      `${node.data?.title || ""} ${node.data?.label || ""}`.toLowerCase().includes(query)
    );
    if (!matches.length) return false;
    const target = matches[searchCursor % matches.length];
    searchCursor = (searchCursor + 1) % matches.length;
    flow.removeSelectedNodes?.();
    const found = flow.findNode(target.id);
    if (found) flow.addSelectedNodes([found]);
    focusNode(target.id);
    return true;
  }

  function onDblClick(event) {
    // 双击节点时不要新建
    if (event.target.closest(".vue-flow__node")) return;
    // 画布内的浮层（资产库面板、底部工具栏、agent 入口、菜单）双击都不该新建节点
    if (
      event.target.closest(
        ".library-dock, .canvas-tabbar, .agent-fab, .canvas-menu, .agent-panel"
      )
    )
      return;
    addNode(flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY }));
  }

  function onConnect(connection) {
    // 文本节点的入口只用于展示“运行产物来源”，不允许手动接线
    const targetNode = nodes.value.find((node) => node.id === connection.target);
    if (targetNode?.type === "text") return;

    justConnected = true;
    captureUndo(true);
    addEdge(
      connection.source,
      connection.sourceHandle,
      connection.target,
      connection.targetHandle
    );
    // 把上游媒体带进下游节点
    inheritMedia(connection.source, connection.target);
  }

  // 拉线时整块节点都是连接热区：鼠标压在节点身上就把预览线吸到该节点的默认端口。
  // 落点只认光标下的节点，不做端口半径吸附（App.vue 里 connection-radius 设为 0），
  // 否则光标离节点还有几十像素就会被端口吸过去
  function trackConnectPointer(event) {
    const start = flow.connectionStartHandle.value;
    const touch = event.touches?.[0];
    const target = touch
      ? document.elementFromPoint(touch.clientX, touch.clientY)
      : event.target;
    if (!start || !(target instanceof Element) || target.closest(".node-panel")) {
      connectSnap.value = null;
      return;
    }

    const nodeId = target.closest(".vue-flow__node")?.dataset.id;
    const node = nodeId && nodeId !== start.nodeId ? flow.findNode(nodeId) : null;
    const size = node?.dimensions;
    if (!node || !size?.width || !size?.height) {
      connectSnap.value = null;
      return;
    }

    // 文本节点不接受手动连线：拉线经过时既不吸附，也不显示预览线
    if (start.type === "source" && node.type === "text") {
      connectSnap.value = null;
      return;
    }

    // 从输出口往右拉吸附到目标的左侧入口，从输入口往左拉吸附到目标的右侧出口
    const toTarget = start.type === "source";
    connectSnap.value = {
      nodeId: node.id,
      x: toTarget ? node.computedPosition.x : node.computedPosition.x + size.width,
      y: node.computedPosition.y + size.height / 2,
      position: toTarget ? "left" : "right",
    };
  }

  // 拉线派生的下游节点只继承参数设置，不继承提示词：
  // 提示词就是工作流里第一个文本字段，复制后把它从参数里摘掉
  function inheritParamsOnly(params, workflow, apply) {
    const copy = JSON.parse(JSON.stringify(params || {}));
    const strip = (fields) => {
      const field = (fields || []).find(
        (item) => item.type === "textarea" || item.type === "text"
      );
      if (!field) return false;
      const bucket = copy[field.nodeId];
      if (!bucket || !(field.key in bucket)) return false;
      delete bucket[field.key];
      if (!Object.keys(bucket).length) delete copy[field.nodeId];
      return true;
    };
    const cached = cachedWorkflowFields(workflow);
    if (cached) {
      strip(cached);
      return copy;
    }
    // 字段定义还没加载过（节点没展开过）：补一次，拿到后再摘
    if (workflow) {
      loadWorkflowFields(workflow).then((fields) => {
        if (strip(fields)) apply?.();
      });
    }
    return copy;
  }

  function onConnectStart(payload) {
    connectStart = payload
      ? {
          nodeId: payload.nodeId,
          handleId: payload.handleId,
          handleType: payload.handleType,
        }
      : null;
    connectSnap.value = null;
    window.addEventListener("mousemove", trackConnectPointer);
    window.addEventListener("touchmove", trackConnectPointer, { passive: true });
  }

  function onConnectEnd(event) {
    const start = connectStart;
    connectStart = null;
    window.removeEventListener("mousemove", trackConnectPointer);
    window.removeEventListener("touchmove", trackConnectPointer);
    // 松手时可能已经不在节点上（只是被热区吸住了），把吸附到的节点一起带上
    const snappedNodeId = connectSnap.value?.nodeId;

    if (justConnected) {
      justConnected = false;
      return;
    }

    if (!start || !event || !(event.target instanceof Element)) return;

    // 落在节点主体、端口、或热区吸附范围里都视为连接；落在自己的端口上则什么都不做
    const dropNodeId =
      event.target.closest(".vue-flow__node")?.getAttribute("data-id") || snappedNodeId;
    if (dropNodeId === start.nodeId && event.target.closest(".vue-flow__handle")) return;
    if (dropNodeId && dropNodeId !== start.nodeId && flow.findNode(dropNodeId)) {
      // 文本节点只有输出端口：从别处拉线落在它身上时不建连线
      if (start.handleType === "source" && flow.findNode(dropNodeId)?.type === "text") return;
      captureUndo(true);
      if (start.handleType === "source") {
        addEdge(start.nodeId, start.handleId, dropNodeId, null);
        inheritMedia(start.nodeId, dropNodeId);
      } else {
        addEdge(dropNodeId, null, start.nodeId, start.handleId);
        inheritMedia(dropNodeId, start.nodeId);
      }
      return;
    }

    const id = addNode(
      flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY })
    );

    // 手动拉线新建的下游节点沿用上游选择的工作流和已填参数（提示词除外）
    // 新节点是增量加进 Vue Flow store 的，nodes.value 要等这一轮刷新后才有，这里直接查 store
    const upstream = flow.findNode(start.nodeId);
    const created = flow.findNode(id);
    if (created && upstream?.data.workflow) {
      created.data.workflow = upstream.data.workflow;
      created.data.params = inheritParamsOnly(upstream.data.params, upstream.data.workflow, () => {
        const node = flow.findNode(id);
        if (node) node.data.params = { ...node.data.params };
      });
      created.data.randomFields = JSON.parse(
        JSON.stringify(upstream.data.randomFields || {})
      );
    }

    if (start.handleType === "source") {
      addEdge(start.nodeId, start.handleId, id, null);
      inheritMedia(start.nodeId, id);
    } else {
      addEdge(id, null, start.nodeId, start.handleId);
      inheritMedia(id, start.nodeId);
    }
  }

  const offConnect = flow.onConnect(onConnect);
  const offConnectStart = flow.onConnectStart(onConnectStart);
  const offConnectEnd = flow.onConnectEnd(onConnectEnd);

  // ------------------------------------------------------------ 节点复制
  // 按住 Alt / Option 拖动节点时会拖出一个虚拟副本，松手处才落成真实的兄弟节点，
  // 原节点不动；工作流、参数（含提示词）、上游连线和素材一起复制

  function duplicateNode(sourceId, position) {
    const source = nodes.value.find((item) => item.id === sourceId);
    if (!source) return null;

    captureUndo(true);
    nodeSeq += 1;
    const id = String(nodeSeq);
    // 和新建节点一样走增量添加：整体替换 nodes 数组会让 Vue Flow 重建全部图节点，
    // 且内部对无父节点的匹配是 O(N²)，2000+ 节点时复制一次要几百毫秒
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: { x: Math.round(position.x), y: Math.round(position.y) },
        data: {
          ...baseData(`${nodeSeq}`),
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
      nodeSeq += 1;
      const id = String(nodeSeq);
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
          ...baseData(`${nodeSeq}`),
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

    nodeSeq += 1;
    const id = String(nodeSeq);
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
    // 这里一旦放过去，writeClipboardEnvelope 会清掉用户的选区再把节点文本写进剪贴板
    if (isTypingTarget(event.target) || hasForeignSelection()) return;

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
    if (isTypingTarget(event.target) || hasForeignSelection()) return;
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
  const mediaDropTarget = ref("");
  const mediaDrag = ref(null);
  // 修饰键拖素材时指针是否落在对话面板上：面板据此高亮，松手时接走这批素材
  const mediaDragOverAgent = ref(false);
  const MEDIA_DROP_TYPES = new Set(["timeline", "preprocess"]);
  let mediaDragSession = null;

  function mediaItemsOf(node) {
    const data = node?.data || {};
    const items = [];
    const push = (list) => {
      for (const item of list || []) {
        // 还没上传完的素材没有 ref，拷过去也用不了
        if (!item?.ref?.filename) continue;
        items.push(JSON.parse(JSON.stringify(item)));
      }
    };
    push(data.media);
    push(data.pool);
    for (const shot of data.shots || []) push(shot.media);
    return items;
  }

  // 指针落在哪个时间轴 / 预处理节点上
  function mediaDropNodeAt(clientX, clientY) {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return "";
    for (const el of document.querySelectorAll(".vue-flow__node")) {
      const type = /vue-flow__node-(\w+)/.exec(el.className || "")?.[1] || "";
      if (!MEDIA_DROP_TYPES.has(type)) continue;
      const id = el.getAttribute("data-id") || "";
      if (!id) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return id;
      }
    }
    return "";
  }

  // 按坐标反查节点：多选后 Vue Flow 会在选中区域上盖一层 .vue-flow__nodesselection，
  // 指针落在它上面时拿不到节点元素，只能按节点矩形命中
  function nodeIdAtPoint(clientX, clientY) {
    let hit = "";
    for (const el of document.querySelectorAll(".vue-flow__node")) {
      const id = el.getAttribute("data-id") || "";
      if (!id) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        hit = id;
      }
    }
    return hit;
  }

  function onMediaDragMove(event) {
    const session = mediaDragSession;
    if (!session) return;
    if (!session.moved) {
      if (Math.hypot(event.clientX - session.x, event.clientY - session.y) < 4) return;
      session.moved = true;
      mediaDrag.value = { x: event.clientX, y: event.clientY, ...session.ghost };
    }
    mediaDrag.value.x = event.clientX;
    mediaDrag.value.y = event.clientY;
    // 落在对话面板 / 资产库收藏区上时不算节点落点：它们盖住的节点不该被高亮，
    // 松手也交给各自的面板接走（见 onMediaDragEnd）
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const overAgent = !!hit?.closest?.(".agent-panel");
    const overCollect = !!hit?.closest?.(".manage-tree, .manage-grid");
    if (mediaDragOverAgent.value !== overAgent) mediaDragOverAgent.value = overAgent;
    // 收藏区高亮：HTML5 拖放靠 dragover 自己点亮，指针手势没有这个事件，
    // 这里按落点算出目标分类（和资产库的 GRID_DROP 同一套标记）再通知面板
    const rowEl = hit?.closest?.(".tree-row");
    const collectKey = rowEl
      ? rowEl.dataset.rowPath || ""
      : hit?.closest?.(".manage-grid")
        ? "__grid__"
        : "";
    if (session.collectKey !== collectKey) {
      session.collectKey = collectKey;
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:library-collect-hover", { detail: { key: collectKey } })
      );
    }
    const id = overAgent || overCollect ? "" : mediaDropNodeAt(event.clientX, event.clientY);
    if (mediaDropTarget.value !== id) mediaDropTarget.value = id;
  }

  function onMediaDragEnd() {
    const session = mediaDragSession;
    mediaDragSession = null;
    window.removeEventListener("pointermove", onMediaDragMove, true);
    window.removeEventListener("pointerup", onMediaDragEnd, true);
    const dropId = mediaDropTarget.value;
    const overAgent = mediaDragOverAgent.value;
    const pos = mediaDrag.value ? { x: mediaDrag.value.x, y: mediaDrag.value.y } : null;
    // 手势结束：把分类高亮撤掉
    if (session?.collectKey) {
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:library-collect-hover", { detail: { key: "" } })
      );
    }
    mediaDropTarget.value = "";
    mediaDragOverAgent.value = false;
    mediaDrag.value = null;
    if (!session?.moved || !pos) return;
    // 拖到对话面板：把这批素材交给面板当附件，画布上不新建节点
    if (overAgent) {
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:agent-attach", { detail: { items: session.items } })
      );
      return;
    }
    // 拖到资产库的「收藏资产」上：交给收藏面板，按落点判断落到哪个分类
    const hit = document.elementFromPoint(pos.x, pos.y);
    if (hit?.closest?.(".manage-tree, .manage-grid")) {
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:library-collect", {
          detail: { items: session.items, x: pos.x, y: pos.y },
        })
      );
      return;
    }
    if (!dropId) return;
    const targetNode = nodes.value.find((node) => node.id === dropId);
    if (!targetNode) return;
    const existing = new Set(
      [...(targetNode.data.media || []), ...(targetNode.data.pool || [])].map((item) => item.id)
    );
    const items = session.items.filter((item) => {
      if (existing.has(item.id)) return false;
      existing.add(item.id);
      return true;
    });
    if (!items.length) return;
    captureUndo(true);
    appendItems(dropId, items);
  }

  // 选框 / 素材影子这两个手势按住修饰键期间禁止拖动节点：
  // 否则节点会跟着鼠标跑，和选框、影子抢画面。
  // 用 loose 比较（只要求"包含"），按住 Shift 再补按 Alt 不会把状态抖掉
  function setNodesDraggable(on) {
    if (!flow.nodesDraggable) return;
    if (flow.nodesDraggable.value !== on) flow.nodesDraggable.value = on;
  }

  const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "OS", "AltGraph"]);
  const dragLockHeld = (event) =>
    gestureHeld("canvas.selectBox", event, true) || gestureHeld("canvas.mediaGhost", event, true);

  function onModifierKeyDown(event) {
    if (!MODIFIER_KEYS.has(event.key)) return;
    if (dragLockHeld(event)) setNodesDraggable(false);
  }

  function onModifierKeyUp(event) {
    if (!MODIFIER_KEYS.has(event.key)) return;
    // 松开时 event 上的修饰键状态已经是新的了，直接按当前状态重算
    if (!dragLockHeld(event)) setNodesDraggable(true);
  }

  function onModifierBlur() {
    setNodesDraggable(true);
  }

  window.addEventListener("keydown", onModifierKeyDown, true);
  window.addEventListener("keyup", onModifierKeyUp, true);
  window.addEventListener("blur", onModifierBlur);

  // 在节点上按下修饰键开始拖：只有超过 4px 才算拖动，纯粹点选不受影响
  function onMediaDragPointerDown(event) {
    if (!gestureHeld("canvas.mediaGhost", event) || event.button !== 0 || mediaDragSession) return;
    if (isTypingTarget(event.target)) return;
    const el = event.target instanceof Element ? event.target.closest(".vue-flow__node") : null;
    // 多选后盖在选区上的 .vue-flow__nodesselection 会接走 pointerdown，这里按坐标兜底
    if (!el && !(event.target instanceof Element && event.target.closest(".vue-flow"))) return;
    // 节点里的按钮、输入框、时间轴/暂存区内部拖拽保持原有行为
    if (
      event.target.closest?.(
        "button, input, textarea, select, .nodrag, .vue-flow__handle, .tl-bin, .pp-pool"
      )
    ) {
      return;
    }
    const id = el?.getAttribute("data-id") || nodeIdAtPoint(event.clientX, event.clientY);
    const clicked = nodes.value.find((node) => node.id === id);
    if (!clicked) return;
    const selected = flow.getSelectedNodes.value || [];
    const group =
      selected.length > 1 && selected.some((node) => node.id === id)
        ? selected
            .map((node) => nodes.value.find((item) => item.id === node.id))
            .filter(Boolean)
        : [clicked];
    const items = [];
    const seen = new Set();
    for (const node of group) {
      for (const item of mediaItemsOf(node)) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
    }
    if (!items.length) return;
    const first = items[0];
    mediaDragSession = {
      x: event.clientX,
      y: event.clientY,
      items,
      moved: false,
      ghost: {
        count: items.length,
        thumb: first.thumbUrl || first.url || "",
      },
    };
    window.addEventListener("pointermove", onMediaDragMove, true);
    window.addEventListener("pointerup", onMediaDragEnd, true);
  }

  window.addEventListener("pointerdown", onMediaDragPointerDown, true);

  // 拖动开始前存一份位置，拖动结束写回坐标，撤销才能退回原位
  const offNodeDragStart = flow.onNodeDragStart(() => captureUndo(true));

  // 拖动结束后把坐标写回节点数据：Vue Flow 只在内部状态里更新位置，
  // 不写回来导出的画布就还是创建时的坐标
  const offNodeDragStop = flow.onNodeDragStop((payload) => {
    const dragged = payload?.nodes?.length
      ? payload.nodes
      : payload?.node
        ? [payload.node]
        : [];
    for (const item of dragged) {
      const target = nodes.value.find((node) => node.id === item.id);
      if (target && item.position) {
        target.position = { x: item.position.x, y: item.position.y };
      }
    }
    // 坐标不在保存签名里逐帧比较（1000 个节点时拖拽每帧都要序列化一次），
    // 拖动结束后用一个版本号通知自动保存
    layoutRevision.value += 1;
  });

  // 端口是否已连线：在这里一次汇总成 Set，
  // 否则每个节点都要自己 some() 扫一遍全部连线（N 个节点 × E 条连线）
  const connectedSources = computed(() => new Set(edges.value.map((edge) => edge.source)));
  const connectedTargets = computed(() => new Set(edges.value.map((edge) => edge.target)));

  // Shift 拖拽框选出来的节点只高亮，不展开参数面板（否则一次框选会刷出一排面板）；
  // 只有主动点击 / 新建的节点才展开，点一下就把它从这份集合里去掉
  let boxSelecting = false;
  const offSelectionStart = flow.onSelectionStart(() => {
    boxSelecting = true;
  });
  const offSelectionEnd = flow.onSelectionEnd(() => {
    boxSelecting = false;
  });
  watch(
    () => flow.getSelectedNodes.value.map((node) => node.id).join(","),
    () => {
      if (!boxSelecting) return;
      for (const node of flow.getSelectedNodes.value) boxSelectedIds.add(node.id);
    }
  );

  // 视口裁剪：当前视口内（外扩一圈缓冲）的节点 id。
  // 只决定节点内容挂不挂载，素材引用、连线和上下游传递都在 nodes/edges 上，不受影响
  const VISIBLE_BUFFER = 320;
  const viewSize = ref({ width: window.innerWidth, height: window.innerHeight });
  const onViewResize = () => {
    viewSize.value = { width: window.innerWidth, height: window.innerHeight };
  };
  window.addEventListener("resize", onViewResize);
  onScopeDispose(() => window.removeEventListener("resize", onViewResize));

  const visibleNodeIds = computed(() => {
    const panned = viewport.value || { x: 0, y: 0, zoom: 1 };
    const zoom = Number(panned.zoom) || 1;
    // 视口坐标反推画布坐标
    const minX = (-panned.x - VISIBLE_BUFFER) / zoom;
    const maxX = (-panned.x + viewSize.value.width + VISIBLE_BUFFER) / zoom;
    const minY = (-panned.y - VISIBLE_BUFFER) / zoom;
    const maxY = (-panned.y + viewSize.value.height + VISIBLE_BUFFER) / zoom;
    const ids = new Set();
    for (const item of nodes.value) {
      // 拖动节点时 position 每帧都在变：直接读代理会让这个 computed 每帧失效，
      // 2474 个节点整表重算一次约 5ms，是拖拽掉帧的主要来源。
      // 用 toRaw 只保留"节点增删 + 视口变化"两个依赖；被拖动/选中的节点本来就不会被裁剪
      const node = toRaw(item);
      const w = Number(node.data?.w) || NODE_WIDTH;
      const h = Number(node.data?.h) || NODE_HEIGHT;
      const x = Number(node.position?.x) || 0;
      const y = Number(node.position?.y) || 0;
      if (x + w >= minX && x <= maxX && y + h >= minY && y <= maxY) ids.add(node.id);
    }
    return ids;
  });

  // 平移/缩放变化同步到本地；只比较三个数值，避免 deep 遍历整个视口对象
  watch(
    () => {
      const value = flow.viewport.value;
      return value ? `${value.x}|${value.y}|${value.zoom}` : "";
    },
    () => {
      if (loading) return;
      const value = flow.viewport.value;
      if (!value) return;
      viewport.value = { x: value.x, y: value.y, zoom: value.zoom };
    }
  );

  // ------------------------------------------------------------ 异步执行
  // /prompt 只返回 prompt_id，进度通过 ComfyUI 的 /ws 推送；
  // 另外定时查结果接口兜底，避免 WebSocket 断线时任务一直停在"运行中"
  const runStates = reactive({});
  // 预处理节点自身的运行状态：{ status, total, sent, message }
  // 它不提交工作流，只负责按分镜派发下游节点
  const preprocessStates = reactive({});
  const promptNodes = new Map();
  // 节点 -> 当前任务，中断时按节点找到要取消的 prompt
  const nodePrompts = new Map();
  const settledPrompts = new Set();
  const pollers = new Map();
  let socket = null;

  // ------------------------------------------------------------ 跨刷新恢复运行态
  // prompt -> 节点的映射只在内存里，刷新页面后就对不上了；把这张表存一份到
  // localStorage，重新进入画布时再向 ComfyUI 的队列核对一次，以队列为准恢复状态
  const PROMPT_MAP_KEY = "infinite-canvas:prompt-nodes";
  const PROMPT_MAP_LIMIT = 50;
  // 恢复时的有效期：超过一天的任务 ComfyUI 的历史里多半已经清掉
  const RESTORE_MAX_AGE = 24 * 60 * 60 * 1000;
  // 当前画布 id：不同画布的节点 id 都从 1 开始，映射必须按画布隔离，否则会串台
  let runScope = "";

  function readPromptMap() {
    try {
      const value = JSON.parse(localStorage.getItem(PROMPT_MAP_KEY) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  }

  function writePromptMap(map) {
    try {
      localStorage.setItem(PROMPT_MAP_KEY, JSON.stringify(map));
    } catch {
      /* 隐私模式下忽略 */
    }
  }

  function rememberPrompt(promptId, nodeId, startedAt) {
    const map = readPromptMap();
    map[promptId] = { nodeId, startedAt, scope: runScope };
    const entries = Object.entries(map);
    if (entries.length > PROMPT_MAP_LIMIT) {
      entries.sort((a, b) => (b[1]?.startedAt || 0) - (a[1]?.startedAt || 0));
      writePromptMap(Object.fromEntries(entries.slice(0, PROMPT_MAP_LIMIT)));
      return;
    }
    writePromptMap(map);
  }

  function forgetPrompt(promptId) {
    const map = readPromptMap();
    if (!(promptId in map)) return;
    delete map[promptId];
    writePromptMap(map);
  }

  function setRunScope(id) {
    runScope = String(id || "");
    // 预处理节点的编排状态不跨画布保留
    for (const key of Object.keys(preprocessStates)) delete preprocessStates[key];
  }

  // 连线高亮时的流光效果：纯外观偏好，存在浏览器本地
  const EDGE_FLOW_KEY = "infinite-canvas:edge-flow";
  const edgeFlow = ref(true);
  try {
    edgeFlow.value = localStorage.getItem(EDGE_FLOW_KEY) !== "0";
  } catch {
    // 隐私模式下读不到，按默认开着处理
  }

  function toggleEdgeFlow() {
    edgeFlow.value = !edgeFlow.value;
    try {
      localStorage.setItem(EDGE_FLOW_KEY, edgeFlow.value ? "1" : "0");
    } catch {
      // 写不进去时只在本次会话生效
    }
  }

  function executionClientId() {
    const KEY = "infinite_canvas_client_id";
    let value = localStorage.getItem(KEY);
    if (!value) {
      value = `ic_${newId()}`;
      localStorage.setItem(KEY, value);
    }
    return value;
  }

  // 和提交任务时用的是同一个 clientId，否则 ComfyUI 不会把进度推过来
  const clientId = executionClientId();

  function ensureSocket() {
    if (socket && socket.readyState <= WebSocket.OPEN) return;
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(
      `${scheme}://${location.host}/ws?clientId=${encodeURIComponent(clientId)}`
    );
    socket.onmessage = onSocketMessage;
    socket.onclose = () => {
      socket = null;
    };
    socket.onerror = () => {
      // 连不上 /ws 时任务仍靠轮询跟进，这里只提示方便排查（如开发服务器没代理 /ws）
      console.warn("[Infinite-Canvas] WebSocket 连接失败，进度改为轮询更新");
      socket = null;
    };
  }

  // 从进度消息里取出"当前正在采样"的那个节点的步数。
  // 不能把所有节点的 max/value 加起来：模型加载之类的节点也会报 max=1/value=1，
  // 采样还没开始就会算出 100%
  function readProgress(data) {
    const nodes = data?.nodes;
    if (nodes && typeof nodes === "object") {
      // max > 1 才是多步采样；max = 1 的节点（加载模型等）不参与进度计算
      const list = Object.values(nodes).filter((item) => Number(item?.max) > 1);
      const active =
        list.find((item) => item?.state === "running") ||
        list.find((item) => {
          const value = Number(item?.value) || 0;
          return value > 0 && value < Number(item?.max);
        });
      if (!active) return null;
      const max = Number(active.max) || 0;
      return { value: Math.min(Number(active.value) || 0, max), max };
    }
    const max = Number(data?.max) || 0;
    // max 只有 1 的多半是"加载模型 / 处理一张图"这类一次性节点，拿它当进度会瞬间 100%
    if (max <= 1) return null;
    return { value: Math.min(Number(data?.value) || 0, max), max };
  }

  // 实时预览帧：KJNodes 的 Model Preview Override 每步推一张 base64 图
  // （preview_frames > 1 时是 mp4 / 动态 webp），挂到发起任务的画布节点上
  function previewOwner(nodeId) {
    const key = String(nodeId);
    let best = "";
    let bestAt = -1;
    for (const canvasId of promptNodes.values()) {
      const state = runStates[canvasId];
      if (!state || !state.previewNodes || !state.previewNodes.includes(key)) continue;
      // 两个任务的工作流里有同一个节点 id 时，优先取最近开始的运行中任务
      if (state.status === "running") {
        const at = Number(state.startedAt) || 0;
        if (at > bestAt) {
          bestAt = at;
          best = canvasId;
        }
      } else if (!best) {
        best = canvasId;
      }
    }
    return best;
  }

  function clearPreview(state) {
    if (!state) return;
    if (state.preview?.url) URL.revokeObjectURL(state.preview.url);
    delete state.preview;
    delete state.previewSize;
  }

  // 实时预览也按画面比例调节点尺寸，出图时节点不会再突然跳一下；
  // 事件里带宽高就直接用，没带就量一帧并缓存到本次任务上，避免每帧都量
  function fitNodeToPreview(canvasId, state) {
    const frame = state?.preview;
    if (!frame) return;
    const known = frame.w && frame.h ? { w: frame.w, h: frame.h } : state.previewSize;
    if (known) {
      applyNodeRatio(canvasId, known.w, known.h);
      return;
    }
    const measure = frame.mime === "video/mp4" ? measureVideo(frame.url) : measureImage(frame.url);
    measure
      .then((size) => {
        if (!size) return;
        state.previewSize = size;
        applyNodeRatio(canvasId, size.w, size.h);
      })
      .catch(() => {});
  }

  function onPreviewFrame(data) {
    if (data.node_id == null || !data.image) return;
    const canvasId = previewOwner(data.node_id);
    const state = canvasId ? runStates[canvasId] : null;
    if (!state) return;
    // 预览事件比 progress 更早说明采样已经开始
    if (state.status === "queued") state.status = "running";

    let url = "";
    try {
      const binary = atob(data.image);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type: data.mime || "image/jpeg" }));
    } catch {
      return;
    }
    const previous = state.preview;
    state.preview = {
      url,
      mime: data.mime || "image/jpeg",
      w: Number(data.w) || 0,
      h: Number(data.h) || 0,
      step: Number(data.step) || 0,
      total: Number(data.total) || 0,
    };
    // 等 DOM 换到新地址再释放旧帧，避免 img/video 在替换瞬间裂图
    if (previous?.url) setTimeout(() => URL.revokeObjectURL(previous.url), 1000);
    fitNodeToPreview(canvasId, state);
  }

  async function hydratePreviewNodes(nodeId, promptId, workflow) {
    if (!workflow) return;
    try {
      const response = await fetch(
        `/infinite_canvas/api/workflows/${encodeURIComponent(workflow)}/fields`
      );
      const data = await response.json();
      const state = runStates[nodeId];
      // 期间任务可能已经结束或换成了新任务
      if (!state || state.promptId !== promptId) return;
      state.previewNodes = (data.previewNodes || []).map(String);
    } catch {
      // 拿不到映射就不显示实时预览
    }
  }

  function onSocketMessage(event) {
    let message = null;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    // KJNodes 的实时预览走自定义事件，消息里只有工作流节点 id，没有 prompt_id
    if (message?.type === "kj_preview_override") {
      onPreviewFrame(message.data || {});
      return;
    }
    const data = message?.data || {};
    // 老版本 ComfyUI 的 progress 消息不带 prompt_id：只有一个任务在跑时直接归属它
    const promptId = data.prompt_id || (promptNodes.size === 1 ? promptNodes.keys().next().value : "");
    if (!promptId) return;

    const nodeId = promptNodes.get(promptId);
    const state = nodeId ? runStates[nodeId] : null;
    if (!state) return;

    if (message.type === "execution_start") {
      state.status = "running";
      state.stepValue = 0;
      state.stepMax = 0;
    } else if (message.type === "progress" || message.type === "progress_state") {
      state.status = "running";
      // 只记录当前采样节点的步数：多采样器串联时进度会从头开始，但这就是真实进度
      const step = readProgress(data);
      if (step) {
        state.stepValue = step.value;
        state.stepMax = step.max;
      }
    } else if (message.type === "execution_success") {
      checkPrompt(nodeId, promptId);
    } else if (message.type === "execution_interrupted") {
      failPrompt(nodeId, promptId, "任务已中断");
    } else if (message.type === "execution_error") {
      failPrompt(nodeId, promptId, data.exception_message || "执行失败");
    }
  }

  async function submitExecution(payload) {
    const response = await fetch("/infinite_canvas/api/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, clientId }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error((data && data.error) || `运行失败（${response.status}）`);
    }
    if (!data || !data.prompt_id) throw new Error("ComfyUI 未返回任务 id");
    return {
      promptId: data.prompt_id,
      // 工作流里带实时预览的节点 id，用来把 kj_preview_override 事件落到本节点
      previewNodes: (data.preview_nodes || []).map(String),
    };
  }

  function stopPolling(promptId) {
    const timer = pollers.get(promptId);
    if (timer) clearInterval(timer);
    pollers.delete(promptId);
  }

  function failPrompt(nodeId, promptId, message) {
    if (settledPrompts.has(promptId)) return;
    settledPrompts.add(promptId);
    stopPolling(promptId);
    promptNodes.delete(promptId);
    nodePrompts.delete(nodeId);
    forgetPrompt(promptId);
    const state = runStates[nodeId];
    if (state) {
      clearPreview(state);
      state.status = "error";
      state.error = message || "运行失败";
    }
    setTimeout(() => {
      if (runStates[nodeId]?.status === "error") delete runStates[nodeId];
    }, 4000);
  }

  // 文本产物不能内联在工作流节点上：预处理子节点跑出文本时，在它右侧单开一个文本节点，
  // 并连一条来源线；重跑复用 data.textNodeId 指向的那个，不重复堆节点
  function spawnTextResult(node, text) {
    const existing = node.data?.textNodeId
      ? nodes.value.find((item) => item.id === node.data.textNodeId)
      : null;
    if (existing) {
      existing.data.text = text;
      return existing.id;
    }
    const id = newId();
    const width = node.dimensions?.width || 320;
    nodes.value = nodes.value.concat([
      {
        id,
        type: "text",
        position: {
          x: Math.round((node.position?.x || 0) + width + 56),
          y: Math.round(node.position?.y || 0),
        },
        data: {
          ...baseData("文本节点"),
          title: nextTitle("文本"),
          // 文本节点不参与出图，工作流留空
          workflow: "",
          text,
          w: PROMPT_WIDTH,
          h: PROMPT_HEIGHT,
        },
      },
    ]);
    node.data.textNodeId = id;
    addEdge(node.id, null, id, null);
    return id;
  }

  // 文本产物：普通节点直接原地变成文本节点（保留 id、位置和已有连线），
  // 不再额外生成一个新节点；预处理派发的子节点要保持工作流节点，走 spawnTextResult 另开一个
  function convertNodeToText(nodeId, text) {
    const node = nodes.value.find((item) => item.id === nodeId);
    if (!node) return null;

    if (node.data?.fromPreprocess) {
      // 任务子节点跑出纯文本：这个节点自己就变成文本节点，不再留一个空的工作流节点；
      // 任务角标和来源标记保留，画布上还能看出它属于哪个任务，继承链也不会断
      const data = node.data;
      const replacement = {
        ...node,
        type: "text",
        data: {
          ...baseData("文本节点"),
          title: data.title || nextTitle("文本"),
          autoTitle: data.autoTitle !== false,
          workflow: "",
          text,
          w: PROMPT_WIDTH,
          h: PROMPT_HEIGHT,
          fromPreprocess: true,
          preprocessId: data.preprocessId,
          shotId: data.shotId,
          taskLabel: data.taskLabel,
        },
      };
      nodes.value = nodes.value.map((item) => (item.id === node.id ? replacement : item));
      return replacement.id;
    }

    const replacement = {
      id: node.id,
      type: "text",
      position: { ...node.position },
      selected: node.selected,
      data: {
        ...baseData("文本节点"),
        // 保留原节点名称，没有就按「文本n」
        title: node.data?.title || nextTitle("文本"),
        autoTitle: node.data?.autoTitle !== false,
        workflow: "",
        text,
        w: PROMPT_WIDTH,
        h: PROMPT_HEIGHT,
      },
    };
    nodes.value = nodes.value.map((item) => (item.id === node.id ? replacement : item));
    return replacement.id;
  }

  function finishPrompt(nodeId, promptId, images, texts) {
    if (settledPrompts.has(promptId)) return;
    settledPrompts.add(promptId);
    stopPolling(promptId);
    promptNodes.delete(promptId);
    nodePrompts.delete(nodeId);
    forgetPrompt(promptId);

    const state = runStates[nodeId];
    clearPreview(state);
    const items = itemsFromRefs(images);
    const text = (texts || [])
      .filter((value) => typeof value === "string" && value.trim())
      .join("\n\n");
    const target = nodes.value.find((item) => item.id === nodeId);

    // 还没手动改过名的节点：产物落定后用文件名当节点名
    if (target && items.length && target.data.autoTitle !== false) {
      target.data.title = items[0].name || "节点";
    }

    if (text) {
      if (items.length) {
        // 同时有素材和文本：素材照常进节点，文本另外成节点，不再塞进节点里显示
        if (target) {
          if (target.data?.fromPreprocess) {
            delete target.data.textResult;
            spawnTextResult(target, text);
          } else {
            target.data.textResult = text;
          }
        }
      } else {
        // 纯文本产物：节点本身改成文本节点
        convertNodeToText(nodeId, text);
      }
    }

    if (items.length) {
      // 分镜节点是原地重跑：新产物替换上一次的产物，避免节点素材无限累积
      if (target?.data?.fromPreprocess) {
        target.data.media = items;
        target.data.index = 0;
        fitNodeToFirstMedia(nodeId, items);
      } else {
        appendItems(nodeId, items);
      }
    }

    if (items.length || text) {
      if (state) state.status = "done";
      notifyDone();
    } else if (state) {
      state.status = "error";
      state.error = "工作流没有返回素材";
    }
    setTimeout(() => {
      if (runStates[nodeId]?.status !== "error") delete runStates[nodeId];
    }, 1000);
  }

  async function checkPrompt(nodeId, promptId) {
    if (settledPrompts.has(promptId) || !promptNodes.has(promptId)) return;
    let data = null;
    try {
      const response = await fetch(`/infinite_canvas/api/prompts/${encodeURIComponent(promptId)}`);
      data = await response.json().catch(() => null);
    } catch {
      return;
    }
    if (!data) return;
    if (data.status === "error") {
      failPrompt(nodeId, promptId, data.error);
      return;
    }
    if (data.status !== "done") {
      // 排队中还是执行中由 ComfyUI 队列给出，没开始前不显示假进度
      const state = runStates[nodeId];
      if (state) {
        state.status = data.status === "queued" ? "queued" : "running";
        state.position = Number(data.position) || 0;
      }
      return;
    }
    finishPrompt(nodeId, promptId, data.images || [], data.texts || []);
  }

  // 素材还在上传时，下游节点先以 uploading 状态占位；上传落定后由 trackPrompt 接管
  function markUploading(nodeId) {
    runStates[nodeId] = {
      status: "uploading",
      error: "",
      position: 0,
      promptId: "",
      startedAt: Date.now(),
    };
  }

  function clearUploading(nodeId) {
    if (runStates[nodeId]?.status === "uploading") delete runStates[nodeId];
  }

  // 节点是否还在活动：上传素材 / 等上游 / 排队 / 运行 / 刚完成还没同步下游
  const ACTIVE_STATUSES = new Set(["uploading", "waiting", "queued", "running", "done"]);

  function nodeBusy(nodeId) {
    const state = runStates[nodeId];
    if (state && ACTIVE_STATUSES.has(state.status)) return true;
    const node = nodes.value.find((item) => item.id === nodeId);
    if (!node) return false;
    // 没有运行状态但素材还在传，也算没准备好
    return [...(node.data.media || []), ...(node.data.inputMedia || [])].some(
      (item) => item && item.pending && uploadInFlight.has(item.id)
    );
  }

  // 上游还在活动时，下游节点先以 waiting 状态占位，上游结束后再提交
  function markWaiting(nodeId) {
    runStates[nodeId] = {
      status: "waiting",
      error: "",
      position: 0,
      promptId: "",
      startedAt: Date.now(),
    };
  }

  function clearWaiting(nodeId) {
    if (runStates[nodeId]?.status === "waiting") delete runStates[nodeId];
  }

  // 提交成功后先按"排队中"接管，第一次查询会立刻纠正成运行中。
  // startedAt 由调用方给出：刷新后恢复任务时沿用原来的提交时刻，计时不会从头开始
  function trackPrompt(nodeId, promptId, startAt = 0, previewNodes = []) {
    const startedAt = Number(startAt) || Date.now();
    promptNodes.set(promptId, nodeId);
    nodePrompts.set(nodeId, promptId);
    rememberPrompt(promptId, nodeId, startedAt);
    runStates[nodeId] = {
      status: "queued",
      error: "",
      position: 0,
      // 当前采样节点的真实步数（ComfyUI 的 value / max），没收到进度事件前都是 0
      stepValue: 0,
      stepMax: 0,
      promptId,
      // 工作流里带实时预览的节点 id（每次提交由后端带回）
      previewNodes: Array.isArray(previewNodes) ? previewNodes.map(String) : [],
      // 从提交开始计时（排队时间也算），界面显示已等/已用时长
      startedAt,
    };
    ensureSocket();

    // 刷新后恢复的任务没经过提交接口，补一次工作流里的预览节点映射。
    // 拿不到就不显示实时预览，不影响任务本身
    if (!runStates[nodeId].previewNodes.length) {
      const target = nodes.value.find((item) => item.id === nodeId);
      hydratePreviewNodes(nodeId, promptId, target?.data?.workflow);
    }

    const timer = setInterval(() => {
      // 不设超时：视频类任务可能跑一两个小时，只有 ComfyUI 明确返回结果才收尾，
      // 真要停就点【取消运行】，避免长任务被误判失败
      checkPrompt(nodeId, promptId);
    }, 2500);
    pollers.set(promptId, timer);

    setTimeout(() => checkPrompt(nodeId, promptId), 800);
  }

  // 重新进入画布后把 ComfyUI 里仍在跑的任务挂回节点：排队/运行中的继续跟进进度，
  // 期间已经跑完的把产物补进节点；ComfyUI 里查不到的（重启过 / 被清理）直接丢弃映射
  async function restoreRunStates() {
    const map = readPromptMap();
    const pending = [];
    let changed = false;
    for (const [promptId, entry] of Object.entries(map)) {
      const startedAt = Number(entry?.startedAt) || 0;
      const valid =
        entry?.scope === runScope &&
        Date.now() - startedAt < RESTORE_MAX_AGE &&
        nodes.value.some((node) => node.id === entry?.nodeId);
      if (!valid) {
        delete map[promptId];
        changed = true;
        continue;
      }
      pending.push([promptId, entry.nodeId, startedAt]);
    }
    if (changed) writePromptMap(map);
    if (!pending.length) return;

    // 先跟 ComfyUI 核对一遍，只恢复它还在跟踪的任务，避免恢复出永远跑不完的假状态
    let known = null;
    try {
      const response = await fetch("/infinite_canvas/api/queue/history?limit=200");
      const data = await response.json();
      known = new Set(
        [...(data.running || []), ...(data.pending || []), ...(data.items || [])].map(
          (item) => item.promptId
        )
      );
    } catch {
      // ComfyUI 连不上时先按队列里的记录恢复，轮询会继续纠错
      known = null;
    }

    for (const [promptId, nodeId, startedAt] of pending) {
      if (known && !known.has(promptId)) {
        forgetPrompt(promptId);
        continue;
      }
      trackPrompt(nodeId, promptId, startedAt);
    }
  }

  // 先清本地状态（同步执行，删除节点时可以立即生效），返回要取消的任务 id
  function clearRunState(nodeId) {
    const state = runStates[nodeId];
    const promptId = state?.promptId || nodePrompts.get(nodeId) || "";
    if (promptId) {
      settledPrompts.add(promptId);
      stopPolling(promptId);
      promptNodes.delete(promptId);
      forgetPrompt(promptId);
    }
    nodePrompts.delete(nodeId);
    clearPreview(state);
    delete runStates[nodeId];
    return promptId;
  }

  // 运行中的任务中断执行，排队中的任务移出队列
  async function abortPrompt(nodeId) {
    const promptId = clearRunState(nodeId);
    if (!promptId) return "";
    try {
      const response = await fetch("/infinite_canvas/api/queue/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt_id: promptId }),
      });
      const data = await response.json().catch(() => null);
      return (data && data.action) || "";
    } catch {
      return "";
    }
  }

  // 日志面板里中断运行中 / 移除排队中的任务后，画布上对应节点的状态要一起复位，
  // 两边是不同的组件，用事件把 prompt id 传过来
  function onQueueAbort(event) {
    const promptId = event.detail?.promptId;
    if (!promptId) return;
    const nodeId = promptNodes.get(promptId);
    if (nodeId) clearRunState(nodeId);
  }
  window.addEventListener("infinite-canvas:queue-abort", onQueueAbort);

  onScopeDispose(() => {
    window.removeEventListener("keydown", onCopyPasteKey);
    window.removeEventListener("keydown", onDeleteKey);
    window.removeEventListener("mousemove", trackConnectPointer);
    window.removeEventListener("touchmove", trackConnectPointer);
    window.removeEventListener("infinite-canvas:queue-abort", onQueueAbort);
    offConnect();
    offConnectStart();
    offConnectEnd();
    offNodeDragStart();
    offNodeDragStop();
    for (const timer of pollers.values()) clearInterval(timer);
    pollers.clear();
    if (socket) socket.close();
  });

  // 编辑产物（裁切 / 扩图 / 宫格）先上传成 input 素材，再作为节点内容
  async function uploadAsset(blob, name) {
    const filename = name || "edit.png";
    const file = new File([blob], filename, { type: blob.type || "image/png" });
    return uploadFile(file, guessKind(filename));
  }

  // 编辑结果覆盖节点里的某张素材：保留原 id，堆叠位置不变
  function replaceMediaItem(nodeId, i, item) {
    const node = nodes.value.find((entry) => entry.id === nodeId);
    if (!node) return false;
    const list = node.data.media || [];
    if (!list[i]) return false;
    node.data.media = list.map((old, k) => (k === i ? { ...item, id: old.id } : old));
    return true;
  }

  // 在源节点旁边建一个不连线的新节点（宫格切分 / 拼接的产物）
  function spawnDetachedNode(sourceId, items = []) {
    const source = nodes.value.find((item) => item.id === sourceId);
    if (!source) return null;

    captureUndo(true);
    const x = Math.round(source.position.x + NODE_WIDTH + 80);
    let y = Math.round(source.position.y);
    // 与已有节点重叠时继续向下排开
    while (
      nodes.value.some(
        (node) => Math.abs(node.position.x - x) < 40 && Math.abs(node.position.y - y) < NODE_HEIGHT
      )
    ) {
      y += NODE_HEIGHT + 40;
    }

    nodeSeq += 1;
    const id = String(nodeSeq);
    nodes.value = [
      ...nodes.value,
      {
        id,
        type: "workflow",
        position: { x, y },
        data: {
          ...baseData(`${nodeSeq}`),
          title: items[0]?.name || "节点",
          autoTitle: false,
          media: items,
          index: 0,
        },
      },
    ];
    if (items.length) fitNodeToFirstMedia(id, items);
    return id;
  }

  // 把节点里的一张素材拖到画布空白处：用这张素材新建一个不连线的节点
  function spawnMediaNodeAt(sourceId, i, clientX, clientY) {
    const source = flow.findNode(sourceId);
    const item = source?.data?.media?.[i];
    if (!source || !item) return null;

    captureUndo(true);
    const point = flow.screenToFlowCoordinate({ x: clientX, y: clientY });
    nodeSeq += 1;
    const id = String(nodeSeq);
    // 同样走增量添加，避免 Vue Flow 因整体替换数组而重建全部图节点
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: {
          x: Math.round(point.x - NODE_WIDTH / 2),
          y: Math.round(point.y - NODE_HEIGHT / 2),
        },
        data: {
          ...baseData(`${nodeSeq}`),
          title: item.name || "节点",
          autoTitle: false,
          workflow: source.data.workflow || defaultWorkflow(),
          // 素材是复制出来的，id 重新生成，避免和源节点在同一上游上被去重；
          // 还在上传的素材保留原 id，等它上传完再按 id 同步引用
          media: [{ ...item, id: item.pending || !item.ref ? item.id : newId() }],
          index: 0,
        },
      },
    ]);
    fitNodeToFirstMedia(id, [item]);
    return id;
  }

  // 从资产库拖进画布：在落点新建一个只带这批素材的节点
  function spawnItemsNodeAt(items, clientX, clientY) {
    if (!items || !items.length) return null;

    captureUndo(true);
    const point = flow.screenToFlowCoordinate({ x: clientX, y: clientY });
    nodeSeq += 1;
    const id = String(nodeSeq);
    // 同样走增量添加，避免 Vue Flow 因整体替换数组而重建全部图节点
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: {
          x: Math.round(point.x - NODE_WIDTH / 2),
          y: Math.round(point.y - NODE_HEIGHT / 2),
        },
        data: {
          ...baseData(`${nodeSeq}`),
          title: items[0]?.name || "节点",
          autoTitle: false,
          media: items,
          index: 0,
        },
      },
    ]);
    // 资产拖进画布：按第一张素材的比例撑开节点
    fitNodeToFirstMedia(id, items);
    return id;
  }

  // 划线切断连线：一次断多条算一步撤销
  function cutEdges(ids) {
    if (!ids || !ids.length) return 0;
    captureUndo(true);
    flow.removeEdges(ids);
    return ids.length;
  }

  // ------------------------------------------------------------ 预处理
  // 创建下游节点时要把分镜提示词写进工作流第一个文本字段。
  // 字段定义统一走 useWorkflowFields 的共用缓存，它自己监听 workflows-changed 作废
  const fetchWorkflowFields = loadWorkflowFields;

  // 分镜下游节点的落位：没勾「继承」的分镜在预处理节点右侧一列往下排；
  // 勾了的分镜接在前一个分镜节点右侧偏下，形成斜向串联
  function shotNodePosition(source, index, prevNode = null) {
    if (prevNode) {
      const prevW = Math.max(NODE_WIDTH, Number(prevNode.data?.w) || NODE_WIDTH);
      return {
        x: Math.round(prevNode.position.x + prevW + 88),
        y: Math.round(prevNode.position.y + 56),
      };
    }
    const sourceW = Math.max(PREPROCESS_WIDTH, Number(source.data?.w) || PREPROCESS_WIDTH);
    const x = Math.round(source.position.x + sourceW + 88);
    const y = Math.round(
      placeClearBelow(
        x,
        Math.round(source.position.y + index * (NODE_HEIGHT + NODE_GAP_Y)),
        NODE_WIDTH,
        NODE_HEIGHT,
        source.id
      )
    );
    return { x, y };
  }

  // 为一个分镜新建普通节点：分镜素材作为它的上游素材，自己直接跑工作流、产物回填自身
  function createShotNode(preprocessId, shot, index, prevNode = null) {
    const source = flow.findNode(preprocessId);
    if (!source) return "";
    nodeSeq += 1;
    const id = String(nodeSeq);
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: shotNodePosition(source, index, prevNode),
        data: {
          ...baseData(`任务 ${index + 1}`),
          // 任务角标单独显示，节点名走普通节点的「节点n」
          title: nextTitle("节点"),
          workflow: shot.workflow || defaultWorkflow(),
          params: JSON.parse(JSON.stringify(shot.params || {})),
          randomFields: JSON.parse(JSON.stringify(shot.randomFields || {})),
          // 分镜素材只进上游素材，节点自身媒体留给运行产物
          media: [],
          index: 0,
          inputMedia: (shot.media || []).map((item) => ({ ...item, sourceId: preprocessId })),
          // 标记来源：重新运行时复用同一个节点，不再派生子节点
          fromPreprocess: true,
          preprocessId,
          shotId: shot.id,
          // 画布上标识这个节点属于哪个任务
          taskLabel: `任务 ${index + 1}`,
        },
      },
    ]);
    addEdge(preprocessId, null, id, null);
    return id;
  }

  // 复用的分镜节点如果连线被用户删掉了，运行前补回来
  function ensureShotEdge(preprocessId, targetId) {
    if (edges.value.some((edge) => edge.source === preprocessId && edge.target === targetId)) {
      return;
    }
    addEdge(preprocessId, null, targetId, null);
  }

  // 分镜改了素材 / 工作流 / 参数后，重新运行要同步到已存在的分镜节点。
  // 分镜素材始终作为上游素材，节点自身媒体保留上一次的产物直到新结果落定
  function applyShotToNode(target, shot, preprocessId, index = NaN) {
    const data = target.data || (target.data = {});
    data.workflow = shot.workflow || defaultWorkflow();
    data.params = JSON.parse(JSON.stringify(shot.params || {}));
    data.randomFields = JSON.parse(JSON.stringify(shot.randomFields || {}));
    // 来自其他上游（例如上一分镜的产物）的素材原样保留
    const inherited = (data.inputMedia || []).filter((item) => item.sourceId !== preprocessId);
    const shotIds = new Set((shot.media || []).map((item) => item.id));
    data.inputMedia = [
      ...(shot.media || []).map((item) => ({ ...item, sourceId: preprocessId })),
      ...inherited,
    ];
    // 旧版把分镜素材当成节点自身媒体，这里清掉，避免和上游素材重复
    data.media = (data.media || []).filter((item) => !shotIds.has(item.id));
    data.index = 0;
    data.fromPreprocess = true;
    data.preprocessId = preprocessId;
    data.shotId = shot.id;
    if (Number.isFinite(index)) data.taskLabel = `任务 ${index + 1}`;
  }

  // 把分镜提示词写进工作流暴露的第一个文本字段；没有文本字段时留在 promptDraft
  async function applyShotPrompt(target, shot) {
    const prompt = shot.prompt || "";
    target.data.promptDraft = prompt;
    if (!prompt || !target.data.workflow) return;
    const fields = await fetchWorkflowFields(target.data.workflow);
    const field = fields.find((item) => item.type === "textarea" || item.type === "text");
    if (!field) return;
    // 拉字段期间节点可能已被删掉
    const alive = flow.findNode(target.id);
    if (!alive) return;
    const params = { ...(alive.data.params || {}) };
    params[field.nodeId] = { ...(params[field.nodeId] || {}), [field.key]: prompt };
    alive.data.params = params;
  }

  // ComfyUI 的图片/音频输入用的是 "子目录/文件名" 这种相对路径
  function shotFileName(ref) {
    if (!ref?.filename) return "";
    return ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;
  }

  function shotRandomInt(field) {
    const min = Number(field.min ?? 0);
    const max = Number(field.max ?? 4294967295);
    const lo = Number.isFinite(min) ? Math.max(0, Math.ceil(min)) : 0;
    const hi = Number.isFinite(max) && max >= lo ? Math.floor(max) : 4294967295;
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  // 分镜节点提交时的字段取值：媒体字段从分镜素材解析，随机字段每次刷新
  function resolveShotField(data, field, media) {
    const fallback = field.default === undefined || field.default === null ? "" : field.default;
    const stored = data.params?.[field.nodeId]?.[field.key];
    const value = stored === undefined ? fallback : stored;
    if (field.type === "image" || field.type === "audio" || field.type === "video") {
      const item = media.find((entry) => entry.kind === field.type && entry.ref?.filename);
      return item ? shotFileName(item.masked?.ref || item.ref) : fallback;
    }
    if (field.type === "image_list") {
      const names = media
        .filter((entry) => entry.kind === "image" && entry.ref?.filename)
        .map((entry) => shotFileName(entry.masked?.ref || entry.ref));
      if (!names.length) return fallback;
      return typeof field.default === "string" ? JSON.stringify(names) : names;
    }
    if (field.type === "random") {
      // 和普通节点一致：默认每次运行重新取，骰子固定后才用存下来的值
      if (data.randomFields?.[field.id] === false) return value;
      return shotRandomInt(field);
    }
    return value;
  }

  // 分镜节点这一轮的运行 Promise：提交完就 resolve，失败则 reject
  const shotRuns = new Map();

  // 上游里还在忙的节点：正在运行 / 排队 / 上传，或者这一轮刚被派发还没提交完
  function busyUpstreamsOf(nodeId) {
    return edges.value
      .filter((edge) => edge.target === nodeId)
      .map((edge) => edge.source)
      .filter((id) => nodeBusy(id) || shotRuns.has(id));
  }

  // 勾了「继承」的任务要接着用上一个任务的文本产物（比如反推出来的提示词）：
  // 找到等待边指向上游任务，再取它的文本（纯文本时上游自己就是文本节点），
  // 并补一条 文本 → 本节点 的连线
  function inheritedTextSource(nodeId) {
    const waitEdge = edges.value.find((edge) => edge.target === nodeId && edge.data?.wait);
    if (!waitEdge) return null;
    const prev = flow.findNode(waitEdge.source);
    if (!prev) return null;
    const textNode =
      prev.type === "text"
        ? prev
        : prev.data?.textNodeId
          ? flow.findNode(prev.data.textNodeId)
          : null;
    if (!textNode) return null;
    // 上游自己就是文本节点时，等待边本身就是那条来源连线
    if (textNode.id !== nodeId && !edges.value.some((edge) => edge.source === textNode.id && edge.target === nodeId)) {
      addEdge(textNode.id, null, nodeId, null);
    }
    return textNode;
  }

  // 任务子节点上一轮跑出纯文本会变成文本节点；重新派发前还原成工作流节点，
  // 工作流 / 参数随后由 applyShotToNode 从任务里重新写回
  function restoreShotNode(node) {
    const data = node.data || {};
    const restored = {
      ...node,
      type: "workflow",
      data: {
        ...baseData("节点"),
        title: data.title || nextTitle("节点"),
        autoTitle: data.autoTitle !== false,
        fromPreprocess: true,
        preprocessId: data.preprocessId,
        shotId: data.shotId,
        taskLabel: data.taskLabel,
        media: [],
        index: 0,
      },
    };
    nodes.value = nodes.value.map((item) => (item.id === node.id ? restored : item));
    return restored;
  }

  // 上游没结束就先挂"等待中"，等全部空闲再提交（和画布上手动点运行的等待流程一致）。
  // 返回 false 表示等待期间被中断 / 节点被删，这次不再提交。
  // 不设超时：上游可能是跑两小时的视频任务，提前放开会让下游拿不到它的产物
  async function waitUpstreamsFree(nodeId) {
    if (!busyUpstreamsOf(nodeId).length) return true;
    markWaiting(nodeId);
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const gone = !flow.findNode(nodeId);
        // 等待期间被手动中断：等待状态已被清掉，直接放弃这次提交
        const cancelled = runStates[nodeId]?.status !== "waiting";
        const idle = !busyUpstreamsOf(nodeId).length;
        if (gone || cancelled || idle) {
          clearInterval(timer);
          resolve(!cancelled);
        }
      }, 300);
    });
  }

  // 跑一个分镜节点：分镜素材是它的上游素材（inputMedia），节点直接提交自己的工作流，
  // 产物回填到它自己；不再派生中间节点。预处理节点最多有几十个分镜，
  // 所以直接在这里提交，不依赖节点组件是否在视口内渲染。
  // gate：本轮上一个任务的提交 Promise，用来保证提交顺序和任务顺序一致
  async function runShotNode(nodeId, gate = null) {
    const node = flow.findNode(nodeId);
    if (!node) return;
    const workflow = node.data.workflow;
    if (!workflow) throw new Error("任务还没有选择工作流");

    try {
      // 勾了"等待上一个分镜"的分镜节点会有一条来自上一分镜的连线：
      // 上游还在跑就先进入等待态，跑完再拿它的产物提交
      if (!(await waitUpstreamsFree(nodeId))) return;
      if (!flow.findNode(nodeId)) return;

      // 等上一个任务真正提交出去再提交自己，避免字段请求慢的任务被后面的插队
      if (gate) await gate;
      if (!flow.findNode(nodeId)) return;

      const media = node.data.inputMedia || [];
      const uploadIds = media
        .filter((item) => item.pending && item.id)
        .map((item) => item.id);
      if (uploadIds.length) {
        markUploading(nodeId);
        await waitForUploads(uploadIds);
        clearUploading(nodeId);
        const failed = media.find((item) => item.error);
        if (failed) throw new Error(`素材「${failed.name}」上传失败，请重试`);
      }

      const fields = await fetchWorkflowFields(workflow);
      const params = {};
      for (const field of fields) {
        params[field.nodeId] = params[field.nodeId] || {};
        params[field.nodeId][field.key] = resolveShotField(node.data, field, media);
      }

      // 继承了上一个任务：把它的文本产物（反推结果）拼到本任务的提示词前面，
      // 和普通节点的「上游文本节点」表现一致
      const upstreamText = String(inheritedTextSource(nodeId)?.data?.text || "").trim();
      if (upstreamText) {
        const field = fields.find((item) => item.type === "textarea" || item.type === "text");
        if (field) {
          params[field.nodeId] = params[field.nodeId] || {};
          params[field.nodeId][field.key] = [upstreamText, params[field.nodeId][field.key]]
            .filter((value) => value != null && String(value).trim() !== "")
            .join("\n");
        }
      }

      // 拉字段 / 等上传期间节点可能已被删掉
      if (!flow.findNode(nodeId)) return;

      // 和普通节点一致：把上游素材里的图片按顺序交给工作流的载图节点
      const imageRefs = media
        .filter((item) => item.kind === "image" && item.ref?.filename)
        .map((item) => {
          const ref = item.masked?.ref || item.ref;
          return {
            filename: ref.filename,
            subfolder: ref.subfolder || "",
            type: ref.type || "input",
          };
        });
      const { promptId, previewNodes } = await submitExecution({ workflow, params, imageRefs });
      trackPrompt(nodeId, promptId, 0, previewNodes);
    } catch (error) {
      clearWaiting(nodeId);
      clearUploading(nodeId);
      throw error;
    }
  }

  // 派发一个分镜（不阻塞），Promise 存起来供等待开关使用。
  // 必须在派发循环里同步调用：继承任务判断上游是否在忙，靠的就是这里的登记
  function dispatchShot(nodeId, gate = null) {
    const running = runShotNode(nodeId, gate);
    shotRuns.set(nodeId, running);
    running
      .catch(() => {})
      .finally(() => {
        if (shotRuns.get(nodeId) === running) shotRuns.delete(nodeId);
      });
    return running;
  }

  // 等分镜这一轮真正跑完：先等提交，再等节点自身的运行态结束。
  // 不设超时，长任务（视频类）跑多久就等多久，取消时状态会被清掉自然退出
  async function waitShotSettled(nodeId) {
    const running = shotRuns.get(nodeId);
    if (running) {
      try {
        await running;
      } catch {
        // 提交失败就不用再等运行态了
      }
    }
    if (!flow.findNode(nodeId)) return;

    const isActive = () => {
      const state = runStates[nodeId];
      return !!state && ["uploading", "waiting", "queued", "running"].includes(state.status);
    };
    while (isActive()) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  function setPreprocessState(nodeId, patch) {
    preprocessStates[nodeId] = { ...(preprocessStates[nodeId] || {}), ...patch };
  }

  // 每次派发一个令牌：取消时把令牌作废，正在等待的旧流程不再回写状态
  const preprocessRuns = new Map();

  // 取消派发：分镜节点里运行中的中断执行、排队中的移出队列、等待中的直接放弃；
  // 已经产出的节点和素材保留不动
  async function cancelPreprocess(nodeId) {
    preprocessRuns.delete(nodeId);
    const source = flow.findNode(nodeId);
    delete preprocessStates[nodeId];
    if (!source) return;
    const tasks = [];
    for (const shot of source.data.shots || []) {
      const id = shot.nodeId;
      if (!id || !flow.findNode(id)) continue;
      const status = runStates[id]?.status;
      if (status === "waiting" || status === "uploading") {
        // 还没提交给 ComfyUI，本地状态直接清掉即可
        clearWaiting(id);
        clearUploading(id);
        continue;
      }
      tasks.push(abortPrompt(id));
    }
    await Promise.allSettled(tasks);
  }

  // 等待开关用连线表达：勾选的分镜节点连到上一个分镜节点，
  // 这样它走的就是画布现有的"上游跑完再提交"流程，预处理节点不参与排队控制
  function syncWaitEdges(preprocessId, entries) {
    const desired = new Set();
    for (let i = 1; i < entries.length; i += 1) {
      if (entries[i].wait) desired.add(`${entries[i - 1].id}->${entries[i].id}`);
    }
    const isWaitEdge = (edge) => {
      if (!edge.data?.wait) return false;
      const from = flow.findNode(edge.source);
      const to = flow.findNode(edge.target);
      return from?.data?.preprocessId === preprocessId && to?.data?.preprocessId === preprocessId;
    };
    const obsolete = new Set();
    for (const edge of edges.value) {
      if (!isWaitEdge(edge)) continue;
      if (!desired.has(`${edge.source}->${edge.target}`)) obsolete.add(edge.id);
    }
    if (obsolete.size) edges.value = edges.value.filter((edge) => !obsolete.has(edge.id));

    for (const pair of desired) {
      const [sourceId, targetId] = pair.split("->");
      const exists = edges.value.some(
        (edge) => edge.source === sourceId && edge.target === targetId
      );
      if (!exists) {
        edgeSeq += 1;
        edges.value = [
          ...edges.value,
          {
            id: `e${edgeSeq}`,
            type: "canvas",
            source: sourceId,
            sourceHandle: null,
            target: targetId,
            targetHandle: null,
            data: { wait: true },
          },
        ];
      }
      // 继承：把上一个任务节点的当前产物挂进下游节点的上游素材。
      // 这里直接写 edges 绕过了画布的连线继承逻辑，必须手动补一次，
      // 否则继承的分镜（比如前两个任务已锁定、后加的任务）提交时拿不到上游产物
      inheritMedia(sourceId, targetId);
    }
  }

  // 预处理节点运行：按分镜建立 / 复用节点，然后一次性全部派发。
  // 等待开关由分镜节点之间的连线 + 节点自身等待流程处理，这里只负责编排
  async function runPreprocess(nodeId) {
    const source = flow.findNode(nodeId);
    if (!source || preprocessStates[nodeId]?.status === "running") return;

    // 本次派发的令牌：取消后旧流程不再继续派发或回写状态
    const token = {};
    preprocessRuns.set(nodeId, token);
    const isCancelled = () => preprocessRuns.get(nodeId) !== token;

    const shots = source.data.shots || [];
    const picked = [];
    for (let i = 0; i < shots.length; i += 1) {
      const shot = shots[i];
      // 不限制素材/提示词：空分镜也派发，直接按工作流出图；已锁定的任务不需要工作流
      if (!shot.workflow && !shot.locked) {
        setPreprocessState(nodeId, {
          status: "error",
          message: `任务 ${i + 1} 还没有选择工作流`,
        });
        return;
      }
      picked.push({ shot, index: i });
    }
    if (!picked.length) {
      setPreprocessState(nodeId, { status: "error", message: "请先添加任务" });
      return;
    }

    setPreprocessState(nodeId, {
      status: "running",
      total: picked.length,
      sent: 0,
      message: "",
    });

    try {
      // 1) 先保证每个分镜都有一个节点：存在就复用，不存在就新建。
      // 分镜素材写进节点的上游素材，节点自己跑工作流、产物回填自身
      const nextShots = shots.map((shot) => ({ ...shot }));
      const entries = [];
      // 上一个已派发的分镜节点：勾了「继承」的分镜要排在它右侧偏下
      let prevTarget = null;
      for (const { shot, index } of picked) {
        if (!flow.findNode(nodeId)) return;
        const chainFrom = shot.wait ? prevTarget : null;
        const existed = !!(shot.nodeId && flow.findNode(shot.nodeId));
        const targetId = existed ? shot.nodeId : createShotNode(nodeId, shot, index, chainFrom);
        let target = flow.findNode(targetId);
        if (!target) throw new Error("分镜节点创建失败");
        // 已锁定且节点还在：保留上一次的产物，不清理也不重新提交
        const skip = !!shot.locked && existed;
        // 上一轮跑出纯文本的任务已经变成文本节点，重新派发前先还原成工作流节点
        if (!skip) target = restoreShotNode(target);
        if (skip) {
          target.data.taskLabel = `任务 ${index + 1}`;
        } else {
          // 重新派发前先清掉上一次产出的素材，避免新旧混在一起
          if ((target.data.media || []).length) {
            target.data.media = [];
            target.data.index = 0;
          }
          if (chainFrom) {
            const prevW = Math.max(NODE_WIDTH, Number(chainFrom.data?.w) || NODE_WIDTH);
            // 还没排到上一个分镜节点右侧（首次串接 / 旧版同列节点）时重新落位，
            // 已经串好的节点保留用户手动拖动的位置
            const placedRight = (Number(target.position?.x) || 0) >= chainFrom.position.x + prevW;
            if (!existed || !placedRight) {
              target.position = shotNodePosition(source, index, chainFrom);
              layoutRevision.value += 1;
            }
          }
          applyShotToNode(target, shot, nodeId, index);
          await applyShotPrompt(target, shot);
        }
        ensureShotEdge(nodeId, targetId);
        const at = nextShots.findIndex((item) => item.id === shot.id);
        if (at >= 0) nextShots[at].nodeId = targetId;
        entries.push({ id: targetId, wait: !!shot.wait, locked: skip });
        prevTarget = target;
      }
      // 写回分镜对应的节点 id，刷新画布后还能继续复用
      const alive = flow.findNode(nodeId);
      if (alive) alive.data.shots = nextShots;

      // 2) 等待开关落成节点之间的连线，然后把所有分镜节点一次性派发出去：
      // 勾了等待的节点自己会挂"等待中"，等上游跑完再提交；没勾的直接并行排队
      syncWaitEdges(nodeId, entries);
      if (isCancelled()) return;

      const active = entries.filter((entry) => !entry.locked);
      setPreprocessState(nodeId, { total: active.length, sent: 0 });

      let failedMessage = "";
      let sentCount = 0;
      // 提交顺序跟任务顺序一致：没勾「继承」的任务依次提交上一个的提交完成；
      // 勾了继承的任务本来就自己等上游，不占这条链，避免把后面的任务堵住。
      // 注意这里必须同步派发所有任务，继承任务要靠 shotRuns 判断上游是否在忙
      let submitGate = Promise.resolve();
      for (const entry of active) {
        if (isCancelled()) return;
        if (!flow.findNode(entry.id)) continue;
        sentCount += 1;
        setPreprocessState(nodeId, { sent: sentCount });
        const running = entry.wait
          ? dispatchShot(entry.id)
          : dispatchShot(entry.id, submitGate);
        if (!entry.wait) submitGate = running.catch(() => {});
        running.catch((error) => {
          if (isCancelled()) return;
          if (!failedMessage) {
            failedMessage = (error && error.message) || "运行失败";
            setPreprocessState(nodeId, { status: "error", message: failedMessage });
          }
        });
      }
      // 提交是异步的，等所有提交都落定再决定最终状态
      await Promise.allSettled([...shotRuns.values()]);
      if (isCancelled() || failedMessage) return;

      // 保持"派发中"直到所有下游节点跑完，避免重复点击并发提交
      await Promise.allSettled(active.map((entry) => waitShotSettled(entry.id)));
      if (isCancelled() || failedMessage) return;

      if (flow.findNode(nodeId)) {
        const skipped = entries.length - active.length;
        const message = !active.length
          ? "全部任务已完成并锁定"
          : skipped
            ? `已跳过 ${skipped} 个锁定任务`
            : "";
        setPreprocessState(nodeId, { status: "done", message });
        setTimeout(() => {
          if (preprocessStates[nodeId]?.status === "done") delete preprocessStates[nodeId];
        }, 2500);
      }
    } catch (error) {
      if (isCancelled()) return;
      setPreprocessState(nodeId, {
        status: "error",
        message: (error && error.message) || "运行失败",
      });
    }
  }

  // 屏幕坐标 -> 画布坐标（右键菜单位置换算）
  function canvasPoint(clientX, clientY) {
    return flow.screenToFlowCoordinate({ x: clientX, y: clientY });
  }

  // 框选手势的修饰键：Vue Flow 靠 selectionKeyCode 决定「按住哪个键拖出选框」。
  // 用户在快捷键面板里改了「Shift + 拖拽」的修饰键，这里要跟着变
  const selectionKeyCode = computed(() => gestureKeyCode("canvas.selectBox") || "Shift");

  // 删除节点是 Vue Flow 自己执行的（我们只抢在前面存一份撤销快照），
  // 所以「删除选中节点」的键位也得同步给它，不然改键只改了一半
  const deleteKeyCode = computed(() => flowKeyCodes("canvas.delete"));

  return {
    nodes,
    edges,
    selectionKeyCode,
    deleteKeyCode,
    connectSnap,
    connectedSources,
    connectedTargets,
    boxSelectedIds,
    visibleNodeIds,
    viewport,
    layoutRevision,
    runStates,
    preprocessStates,
    edgeFlow,
    toggleEdgeFlow,
    submitExecution,
    trackPrompt,
    restoreRunStates,
    setRunScope,
    abortPrompt,
    onDblClick,
    importMedia,
    appendMedia,
    appendItems,
    setNodeMedia,
    mediaDropTarget,
    mediaDrag,
    mediaDragOverAgent,
    appendFilesToShot,
    spawnChildNode,
    spawnPreprocessNode,
    spawnTimelineNode,
    spawnPromptNode,
    spawnPromptNodeAt,
    setNodePrompt,
    writeParams,
    renameNode,
    findNode,
    findNodeByTitle,
    runPreprocess,
    cancelPreprocess,
    createShot,
    canvasPoint,
    addNode,
    slotInView,
    runShotNode,
    ensureWorkflows,
    addEdge,
    inheritMedia,
    duplicateNode,
    duplicateNodeCopy,
    deleteNode,
    spawnMediaNodeAt,
    spawnItemsNodeAt,
    itemsFromRefs,
    setPastePointer,
    clearPastePointer,
    uploadAsset,
    retryUpload,
    waitForUploads,
    markUploading,
    clearUploading,
    markWaiting,
    clearWaiting,
    nodeBusy,
    replaceMediaItem,
    spawnDetachedNode,
    exportCanvas,
    loadCanvas,
    resetCanvas,
    focusNode,
    fitCanvas,
    locateByTitle,
    captureUndo,
    undo,
    cutEdges,
  };
}
