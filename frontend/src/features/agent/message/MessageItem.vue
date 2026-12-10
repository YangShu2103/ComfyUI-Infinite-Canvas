<template>
  <div class="ap-msg" :class="`is-${msg.role}`" :data-msg-i="index">
  <!-- 切换技能：只在消息流里插一条分隔线，不是真消息（不落盘、不发给模型） -->
  <div v-if="msg.role === 'divider'" class="ap-divider">
    <span>{{ msg.text }}</span>
  </div>
  <div v-if="msg.role !== 'divider' && hasBubble(msg)" class="ap-bubble" :class="{ 'is-error': msg.error }">
    <!-- 附件缩略图：图片可点开新标签页看原图 -->
    <div v-if="msg.images && msg.images.length" class="ap-attachments">
      <a
        v-for="(img, j) in msg.images"
        :key="j"
        :href="img"
        target="_blank"
        rel="noopener"
        class="ap-attachment"
      >
        <img :src="img" alt="附件" />
      </a>
    </div>
    <!-- 附件：视频 / 音频只列名字（文件在 input 目录里），
         粘贴的长文本收成一张卡片（正文随消息发给模型，这里不铺开） -->
    <div v-if="msg.files && msg.files.some((f) => f.kind !== 'image')" class="ap-file-list">
      <template v-for="(f, j) in msg.files" :key="j">
        <span v-if="f.kind === 'text'" class="ap-file-card">
          <span class="ap-file-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="19" height="19">
              <path
                d="M7.5 2.5h6.2L19 7.8V19a2 2 0 0 1-2 2H7.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2z"
                fill="currentColor"
                opacity=".85"
              />
              <path d="M13.7 2.5 19 7.8h-5.3z" fill="currentColor" opacity=".45" />
              <path
                d="M9.5 10.6h5M12 10.6v5.4"
                stroke="var(--c-surface-3)"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
          </span>
          <span class="ap-file-body">
            <span class="ap-file-name">{{ f.name }}</span>
            <span class="ap-file-meta">{{ textMeta(f) }}</span>
          </span>
        </span>
        <span v-else-if="f.kind !== 'image'" class="ap-file-chip" :title="f.name">
          <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
            <path
              v-if="f.kind === 'video'"
              d="M4 6.5h11a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 15 17.5H4A1.5 1.5 0 0 1 2.5 16V8A1.5 1.5 0 0 1 4 6.5zm12.5 3.2l5-3v10.6l-5-3z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linejoin="round"
            />
            <path
              v-else
              d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm10-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linejoin="round"
            />
          </svg>
          {{ f.name }}
        </span>
      </template>
    </div>
    <!-- 思考过程：默认折叠，流式期间自动展开 -->
    <details v-if="msg.reasoning" class="ap-think" :open="msg.streaming && !msg.text">
      <summary>思考过程</summary>
      <div class="ap-think-body">{{ msg.reasoning }}</div>
    </details>
    <!-- 正文：去掉 canvas_ops 代码块，只展示给用户看的部分 -->
    <span v-if="msg.streaming && !msg.text && !msg.reasoning" class="ap-typing" aria-label="生成中">
      <i /><i /><i />
    </span>
    <!-- 正文：普通段落直接铺在面板上；``` 围栏渲染成代码块（语言标签 + 复制） -->
    <template v-if="msg.role === 'assistant'">
      <template v-for="(part, pi) in msgParts(msg)" :key="pi">
        <div v-if="part.kind === 'code'" class="ap-code">
          <div class="ap-code-head">
            <span class="ap-code-lang">{{ part.lang || "text" }}</span>
            <button
              class="ap-code-copy"
              type="button"
              title="复制"
              aria-label="复制这段文本"
              @click="copyCode(part.text)"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                <rect
                  x="9"
                  y="9"
                  width="11"
                  height="11"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                />
                <path
                  d="M15 6.5v-1a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2h1"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </div>
          <pre class="ap-code-body">{{ part.text }}</pre>
        </div>
        <span v-else class="ap-plain" v-text="part.text" />
      </template>
    </template>
    <span v-else-if="displayText(msg)" v-text="displayText(msg)" />
    <!-- 工具调用轨迹：读类工具静默执行，点开能看到它这次实际拿到的内容 -->
    <ToolTrace :trace="msg.toolTrace || []" :error="traceError(msg)" @toggle="emit('scroll')" />
    <PendingOps
      v-if="msg.pendingOps && msg.pendingOps.length"
      :ops="msg.pendingOps"
      @scroll="emit('scroll')"
    />
  </div>
  <!-- 用户消息的操作行：悬停时在气泡下方露出时间和复制按钮。
       绝对定位挂在气泡下沿，不占高度、不会把下一条消息往下挤 -->
  <div v-if="msg.role === 'user'" class="ap-msg-acts">
    <span v-if="formatTime(msg.ts)" class="ap-msg-time">{{ formatTime(msg.ts) }}</span>
    <button
      v-if="msg.text"
      class="ap-msg-act"
      type="button"
      title="复制这条消息"
      aria-label="复制这条消息"
      @click.stop="copyMsgText(msg)"
    >
      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
        <rect
          x="9"
          y="9"
          width="11"
          height="11"
          rx="2"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
        />
        <path
          d="M15 6.5v-1a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2h1"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
        />
      </svg>
    </button>
  </div>
  <ResultGrid :msg="msg" />
  <!-- 这条回复是哪个技能、哪个模型答的：切换后历史里仍标着当时那个。
       时间跟在后面，悬停整条消息时才露出来 -->
  <div
    v-if="msg.role === 'assistant' && (msg.model || msg.skill || msg.ts)"
    class="ap-msg-model"
  >
    <span v-if="msg.model || msg.skill" class="ap-msg-model-name">{{
      [skillNameOf(msg.skill), msg.model].filter(Boolean).join(" · ")
    }}</span>
    <span v-if="formatTime(msg.ts)" class="ap-msg-time">{{ formatTime(msg.ts) }}</span>
  </div>
</div>
</template>

<script setup>
import { toast } from "../../../shared/useToast.js";
import { skillNameOf } from "../useAgent.js";
import {
  copyText,
  displayText,
  formatTime,
  hasBubble,
  msgParts,
  textMeta,
} from "../utils/agentText.js";
import { traceError } from "../utils/agentTools.js";
// 文本卡片的图标 / 名字 / 行数体积和输入区共用，放全局
import "../styles/files.css";
// 工具轨迹 / 写操作确认卡 / 生成产物各自独立，消息卡片只负责按顺序摆好
import ToolTrace from "./ToolTrace.vue";
import PendingOps from "./PendingOps.vue";
import ResultGrid from "./ResultGrid.vue";

defineProps({
  // 一条消息：user / assistant / divider
  msg: { type: Object, required: true },
  // 在 messages 里的下标：跳轮次靠 [data-msg-i] 定位
  index: { type: Number, default: 0 },
});

// 子块高度变了（展开轨迹、执行完工具）由父组件决定要不要重新贴底
const emit = defineEmits(["scroll"]);

async function copyCode(text) {
  const ok = await copyText(text);
  if (ok) toast("已复制");
  else toast.error("复制失败，请手动选中");
}

// 悬停操作行里的复制：整条消息的正文（不含 canvas_ops 这类内部块）
async function copyMsgText(msg) {
  const ok = await copyText(String(msg.text || ""));
  if (ok) toast("已复制");
  else toast.error("复制失败，请手动选中");
}
</script>

<style scoped>
.ap-think {
  margin-bottom: 6px;
  color: var(--c-muted);
  font-size: 11.5px;
  line-height: 1.6;
}

.ap-think summary {
  cursor: pointer;
  user-select: none;
  width: fit-content;
}

.ap-think-body {
  margin-top: 4px;
  padding: 6px 8px;
  border-left: 2px solid var(--c-line-strong);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 220px;
  overflow-y: auto;
}

/* 操作确认卡 */

.ap-msg {
  display: flex;
  /* 用户消息的操作行绝对定位挂在气泡下沿，靠它当定位参照 */
  position: relative;
}

.ap-msg.is-user {
  justify-content: flex-end;
}

/* 助手消息竖排：气泡下面还要挂生成产物，图片网格得占满面板宽度，
   塞进 86% 宽的气泡里只能看到一条缝 */
.ap-msg.is-assistant {
  flex-direction: column;
  align-items: flex-start;
}

.ap-bubble {
  /* 面板变宽后气泡也要收着点：一行 90 多个字读起来很累，超过 560px 就折行 */
  max-width: min(86%, 560px);
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--c-inset);
  color: var(--c-text);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 助手回复不套底色：正文直接铺在面板上（读起来像文档），
   只有代码块 / 产物 / 确认卡这些「特殊内容」才各自带框。
   拉满宽度是因为里面还要挂工具轨迹和卡片，按 86% 收着右边会空出一条 */
.ap-msg.is-assistant .ap-bubble {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
}

/* 出错仍要显眼：留一块淡红底，不然错误信息混在正文里看不出来 */
.ap-msg.is-assistant .ap-bubble.is-error {
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--c-danger) 35%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--c-danger) 10%, transparent);
}

/* 普通段落：保留原文换行，段落之间用外边距隔开 */
.ap-plain {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 代码块：语言标签 + 复制按钮 + 等宽正文。
   提示词这类内容整段要复制走，包在正文里只能手动框选 */
.ap-code {
  margin: 8px 0;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
  overflow: hidden;
}

.ap-code-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--c-text) 7%, transparent);
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1;
}

.ap-code-lang {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: lowercase;
  letter-spacing: 0.02em;
}

.ap-code-copy {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-code-copy:hover {
  background: color-mix(in srgb, var(--c-text) 10%, transparent);
  color: var(--c-text);
}

.ap-code-body {
  margin: 0;
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--c-text);
  white-space: pre-wrap;
  word-break: break-word;
  /* 长提示词（几千字）不把整段对话顶出屏幕，框内滚动，复制走按钮 */
  max-height: 420px;
  overflow: auto;
}

/* 用户消息：中性灰底，不套主题色——黄色底上正文发灰、附件卡片和底色糊成一片，
   主题色留给按钮和强调元素，对话本身保持安静 */
.ap-msg.is-user .ap-bubble {
  background: color-mix(in srgb, var(--c-text) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--c-text) 10%, transparent);
}

/* 出错的消息：红色调，提示可重试 */
.ap-bubble.is-error {
  background: color-mix(in srgb, var(--c-danger) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--c-danger) 35%, transparent);
  color: var(--c-danger);
}

/* ------------------------------------------------------------ 生成产物 */

.ap-typing {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  vertical-align: middle;
}

.ap-typing i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--c-muted);
  animation: ap-typing 1.2s ease-in-out infinite;
}

.ap-typing i:nth-child(2) {
  animation-delay: 0.15s;
}

.ap-typing i:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes ap-typing {
  0%,
  60%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }
  30% {
    opacity: 1;
    transform: translateY(-2px);
  }
}

/* 消息气泡里的附件缩略图 */

.ap-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}

.ap-attachment {
  width: 64px;
  height: 64px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--c-line);
  display: block;
}

.ap-attachment img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 气泡里的视频 / 音频附件：只列文件名 */
.ap-file-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}

.ap-file-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--c-text) 8%, transparent);
  color: var(--c-muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ap-file-chip svg {
  flex: none;
}

/* 气泡里的文本卡片：和待发送区同一套视觉，尺寸收一点。
   底色比气泡再抬 5%，边框用正文色的 14%——气泡改成中性灰之后，
   原来那条 --c-line 细边在中灰底上几乎看不见 */
.ap-file-card {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 100%;
  padding: 6px 9px 6px 8px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--c-text) 14%, transparent);
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
}

.ap-file-card .ap-file-name {
  max-width: 200px;
}

/* 助手回复用的模型：气泡下方一行小字 */

.ap-msg-model {
  margin-top: 4px;
  padding-left: 2px;
  color: var(--c-muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  /* 时间跟在模型名后面同一行 */
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 用户消息的操作行：时间 + 复制按钮，挂在气泡下沿，悬停整条消息才出现 */
.ap-msg-acts {
  position: absolute;
  top: calc(100% + 3px);
  right: 2px;
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0;
  /* 隐藏时点不到，免得挡住下一条消息 */
  pointer-events: none;
  transition: opacity 0.12s;
  /* 热区（::after）是 .ap-msg 的最后一个子元素，默认会画在这一行上面、
     把复制按钮的点击吞掉；提一层让它压在热区之上 */
  z-index: 1;
}

/* 悬停热区：气泡下面那一带（放时间和复制按钮的地方）也算进 hover 范围。
   .ap-msg 的高度只到气泡底部，操作行在它外面 —— 没有这层垫子时，
   鼠标从气泡往下挪 3px 就掉出 .ap-msg，操作行瞬间隐藏，根本点不到复制。
   绝对定位，不占布局高度，也不会挡住下一条消息（离它还有 2px） */
.ap-msg.is-user::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 100%;
  height: 26px;
}

.ap-msg:hover .ap-msg-acts,
.ap-msg-acts:focus-within {
  opacity: 1;
  pointer-events: auto;
}

.ap-msg-act {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-msg-act:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

/* 消息时间：用户那条在操作行里，助手那条跟在「技能 · 模型」后面 */
.ap-msg-time {
  color: var(--c-muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

/* 助手脚注里的时间平时不显示，悬停整条消息才露出来，
   不抢「技能 · 模型」的注意力 */
.ap-msg-model .ap-msg-time {
  opacity: 0;
  transition: opacity 0.12s;
}

.ap-msg:hover .ap-msg-model .ap-msg-time {
  opacity: 1;
}

/* 切换技能的分隔线：老消息在新设置之前，视觉上切一刀 */
.ap-msg.is-divider {
  display: block;
  padding: 2px 0;
}

.ap-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--c-muted);
  font-size: 11px;
}

.ap-divider::before,
.ap-divider::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--c-line);
}
</style>
