<template>
  <section class="agent-panel" @click.stop @keydown.stop>
    <header class="ap-head">
      <div class="ap-title">
        <!-- 会话切换：点开下拉列出全部对话 -->
        <div class="ap-sessions" @click.stop>
          <button
            class="ap-session-btn"
            type="button"
            :title="currentSessionName"
            @click="sessionsOpen = !sessionsOpen"
          >
            <span class="ap-session-name">{{ currentSessionName }}</span>
            <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <Transition name="ap-fade">
            <div v-if="sessionsOpen" class="ap-session-pop">
              <div class="ap-session-list">
                <div
                  v-for="s in sessions"
                  :key="s.id"
                  class="ap-session-item"
                  :class="{ 'is-active': s.id === currentId }"
                  @click="pickSession(s.id)"
                >
                  <span class="ap-session-item-name">{{ s.name }}</span>
                  <button
                    class="ap-session-del"
                    type="button"
                    title="删除会话"
                    @click.stop="removeSession(s.id)"
                  >
                    <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
                    </svg>
                  </button>
                </div>
                <div v-if="!sessions.length" class="ap-session-empty">暂无历史会话</div>
              </div>
              <button class="ap-session-new" type="button" @click="startNewSession">
                <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                </svg>
                新建对话
              </button>
            </div>
          </Transition>
        </div>
      </div>
      <div class="ap-head-actions">
        <button
          class="ap-icon"
          type="button"
          title="新建对话"
          aria-label="新建对话"
          @click="startNewSession"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
        <button
          v-if="messages.length"
          class="ap-icon"
          type="button"
          title="清空对话"
          aria-label="清空对话"
          @click="clearMessages"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path
              d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-12M10 11v6M14 11v6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          class="ap-icon"
          :class="{ 'is-on': configOpen }"
          type="button"
          title="服务设置"
          aria-label="服务设置"
          @click="configOpen = !configOpen"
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

    <!-- 服务设置：key 只存服务端，前端只显示是否已配置 -->
    <Transition name="ap-fade">
      <div v-if="configOpen" class="ap-config">
        <div class="ap-cfg-row">
          <span class="ap-cfg-label">API Key</span>
          <!-- 后端只回加密后的值（enc:v1:…），默认用圆点遮住；点右边的眼睛可以看
               里面到底是什么。真要换 key 直接点进来输入，聚焦时会全选，不会拼在密文里 -->
          <div class="ap-cfg-key">
            <input
              v-model="cfg.key"
              class="ap-cfg-input"
              :type="keyVisible ? 'text' : 'password'"
              name="ic-agent-key"
              :autocomplete="keyVisible ? 'off' : 'new-password'"
              spellcheck="false"
              data-lpignore="true"
              :placeholder="cfg.hasKey ? '已配置，留空则不修改' : 'sk-…'"
              @focus="selectKeyOnFocus"
            />
            <button
              class="ap-cfg-eye"
              :class="{ 'is-on': keyVisible }"
              type="button"
              :title="keyVisible ? '隐藏' : '显示'"
              :aria-label="keyVisible ? '隐藏 API Key' : '显示 API Key'"
              @click="keyVisible = !keyVisible"
            >
              <svg
                v-if="keyVisible"
                viewBox="0 0 24 24"
                width="14"
                height="14"
                aria-hidden="true"
              >
                <path
                  d="M4 4l16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
                <path
                  d="M10.2 5.9A9.9 9.9 0 0 1 12 5.7c6 0 9.5 6.3 9.5 6.3a17.5 17.5 0 0 1-2.9 3.6M6.6 7.8A17.3 17.3 0 0 0 2.5 12s3.5 6.3 9.5 6.3a9.7 9.7 0 0 0 3.3-.6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
                <path
                  d="M9.9 9.9a3 3 0 0 0 4.2 4.2"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M2.5 12S6 5.7 12 5.7 21.5 12 21.5 12 18 18.3 12 18.3 2.5 12 2.5 12z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linejoin="round"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="3"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                />
              </svg>
            </button>
          </div>
        </div>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">Base URL</span>
          <input v-model="cfg.baseUrl" class="ap-cfg-input" type="text" placeholder="https://…/v1" />
        </label>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">模型</span>
          <input v-model="cfg.model" class="ap-cfg-input" type="text" placeholder="qwen-plus" />
        </label>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">思考模式</span>
          <input v-model="cfg.thinking" class="ap-cfg-switch" type="checkbox" />
          <span class="ap-cfg-note">仅部分模型支持（如 qwen 商业版）</span>
        </label>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">上下文</span>
          <select v-model.number="cfg.contextTurns" class="ap-cfg-input ap-cfg-select">
            <option v-for="n in [5, 10, 20, 30, 50]" :key="n" :value="n">最近 {{ n }} 轮</option>
          </select>
        </label>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">模型上下文</span>
          <input
            v-model.number="cfg.contextTokens"
            class="ap-cfg-input"
            type="number"
            min="4"
            max="2048"
            step="4"
            placeholder="128"
          />
          <span class="ap-cfg-note">K tokens</span>
        </label>
        <label class="ap-cfg-row">
          <span class="ap-cfg-label">看图能力</span>
          <input v-model="cfg.vision" class="ap-cfg-switch" type="checkbox" />
          <span class="ap-cfg-note">开启后图片随消息发给当前模型（需模型支持视觉）</span>
        </label>
        <div class="ap-cfg-foot">
          <span v-if="cfgMsg" class="ap-cfg-msg">{{ cfgMsg }}</span>
          <button class="ap-cfg-save" type="button" :disabled="cfgSaving" @click="saveConfig">
            保存
          </button>
        </div>
      </div>
    </Transition>

    <div ref="bodyEl" class="ap-body">
      <div v-if="!messages.length" class="ap-empty">
        <p>我可以帮你操作画布：建节点、填参数、跑图、跑视频、改图。</p>
        <p class="ap-empty-hint">
          说「画一只橘猫」直接出图；说「把刚才那张发给我」会贴到对话里；说「建个节点叫 X」才动画布。
        </p>
      </div>
      <div
        v-for="(msg, i) in messages"
        :key="i"
        class="ap-msg"
        :class="`is-${msg.role}`"
      >
        <div v-if="hasBubble(msg)" class="ap-bubble" :class="{ 'is-error': msg.error }">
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
          <!-- 思考过程：默认折叠，流式期间自动展开 -->
          <details v-if="msg.reasoning" class="ap-think" :open="msg.streaming && !msg.text">
            <summary>思考过程</summary>
            <div class="ap-think-body">{{ msg.reasoning }}</div>
          </details>
          <!-- 正文：去掉 canvas_ops 代码块，只展示给用户看的部分 -->
          <span v-if="msg.streaming && !msg.text && !msg.reasoning" class="ap-typing" aria-label="生成中">
            <i /><i /><i />
          </span>
          <span v-if="displayText(msg)" v-text="displayText(msg)" />
          <!-- 工具调用轨迹：读类工具静默执行，点开能看到它这次实际拿到的内容 -->
          <div v-if="msg.toolTrace && msg.toolTrace.length" class="ap-trace">
            <button
              v-for="(t, k) in msg.toolTrace"
              :key="k"
              class="ap-trace-item"
              :class="{ 'is-fail': t.ok === false, 'is-open': t.open, 'is-flat': !t.text }"
              type="button"
              :disabled="!t.text"
              :title="t.error || (t.text ? '点开看这次调用返回了什么' : '')"
              @click="toggleTrace(t)"
            >
              <span>{{ toolLabel(t.name) }}{{ t.ok === false ? "失败" : "" }}</span>
              <svg
                v-if="t.text"
                class="ap-trace-caret"
                viewBox="0 0 24 24"
                width="9"
                height="9"
                aria-hidden="true"
              >
                <path
                  d="M6 9l6 6 6-6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
          <!-- 展开的返回内容：按工具整理成人能读的几行，不是原始 JSON -->
          <pre
            v-for="(t, k) in (msg.toolTrace || []).filter((item) => item.open && item.text)"
            :key="`trace-${k}`"
            class="ap-trace-detail"
          >{{ t.text }}</pre>
          <!-- 失败原因：以前只在模型那边留一份，界面上只剩「失败」两个字，
               分不清是版本不一致、权限问题还是真没找到 -->
          <div v-if="traceError(msg)" class="ap-trace-error">{{ traceError(msg) }}</div>
          <!-- 写类工具确认卡：用户点执行后才真正改画布，结果回传后端继续循环 -->
          <div v-if="msg.pendingOps && msg.pendingOps.length" class="ap-ops">
            <div v-for="(op, k) in msg.pendingOps" :key="k" class="ap-op-item">
              <span class="ap-op-icon">⚡</span>
              <span class="ap-op-desc">{{ toolLabel(op.name) }}：{{ toolArgsDesc(op.name, op.args) }}</span>
              <span v-if="op.state === 'running'" class="ap-op-state">执行中…</span>
              <span v-else-if="op.state === 'done'" class="ap-op-state" :class="{ 'is-error': op.result && op.result.error }">
                {{ op.result && op.result.message ? op.result.message : "已完成" }}
              </span>
              <span v-else-if="op.state === 'dismissed'" class="ap-op-state">已忽略</span>
            </div>
            <div v-if="msg.pendingOps.some((op) => op.state === 'pending')" class="ap-op-actions">
              <button
                v-for="(op, k) in msg.pendingOps.filter((o) => o.state === 'pending')"
                :key="k"
                class="ap-op-run"
                type="button"
                @click="runToolOp(msg, op)"
              >
                执行「{{ toolLabel(op.name) }}」
              </button>
              <button
                class="ap-op-dismiss"
                type="button"
                @click="dismissPendingOps(msg)"
              >
                全部忽略
              </button>
            </div>
          </div>
        </div>
        <!-- 生成产物铺在气泡外：气泡只有 86% 宽，图片挤在里面看不清 -->
        <div v-if="msg.generating" class="ap-gen is-running">
          <span class="ap-gen-dot" aria-hidden="true" />
          <div class="ap-gen-run">
            <span>
              正在跑工作流{{ msg.generating.args && msg.generating.args.workflow ? `「${msg.generating.args.workflow}」` : "" }}…
            </span>
            <span class="ap-gen-note">出图几十秒、视频几分钟，先别关面板</span>
          </div>
        </div>
        <div v-for="(res, ri) in msg.results || []" :key="`res-${ri}`" class="ap-gen">
          <div class="ap-gen-head">
            <span class="ap-gen-name">{{ res.label || res.workflow || "生成结果" }}</span>
            <button
              v-if="res.refs && res.refs.length"
              class="ap-gen-act"
              type="button"
              title="把这次生成的产物摆到画布上"
              @click="addResultToCanvas(res)"
            >
              加到画布
            </button>
          </div>
          <div v-if="res.items.length" class="ap-gen-grid" :class="`is-${res.items.length > 1 ? 'multi' : 'single'}`">
            <a
              v-for="(item, ii) in res.items"
              :key="ii"
              class="ap-gen-item"
              :href="item.url"
              target="_blank"
              rel="noopener"
              :title="item.name"
            >
              <img
                v-if="item.kind === 'image'"
                :src="item.thumbUrl || item.url"
                :alt="item.name"
                loading="lazy"
              />
              <!-- 视频不自动播：一屏好几条时一起响太吵，给播放控件让用户自己点 -->
              <video
                v-else-if="item.kind === 'video'"
                :src="item.url"
                controls
                playsinline
                preload="metadata"
                @click.stop
              />
              <audio
                v-else-if="item.kind === 'audio'"
                :src="item.url"
                controls
                preload="metadata"
                @click.stop
              />
              <span v-else class="ap-gen-file">{{ item.name }}</span>
            </a>
          </div>
          <pre v-for="(text, ti) in res.texts" :key="`t${ti}`" class="ap-gen-text">{{ text }}</pre>
        </div>
      </div>
    </div>

    <!-- 输入区：附件缩略图 + 发送按钮嵌在输入框右下角；支持拖拽/粘贴图片 -->
    <footer
      class="ap-input"
      :class="{ 'is-drop': dragging }"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <div v-if="pendingImages.length" class="ap-pending">
        <div v-for="(img, i) in pendingImages" :key="i" class="ap-pending-item">
          <img :src="img" alt="待发送附件" />
          <button class="ap-pending-del" type="button" title="移除" @click="pendingImages.splice(i, 1)">
            <svg viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </div>
      <div class="ap-field">
        <textarea
          v-model="draft"
          class="ap-textarea"
          rows="3"
          name="ic-agent-draft"
          autocomplete="off"
          placeholder="输入消息，可拖入或粘贴图片…"
          @keydown="onKeydown"
          @paste="onPaste"
        />
        <div class="ap-field-bar">
          <button
            class="ap-attach"
            type="button"
            title="添加图片"
            @click="pickFiles"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" />
              <circle cx="9" cy="10" r="1.6" fill="currentColor" />
              <path d="M4.5 18l5-5 4 4 2.5-2.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
            </svg>
          </button>
          <input
            ref="fileEl"
            type="file"
            accept="image/*"
            multiple
            hidden
            @change="onFiles"
          />
          <button
            v-if="streaming"
            class="ap-send"
            type="button"
            title="停止生成"
            @click="stopStream"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
              <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" />
            </svg>
          </button>
          <button
            v-else
            class="ap-send"
            type="button"
            title="发送"
            :disabled="!draft.trim() && !pendingImages.length"
            @click="send"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <path
                d="M12 19V5M6 11l6-6 6 6"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </footer>
  </section>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import {
  sessions,
  currentId,
  messages,
  streaming,
  abortStream,
  setStreamController,
  clearMessages,
  loadSessions,
  switchSession,
  newSession,
  removeSession,
  flushMessages,
  viewUrlOf,
  thumbUrlOf,
} from "../composables/useAgent.js";

