<template>
  <!-- 右侧轮次圆点：每一轮用户提问一颗，点一下跳到那条，悬停看原话 -->
  <div v-if="turns.length > 1" ref="railEl" class="ap-dots">
    <!-- 一条 10 颗高的窗口，整条圆点在里面上下滚（不是逐颗跳）：
         两端淡出表示上面 / 下面还有轮次，滚到头时对应那一端不淡 -->
    <div
      ref="clipEl"
      class="ap-dot-clip"
      :class="{ 'no-fade-top': !fadeTop, 'no-fade-bottom': !fadeBottom }"
    >
      <div ref="stackEl" class="ap-dot-stack" :style="{ '--stack-y': `-${stackOffset}px` }">
        <button
          v-for="(t, k) in turns"
          :key="t.msgIndex"
          class="ap-dot"
          :class="{ 'is-active': activeTurn === k }"
          type="button"
          :aria-label="`跳到第 ${k + 1} 轮`"
          @click="jumpToTurn(t)"
          @mouseenter="showTurnTip(t, $event)"
          @mouseleave="hoverTurn = null"
          @focus="showTurnTip(t, $event)"
          @blur="hoverTurn = null"
        >
          <span class="ap-dot-i" />
        </button>
      </div>
    </div>
    <Transition name="ap-dot-tip">
      <div v-if="hoverTurn" class="ap-dot-tip" :style="tipStyle">{{ hoverTurn.text }}</div>
    </Transition>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { messages } from "../useAgent.js";

const props = defineProps({
  // 消息滚动容器：算当前轮、跳轮次都要读它的子节点位置和 scrollTop
  body: { type: Object, default: null },
});
// 跳轮次前通知一下：流式回复还在继续，父组件得先松开「贴底跟随」，
// 否则平滑滚动途中新到的 delta 会把人又拽回底部
const emit = defineEmits(["jump"]);

// ---------------------------------------------------------------- 右侧轮次圆点
// 每轮用户提问一颗点，长对话里用来定位 / 回跳。
// 整条点摞在一条 10 颗高的窗口里上下滚：滚动时整条跟着走，而不是高亮一颗颗跳
// （按页切会在翻页时「高亮突然从这头跳到那头」，看着很闹）
const railEl = ref(null);
const clipEl = ref(null);
const stackEl = ref(null);
const hoverTurn = ref(null);
const activeTurn = ref(0);
// 点摞往上滚了多少（px），以及窗口两端要不要淡出
const stackOffset = ref(0);
const fadeTop = ref(false);
const fadeBottom = ref(false);
// 气泡贴边时的对齐方式（-50 居中 / 0 顶对齐 / -100 底对齐），由悬停位置算出来
const tipShift = ref(-50);

// 悬停气泡里显示的原话：图片 / 附件先点名，再接正文
function turnPreview(msg) {
  const parts = [];
  const imgs = (msg.images && msg.images.length) || 0;
  if (imgs) parts.push(`[${imgs} 张图]`);
  for (const f of msg.files || []) parts.push(`[${f.name}]`);
  const text = (msg.text || "").trim();
  if (text) parts.push(text);
  return parts.join(" ");
}

const turns = computed(() => {
  const list = [];
  messages.value.forEach((m, i) => {
    if (m.role !== "user") return;
    const text = turnPreview(m);
    if (!text) return;
    list.push({ msgIndex: i, text });
  });
  return list;
});

// 让当前轮那颗尽量待在窗口中间：offset = 它到点摞顶部的距离 - 半个窗口。
// 两头夹住（0 ～ 点摞高 - 窗口高），所以最顶 / 最底时点摞顶到窗口边就停住，
// 不会滚出一片空白；对应那一端也就没有可淡的内容
function layoutDots() {
  const clip = clipEl.value;
  const stack = stackEl.value;
  if (!clip || !stack) return;
  // 换会话时 activeTurn 可能还指着上一条对话的轮次，夹一下再用
  const idx = Math.min(Math.max(activeTurn.value, 0), stack.children.length - 1);
  const active = stack.children[idx];
  if (!active) return;
  // 量的是那条 10 颗高的窗口（不是整条导轨，导轨有整屏高，永远滚不动）
  const winH = clip.clientHeight;
  const max = Math.max(0, stack.scrollHeight - winH);
  const center = active.offsetTop + active.offsetHeight / 2;
  const off = Math.min(Math.max(center - winH / 2, 0), max);
  stackOffset.value = off;
  // 留半像素余量：滚动动画中途的中间态不要闪一下「两端都实心」
  fadeTop.value = off > 0.5;
  fadeBottom.value = off < max - 0.5;
}

const tipStyle = computed(() => {
  if (!hoverTurn.value) return {};
  return { top: `${hoverTurn.value.top}px`, transform: `translateY(${tipShift.value}%)` };
});

function showTurnTip(turn, event) {
  const dot = event.currentTarget;
  const rail = railEl.value;
  if (!rail) return;
  // 点摞带 transform，offsetTop 拿到的是没位移的位置，得用 rect 差算真实位置
  const rect = dot.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  const center = rect.top - railRect.top + rect.height / 2;
  const h = rail.clientHeight;
  // 气泡最多三行（约 70px）：贴到两头时改成顶对齐 / 底对齐，别被面板裁掉
  const TIP_H = 70;
  tipShift.value = center - TIP_H / 2 < 0 ? 0 : center + TIP_H / 2 > h ? -100 : -50;
  hoverTurn.value = { ...turn, top: center };
}

