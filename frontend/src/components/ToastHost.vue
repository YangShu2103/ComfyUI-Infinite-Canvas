<template>
  <Teleport to="body">
    <!-- 全站轻提示的唯一出口：顶部居中、叠着往上排，不挡任何点击 -->
    <div class="toast-host">
      <TransitionGroup name="toast">
        <div
          v-for="item in items"
          :key="item.id"
          class="toast"
          :class="`is-${item.type}`"
          role="status"
        >
          {{ item.message }}
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<script setup>
import { toastState } from "../composables/useToast.js";

const items = toastState.items;
</script>

<style scoped>
.toast-host {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  /* 高于对话框（20）和节点提示（2700），低于拖拽影子（9999） */
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  /* 纯提示：不挡下面任何操作 */
  pointer-events: none;
}

.toast {
  max-width: min(560px, 80vw);
  padding: 8px 16px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.45;
  text-align: center;
  color: var(--c-text);
  background: var(--c-surface-3);
  border: 1px solid var(--c-line);
  box-shadow: 0 10px 28px var(--c-shadow);
  /* 长消息换行，别撑成一条细长条 */
  word-break: break-word;
}

.toast.is-error {
  color: var(--c-danger);
  background: var(--c-danger-soft);
  border-color: var(--c-danger-line);
}

.toast.is-info {
  color: var(--c-muted);
}

.toast-enter-active,
.toast-leave-active,
.toast-move {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