const graph = inject("canvasGraph");

const emit = defineEmits(["close"]);

const draft = ref("");
const bodyEl = ref(null);

// ---------------------------------------------------------------- 会话
const sessionsOpen = ref(false);
const currentSessionName = computed(
  () => sessions.value.find((s) => s.id === currentId.value)?.name || "新对话"
);

async function pickSession(id) {
  sessionsOpen.value = false;
  await switchSession(id);
}

function startNewSession() {
  sessionsOpen.value = false;
  newSession();
}

// 点面板其他地方时收起会话下拉
function onDocPointerDown(event) {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".ap-sessions")) sessionsOpen.value = false;
}

// ---------------------------------------------------------------- 附件（图片）
// 图片读成 data URL 随消息发送；配置了视觉模型时上游模型能直接看图
const pendingImages = ref([]);
const dragging = ref(false);
const fileEl = ref(null);
const MAX_IMAGES = 4;
const MAX_SIZE = 8 * 1024 * 1024; // 单张 8MB，超过压缩或拒绝

function pickFiles() {
  fileEl.value?.click();
}

function onFiles(event) {
  addFiles(event.target.files);
  event.target.value = "";
}

function onPaste(event) {
  const files = event.clipboardData?.files;
  if (files && files.length) {
    event.preventDefault();
    addFiles(files);
  }
}