function jumpToTurn(turn) {
  const body = props.body;
  if (!body) return;
  const el = body.querySelector(`[data-msg-i="${turn.msgIndex}"]`);
  if (!el) return;
  emit("jump");
  const top =
    el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 8;
  body.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

// 当前停在哪一轮，滚动按帧节流。
// 先判「滚到底了」——长对话滚到最底下时，最后一轮的消息顶早就落在屏幕中间，
// 按「顶边以上最后一条」算是永远轮不到它，高亮会一直停在倒数第 5 颗
let turnRaf = 0;

function handleScroll() {
  if (turnRaf) return;
  turnRaf = requestAnimationFrame(() => {
    turnRaf = 0;
    const body = props.body;
    if (!body || !turns.value.length) return;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 12) {
      activeTurn.value = turns.value.length - 1;
      return;
    }
    const bodyTop = body.getBoundingClientRect().top;
    let cur = 0;
    turns.value.forEach((t, k) => {
      const el = body.querySelector(`[data-msg-i="${t.msgIndex}"]`);
      if (el && el.getBoundingClientRect().top - bodyTop <= 56) cur = k;
    });
    activeTurn.value = cur;
  });
}

// 面板宽度 / 高度变了，窗口高度跟着变，点摞得重新夹一次
let railObserver = null;
function attachRailObserver() {
  if (typeof ResizeObserver === "undefined") return;
  if (!railObserver) railObserver = new ResizeObserver(() => layoutDots());
  railObserver.disconnect();
  if (clipEl.value) railObserver.observe(clipEl.value);
}

// 当前轮变了就重新滚一下点摞：有 transition，看着是整条平滑地滚过去
watch(activeTurn, () => layoutDots());

// 换会话 / 来新消息：圆点数量变了，把悬停气泡收掉并重新定位当前轮
watch(
  () => turns.value.length,
  () => {
    hoverTurn.value = null;
    nextTick(() => {
      attachRailObserver();
      handleScroll();
      layoutDots();
    });
  }
);

onMounted(() => {
  nextTick(() => {
    attachRailObserver();
    layoutDots();
  });
});

// 滚动容器是父组件的 ref，挂载后才拿得到：等它出现再定一次当前轮
watch(
  () => props.body,
  (body) => {
    if (body) nextTick(handleScroll);
  }
);

onBeforeUnmount(() => {
  if (railObserver) railObserver.disconnect();
});

// 面板滚动时转发进来：高亮哪一轮由这里算
defineExpose({ handleScroll });
</script>

<style scoped>
.ap-dots {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  width: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 导轨本身别挡鼠标，只有那摞点接管事件 */
  pointer-events: none;
}

/* 一条 10 颗高的窗口：点摞在这里面上下滚，超出的裁掉。
   两端用 mask 淡出，表示上面 / 下面还有轮次；
   滚到头时点摞会贴住窗口边，对应那一端没有可淡的内容（另外也把 mask 关掉，
   免得最靠边那颗被啃掉一半） */
.ap-dot-clip {
  position: relative;
  width: 12px;
  height: calc(10 * 21px - 9px); /* 10 颗 × (12 + 9) - 一个间距 */
  max-height: 100%;
  overflow: hidden;
  pointer-events: none;
  --dot-fade: 44px;
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
}

/* 已经在最顶 / 最底：对应那一端不淡，最靠边那颗保持实心 */
.ap-dot-clip.no-fade-top {
  -webkit-mask-image: linear-gradient(
    to bottom,
    #000 0,
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    #000 0,
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
}

.ap-dot-clip.no-fade-bottom {
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 100%
  );
  mask-image: linear-gradient(to bottom, transparent 0, #000 var(--dot-fade), #000 100%);
}

/* 头尾都在一屏里：不用淡 */
.ap-dot-clip.no-fade-top.no-fade-bottom {
  -webkit-mask-image: none;
  mask-image: none;
}

/* 整条点摞：位置由 --stack-y 决定，带过渡，滚起来是整条滑过去而不是逐颗跳 */
.ap-dot-stack {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  transform: translateY(var(--stack-y, 0px));
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.3, 1);
  pointer-events: auto;
}

.ap-dot {
  flex: none;
  display: grid;
  place-items: center;
  width: 12px;
  height: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

/* 主题色但压得很淡：一排实心点太抢眼，这排只是定位用的辅助元素 */
.ap-dot-i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--c-accent) 42%, transparent);
  transition: transform 0.15s, background 0.15s;
}

.ap-dot:hover .ap-dot-i,
.ap-dot.is-active .ap-dot-i {
  background: color-mix(in srgb, var(--c-accent) 85%, transparent);
  transform: scale(1.35);
}

/* 悬停时贴圆点左侧弹出的原话：最多三行，超出省略 */
.ap-dot-tip {
  position: absolute;
  right: calc(100% + 6px);
  width: max-content;
  max-width: 210px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--c-line-strong);
  background: var(--c-surface-3);
  color: var(--c-text);
  font-size: 11.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  box-shadow: 0 6px 16px var(--c-shadow);
  pointer-events: none;
}

/* transform 是内联的对齐偏移，动画只做透明度，避免两边打架 */
.ap-dot-tip-enter-active,
.ap-dot-tip-leave-active {
  transition: opacity 0.12s ease;
}

.ap-dot-tip-enter-from,
.ap-dot-tip-leave-to {
  opacity: 0;
}
</style>
