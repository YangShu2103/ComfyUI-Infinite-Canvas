<template>
  <section
    class="agent-panel"
    @click.stop
    @keydown.stop
    @dragover.prevent="onPanelDragOver"
    @dragleave.prevent="onPanelDragLeave"
    @drop.prevent="onDrop"
  >
    <header class="ap-head">
      <div class="ap-title">
        <SessionMenu />
      </div>
      <div class="ap-head-actions">
        <div v-if="messages.length" class="ap-clear-wrap">
          <button
            class="ap-icon"
            :class="{ 'is-on': clearOpen }"
            type="button"
            title="清空消息"
            aria-label="清空消息"
            :aria-expanded="clearOpen"
            @click.stop="clearOpen = !clearOpen"
          >
            <!-- 橡皮擦而不是垃圾桶：这里只清掉当前对话的消息，对话本身还在列表里，
                 用垃圾桶会让人以为要点「删除这条对话」 -->
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path
                d="M7 21 2.7 16.7c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M22 21H7M5 11l9 9"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <!-- 清空是不可撤销的，点一下先问一句；气泡挂在按钮下面，
               不遮消息区、也不用弹整屏对话框 -->
          <Transition name="ap-drop">
            <div v-if="clearOpen" class="ap-clear-pop" role="dialog" aria-label="清空消息确认" @click.stop>
              <p class="ap-clear-pop-title">清空当前对话的消息？</p>
              <p class="ap-clear-pop-hint">对话本身会保留，清空后不能撤销</p>
              <div class="ap-clear-pop-actions">
                <button class="ap-clear-pop-btn" type="button" @click="clearOpen = false">取消</button>
                <button class="ap-clear-pop-btn is-danger" type="button" @click="confirmClear">清空</button>
              </div>
            </div>
          </Transition>
        </div>
        <button
          class="ap-icon"
          type="button"
          title="模型配置"
          aria-label="模型配置"
          @click="openSettings"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path
              d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button class="ap-close" type="button" title="关闭" aria-label="关闭" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </header>

    <div class="ap-main">
      <div ref="bodyEl" class="ap-body" @scroll.passive="onBodyScroll">
        <div v-if="!messages.length" class="ap-empty">
          <p>我可以帮你操作画布：建节点、填参数、跑图、跑视频、改图。</p>
          <p class="ap-empty-hint">
            说「画一只橘猫」直接出图；说「把刚才那张发给我」会贴到对话里；说「建个节点叫 X」才动画布。
          </p>
        </div>
        <!-- 消息卡片：气泡、工具轨迹、写操作确认卡、生成产物都在里面 -->
        <MessageItem
          v-for="(msg, i) in messages"
          :key="i"
          :msg="msg"
          :index="i"
          @scroll="onMessageGrew"
        />
      </div>

      <!-- 右侧轮次圆点：每轮一颗，点一下跳过去；滚动时由它自己算停在哪一轮 -->
      <TurnRail ref="railRef" :body="bodyEl" />

      <!-- 滚上去了：在输入框正上方居中给一个「回到底部」 -->
      <Transition name="ap-jump">
        <button
          v-if="!atBottom"
          class="ap-jump"
          type="button"
          title="回到底部"
          aria-label="回到底部"
          @click="jumpToBottom"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
            <path
              d="M12 4v13M6.5 12.5 12 18l5.5-5.5"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </Transition>
    </div>

    <!-- 输入区：附件、技能 chip、模型切换、上下文用量、发送都在里面 -->
    <InputBar
      ref="inputRef"
      @send="send"
      @stop="stopStream"
      @switch-skill="switchSkill"
    />
  </section>

  <PreviewOverlay />
</template>