function onDrop(event) {
  dragging.value = false;
  addFiles(event.dataTransfer?.files);
}

function addFiles(fileList) {
  if (!fileList) return;
  for (const file of Array.from(fileList)) {
    if (pendingImages.value.length >= MAX_IMAGES) break;
    if (!file.type.startsWith("image/")) continue;
    if (file.size > MAX_SIZE) continue;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") pendingImages.value.push(reader.result);
    };
    reader.readAsDataURL(file);
  }
}

// ---------------------------------------------------------------- 服务设置
// key 只存在服务端 canvas_settings.json，这里拿不到明文，留空表示不修改
const configOpen = ref(false);
const cfg = reactive({
  key: "",
  baseUrl: "",
  model: "",
  hasKey: false,
  thinking: false,
  contextTurns: 10,
  contextTokens: 128,
  vision: false,
});
const cfgMsg = ref("");
let cfgSaving = false;

// API Key 输入框的显示 / 隐藏。框里平时是后端回传的密文（enc:v1:…），
// 默认当密码框用圆点遮住，点眼睛才看得见
const keyVisible = ref(false);
const SECRET_TAG = "enc:v1:";

// 聚焦时如果框里还是那串密文，整段选中：直接输入就替换掉，
// 否则光标插在中间，新 key 会拼进密文里，存下去就是一条坏 key
function selectKeyOnFocus(event) {
  const el = event.target;
  if (el && typeof el.value === "string" && el.value.startsWith(SECRET_TAG)) el.select();
}

async function loadConfig() {
  try {
    const res = await fetch("/infinite_canvas/api/agent/config");
    const data = await res.json();
    cfg.baseUrl = data.base_url || "";
    cfg.model = data.model || "";
    cfg.hasKey = !!data.has_key;
    cfg.thinking = !!data.thinking;
    cfg.contextTurns = data.context_turns || 10;
    cfg.contextTokens = data.context_tokens || 128;
    cfg.vision = !!data.vision;
    // 后端回的是加密后的 key：放进输入框（圆点显示），下次保存原样回传，
    // 后端认得这是自己的密文就不会拿它覆盖真实 key
    cfg.key = data.api_key || "";
  } catch {
    /* 服务未就绪时静默 */
  }
}

async function saveConfig() {
  if (cfgSaving) return;
  cfgSaving = true;
  cfgMsg.value = "";
  try {
    const res = await fetch("/infinite_canvas/api/agent/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_url: cfg.baseUrl,
        model: cfg.model,
        api_key: cfg.key,
        thinking: cfg.thinking,
        context_turns: cfg.contextTurns,
        context_tokens: cfg.contextTokens,
        vision: cfg.vision,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "保存失败");
    cfg.baseUrl = data.base_url || "";
    cfg.model = data.model || "";
    cfg.hasKey = !!data.has_key;
    cfg.thinking = !!data.thinking;
    cfg.contextTurns = data.context_turns || 10;
    cfg.contextTokens = data.context_tokens || 128;
    cfg.vision = !!data.vision;
    // 保存后把后端加密过的值放回框里：看着还是「已配置」的圆点，
    // 用户再点保存也不会把空串或者明文当新 key 提交
    cfg.key = data.api_key || "";
    cfgMsg.value = "已保存";
  } catch (err) {
    cfgMsg.value = err.message;
  } finally {
    cfgSaving = false;
  }
}

// ---------------------------------------------------------------- 对话（SSE 流式）
// 消息与请求句柄都在 useAgent 的模块级状态里：关面板不丢对话、不断流
let controller = null;

function onKeydown(event) {
  if (event.key !== "Enter") return;
  if (event.isComposing || event.shiftKey || streaming.value) return;
  event.preventDefault();
  send();
}

