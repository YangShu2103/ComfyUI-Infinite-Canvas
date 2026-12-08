/**
 * AI 助手的多会话状态：会话列表、当前会话消息、流式请求句柄都在模块级，
 * 面板关闭再打开时状态还在（刷新页面从后端重新加载会话列表）。
 */
import { ref } from "vue";

export const sessions = ref([]); // [{id, name, updated, count}]
export const currentId = ref(""); // 当前会话 id，空串表示还没建
export const messages = ref([]); // 当前会话的消息 [{role, text, images?, error?, results?}]
export const streaming = ref(false);
export const loaded = ref(false);
// 输入区状态也放模块级：面板是 v-if 挂载的，收起再打开组件会重建，
// 放在组件里的话「打字打到一半收一下面板」草稿和待发附件就没了。
// 草稿属于当前这条对话，所以切换 / 新建会话时清空（clearComposer）。
export const draft = ref("");
// 待发送附件：[{ id, kind: image|video|audio|text, name, url, dataUrl?, ref?, text?, size?, lines? }]
// 图片走 data URL（随消息发给视觉模型）；视频 / 音频先传到 ComfyUI 的 input 目录，
// 消息里只留 {filename, subfolder, type} 引用，避免把几十 MB 的 base64 塞进对话；
// text 是粘贴进来的长文本，正文随消息发出去，刷新后靠会话里存的那份还原
export const pendingFiles = ref([]);
// 最近一次请求的上下文用量（后端每轮推一次）：{ prompt, limit, parts: {system, tools, messages} }
export const usage = ref(null);

// 用量按会话缓存到 localStorage：刷新页面内存状态就没了，不读回来的话
// 输入框那一行会从 4.6K 变成 0——看着像「刚才那轮没算」，其实是没存
const USAGE_KEY = "infinite_canvas.agent.usage.";

export function rememberUsage(value) {
  const id = currentId.value;
  if (!id || !value) return;
  try {
    localStorage.setItem(USAGE_KEY + id, JSON.stringify(value));
  } catch {
    /* 隐私模式 / 配额满：不影响本次会话内的显示 */
  }
}

export function restoreUsage(id) {
  if (!id) {
    usage.value = null;
    return;
  }
  try {
    const raw = localStorage.getItem(USAGE_KEY + id);
    usage.value = raw ? JSON.parse(raw) : null;
  } catch {
    usage.value = null;
  }
}

export function clearComposer() {
  draft.value = "";
  pendingFiles.value = [];
}
// 当前会话的历史是否已经真的从后端读回来了。
// 刷新后如果读取失败，这个标记停在 false，此时**绝不允许落盘**：
// 否则会把只有几条新消息的列表整份覆盖上去，把服务端的旧对话冲掉。
export const messagesLoaded = ref(true);

// 「用户刚点了新建对话」：currentId 空着，但这不代表「还没选会话」，而是「就要一条空对话」。
// loadSessions 里「currentId 为空就选最近一个」的逻辑必须认这个标记，否则关掉面板再打开
// （onMounted 会重新 loadSessions + switchSession）会把上一个会话灌回来，看着像新建没生效。
// 存一份到 sessionStorage：刷新页面也还是这条新对话，不然 F5 一下又回到旧会话
const FRESH_KEY = "infinite_canvas.agent.fresh";

function _readFresh() {
  try {
    return sessionStorage.getItem(FRESH_KEY) === "1";
  } catch {
    // 隐私模式 / 禁用存储时退回纯内存标记
    return false;
  }
}

export const freshSession = ref(_readFresh());

function setFresh(value) {
  freshSession.value = !!value;
  try {
    if (value) sessionStorage.setItem(FRESH_KEY, "1");
    else sessionStorage.removeItem(FRESH_KEY);
  } catch {
    /* 存不进去也不影响本次会话内的行为 */
  }
}

