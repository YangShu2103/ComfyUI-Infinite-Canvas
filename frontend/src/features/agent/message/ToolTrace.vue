<template>
  <div v-if="trace && trace.length" class="ap-trace">
    <button
      v-for="(t, k) in trace"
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
    v-for="(t, k) in (trace || []).filter((item) => item.open && item.text)"
    :key="`trace-${k}`"
    class="ap-trace-detail"
  >{{ t.text }}</pre>
  <!-- 失败原因：以前只在模型那边留一份，界面上只剩「失败」两个字，
       分不清是版本不一致、权限问题还是真没找到 -->
  <div v-if="error" class="ap-trace-error">{{ error }}</div>
</template>

<script setup>
import { toolLabel } from "../../../shared/utils/agentTools.js";

defineProps({
  // 这条回复里每一次读类工具调用：{name, ok, error, text, open}
  trace: { type: Array, default: () => [] },
  // 失败原因（取第一条带 error 的记录），界面上留一行说明
  error: { type: String, default: "" },
});

const emit = defineEmits(["toggle"]);

// 轨迹标签点开 / 收起：没有返回内容（失败、老消息）时不动
function toggleTrace(item) {
  if (!item.text) return;
  item.open = !item.open;
  emit("toggle");
}
</script>

<style scoped>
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
</style>