async function send() {
  const text = draft.value.trim();
  const images = pendingImages.value.slice();
  if ((!text && !images.length) || streaming.value) return;
  // 发问前先强制上报一次画布：不等 2 秒防抖，避免后端拿着旧快照回答
  // 「画布是空的」这类和眼前不一致的话
  try {
    await graph.reportCanvasSnapshot?.();
  } catch {
    /* 上报失败不影响提问 */
  }
  const userMsg = { role: "user", text };
  if (images.length) userMsg.images = images;
  messages.value.push(userMsg);
  draft.value = "";
  pendingImages.value = [];
  // 占位的助手消息：流式过程中逐段追加 text
  const reply = reactive({
    role: "assistant",
    text: "",
    reasoning: "",
    error: false,
    streaming: true,
    toolTrace: [],
    // 待确认的写类工具：[{commandId, name, args, state, result}]
    pendingOps: [],
    // 正在跑的工作流（generate 工具）：{name, args}
    generating: null,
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
        messages: messages.value
          .filter((m) => !m.error && (m.text || (m.images && m.images.length)))
          .map((m) => ({ role: m.role, content: m.text, images: m.images })),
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
          // 生成失败（工作流报错、超时、没有产物）/ 找不到素材
          if (obj.tool_fail) {
            reply.generating = null;
            reply.error = true;
            const prefix = obj.tool_fail.name === "generate" ? "生成失败：" : "";
            reply.text = reply.text || `${prefix}${obj.tool_fail.error}`;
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

// ---------------------------------------------------------------- 画布操作指令
// agent 回复末尾可能带 ```canvas_ops 代码块，解析成操作列表显示确认卡
const OPS_RE = /```canvas_ops\s*([\s\S]*?)```/;

// ---------------------------------------------------------------- 工具调用（真 agent）
// 后端通过 SSE 推 tool_call（写类，需确认）/ tool_done（读类，已执行）事件。
// 写类工具挂到消息的 pendingOps 上显示确认卡，用户执行后把结果回传后端继续循环。
const TOOL_LABELS = {
  add_node: "新建节点",
  set_prompt: "设置提示词",
  set_param: "设置参数",
  run_node: "运行节点",
  connect_nodes: "连接节点",
  delete_node: "删除节点",
  attach_media: "挂载素材",
  list_nodes: "查看画布节点",
  get_node: "读取节点详情",
  list_workflows: "查看工作流列表",
  get_workflow_fields: "查看工作流字段",
  list_assets: "查看素材库",
  list_prompts: "查看提示词库",
  generate: "生成内容",
  show_asset: "展示素材",
};

function toolLabel(name) {
  return TOOL_LABELS[name] || name;
}

// 工具失败的原因：取第一条带 error 的失败记录，界面上留一行说明
function traceError(msg) {
  const failed = (msg.toolTrace || []).find((t) => t.ok === false && t.error);
  return failed ? failed.error : "";
}

// 轨迹标签点开 / 收起：没有返回内容（失败、老消息）时不动
function toggleTrace(trace) {
  if (!trace.text) return;
  trace.open = !trace.open;
  nextTick(scrollToEnd);
}

// 读类工具返回的内容 -> 展开时显示的几行文字。
// 后端传的是瘦身后的 JSON 串，解析失败（被截断）就原样显示，至少不丢信息。
// 按工具分别整理：用户点「查看工作流字段」想看的是字段名，不是 JSON 括号。
function traceText(name, detail) {
  if (!detail) return "";
  let data;
  try {
    data = JSON.parse(detail);
  } catch {
    return detail;
  }
  if (!data || typeof data !== "object") return String(data);

  if (name === "list_workflows") {
    const list = data.workflows || [];
    return list.length ? list.map((w, i) => `${i + 1}. ${w}`).join("\n") : "（还没有工作流）";
  }
  if (name === "list_assets") {
    const files = data.files || [];
    if (!files.length) return "（没找到文件）";
    return files
      .map((f) => `${f.filename}${f.subfolder ? `（${f.subfolder}）` : ""} · ${f.type}`)
      .join("\n");
  }
  if (name === "get_workflow_fields") {
    const fields = data.fields || [];
    if (!fields.length) return `（${data.workflow || "该工作流"} 没有暴露字段）`;
    return fields.map((f) => `${f.label || f.key}｜${f.key}｜${f.type}`).join("\n");
  }
  if (name === "list_prompts") {
    // 列表：名字（类型）+ 前 200 字预览；按名字取单条时回来的是完整原文
    const list = data.prompts || [];
    if (list.length) {
      return list
        .map((p) => `${p.name}（${p.type}）${p.preview ? `\n  ${p.preview}` : ""}`)
        .join("\n");
    }
    if (data.text) return `${data.name || "提示词"}（${data.type || ""}）\n${data.text}`;
    return "（提示词库还是空的）";
  }
  if (name === "list_nodes") {
    const nodes = data.nodes || [];
    if (!nodes.length) return "（画布上还没有节点）";
    return nodes
      .map((n) => `${n.title} · ${n.type}${n.workflow ? ` · ${n.workflow}` : ""}`)
      .join("\n");
  }
  if (name === "get_node") {
    const lines = [`${data.title || data.id || "节点"}${data.type ? ` · ${data.type}` : ""}`];
    if (data.workflow) lines.push(`工作流：${data.workflow}`);
    for (const [nodeId, fields] of Object.entries(data.params || {}).slice(0, 6)) {
      if (fields && typeof fields === "object") {
        for (const [key, value] of Object.entries(fields).slice(0, 12)) {
          lines.push(`${key} = ${typeof value === "object" ? JSON.stringify(value) : value}`);
        }
      } else {
        lines.push(`${nodeId} = ${fields}`);
      }
    }
    return lines.join("\n");
  }
  return JSON.stringify(data, null, 2);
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
    runToolOp(reply, op).then(() => {
      reply.pendingOps.push(op);
      nextTick(scrollToEnd);
    });
    return;
  }
  reply.pendingOps.push(op);
  nextTick(scrollToEnd);
}

// 工具参数的一句话描述（确认卡用）
function toolArgsDesc(name, args) {
  switch (name) {
    case "add_node": return `「${args.title || "未命名"}」${args.prompt ? "，提示词已备" : ""}`;
    case "set_prompt": return `「${args.nodeTitle}」提示词`;
    case "set_param": return `「${args.nodeTitle}」${args.field} = ${args.value}`;
    case "run_node": return `运行「${args.nodeTitle}」`;
    case "connect_nodes": return `「${args.from}」→「${args.to}」`;
    case "delete_node": return `删除「${args.nodeTitle}」`;
    case "attach_media": return `「${args.nodeTitle}」挂载 ${args.filename}`;
    default: return JSON.stringify(args);
  }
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

// 把这次生成的产物摆到画布上：新开一个节点，素材直接用现成的 /view 引用
function addResultToCanvas(res) {
  const items = graph.itemsFromRefs?.(res.refs || []);
  if (!items || !items.length) return;
  // 单独进撤销栈：加错了能 Ctrl+Z 退回去
  graph.captureUndo?.();
  // 落在当前视窗中心，并复用画布的占位计算：被占用了就往下挪，不会压在已有节点上
  const slot = graph.slotInView?.() || { x: (graph.viewport?.value?.x || 0) + 240, y: (graph.viewport?.value?.y || 0) + 180 };
  const id = graph.addNode(slot);
  if (!id) return;
  graph.appendItems?.(id, items);
  // 节点标题用工作流名（取素材时是「素材」），方便一眼看出这批文件是哪来的
  const title = res.label || res.workflow;
  if (title) graph.renameNode?.(id, title);
}

async function runToolOp(reply, op) {
  if (op.state === "running" || op.state === "done") return;
  op.state = "running";
  op.result = null;
  // 每个工具操作单独进撤销栈：AI 改错了能 Ctrl+Z 退回去，和手动操作一致
  graph.captureUndo?.();
  let result;
  try {
    result = await executeTool(op.name, op.args);
  } catch (err) {
    result = { error: true, message: err.message };
  }
  op.result = result;
  op.state = "done";
  // 先把最新画布上报后端再回传结果：否则助手下一步 list_nodes / get_node
  // 读到的还是执行前的旧快照，会出现「刚建好却说画布是空的」
  try {
    await graph.reportCanvasSnapshot?.();
  } catch {
    /* 上报失败不影响工具结果 */
  }
  // 把执行结果回传后端，唤醒挂起的工具循环
  try {
    await fetch("/infinite_canvas/api/agent/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas: graph.canvasIdOf?.() || "",
        command_id: op.commandId,
        result,
      }),
    });
  } catch {
    /* 回传失败时后端会超时，不影响前端展示 */
  }
  nextTick(scrollToEnd);
}

// 忽略：除了把卡片标成已忽略，还得告诉后端，否则它会一直挂着等这个结果
// （后端最多等 300 秒才超时，期间这条对话就一直是「卡住」的状态）
function dismissPendingOps(msg) {
  for (const op of msg.pendingOps || []) {
    if (op.state !== "pending") continue;
    op.state = "dismissed";
    fetch("/infinite_canvas/api/agent/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas: graph.canvasIdOf?.() || "",
        command_id: op.commandId,
        result: { dismissed: true, message: "用户忽略了该操作，没有执行" },
      }),
    }).catch(() => {});
  }
}

