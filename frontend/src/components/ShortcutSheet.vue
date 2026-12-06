<template>
  <div class="shortcut-sheet">
    <header class="sc-head">
      <div class="sc-head-main">
        <!-- 常驻开关：和提示词 / 资产库 / 日志 面板同一个位置、同一个图标 -->
        <button
          class="sc-pin"
          :class="{ 'is-on': pinned }"
          type="button"
          :title="pinned ? '取消常驻' : '常驻面板'"
          @click.stop="emit('toggle-pin')"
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
        <span class="sc-title">快捷键</span>
        <span class="sc-count">{{ total }} 个</span>
      </div>
      <!-- 平台切换：默认 Windows（多数用户），可切到 Mac 核对键位 -->
      <div class="sc-plat" role="group" aria-label="键位平台">
        <button
          v-for="p in PLATFORMS"
          :key="p.id"
          type="button"
          class="sc-plat-btn"
          :class="{ 'is-active': platform === p.id }"
          :title="p.tip"
          @click="platform = p.id"
        >
          {{ p.label }}
        </button>
      </div>
      <button
        class="sc-close"
        type="button"
        title="关闭（Esc）"
        @click="emit('close')"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path
            d="M6 6l12 12M18 6L6 18"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </header>

    <!-- 按作用域分组：同一组里的键都在同一个上下文生效，避免和别处的同键混淆 -->
    <!--
      两列纵向堆叠，而不是 CSS 多列：多列在固定高度下会把超出的内容
      推到第三列（横向溢出到屏幕外），后面的分组就直接看不见了。
      分组按实测高度分配给较矮的一列，两列才会等高、不留大块空白。
    -->
    <div ref="bodyEl" class="sc-body" @wheel.stop>
      <div v-for="(col, ci) in columns" :key="ci" class="sc-col">
        <section
          v-for="group in col"
          :key="group.id"
          class="sc-group"
          :data-group="group.id"
        >
          <h4 class="sc-group-title">
            {{ group.label }}
            <span v-if="group.hint" class="sc-group-hint">{{ group.hint }}</span>
          </h4>
          <ul class="sc-list">
            <li v-for="(item, i) in group.items" :key="`${group.id}-${i}`" class="sc-item">
              <span class="sc-keys">
                <template v-for="(token, k) in item.keys" :key="k">
                  <kbd class="sc-key">{{ keyLabel(token, platform) }}</kbd>
                  <span v-if="k < item.keys.length - 1" class="sc-plus">+</span>
                </template>
              </span>
              <!-- 同义键紧跟在主键后面，再跟说明：Delete / Backspace  删除选中节点 -->
              <span v-if="item.alt" class="sc-alt">
                <span class="sc-alt-sep">/</span>
                <span class="sc-keys">
                  <template v-for="(token, k) in item.alt" :key="k">
                    <kbd class="sc-key">{{ keyLabel(token, platform) }}</kbd>
                    <span v-if="k < item.alt.length - 1" class="sc-plus">+</span>
                  </template>
                </span>
              </span>
              <span class="sc-label">{{ item.label }}</span>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <footer class="sc-foot">
      输入框里打字时不会触发画布快捷键；不同编辑器的同名键各管各的
    </footer>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { SHORTCUT_GROUPS, keyLabel } from "../shortcuts";

const props = defineProps({
  // 面板是否常驻：状态由 LibraryDock 统一持有，这里只负责显示和请求切换
  pinned: { type: Boolean, default: false },
});

const emit = defineEmits(["close", "toggle-pin"]);

// Windows 放第一个：绝大多数用户是 Windows，Mac 用户切一下就好
const PLATFORMS = [
  { id: "win", label: "Windows", tip: "显示 Ctrl / Alt 键位" },
  { id: "mac", label: "Mac", tip: "显示 ⌘ / ⌥ / ⌃ 键位" },
];

const platform = ref("win");

const groups = SHORTCUT_GROUPS;
const total = computed(() =>
  groups.reduce((sum, group) => sum + group.items.length, 0)
);

const bodyEl = ref(null);
// 每块卡片的实测高度（含间距）：文字折行会让实际高度差很多，
// 按条目数估算会把「预览图编辑」这种长卡片算矮，导致两列一高一矮。
const heights = ref({});

function measureGroups() {
  const el = bodyEl.value;
  if (!el) return;
  const map = {};
  el.querySelectorAll("[data-group]").forEach((node) => {
    // 卡片下外边距 10px 一并算进去，分配时才是真实占位
    map[node.dataset.group] = node.offsetHeight + 10;
  });
  heights.value = map;
}

