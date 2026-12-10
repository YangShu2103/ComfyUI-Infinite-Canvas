/**
 * 浮层共用的两件事之一：点外面收起。
 *
 * 以前这些判断集中在 AgentPanel 的 onDocPointerDown 里，靠 class 判断点到了哪块；
 * 浮层拆成子组件后父级拿不到子组件的 DOM，改成每层自己盯自己的根节点。
 */
import { onBeforeUnmount, onMounted } from "vue";

/**
 * @param {import("vue").Ref<HTMLElement|null>|Array<import("vue").Ref<HTMLElement|null>>} rootRef
 *   浮层根节点（包含触发按钮）。触发按钮和浮层不在同一个容器里时传数组
 * @param {import("vue").Ref<boolean>} isOpen 当前是否展开
 * @param {() => void} close 收起时顺带要做的清理
 */
export function useOutsideClose(rootRef, isOpen, close) {
  const roots = Array.isArray(rootRef) ? rootRef : [rootRef];

  function onDown(event) {
    if (!isOpen.value) return;
    // 点在浮层自己身上（含触发按钮）不算「外面」
    if (event.target instanceof Node && roots.some((r) => r.value && r.value.contains(event.target))) return;
    close();
  }

  onMounted(() => document.addEventListener("pointerdown", onDown));
  onBeforeUnmount(() => document.removeEventListener("pointerdown", onDown));
}