// 把工具调用映射到 useGraph 的现有方法
async function executeTool(name, args) {
  switch (name) {
    case "add_node": {
      const wf = await graph.ensureWorkflows?.();
      if (!wf) throw new Error("没有可用工作流，请先在「工作流配置」里上传工作流");
      // 用户点名的节点常常已经在画布上，模型却又调了一次 add_node：
      // 直接复用同名节点，避免画布上出现两个同名节点、后续按名字操作时命中错的那个
      const wanted = String(args.title || "").trim();
      const key = wanted ? normTitle(wanted) : "";
      const existing = key
        ? (graph.nodes?.value || []).find(
            (n) => n.type === "workflow" && normTitle(n.data?.title) === key
          )
        : null;
      if (existing) {
        const target = graph.findNode?.(existing.id) || existing;
        if (args.workflow) {
          target.data.workflow = args.workflow;
          target.data.params = {};
        }
        if (args.prompt) await graph.setNodePrompt(target.id, args.prompt);
        return { ok: true, message: `节点「${target.data?.title || wanted}」已存在，直接复用（未新建）` };
      }
      // 落在当前视窗中心，并复用画布的占位计算（撞上已有节点就往下挪）：
      // 以前是固定坐标 + 粗略碰撞，连续建几个就叠在一起
      const id = graph.addNode(graph.slotInView?.() || { x: 0, y: 0 });
      if (!id) throw new Error("新建节点失败");
      // 指定了工作流就换掉默认的：以前这个参数被静默忽略，模型以为绑上了其实没有
      if (args.workflow) {
        const node = graph.findNode?.(id);
        if (node) {
          node.data.workflow = args.workflow;
          node.data.params = {};
        }
      }
      if (args.title) {
        // renameNode 找不到节点时返回空串。这里必须当成失败，
        // 否则会出现「提示已建好 → 实际还叫节点1 → 下一步按名字找不到」的连锁错误
        const applied = graph.renameNode(id, args.title);
        if (!applied) throw new Error(`节点已创建但改名「${args.title}」失败`);
      }
      if (args.prompt) await graph.setNodePrompt(id, args.prompt);
      return { ok: true, message: `已新建节点「${args.title || ""}」` };
    }
    case "set_prompt": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      await graph.setNodePrompt(node.id, args.text || "");
      return { ok: true, message: `已设置「${args.nodeTitle}」提示词` };
    }
    case "set_param": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      // 先拿到字段定义再写：下拉框要按 options 校准，数字字段要转成数字，
      // 直接写原值会在运行时被 ComfyUI 校验拒掉，而且报错看不出是哪个字段
      const fields = await fetchWorkflowFields(node.data.workflow);
      const target = fields.find((f) => f.key === args.field || f.label === args.field);
      if (!target) throw new Error(`节点「${args.nodeTitle}」没有字段「${args.field}」`);
      const value = fitFieldValue(target, args.value);
      const params = { ...(node.data.params || {}) };
      params[target.nodeId] = { ...(params[target.nodeId] || {}), [target.key]: value };
      // 走画布的统一写入：store 与 v-model 两份对象一起更新，
      // 否则快照里还是旧参数，助手会误以为没设置成功
      graph.writeParams?.(node.id, params) ?? (node.data.params = params);
      return { ok: true, message: `已设置「${args.nodeTitle}」${target.label || target.key}` };
    }
    case "run_node": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      // mode=rerun：原地重跑，先丢弃节点上已有的产物，新结果覆盖回该节点。
      // 否则（默认 dispatch）和画布上点运行一致：有产物就派发下游，原节点保留
      const rerun = String(args.mode || "").trim() === "rerun";
      if (rerun) {
        graph.setNodeMedia?.(node.id, []);
        graph.runShotNode(node.id);
        return { ok: true, message: `已原地重跑「${args.nodeTitle}」，原有产物已丢弃，新结果会覆盖到该节点` };
      }
      const inPlace = !!node.data?.fromPreprocess;
      const ownCount = (node.data?.media || []).length;
      const inputCount = (node.data?.inputMedia || []).length;
      const targetId = !inPlace && ownCount ? graph.spawnChildNode(node.id) : node.id;
      graph.runShotNode(targetId);
      return {
        ok: true,
        message:
          targetId === node.id
            ? `已提交运行「${args.nodeTitle}」${inputCount ? `，用 ${inputCount} 张上游素材作输入` : ""}，结果会填到这个节点`
            : `「${args.nodeTitle}」自身已有 ${ownCount} 张产物，已派发一个新的下游节点运行，`
              + "结果落在新节点上（画布上会多出一个节点）",
      };
    }
    case "connect_nodes": {
      const from = findNodeByTitle(args.from);
      const to = findNodeByTitle(args.to);
      if (!from) throw new Error(`找不到上游节点「${args.from}」`);
      if (!to) throw new Error(`找不到下游节点「${args.to}」`);
      if (from.id === to.id) throw new Error(`「${args.from}」和「${args.to}」是同一个节点，不能自己连自己`);
      // 重复连线会画出两条重叠的线，也重复触发素材继承：已经连上就跳过
      const linked = (graph.edges?.value || []).some(
        (edge) => edge.source === from.id && edge.target === to.id
      );
      if (!linked) graph.addEdge(from.id, null, to.id, null);
      graph.inheritMedia(from.id, to.id);
      // 把继承到的素材数量回给模型：它据此就知道下游已经拿到上游的图、
      // 下一步直接跑下游节点即可，不用再跑一遍上游
      const fed = (graph.findNode?.(to.id)?.data?.inputMedia || to.data?.inputMedia || []).length;
      return {
        ok: true,
        message:
          `${linked ? "原本已相连" : "已连接"}「${args.from}」→「${args.to}」` +
          (fed ? `，${args.to} 现有 ${fed} 张输入素材` : ""),
      };
    }
    case "delete_node": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      graph.deleteNode(node.id);
      return { ok: true, message: `已删除节点「${args.nodeTitle}」` };
    }
    case "attach_media": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      const file = await fetchAssetFile(args.filename);
      if (!file) throw new Error(`素材库里找不到「${args.filename}」`);
      const ok = graph.appendMedia(node.id, [file]);
      if (!ok) throw new Error(`挂载素材到「${args.nodeTitle}」失败`);
      return { ok: true, message: `已把「${args.filename}」挂到「${args.nodeTitle}」` };
    }
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

