<template>
  <Handle
    v-if="input"
    type="target"
    :position="Position.Left"
    class="ic-port"
    :class="{
      'is-on': showInput,
      'is-connected': inputConnected,
      'is-passive': passiveInput,
    }"
  >
    <div class="ic-port-hit" />
  </Handle>
  <Handle
    v-if="output"
    type="source"
    :position="Position.Right"
    class="ic-port"
    :class="{ 'is-on': showOutput, 'is-connected': outputConnected }"
  >
    <div class="ic-port-hit" />
  </Handle>
</template>

<script setup>
import { Handle, Position } from "@vue-flow/core";

defineProps({
  input: { type: Boolean, default: true },
  output: { type: Boolean, default: true },
  showInput: { type: Boolean, default: false },
  showOutput: { type: Boolean, default: false },
  inputConnected: { type: Boolean, default: false },
  outputConnected: { type: Boolean, default: false },
  // 被动入口：灰点、不可手动接线，只在已有连线时露出（文本节点的上游产物入口）
  passiveInput: { type: Boolean, default: false },
});
</script>

<style scoped>
/* 四种节点共用的端口：几何盒 / 半圆 / 热区保持一致。
   显隐由外层节点的 .ic-node 与 .is-connecting 控制，父组件的类名可以跨组件匹配 */
.vue-flow__handle.ic-port {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

/* 选中 / 拉线中 / 已连接 / 鼠标悬停节点时显示 */
.vue-flow__handle.ic-port.is-on,
.vue-flow__handle.ic-port.is-connected,
.ic-node:hover .vue-flow__handle.ic-port {
  opacity: 1;
}

/* 可见的半圆画在 ::before 上，尺寸与几何盒一致 */
.ic-port::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 20px;
  height: 20px;
  transform: translate(-50%, -50%);
  box-sizing: border-box;
  border-radius: 50%;
  background: var(--c-accent);
}

/* 只留内侧半边，直径贴在节点边框上 */
.vue-flow__handle-left.ic-port::before {
  clip-path: inset(0 50% 0 0);
}

.vue-flow__handle-right.ic-port::before {
  clip-path: inset(0 0 0 50%);
}

/* 拉线热区：72×72，比半圆大，隐藏态不响应 */
.ic-port-hit {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 72px;
  height: 72px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

/* 左右两侧热区整体向外偏移 20px，把遮挡节点内容的面积压到最小 */
.vue-flow__handle-left.ic-port .ic-port-hit {
  transform: translate(-50%, -50%) translateX(-20px);
}

.vue-flow__handle-right.ic-port .ic-port-hit {
  transform: translate(-50%, -50%) translateX(20px);
}

.vue-flow__handle.ic-port.is-on .ic-port-hit,
.vue-flow__handle.ic-port.is-connected .ic-port-hit,
.ic-node:hover .vue-flow__handle.ic-port .ic-port-hit {
  pointer-events: all;
}

/* 拉线时只显示能落线的一侧（is-on 由拉线方向决定）：另一侧连"已连接"和悬停都不再亮，
   右侧出口在拉线过程中等于不存在，也就不会让人以为可以落在同一侧 */
.ic-node.is-connecting .vue-flow__handle.ic-port {
  opacity: 0;
  pointer-events: none;
}

.ic-node.is-connecting .vue-flow__handle.ic-port.is-on {
  opacity: 1;
}

.ic-node.is-connecting .vue-flow__handle.ic-port .ic-port-hit {
  pointer-events: none;
}

.ic-node.is-connecting .vue-flow__handle.ic-port.is-on .ic-port-hit {
  pointer-events: all;
}

/* 被动入口只是"运行产物来源"标记：灰点、不可交互，只在已有连线时出现 */
.ic-node:hover .vue-flow__handle.ic-port.is-passive {
  opacity: 0;
}

.vue-flow__handle.ic-port.is-passive::before {
  background: var(--c-muted);
}

.vue-flow__handle.ic-port.is-passive .ic-port-hit {
  display: none;
}

.vue-flow__handle.ic-port.is-passive.is-connected,
.ic-node:hover .vue-flow__handle.ic-port.is-passive.is-connected,
.ic-node.is-connecting .vue-flow__handle.ic-port.is-passive.is-connected {
  opacity: 1;
}
</style>