onMounted(() => nextTick(measureGroups));
// 切平台会换键帽文案，宽度变化会引起折行，高度得重新量
watch(platform, () => nextTick(measureGroups));

// 分列：primary 分组固定进左列并按原顺序排在最前（用户指定的常用几组），
// 其余分组依次放进当前较矮的一列，两列才会等高、不留大块空白。
// 实测高度还没拿到时（首帧）先按条目数估一个，避免闪一下再跳。
const columns = computed(() => {
  const measured = heights.value;
  const ready = groups.every((group) => measured[group.id]);
  const weightOf = (group) =>
    ready ? measured[group.id] : group.items.length * 26 + 40;
  const left = [];
  const right = [];
  let leftH = 0;
  let rightH = 0;
  for (const group of groups) {
    if (group.primary || leftH <= rightH) {
      left.push(group);
      leftH += weightOf(group);
    } else {
      right.push(group);
      rightH += weightOf(group);
    }
  }
  return [left, right];
});
</script>

<style scoped>
.shortcut-sheet {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  color: var(--c-text);
}

.sc-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--c-line);
}

.sc-head-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

/* 销钉：和 LibraryDock 里的 .lib-pin 同款，作用域隔离所以在这里复刻一份 */
.sc-pin {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: color 0.18s ease, background-color 0.18s ease, border-color 0.18s ease;
}

.sc-pin:hover {
  color: var(--c-text);
  background: var(--c-hover);
}

.sc-pin.is-on {
  border-color: color-mix(in srgb, var(--accent-yellow) 45%, transparent);
  background: color-mix(in srgb, var(--accent-yellow) 14%, transparent);
  color: var(--accent-yellow);
}

.sc-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-strong-text);
}

.sc-count {
  font-size: 11px;
  color: var(--c-muted);
  font-variant-numeric: tabular-nums;
}

/* 平台切换：两段式小控件，比下拉更直接 */
.sc-plat {
  display: inline-flex;
  flex: 0 0 auto;
  padding: 2px;
  border: 1px solid var(--c-line);
  border-radius: 7px;
  background: var(--c-input-bg);
}

.sc-plat-btn {
  height: 20px;
  padding: 0 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.16s ease, background 0.16s ease;
}

.sc-plat-btn:hover {
  color: var(--c-text);
}

.sc-plat-btn.is-active {
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

.sc-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.sc-close:hover {
  border-color: var(--c-border-strong);
  color: var(--c-text);
}

/* 两列并排，整体只纵向滚动 */
.sc-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 12px 2px;
  overflow-y: auto;
}

.sc-col {
  flex: 1 1 0;
  min-width: 0;
}

/* 每个分组一张深色卡片：区块之间靠底色和圆角分开，比只靠标题更清楚 */
.sc-group {
  margin-bottom: 10px;
  padding: 10px 12px 12px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
}

.sc-group-title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--c-muted);
}

.sc-group-hint {
  font-weight: 400;
  font-size: 10px;
  letter-spacing: 0;
  color: var(--c-muted-2);
}

.sc-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/*
  一条快捷键一行：键帽 / 同义键 / 说明，全部排在同一行。
  说明用 flex:1 + min-width:0，长文案在自己的空间里折行，键帽永远留在左侧。
  纵向居中：说明折成两行时，键帽落在两行文字的中线上，不会吊在顶端。
*/
.sc-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  font-size: 12px;
  line-height: 1.5;
}

.sc-keys {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.sc-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--c-border-strong);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: var(--c-input-bg);
  color: var(--c-text);
  font-family: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}

.sc-plus {
  color: var(--c-muted-2);
  font-size: 10px;
}

.sc-label {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--c-text);
  /* 长说明在键帽右侧折行，不会顶开整行 */
  overflow-wrap: anywhere;
}

/* 同义键（如 / Backspace）：和主键同一行，整体压小一档 */
.sc-alt {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  opacity: 0.85;
}

.sc-alt .sc-key {
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  font-size: 10px;
}

.sc-alt-sep {
  color: var(--c-muted-2);
  font-size: 10px;
}

.sc-alt-text {
  color: var(--c-muted);
  font-size: 11px;
}

.sc-foot {
  flex: 0 0 auto;
  padding: 8px 14px 10px;
  border-top: 1px solid var(--c-line);
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.5;
}
</style>