// 展示文本：流式期间直接显示 text；结束后显示去掉 ops 块的 displayText；
// 历史消息没有 displayText 字段，兜底用 text（并去掉 ops 块）
function displayText(msg) {
  if (msg.displayText !== undefined) return msg.displayText;
  return (msg.text || "").replace(OPS_RE, "").trim();
}

// 气泡里没有任何内容时整块不渲染：只挂了生成产物的助手消息不该留一个空框
function hasBubble(msg) {
  return !!(
    msg.streaming ||
    msg.reasoning ||
    displayText(msg) ||
    (msg.toolTrace && msg.toolTrace.length) ||
    (msg.pendingOps && msg.pendingOps.length)
  );
}

function parseOps(msg) {
  const match = OPS_RE.exec(msg.text || "");
  if (!match) {
    msg.displayText = msg.text;
    return;
  }
  // 兼容旧版 canvas_ops 块：转成工具调用确认卡的形式
  msg.displayText = (msg.text || "").replace(OPS_RE, "").trim();
  try {
    const ops = JSON.parse(match[1]);
    if (Array.isArray(ops) && ops.length) {
      msg.pendingOps = ops
        .filter((op) => op && typeof op.op === "string")
        .map((op, i) => ({
          commandId: `legacy_${i}`,
          name: LEGACY_OP_TO_TOOL[op.op] || op.op,
          args: legacyOpArgs(op),
          state: "pending",
          result: null,
        }));
    }
  } catch {
    /* JSON 不合法就当普通文本 */
    msg.displayText = msg.text;
  }
}

// 旧版 canvas_ops 的操作名 → 工具名映射（历史消息兼容）
const LEGACY_OP_TO_TOOL = {
  addNode: "add_node",
  setPrompt: "set_prompt",
  setParam: "set_param",
  runNode: "run_node",
  connect: "connect_nodes",
  deleteNode: "delete_node",
  attachMedia: "attach_media",
};

function legacyOpArgs(op) {
  switch (op.op) {
    case "addNode": return { title: op.title, prompt: op.prompt };
    case "setPrompt": return { nodeTitle: op.nodeTitle, text: op.text };
    case "setParam": return { nodeTitle: op.nodeTitle, field: op.field, value: op.value };
    case "runNode": return { nodeTitle: op.nodeTitle };
    case "connect": return { from: op.from, to: op.to };
    case "deleteNode": return { nodeTitle: op.nodeTitle };
    case "attachMedia": return { nodeTitle: op.nodeTitle, filename: op.filename };
    default: return {};
  }
}

// 名字匹配用的归一化：去掉所有空白和零宽字符，再忽略大小写。
// 清单里看着一模一样的「节点1」，实际可能带了个不可见字符或行尾空格，
// 严格相等就会「列表里有、按名字却找不到」
const INVISIBLE_RE = /[\s\u200b-\u200f\u2028\u2029\ufeff]/g;
function normTitle(value) {
  return String(value || "")
    .replace(INVISIBLE_RE, "")
    // 模型常把说明一起抄进名字：B [workflow]、B（类型: workflow）、「B」，统一剥掉
    .replace(/[「」『』"'`]/g, "")
    .replace(/[\[(（][^\])）]*[\])）]/g, "")
    .replace(/[\]:：]+$/, "")
    .toLowerCase();
}