// ------------------------------------------------------------ 生成产物地址
// 生成只在 ComfyUI 的 output 目录里留文件，前端拿到的是 {filename, subfolder, type}：
// 原图走 /view，缩略图走后端的缩略图接口（和画布素材同一套规则）
export function viewUrlOf(ref, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || ref.name || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "output",
  });
  if (version) params.set("v", String(version));
  return `/view?${params.toString()}`;
}

export function thumbUrlOf(ref, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || ref.name || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "output",
    size: "640",
    tv: "2",
  });
  if (version) params.set("v", String(version));
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

/** 落盘的 refs -> 可渲染的产物（刷新页面 / 切会话后靠它把图还原出来） */
export function resultsFromRefs(results) {
  return (results || []).map((res) => {
    const refs = res.refs || [];
    return {
      label: res.label || res.workflow || "",
      workflow: res.workflow || "",
      refs,
      items: refs.map((ref) => ({
        name: ref.name || ref.filename,
        filename: ref.filename,
        kind: ref.kind || "image",
        url: viewUrlOf(ref),
        thumbUrl: thumbUrlOf(ref),
      })),
      texts: res.texts || [],
    };
  });
}

// 正在进行的请求：面板卸载时不中断它，重新打开还能看到流式续写
let controller = null;

export function abortStream() {
  controller?.abort();
  controller = null;
}

export function setStreamController(value) {
  controller = value;
}

/** 拉会话列表；currentId 不在列表里时自动选最近更新的一个 */
export async function loadSessions() {
  try {
    const res = await fetch("/infinite_canvas/api/agent/sessions");
    const data = await res.json();
    sessions.value = data.sessions || [];
    if (!currentId.value) {
      // 刚点过「新建对话」就保持空对话，不要替用户挑一个旧会话
      if (!freshSession.value) currentId.value = sessions.value[0]?.id || "";
    } else if (!sessions.value.some((s) => s.id === currentId.value)) {
      // 当前会话已经不在了（别处删掉 / 换了机器）：退回最近一个
      currentId.value = sessions.value[0]?.id || "";
      setFresh(false);
    }
    loaded.value = true;
  } catch {
    /* 服务未就绪时静默 */
  }
}

/** 切换会话：把当前消息先落盘，再拉目标会话。
 *  force=true 用于刷新后恢复：那时 loadSessions 已经把 currentId 填成同一个 id，
 *  不加这个参数会被下面的「同 id 直接返回」挡掉，结果历史一条都拉不回来。 */
export async function switchSession(id, force = false) {
  if (id === currentId.value && !force) return;
  await flushMessages();
  abortStream();
  streaming.value = false;
  currentId.value = id;
  // 每条会话各自缓存一份用量：切回来 / 刷新后接着显示上次的数
  restoreUsage(id);
  // 草稿属于「正在说的这条对话」：换到别的会话就清掉，
  // 否则下次打开面板会在另一条对话的输入框里看到上一条的草稿
  clearComposer();
  // 主动切到某条具体会话，就不再是「新建的空对话」状态
  if (id) setFresh(false);
  if (!id) {
    messages.value = [];
    messagesLoaded.value = true;
    return;
  }
  // 读回来之前先标成「没加载」，避免这期间发出的落盘把服务端历史冲掉
  messagesLoaded.value = false;
  try {
    const res = await fetch(`/infinite_canvas/api/agent/sessions/${encodeURIComponent(id)}`);
    const data = await res.json();
    messages.value = (data.messages || []).map((m) => {
      const msg = {
        role: m.role,
        text: m.text || "",
        images: m.images || [],
        error: !!m.error,
      };
      // 生成产物只存了 refs，这里重新拼出 /view 地址
      if (m.results && m.results.length) msg.results = resultsFromRefs(m.results);
      // 附件只存了引用 / 正文，原样带回来（缩略图 / 文件名 / 行数体积都靠它渲染）
      if (m.files && m.files.length) msg.files = m.files;
      return msg;
    });
    messagesLoaded.value = true;
  } catch {
    messages.value = [];
    // 读取失败就保持 false：宁可这次不落盘，也不能覆盖掉服务端的记录
    messagesLoaded.value = false;
  }
}