<script setup>
import { inject, nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import {
  currentId,
  messages,
  streaming,
  draft,
  pendingFiles,
  usage,
  rememberUsage,
  abortStream,
  setStreamController,
  clearMessages,
  loadSessions,
  switchSession,
  flushMessages,
  viewUrlOf,
  thumbUrlOf,
  currentProvider,
  currentModel,
  loadAgentConfig,
  currentThinking,
  currentSkill,
  loadSkills,
  setSkill,
} from "./useAgent.js";
import { toast } from "../../shared/useToast.js";
import { openDialog } from "../../shared/dialogState.js";
import { parseOps } from "./utils/legacyOps.js";
// 工具执行（改画布 + 回传结果）和产物预览：子组件和这里共用同一套
import { useAgentTools } from "./useAgentTools.js";
import { traceText } from "./utils/agentTools.js";
import { preview, closePreview } from "./useAgentPreview.js";
// 对话列表（含新建对话）：会话切换 / 改名 / 删除都收在子组件里
import SessionMenu from "./SessionMenu.vue";
// 输入区：附件、技能 chip、模型切换、上下文用量、发送
import InputBar from "./InputBar.vue";
// 消息卡片 / 全屏预览浮层 / 右侧轮次圆点
import MessageItem from "./message/MessageItem.vue";
import PreviewOverlay from "./message/PreviewOverlay.vue";
import TurnRail from "./message/TurnRail.vue";
// 弹窗里的表单样式（.an-*）三个弹窗共用；浮层动画、文件卡样式也是多组件共用，都放全局
import "./styles/dialog.css";
import "./styles/transitions.css";
import "./styles/files.css";

const graph = inject("canvasGraph");
// 自动执行的写类工具（后端标了 auto）在流式过程中直接跑，这里拿一份即可
const { runToolOp } = useAgentTools();

const emit = defineEmits(["close"]);

// draft / pendingFiles 来自 useAgent（模块级）：收起面板再打开，没发出去的草稿和
// 待发送附件还在；换会话 / 新建会话时由 clearComposer() 清空
const bodyEl = ref(null);
// 右侧圆点：滚动时把「算当前轮」转给它，跳轮次也要读 bodyEl，所以 body 从这边传进去
const railRef = ref(null);

// 消息卡片里的子块变了高度（展开轨迹、跑完工具）：贴着底的话要跟着滚
function onMessageGrew() {
  nextTick(scrollToEnd);
}

// ---------------------------------------------------------------- 清空消息
// 清空不可撤销，点一下先在按钮下面弹气泡确认，不直接执行
const clearOpen = ref(false);

function confirmClear() {
  clearOpen.value = false;
  clearMessages();
  toast("已清空消息");
}

// 点面板其他地方时收起清空确认气泡；输入区自己的浮层由 InputBar 各管各的
function onDocPointerDown(event) {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".ap-clear-wrap")) clearOpen.value = false;
}

// 输入区的拖放落点挂在整个面板上（消息区 / 输入区都算），具体逻辑在 InputBar 里
const inputRef = ref(null);

function onPanelDragOver(event) {
  inputRef.value?.onPanelDragOver(event);
}

function onPanelDragLeave(event) {
  inputRef.value?.onPanelDragLeave(event);
}

function onDrop(event) {
  inputRef.value?.onDrop(event);
}

// 切换技能：收菜单、挑文件这些界面动作在 InputBar 里，这里只改对话状态
function switchSkill(id) {
  const item = setSkill(id);
  if (!item) return;
  // 分隔线只是界面提示：落盘和发给模型的请求都会按 role 过滤掉。
  // 空对话里还没什么可分隔的，就只靠输入区上方的技能 chip 表达
  if (messages.value.length) {
    messages.value.push({ role: "divider", text: `已切换到「${item.name}」` });
    nextTick(scrollToEnd);
  }
}

// 顶栏齿轮：打开模型配置（输入区的模型菜单里也有同一个入口）
function openSettings() {
  openDialog("agent-settings");
}

// ---------------------------------------------------------------- 对话（SSE 流式）
// 消息与请求句柄都在 useAgent 的模块级状态里：关面板不丢对话、不断流
let controller = null;

// 视频 / 音频模型吃不下，但得让它知道有这些东西：拼一行说明进请求正文。
// 粘贴的长文本反过来——模型必须看到全文，只报个文件名等于没给。
// 只影响发给模型的 content，气泡里显示的仍然是用户原话
function withFileNote(msg) {
  const files = msg.files || [];
  if (!files.length) return msg.text;
  const notes = [];
  const texts = [];
  for (const f of files) {
    if (f.kind === "text") {
      texts.push(`--- ${f.name} ---\n${f.text || ""}`);
    } else {
      notes.push(`${f.name}（${f.kind === "video" ? "视频" : "音频"}，已上传到 input 目录）`);
    }
  }
  const parts = [];
  if (msg.text) parts.push(msg.text);
  if (texts.length) parts.push(texts.join("\n\n"));
  if (notes.length) parts.push(`[附件：${notes.join("、")}]`);
  return parts.join("\n\n");
}