function findNodeByTitle(title) {
  const wanted = String(title || "").trim();
  if (!wanted) return null;

  // 1. 精确：store 里刚建好、还没同步到 v-model 的节点也能命中
  if (typeof graph?.findNodeByTitle === "function") {
    const hit = graph.findNodeByTitle(wanted);
    if (hit) return hit;
  }

  // 2. 归一化后相等；3. 唯一前缀（模型常把标题截断成半截）
  const list = graph?.nodes?.value || [];
  const key = normTitle(wanted);
  if (!key) return null;
  const exact = list.filter((n) => normTitle(n.data?.title) === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return exact[0];
  const prefixed = list.filter((n) => normTitle(n.data?.title).startsWith(key));
  return prefixed.length === 1 ? prefixed[0] : null;
}

// 找不到节点时把画布上真实的节点名带上：模型下一轮就能改对名字，
// 不用拿着一个不存在的名字反复重试（界面上也不再只有一句「找不到」）
function nodeNotFound(title) {
  const names = (graph?.nodes?.value || [])
    .slice(0, 20)
    .map((n) => n.data?.title)
    .filter(Boolean);
  const hint = names.length ? `，当前画布上有：${names.map((n) => `「${n}」`).join("、")}` : "，当前画布上没有节点";
  return new Error(`找不到节点「${title}」${hint}`);
}

// 按文件名从素材库取回 File 对象（input / output 都找）
async function fetchAssetFile(filename) {
  for (const type of ["input", "output"]) {
    const res = await fetch(
      `/infinite_canvas/api/library/assets?type=${type}&q=${encodeURIComponent(filename)}&limit=10`
    );
    const data = await res.json().catch(() => null);
    const hit = (data?.files || []).find((a) => a.filename === filename);
    if (!hit) continue;
    // 原图走 ComfyUI 的 /view 接口
    const params = new URLSearchParams({
      filename: hit.filename,
      subfolder: hit.subfolder || "",
      type: hit.type || type,
    });
    const fileRes = await fetch(`/view?${params.toString()}`);
    if (!fileRes.ok) continue;
    const blob = await fileRes.blob();
    return new File([blob], filename, { type: blob.type || "image/png" });
  }
  return null;
}

async function fetchWorkflowFields(workflow) {
  const res = await fetch(`/infinite_canvas/api/workflows/${encodeURIComponent(workflow)}/fields`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.fields || [];
}

// 把模型给的值对齐到字段的真实取值：下拉框必须是选项原文。
// 模型常把「16:9 (Widescreen)」写成「16:9」，写进参数后提交时会被 ComfyUI 校验拒掉，
// 而且报错里看不出是哪个字段，所以在写入前先宽松匹配一次，匹配不上直接报错。
function fitFieldValue(field, value) {
  const kind = field?.type;
  const label = field?.label || field?.key || "";
  if (kind === "select") {
    const options = field.options || [];
    if (!options.length) return value;
    const text = String(value ?? "").trim();
    if (options.includes(text)) return text;
    const probe = text.toLowerCase().replace(/\s+/g, "");
    const same = options.find(
      (option) => String(option).toLowerCase().replace(/\s+/g, "") === probe
    );
    if (same) return same;
    const hits = probe
      ? options.filter((option) =>
          String(option).toLowerCase().replace(/\s+/g, "").startsWith(probe)
        )
      : [];
    if (hits.length === 1) return hits[0];
    throw new Error(`「${label}」不接受「${text}」，只能取：${options.join("、")}`);
  }
  if (["number", "slider", "random"].includes(kind) && typeof value === "string") {
    const text = value.trim();
    if (!text) return value;
    const number = Number(text);
    if (!Number.isFinite(number)) throw new Error(`「${label}」需要数字，收到「${text}」`);
    return number;
  }
  if ((kind === "text" || kind === "textarea") && typeof value !== "string") {
    return String(value);
  }
  return value;
}

function stopStream() {
  controller?.abort();
}

function scrollToEnd() {
  const el = bodyEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

onMounted(() => {
  window.addEventListener("keydown", onEsc, true);
  document.addEventListener("pointerdown", onDocPointerDown);
  loadConfig();
  loadSessions().then(() => {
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
  if (event.key === "Escape") emit("close");
}
</script>

<style scoped>
.agent-panel {
  position: absolute;
  /* 贴左侧通栏：入口在工具栏左边，面板也从左边出来；
     右边留给「快捷键 / 提示词 / 资产库 / 日志」，两边不再抢位置 */
  left: 12px;
  top: 12px;
  bottom: 12px;
  z-index: 7;
  display: flex;
  flex-direction: column;
  /* 宽度按截图比例约视口 27%，上限 520px；窄屏时保底 320px */
  width: clamp(320px, 27vw, 520px);
  border: 1px solid var(--c-line);
  border-radius: 14px;
  background: color-mix(in srgb, var(--c-surface) 96%, transparent);
  box-shadow: 0 16px 40px var(--c-shadow);
  backdrop-filter: blur(12px);
  overflow: hidden;
}

.ap-head {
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

/* 会话切换下拉 */
.ap-sessions {
  position: relative;
  min-width: 0;
}

.ap-session-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 200px;
  padding: 3px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s;
}

.ap-session-btn:hover {
  background: var(--c-hover);
}

.ap-session-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ap-session-pop {
  position: absolute;
  top: 30px;
  left: 0;
  z-index: 10;
  width: 220px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-surface);
  box-shadow: 0 12px 32px var(--c-shadow);
  overflow: hidden;
}

.ap-session-list {
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
}

.ap-session-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.12s;
}

.ap-session-item:hover {
  background: var(--c-hover);
}

.ap-session-item.is-active {
  background: var(--c-accent-weak);
}

.ap-session-item-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 400;
}

.ap-session-del {
  flex: none;
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s, background 0.12s, color 0.12s;
}

.ap-session-item:hover .ap-session-del {
  opacity: 1;
}

.ap-session-del:hover {
  background: color-mix(in srgb, var(--c-danger) 14%, transparent);
  color: var(--c-danger);
}

.ap-session-empty {
  padding: 12px;
  text-align: center;
  color: var(--c-muted);
  font-size: 12px;
  font-weight: 400;
}

.ap-session-new {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-top: 1px solid var(--c-line);
  background: transparent;
  color: var(--c-accent);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s;
}

.ap-session-new:hover {
  background: var(--c-hover);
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

/* 设置区：标题栏下方展开的一小节 */
.ap-config {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px;
  border-bottom: 1px solid var(--c-line);
  background: var(--c-inset);
  /* 面板高度固定（约 452px），设置项一展开会把消息区挤没：这里自己滚 */
  max-height: 264px;
  overflow-y: auto;
  flex: none;
}

.ap-cfg-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ap-cfg-label {
  flex: none;
  width: 56px;
  color: var(--c-muted);
  font-size: 12px;
}

.ap-cfg-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--c-line-strong);
  border-radius: 8px;
  background: var(--c-surface);
  color: var(--c-text);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.15s;
}

.ap-cfg-input:focus {
  border-color: var(--c-accent);
}

.ap-cfg-input::placeholder {
  color: var(--c-muted);
}

/* API Key 输入框：右侧留出眼睛按钮的位置 */
.ap-cfg-key {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  min-width: 0;
}

.ap-cfg-key .ap-cfg-input {
  padding-right: 28px;
}

.ap-cfg-eye {
  position: absolute;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}

.ap-cfg-eye:hover,
.ap-cfg-eye.is-on {
  color: var(--c-text);
  background: var(--c-hover);
}

.ap-cfg-select {
  appearance: none;
  cursor: pointer;
}

.ap-cfg-switch {
  width: 34px;
  height: 19px;
  appearance: none;
  position: relative;
  flex: none;
  border-radius: 999px;
  background: var(--c-line-strong);
  cursor: pointer;
  transition: background 0.15s;
}

.ap-cfg-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--c-surface);
  transition: transform 0.15s;
}

.ap-cfg-switch:checked {
  background: var(--c-accent);
}

.ap-cfg-switch:checked::after {
  transform: translateX(15px);
}

.ap-cfg-note {
  color: var(--c-muted);
  font-size: 11px;
}

/* 思考过程：折叠区，弱化展示 */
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
.ap-ops {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--c-accent) 30%, var(--c-line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--c-accent) 5%, var(--c-inset));
  /* 气泡上的 pre-wrap 会继承下来：参数文本里带换行时整段会一个字一行 */
  white-space: normal;
  overflow-wrap: anywhere;
}

.ap-op-item {
  /* 用 grid 而不是 flex：flex + min-width:0 在长文件名 / 带换行的文本上
     会被压成一列一个字（竖排），grid 的 1fr 不会出现这种收缩 */
  display: grid;
  /* 只留两列：第三列（执行结果）另起一行。
     工具返回的结果有时很长（「已把 xxx 挂到 yyy」），放同一行会把描述挤成一条竖线 */
  grid-template-columns: 16px minmax(0, 1fr);
  align-items: start;
  column-gap: 6px;
  padding: 3px 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--c-text);
}

.ap-op-icon {
  width: 16px;
  text-align: center;
  line-height: 1.6;
  color: var(--c-accent);
}

