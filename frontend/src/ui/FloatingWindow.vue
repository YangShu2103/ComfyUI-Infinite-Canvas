<template>
  <!-- 遮罩：弹窗开着时盖住画布和所有面板，画布上的东西点不到、拖不动；
       点遮罩不关弹窗（表单里可能有没保存的改动），Esc / 右上角关闭 -->
  <div class="float-mask" aria-hidden="true" />
  <div
    class="float-window"
    :class="{ 'is-chat': tone === 'chat' }"
    role="dialog"
    :aria-label="title"
    :style="{ width, height }"
  >
    <header class="float-head">
      <span class="float-title">{{ title }}</span>
      <button class="float-close" title="关闭" @click="emit('close')">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path
            d="M3 3l8 8M11 3l-8 8"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </header>
    <div class="float-body">
      <slot />
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted } from "vue";
import { popOverlay, pushOverlay } from "../shared/overlayLayers.js";

defineProps({
  title: { type: String, default: "" },
  width: { type: String, default: "80vw" },
  height: { type: String, default: "80vh" },
  // 底色：空 = 通用弹窗（--c-panel），chat = 跟对话窗同一套（--c-surface）
  tone: { type: String, default: "" },
});

const emit = defineEmits(["close"]);

function closeOnEsc(event) {
  if (event.key === "Escape") emit("close");
}

// 入栈期间下层 AgentPanel 不响应 Esc，只关这一层弹窗
const layerToken = {};

onMounted(() => {
  pushOverlay(layerToken);
  window.addEventListener("keydown", closeOnEsc);
});
onBeforeUnmount(() => {
  popOverlay(layerToken);
  window.removeEventListener("keydown", closeOnEsc);
});
</script>

<style scoped>
/* 遮罩层：18 在画布 / 面板（≤15）之上、窗口（20）之下，
   把下层全部挡住——弹窗开着时不能再去点、拖、滚画布 */
.float-mask {
  position: fixed;
  inset: 0;
  z-index: 18;
  background: color-mix(in srgb, #000 52%, transparent);
}

.float-window {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 20;
  display: flex;
  flex-direction: column;
  max-width: 96vw;
  max-height: 92vh;
  border: 1px solid var(--c-line);
  border-radius: 20px;
  background: var(--c-panel);
  box-shadow: 0 20px 60px var(--c-shadow);
}

/* 跟对话窗同一套配色：底色用对话面板的 surface，不再用通用灰 */
.float-window.is-chat {
  background: var(--c-surface);
}

.float-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 10px 10px 14px;
  border-bottom: 1px solid var(--c-line);
}

.float-title {
  font-size: 13px;
  font-weight: 600;
}

.float-close {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
}

.float-close:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

.float-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 16px;
  overflow: auto;
  color: var(--c-muted);
  font-size: 12px;
}
</style>