async function send() {
  const text = draft.value.trim();
  // 只发「已经就绪」的附件：图片要有 data URL，视频 / 音频要已经传进 input 目录，
  // 粘贴的文本卡片本身就是正文，不需要上传
  const attachments = pendingFiles.value.filter((f) =>
    f.kind === "image"
      ? !!f.dataUrl
      : f.kind === "text"
        ? !!f.text
        : !!f.ref && !f.error
  );
  if ((!text && !attachments.length) || streaming.value) return;
  // 发问前先强制上报一次画布：不等 2 秒防抖，避免后端拿着旧快照回答
  // 「画布是空的」这类和眼前不一致的话
  try {
    await graph.reportCanvasSnapshot?.();
  } catch {
    /* 上报失败不影响提问 */
  }
  const userMsg = { role: "user", text, ts: Date.now() };
  const images = attachments.filter((f) => f.kind === "image").map((f) => f.dataUrl);
  const files = attachments
    .filter((f) => f.kind !== "image")
    .map((f) =>
      f.kind === "text"
        ? { name: f.name, kind: "text", size: f.size, lines: f.lines, text: f.text }
        : { name: f.name, kind: f.kind, ref: f.ref }
    );
  if (images.length) userMsg.images = images;
  if (files.length) userMsg.files = files;
  messages.value.push(userMsg);
  draft.value = "";
  pendingFiles.value = [];
  // 占位的助手消息：流式过程中逐段追加 text
  const reply = reactive({
    role: "assistant",
    text: "",
    reasoning: "",
    error: false,
    streaming: true,
    // 回复开始的时间：悬停时显示在「技能 · 模型」脚注后面
    ts: Date.now(),
    // 这次回答用的模型：气泡下方标出来，切换模型后历史里仍能分清是谁答的
    model: currentModel.value,
    // 用的哪个技能：脚注是「技能名 · 模型」
    skill: currentSkill.value,
    toolTrace: [],
    // 待确认的写类工具：[{commandId, name, args, state, result}]
    pendingOps: [],
    // 正在跑的工作流（generate 工具）：{name, args}
    generating: null,
    // 点了「中断」正在等后端响应：按钮变「中断中…」，防重复点
    stopping: false,
    // 生成产物：[{workflow, items: [{url, thumbUrl, name, kind}], texts: [], refs: []}]
    results: [],
  });
  messages.value.push(reply);
  nextTick(scrollToEnd);

  controller = new AbortController();
  setStreamController(controller);
  streaming.value = true;
  try {
    const res = await fetch("/infinite_canvas/api/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // 画布 id：后端按画布取快照、按画布隔离挂起的工具
        canvas: graph.canvasIdOf?.() || "",
        // 对话框下方选的连接 / 模型：会话绑定，切换后立刻对后续消息生效
        provider: currentProvider.value,
        model: currentModel.value,
        // 思考强度：连接里自定义的可选值之一（default = 不发参数）
        thinking: currentThinking.value,
        // 当前技能：后端按它的 mode 决定 system 尾段和工具集
        skill: currentSkill.value,
        messages: messages.value
          // 切换技能的分隔线只是界面提示，不发给模型
          .filter((m) => m.role !== "divider")
          .filter((m) => !m.error && (m.text || (m.images && m.images.length) || (m.files && m.files.length)))
          .map((m) => ({ role: m.role, content: withFileNote(m), images: m.images })),
      }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      let errText = `请求失败（${res.status}）`;
      try {
        const data = await res.json();
        if (data.error) errText = data.error;
      } catch {
        /* 非 JSON 错误体 */
      }
      throw new Error(errText);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of frame.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          let obj;
          try {
            obj = JSON.parse(payload);
          } catch {
            continue;
          }
          if (obj.error) throw new Error(obj.error);
          // 上下文用量：只用上游实测值（后端每轮结束后推一次），估算不显示。
          // 流式期间界面保持上一轮的数，不会先跳一个估的数字再改
          if (obj.usage && obj.usage.real) {
            usage.value = obj.usage;
            rememberUsage(obj.usage);
          }
          if (obj.reasoning) {
            reply.reasoning += obj.reasoning;
            nextTick(scrollToEnd);
          }
          if (obj.delta) {
            reply.text += obj.delta;
            nextTick(scrollToEnd);
          }
          // 读类工具执行完毕：记一笔轨迹
          if (obj.tool_done) {
            reply.toolTrace = reply.toolTrace || [];
            reply.toolTrace.push({
              name: obj.tool_done.name,
              kind: "read",
              ok: obj.tool_done.ok,
              error: obj.tool_done.error || "",
              // 返回内容整理成人能读的几行，点开轨迹时展开
              text: traceText(obj.tool_done.name, obj.tool_done.detail),
              open: false,
            });
            nextTick(scrollToEnd);
          }
          // 写类工具：挂出确认卡，等用户执行后回传结果
          if (obj.tool_call) {
            handleToolCall(reply, obj.tool_call);
          }
          // 生成类工具开跑：先挂个「正在跑工作流」的占位。
          // 生成要几十秒到几分钟，没有占位用户会以为对话卡死了；
          // 取素材（show_asset）是秒回，挂上去只会闪一下，不挂
          if (obj.tool_start) {
            if (obj.tool_start.name === "generate") {
              reply.generating = {
                name: obj.tool_start.name,
                args: obj.tool_start.args || {},
              };
              nextTick(scrollToEnd);
            }
          }
          // 生成 / 取素材的结果：图片、视频、文本直接铺在对话里
          if (obj.result) {
            reply.generating = null;
            reply.results = reply.results || [];
            reply.results.push(makeResult(obj.result));
            nextTick(scrollToEnd);
          }
          // 生成失败（工作流报错、超时、没有产物）/ 找不到素材 / 用户中断
          if (obj.tool_fail) {
            reply.generating = null;
            reply.stopping = false;
            if (obj.tool_fail.cancelled) {
              // 主动中断不是错误：不标红，只留一句说明
              reply.text = reply.text || "（已中断生成）";
            } else {
              reply.error = true;
              const prefix = obj.tool_fail.name === "generate" ? "生成失败：" : "";
              reply.text = reply.text || `${prefix}${obj.tool_fail.error}`;
            }
            nextTick(scrollToEnd);
          }
        }
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      reply.text = reply.text || "（已停止）";
    } else {
      reply.error = true;
      reply.text = reply.text || err.message;
    }
  } finally {
    reply.streaming = false;
    streaming.value = false;
    controller = null;
    setStreamController(null);
    // 流式结束后解析操作指令块
    parseOps(reply);
    // 回复落盘（含图片消息），会话列表同步更新
    flushMessages();
  }
}