/** 新建会话（不立即落盘，发第一条消息时才建） */
export function newSession() {
  // 先把当前对话存掉再清空：直接清会把刚聊完、还没落盘的那几轮丢掉。
  // flushMessages 在第一个 await 之前就同步取好了要存的内容，所以这里不 await 也不会存错
  flushMessages();
  abortStream();
  streaming.value = false;
  currentId.value = "";
  messages.value = [];
  usage.value = null;
  clearComposer();
  // 新会话本来就是空的，落盘覆盖是正常行为
  messagesLoaded.value = true;
  // 打上标记：接下来 loadSessions（关面板重开 / 刷新）不许自动选中旧会话
  setFresh(true);
}

/** 删除会话并切走 */
export async function removeSession(id) {
  try {
    await fetch(`/infinite_canvas/api/agent/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  } catch {
    /* 删不掉也照删本地 */
  }
  sessions.value = sessions.value.filter((s) => s.id !== id);
  try {
    localStorage.removeItem(USAGE_KEY + id);
  } catch {
    /* 删不掉缓存不影响删除本身 */
  }
  if (currentId.value === id) {
    // 先清空再切：switchSession 里「id 与当前相同就返回」的判断会让删除后
    // 停在已删会话的消息上，看着像删不掉
    currentId.value = "";
    // 消息也要清：switchSession 开头会 flushMessages()，那时 messages 里还是
    // 刚删掉那个会话的内容，会 POST 出一个新会话把删掉的对话又存回去（删完又复活）
    messages.value = [];
    const next = sessions.value[0]?.id || "";
    if (next) {
      await switchSession(next);
    } else {
      messagesLoaded.value = true;
      setFresh(false);
    }
  }
}

/** 当前消息落盘：没有 id 就先建会话 */
export async function flushMessages() {
  if (!messages.value.length) return;
  // 历史没读回来就落盘 = 用残缺列表覆盖服务端记录，直接跳过
  if (!messagesLoaded.value) return;
  const body = {
    messages: messages.value
      // 只有生成产物、正文为空的消息也要存：否则刷新一下图就没了
      .filter(
        (m) =>
          m.text ||
          (m.images && m.images.length) ||
          (m.files && m.files.length) ||
          (m.results && m.results.length)
      )
      .map((m) => {
        const item = { role: m.role, text: m.text, images: m.images, error: m.error };
        // 附件落盘：视频 / 音频只存引用（文件名 + kind + {filename, subfolder, type}）；
        // 粘贴的长文本没有文件实体，正文得一起存，否则刷新后卡片还在、内容丢了
        if (m.files && m.files.length) {
          item.files = m.files.map((f) =>
            f.kind === "text"
              ? {
                  name: f.name || "",
                  kind: "text",
                  size: Number(f.size) || 0,
                  lines: Number(f.lines) || 0,
                  text: f.text || "",
                }
              : {
                  name: f.name || "",
                  kind: f.kind || "",
                  ref: f.ref || null,
                }
          );
        }
        if (m.results && m.results.length) {
          // 只存 refs：url / thumbUrl 是运行时字段，刷新后按 refs 重建
          item.results = m.results.map((res) => ({
            label: res.label || res.workflow || "",
            workflow: res.workflow || "",
            refs: res.refs || [],
            texts: res.texts || [],
          }));
        }
        return item;
      }),
  };
  try {
    let id = currentId.value;
    if (!id) {
      const res = await fetch("/infinite_canvas/api/agent/sessions", { method: "POST" });
      id = (await res.json()).id;
      currentId.value = id;
      // 流式期间 currentId 还是空的，用量没处存；会话一建出来就补上
      rememberUsage(usage.value);
      // 新会话已经在服务端建好了，不再是「空对话」状态
      setFresh(false);
    }
    await fetch(`/infinite_canvas/api/agent/sessions/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await loadSessions();
  } catch {
    /* 落盘失败不打断对话 */
  }
}

export function clearMessages() {
  abortStream();
  messages.value = [];
  clearComposer();
  flushMessages();
}