<template>
  <!-- 写类工具确认卡：用户点执行后才真正改画布，结果回传后端继续循环 -->
  <div v-if="ops && ops.length" class="ap-ops">
    <div v-for="(op, k) in ops" :key="k" class="ap-op-item">
      <span class="ap-op-icon">⚡</span>
      <span class="ap-op-desc">
        <!-- 删除是不可撤销的高风险操作：写实际命中的节点名，
             模型给的名字只是前缀 / 带说明时也让用户看见差别 -->
        <template v-if="op.name === 'delete_node'">
          将删除节点「{{ op.targetTitle || op.args.nodeTitle }}」
          <!-- targetTitle 由当前工具调用解析出来；老 canvas_ops 没有这个字段，
               不能当成「找不到」去误报 -->
          <span v-if="op.targetTitle !== undefined && !op.targetTitle" class="ap-op-warn">
            （画布上找不到这个精确名字）
          </span>
          <span v-else-if="op.targetTitle && op.targetTitle !== op.args.nodeTitle" class="ap-op-warn">
            （模型填写的是「{{ op.args.nodeTitle }}」）
          </span>
        </template>
        <template v-else>{{ toolLabel(op.name) }}：{{ toolArgsDesc(op.name, op.args) }}</template>
      </span>
      <span v-if="op.state === 'running'" class="ap-op-state">执行中…</span>
      <span v-else-if="op.state === 'done'" class="ap-op-state" :class="{ 'is-error': op.result && op.result.error }">
        {{ op.result && op.result.message ? op.result.message : "已完成" }}
      </span>
      <span v-else-if="op.state === 'dismissed'" class="ap-op-state">已忽略</span>
    </div>
    <div v-if="ops.some((op) => op.state === 'pending')" class="ap-op-actions">
      <button
        v-for="(op, k) in ops.filter((o) => o.state === 'pending')"
        :key="k"
        class="ap-op-run"
        type="button"
        @click="run(op)"
      >
        执行「{{ toolLabel(op.name) }}」
      </button>
      <button
        class="ap-op-dismiss"
        type="button"
        @click="dismiss"
      >
        全部忽略
      </button>
    </div>
  </div>
</template>

<script setup>
import { toolArgsDesc, toolLabel } from "../utils/agentTools.js";
import { useAgentTools } from "../useAgentTools.js";

const props = defineProps({
  // 待确认的写类工具：{commandId, name, args, state, result, auto}
  ops: { type: Array, default: () => [] },
});

const emit = defineEmits(["scroll"]);
const { runToolOp, dismissOps } = useAgentTools();

// 执行完卡片会变成结果文本，高度变了，让消息区重新贴底
async function run(op) {
  await runToolOp(op);
  emit("scroll");
}

function dismiss() {
  dismissOps(props.ops);
}
</script>

<style scoped>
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

/* 删除确认卡上的「名字对不上」提示：和结果文本同色系，但放在描述行内 */
.ap-op-warn {
  color: var(--c-danger);
  font-size: 11.5px;
}

/* 消息区 + 右侧圆点的定位容器：圆点不能放进滚动区，
   否则会跟着消息一起滚走 */
</style>