function handleToolCall(reply, tc) {
  reply.pendingOps = reply.pendingOps || [];
  // auto 是后端标出来的低风险操作（建节点 / 连线 / 填提示词参数 / 挂素材）：
  // 等价于一次手动点击，而且都进了撤销栈，直接执行不再等用户点确认
  const op = {
    commandId: tc.command_id,
    name: tc.name,
    args: tc.args || {},
    state: "pending", // pending | running | done | dismissed
    result: null,
    auto: !!tc.auto,
  };
  // 自动执行的操作不等用户点确认：先跑完，再把结果卡片放进去。
  // 不能先 push 再执行，否则会闪一下「执行」按钮又立刻消失
  if (op.auto) {
    runToolOp(op).then(() => {
      reply.pendingOps.push(op);
      nextTick(scrollToEnd);
    });
    return;
  }
  reply.pendingOps.push(op);
  nextTick(scrollToEnd);
}

// ---------------------------------------------------------------- 生成产物
// 地址拼法（viewUrlOf / thumbUrlOf）和落盘还原（resultsFromRefs）在 useAgent.js，
// 这里只负责把后端推来的一次结果整理成消息上的产物记录
//
// 后端推来的结果 -> 消息上的一条产物记录。
// version 用收到结果的时间戳：同名文件重新生成时绕开浏览器缓存里的旧图 / 旧视频
function makeResult(payload) {
  const version = String(Date.now());
  const refs = (payload.images || []).filter((item) => item && item.filename);
  return {
    // label 是产物区的标题：生成用工作流名，取素材用「素材」
    label: payload.title || payload.workflow || "",
    workflow: payload.workflow || "",
    // refs 只留引用，落盘用（url / thumbUrl 是运行时字段，刷新后按 refs 重建）
    refs: refs.map((item) => ({
      name: item.name || item.filename,
      filename: item.filename,
      subfolder: item.subfolder || "",
      type: item.type || "output",
      kind: item.kind || "image",
    })),
    items: refs.map((item) => ({
      name: item.name || item.filename,
      filename: item.filename,
      kind: item.kind || "image",
      url: viewUrlOf(item, version),
      thumbUrl: thumbUrlOf(item, version),
    })),
    texts: (payload.texts || []).filter((text) => typeof text === "string"),
  };
}

