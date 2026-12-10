<template>
  <header class="lib-head">
    <div class="lib-head-main">
      <button
        class="lib-pin"
        :class="{ 'is-on': pinned }"
        type="button"
        :title="pinned ? '取消常驻' : '常驻面板'"
        @click.stop="$emit('toggle-pin')"
      >
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
          <path d="M12 17v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          <path
            d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <span class="lib-title">任务队列</span>
    </div>
    <span class="lib-count" v-if="running.length || pending.length">
      {{ running.length }} 运行 · {{ pending.length }} 排队
    </span>
    <span class="lib-count" v-else-if="history.length">{{ history.length }} 条</span>
    <div class="lib-switch">
      <button type="button" :disabled="historyLoading" @click="loadHistory">刷新</button>
    </div>
  </header>

  <div class="lib-list history-list">
    <!-- 队列里还没跑完的任务：正在运行 / 排队中 -->
    <section v-if="running.length || pending.length" class="history-group">
      <h4 class="history-day">进行中</h4>
      <article
        v-for="item in running"
        :key="`run-${item.promptId}`"
        class="history-item"
      >
        <div class="history-thumb is-spinning"><span>↻</span></div>
        <div class="history-body">
          <p class="history-name">正在执行…</p>
          <p class="history-meta">运行中 · {{ shortId(item.promptId) }}</p>
        </div>
        <button
          class="history-stop"
          type="button"
          title="停止这个任务"
          aria-label="停止这个任务"
          :disabled="!!abortingId"
          @click="abortTask(item)"
        >
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <path
              d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
            />
          </svg>
        </button>
      </article>
      <article
        v-for="item in pending"
        :key="`wait-${item.promptId}`"
        class="history-item"
      >
        <div class="history-thumb"><span>{{ item.position }}</span></div>
        <div class="history-body">
          <p class="history-name">排队中</p>
          <p class="history-meta">第 {{ item.position }} 位 · {{ shortId(item.promptId) }}</p>
        </div>
        <button
          class="history-stop"
          type="button"
          title="从队列移出"
          aria-label="从队列移出"
          :disabled="!!abortingId"
          @click="abortTask(item)"
        >
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <path
              d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
            />
          </svg>
        </button>
      </article>
    </section>

    <section v-for="group in historyGroups" :key="group.label" class="history-group">
      <h4 class="history-day">{{ group.label }}</h4>
      <article
        v-for="item in group.items"
        :key="item.promptId"
        class="history-item"
        @mouseenter="openHistoryPreview($event, item)"
        @mouseleave="closePreview"
      >
        <div class="history-thumb">
          <img
            v-if="historyThumb(item)"
            :src="historyThumb(item)"
            alt=""
            loading="lazy"
            decoding="async"
            @error="markHistoryThumbFailed(item)"
          />
          <span v-else>{{ historyExt(item) }}</span>
        </div>
        <div class="history-body">
          <p class="history-name">{{ historyTitle(item) }}</p>
          <p v-if="item.error" class="history-meta is-error">
            {{ historyMeta(item) }} · {{ item.error }}
          </p>
          <p v-else class="history-meta">{{ historyMeta(item) }}</p>
        </div>
      </article>
    </section>
    <p v-if="!history.length && !running.length && !pending.length" class="lib-empty">
      {{ historyLoading ? "加载中…" : historyError || "还没有跑过的任务" }}
    </p>
  </div>

  <footer class="lib-foot">
    来自 ComfyUI 的队列历史，重启 ComfyUI 后会清空
  </footer>

  <!-- 悬停任务时的快速预览气泡 -->
  <PreviewBubble />
</template>

<script setup>
import { onBeforeUnmount, onMounted } from "vue";
import PreviewBubble from "./PreviewBubble.vue";
import "./styles/dock-shared.css";
import { closePreview } from "./useAssetPreview.js";
import {
  abortingId,
  abortTask,
  history,
  historyError,
  historyExt,
  historyGroups,
  historyLoading,
  historyMeta,
  historyThumb,
  historyTitle,
  loadHistory,
  markHistoryThumbFailed,
  openHistoryPreview,
  pending,
  running,
  shortId,
  startQueueHistory,
  stopQueueHistory,
} from "./useQueueHistory.js";

defineProps({
  pinned: { type: Boolean, default: false },
});
defineEmits(["toggle-pin"]);

// 面板挂载即开始刷新：立刻拉一次 + WebSocket 即时刷新 + 5 秒轮询兜底
onMounted(startQueueHistory);
onBeforeUnmount(stopQueueHistory);
</script>

<style scoped>
/* 任务队列日志 */
.history-list {
  gap: 0;
}

.history-group:first-child .history-day {
  margin-top: 2px;
}

.history-day {
  margin: 10px 0 4px;
  color: var(--c-muted);
  font-size: 11px;
  font-weight: 500;
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  padding: 6px;
  border-radius: 9px;
}

.history-item:hover {
  background: var(--c-surface-3);
}

.history-thumb {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 7px;
  background: var(--c-surface-2);
  color: var(--c-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

/* 运行中的任务用旋转箭头代替缩略图 */
.history-thumb.is-spinning span {
  animation: history-spin 1.1s linear infinite;
  font-size: 15px;
}

.history-thumb img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

/* 文件名在上、状态/耗时在下，上下贴住整行的 40px 高度 */
.history-body {
  flex: 1 1 auto;
  min-width: 0;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 2px;
}

.history-name {
  margin: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-meta {
  margin: 0;
  display: -webkit-box;
  overflow: hidden;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.4;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.history-meta.is-error {
  color: var(--c-danger);
}

/* 停止运行中 / 移除排队中的任务 */
.history-stop {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--c-line);
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.history-stop svg {
  display: block;
}

.history-stop:hover:not(:disabled) {
  border-color: var(--c-danger);
  color: var(--c-danger);
}

.history-stop:disabled {
  opacity: 0.45;
  cursor: default;
}

@keyframes history-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