.ap-op-desc {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: normal;
}

.ap-op-actions {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.ap-op-run,
.ap-op-dismiss {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: filter 0.15s, background 0.15s;
}

.ap-op-run {
  background: var(--c-accent);
  color: var(--c-on-accent);
}

.ap-op-run:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ap-op-run:disabled {
  opacity: 0.6;
  cursor: default;
}

.ap-op-dismiss {
  background: transparent;
  border: 1px solid var(--c-line-strong);
  color: var(--c-muted);
}

.ap-op-dismiss:hover:not(:disabled) {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-op-result {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--c-muted);
}

.ap-op-result.is-error {
  color: var(--c-danger);
}

/* 工具调用轨迹：读类工具静默执行后的小标签 */
.ap-trace {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.ap-trace-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: var(--c-inset);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  line-height: 1.6;
  cursor: pointer;
  transition: color 0.14s ease, background 0.14s ease;
}

/* 没有可展开内容（失败 / 老消息）时不做成按钮的样子，免得点了没反应 */
.ap-trace-item.is-flat {
  cursor: default;
}

.ap-trace-item:hover:not(.is-flat) {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-trace-item.is-open {
  color: var(--c-text);
}

.ap-trace-item.is-fail {
  color: var(--c-danger);
}

/* 小箭头：展开时转 180°，一眼看出这块能点 */
.ap-trace-caret {
  flex: none;
  opacity: 0.7;
  transition: transform 0.16s ease;
}

.ap-trace-item.is-open .ap-trace-caret {
  transform: rotate(180deg);
}

/* 展开后的返回内容：等宽、可横向滚动，最多 180px 高，不把对话顶走 */
.ap-trace-detail {
  margin: 5px 0 0;
  padding: 7px 9px;
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  background: var(--c-inset);
  color: var(--c-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.6;
  white-space: pre;
}

/* 失败原因：一行小字，折行显示，不占太多高度 */
.ap-trace-error {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--c-danger);
  opacity: 0.85;
  word-break: break-word;
}

.ap-op-state {
  /* 执行结果另起一行，和描述文字同列对齐；内容再长也只占这一行 */
  grid-column: 2;
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--c-muted);
  overflow-wrap: anywhere;
}

.ap-op-state.is-error {
  color: var(--c-danger);
}

.ap-cfg-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.ap-cfg-msg {
  margin-right: auto;
  color: var(--c-muted);
  font-size: 11.5px;
}

.ap-cfg-save {
  height: 26px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--c-accent);
  color: var(--c-on-accent);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: filter 0.15s, opacity 0.15s;
}

.ap-cfg-save:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ap-cfg-save:disabled {
  opacity: 0.6;
  cursor: default;
}

.ap-fade-enter-active,
.ap-fade-leave-active {
  transition: opacity 0.15s;
}

.ap-fade-enter-from,
.ap-fade-leave-to {
  opacity: 0;
}

.ap-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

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

.ap-msg {
  display: flex;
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

/* 助手回复拉满面板宽度：里面还会挂确认卡、工具轨迹和产物，
   按 86% 收着的话右边会空出一条，卡片也被挤窄 */
.ap-msg.is-assistant .ap-bubble {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}

.ap-msg.is-user .ap-bubble {
  background: var(--c-accent-weak);
  border: 1px solid color-mix(in srgb, var(--c-accent) 32%, transparent);
}

/* 出错的消息：红色调，提示可重试 */
.ap-bubble.is-error {
  background: color-mix(in srgb, var(--c-danger) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--c-danger) 35%, transparent);
  color: var(--c-danger);
}

/* ------------------------------------------------------------ 生成产物 */
.ap-gen {
  width: 100%;
  margin-top: 8px;
  padding: 8px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
}

/* 跑工作流时的占位：一个呼吸的圆点 + 一句「别关面板」 */
.ap-gen.is-running {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  font-size: 12px;
  color: var(--c-muted);
}

.ap-gen-run {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ap-gen-dot {
  flex: none;
  width: 7px;
  height: 7px;
  /* 和第一行文字的视觉中线对齐 */
  margin-top: 5px;
  border-radius: 50%;
  background: var(--c-accent);
  animation: ap-gen-pulse 1.2s ease-in-out infinite;
}

@keyframes ap-gen-pulse {
  0%,
  100% {
    opacity: 0.3;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}

.ap-gen-note {
  font-size: 11px;
  opacity: 0.7;
}

.ap-gen-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.ap-gen-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--c-muted);
}

.ap-gen-act {
  flex: none;
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-text);
  font-size: 11px;
  cursor: pointer;
}

.ap-gen-act:hover {
  border-color: var(--c-accent);
  color: var(--c-accent);
}

.ap-gen-grid {
  display: grid;
  gap: 6px;
}

.ap-gen-grid.is-multi {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.ap-gen-grid.is-single {
  grid-template-columns: minmax(0, 1fr);
}

.ap-gen-item {
  display: block;
  border-radius: 8px;
  overflow: hidden;
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
}

.ap-gen-item img,
.ap-gen-item video {
  display: block;
  width: 100%;
  height: auto;
  /* 竖图 / 长视频封顶，避免一条产物把整段对话顶到屏幕外 */
  max-height: 360px;
  object-fit: contain;
}

.ap-gen-item audio {
  display: block;
  width: 100%;
}

.ap-gen-file {
  display: block;
  padding: 10px;
  font-size: 12px;
  word-break: break-all;
}

/* 文本类产物（SaveText 之类）：等宽排版，长行折行不横向滚动 */
.ap-gen-text {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 流式回复尚未吐出内容时的三点动画 */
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

.ap-input {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  transition: background 0.15s;
}

/* 拖文件悬停在输入区上时高亮 */
.ap-input.is-drop {
  background: var(--c-accent-weak);
}

/* 待发送附件缩略图 */
.ap-pending {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ap-pending-item {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--c-line-strong);
}

.ap-pending-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ap-pending-del {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  cursor: pointer;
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

.ap-attach {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ap-attach:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

/* 输入框外壳：发送按钮浮在右下角 */
.ap-field {
  position: relative;
}

.ap-textarea {
  width: 100%;
  resize: none;
  padding: 9px 11px 34px;
  border: 1px solid var(--c-line-strong);
  border-radius: 12px;
  background: var(--c-surface-3);
  color: var(--c-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  transition: border-color 0.15s;
}

.ap-textarea::placeholder {
  color: var(--c-muted);
}

.ap-textarea:focus {
  border-color: var(--c-accent);
}

.ap-field-bar {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.ap-send {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--c-accent);
  color: var(--c-on-accent);
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}

.ap-send:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ap-send:disabled {
  background: var(--c-line-strong);
  color: var(--c-muted);
  cursor: default;
}
</style>