function stopStream() {
  // 先让后端把正在跑的工作流中断掉，再断 SSE：
  // 只断流的话 ComfyUI 里那个任务会继续跑到结束，白烧显卡
  fetch("/infinite_canvas/api/agent/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ canvas: graph.canvasIdOf?.() || "" }),
  }).catch(() => {
    /* 后端没连上也要断流 */
  });
  // 流断了就收不到 tool_fail，「正在跑」得自己收掉，否则会一直挂在那儿
  const last = messages.value[messages.value.length - 1];
  if (last && last.role === "assistant") last.generating = null;
  // 必须用模块级的句柄：面板收起会卸载组件，再打开时本地的 controller 已经是 null，
  // 只有 useAgent 里那份还指着真正在跑的请求
  abortStream();
}

// 「回到底部」按钮：离开底部才出现。阈值比轮次高亮的 12px 松一点，
// 免得滚到离底还有十几像素时按钮还在闪
const atBottom = ref(true);

function updateAtBottom() {
  const body = bodyEl.value;
  if (!body) return;
  atBottom.value = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
}

function jumpToBottom() {
  const body = bodyEl.value;
  if (!body) return;
  body.scrollTo({ top: body.scrollHeight, behavior: "smooth" });
}

function scrollToEnd() {
  const el = bodyEl.value;
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  // 贴到底了，「回到底部」按钮该收起来；内容还没排好时这里读到的是旧高度，
  // 后面那次真实的滚动事件会再纠正一次
  updateAtBottom();
}

// 消息区滚动：贴底按钮这边算，右侧圆点的高亮归 TurnRail（滚动按帧节流都在那边）
function onBodyScroll() {
  updateAtBottom();
  railRef.value?.handleScroll();
}

onMounted(() => {
  window.addEventListener("keydown", onEsc, true);
  document.addEventListener("pointerdown", onDocPointerDown);
  // 先拉模型配置和技能列表再拉会话：switchSession 恢复会话绑定的模型 / 技能时
  // 需要知道有哪些连接、哪些技能
  loadAgentConfig().then(() => loadSkills()).then(() => loadSessions()).then(() => {
    // 内存里已经有对话就别再回拉：面板收起是卸载组件，重开时如果无脑 switchSession，
    // 它会 abort 掉进行中的请求、再用服务端历史盖掉内存里的实时消息（服务端这时还没存
    // 这一轮）。只有「刷新后第一次打开」（messages 为空）才需要从服务端恢复
    if (messages.value.length) {
      nextTick(scrollToEnd);
      return;
    }
    // 刷新后接着上次会话：loadSessions 已经把 currentId 填好了，这里必须强制拉一次消息，
    // 否则 switchSession 会认为「就是当前会话」直接返回，面板永远是空的
    if (currentId.value) switchSession(currentId.value, true);
    nextTick(scrollToEnd);
  });
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onEsc, true);
  document.removeEventListener("pointerdown", onDocPointerDown);
});

function onEsc(event) {
  if (event.key !== "Escape") return;
  // 预览开着时 Esc 只关预览，别顺手把整个面板也关了
  if (preview.value) {
    event.stopPropagation();
    closePreview();
    return;
  }
  // 浮层同理：先收浮层，再按一次才关面板。输入区的浮层（模型 / 用量 / 加号 / 技能）
  // 都归 InputBar，这边问一句「收到什么了吗」，收到就不再往下走
  if (inputRef.value?.closePopovers()) {
    event.stopPropagation();
    return;
  }
  // 清空确认气泡也先收，别一按 Esc 连面板一起关掉
  if (clearOpen.value) {
    event.stopPropagation();
    clearOpen.value = false;
    return;
  }
  emit("close");
}
</script>

<style scoped>
.agent-panel {
  position: absolute;
  /* 贴左侧通栏：面板从左边出来，右边留给「快捷键 / 提示词 / 资产库 / 日志」，
     两边不再抢位置 */
  left: 12px;
  top: 12px;
  bottom: 12px;
  z-index: 7;
  display: flex;
  flex-direction: column;
  /* 宽度按截图比例约视口 27%，上限 520px。
     下限给到 380px：320px 时气泡里一行只放得下十来个字，配置行的输入框也挤得没法看 */
  width: clamp(380px, 27vw, 520px);
  /* 窗口再窄（手机 / 半屏）就按视口让位，别顶出画布右侧 */
  max-width: calc(100vw - 24px);
  border: 1px solid var(--c-line);
  border-radius: 14px;
  background: color-mix(in srgb, var(--c-surface) 96%, transparent);
  box-shadow: 0 16px 40px var(--c-shadow);
  backdrop-filter: blur(12px);
  overflow: hidden;
}

.ap-head {
  position: relative;
  /* 对话列表气泡要盖在下面的消息区上，所以顶栏自己得有一层 */
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
}

.ap-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--c-accent);
  font-size: 13px;
  font-weight: 600;
  min-width: 0;
}

.ap-head-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ap-icon,
.ap-close {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ap-icon:hover,
.ap-close:hover {
  background: var(--c-hover);
  color: var(--c-strong-text);
}

.ap-icon.is-on {
  color: var(--c-accent);
  background: var(--c-accent-weak);
}

/* 清空确认气泡：挂在按钮正下方、右对齐，不遮消息区也不用整屏对话框 */
.ap-clear-wrap {
  position: relative;
  display: flex;
}

.ap-clear-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 6;
  width: 188px;
  padding: 9px 10px 8px;
  box-sizing: border-box;
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface-3);
  box-shadow: 0 12px 28px var(--c-shadow);
  /* 缩放从按钮那一角长出来 */
  transform-origin: 100% 0;
}

.ap-clear-pop-title {
  margin: 0;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.ap-clear-pop-hint {
  margin: 3px 0 9px;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.5;
}

.ap-clear-pop-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.ap-clear-pop-btn {
  padding: 3px 9px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}

.ap-clear-pop-btn:hover {
  color: var(--c-text);
  border-color: var(--c-line-strong);
}

.ap-clear-pop-btn.is-danger {
  color: var(--c-danger);
  border-color: var(--c-danger);
}

.ap-clear-pop-btn.is-danger:hover {
  background: var(--c-danger);
  color: var(--c-surface);
}


/* 思考过程：折叠区，弱化展示 */
.ap-main {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}

/* 回到底部：贴在输入框上方居中，滚上去了才出现。
   用 margin 做水平居中，transform 留给进出动画（translateX 会被覆盖） */
.ap-jump {
  position: absolute;
  left: 50%;
  bottom: 10px;
  margin-left: -13px;
  z-index: 4;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--c-accent) 55%, transparent);
  border-radius: 50%;
  /* 底色用不透明的 surface 掺一点强调色：浮在正文上也不会透字，
     又能一眼看出是「高亮」的那个 */
  background: color-mix(in srgb, var(--c-accent) 14%, var(--c-surface-3));
  color: var(--c-accent);
  cursor: pointer;
  box-shadow: 0 6px 18px var(--c-shadow);
  transition: background 0.14s, color 0.14s, border-color 0.14s;
}

.ap-jump:hover {
  background: var(--c-accent);
  border-color: var(--c-accent);
  color: var(--c-surface);
}

.ap-jump-enter-active,
.ap-jump-leave-active {
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-jump-enter-from,
.ap-jump-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.9);
}

.ap-body {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  /* 一问一答之间留出呼吸：气泡本身不加高，靠消息间距拉开，
     上一条回复（含脚注）和用户气泡、用户气泡和下一条回复都隔开。
     28px 也是给用户消息的悬停操作行留的位置——那一行挂在气泡下沿 3px 处、
     高 20px，20px 间距时会压到下一条消息上 */
  gap: 28px;
}

/* 右侧轮次圆点：一列小点，宽度只占消息区的内边距（12px），不压住气泡。
   居中排布 + 固定间距：点之间不是「按消息真实高度」排的，拉满整列反而像刻度尺，
   两轮对话时一头一尾也看着别扭 */
.ap-empty {
  margin: auto;
  text-align: center;
  color: var(--c-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.ap-empty-hint {
  margin-top: 6px;
  color: var(--c-muted-2);
  font-size: 11.5px;
}


</style>