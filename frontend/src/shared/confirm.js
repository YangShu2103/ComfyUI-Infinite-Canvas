import { reactive } from "vue";

// 全局二次确认。任何地方 `await confirm({...})` 就行，不用各自维护
// 「pendingXxx + 一套气泡样式」，也不要用原生 window.confirm / prompt
// （浏览器原生弹窗在 iframe 里样式不受控，还会阻塞整个页面）。
//
// 三种用法：
//   await confirm({ title, text, danger: true })   → true / false
//   await prompt({ title, value: "旧名字" })        → 新名字 / null（取消）
//   await ask({ title, checkbox: {...} })          → null / { checked, value }
//
// 渲染统一交给 App 根节点上的 ConfirmHost：气泡长在鼠标点下去的位置，
// 不遮整屏、也不用把用户的目光从正在操作的东西上拽走。

export const confirmState = reactive({
  open: false,
  options: null,
  // 气泡锚点（视口坐标）：打开那一刻的鼠标位置，键盘触发时退回焦点元素
  anchor: { x: 0, y: 0 },
});

let resolver = null;

// 记最后一次鼠标按下的位置。确认框都在「点某个按钮」之后弹，
// 用这个位置当锚点最贴近用户意图，调用方不用一个个把事件传进来
let pointer = { x: 0, y: 0, ts: 0 };
if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (event) => {
      pointer = { x: event.clientX, y: event.clientY, ts: Date.now() };
    },
    true
  );
}

// 键盘触发（Tab 到按钮上回车）时没有鼠标位置：锚到焦点元素中心，
// 再不行就落到视口中间
function anchorNow() {
  const fresh = Date.now() - pointer.ts < 4000;
  if (fresh) return { x: pointer.x, y: pointer.y };
  const el = document.activeElement;
  if (el instanceof Element && el !== document.body) {
    const rect = el.getBoundingClientRect();
    if (rect.width || rect.height) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

// 同一时刻只留一单：上一次还没答完就又弹一个，把上一单当「取消」结掉，
// 否则那个 Promise 会一直悬着，调用方的 await 永远不返回
function settle(result) {
  const done = resolver;
  resolver = null;
  confirmState.open = false;
  confirmState.options = null;
  if (done) done(result);
}

function normalize(options) {
  const opt = options || {};
  const checkbox = opt.checkbox
    ? {
        label: String(opt.checkbox.label || ""),
        // hint 可以是字符串，也可以是 (checked) => string：勾选与否提示不一样
        hint: opt.checkbox.hint || "",
        checked: !!opt.checkbox.checked,
      }
    : null;
  const input = opt.input
    ? {
        value: String(opt.input.value ?? ""),
        placeholder: String(opt.input.placeholder || ""),
        maxlength: Number(opt.input.maxlength) || 0,
        // 空值不许确认：和原生 prompt 调用方里那句 if (!name.trim()) return 等价，
        // 只是提前到按钮上禁用，不用让用户点了才发现没反应
        required: opt.input.required !== false,
      }
    : null;
  return {
    title: String(opt.title || ""),
    text: String(opt.text || ""),
    confirmText: String(opt.confirmText || "确定"),
    cancelText: String(opt.cancelText || "取消"),
    danger: !!opt.danger,
    checkbox,
    input,
  };
}

export function ask(options) {
  if (resolver) settle(null);
  confirmState.options = normalize(options);
  // 锚点必须在 open 之前定好：ConfirmHost 一挂载就要按这个位置量尺寸摆气泡
  confirmState.anchor = anchorNow();
  confirmState.open = true;
  return new Promise((resolve) => {
    resolver = resolve;
  });
}

// 给 ConfirmHost 用：确认时把勾选值 / 输入值一起带回
export function answerConfirm({ checked = false, value = "" } = {}) {
  settle({ checked, value });
}

export function cancelConfirm() {
  settle(null);
}

export async function confirm(options) {
  const result = await ask(options);
  return !!result;
}

export async function prompt(options) {
  const opt = options || {};
  const result = await ask({
    ...opt,
    input: {
      value: opt.value ?? "",
      placeholder: opt.placeholder,
      maxlength: opt.maxlength,
      required: opt.required,
    },
  });
  return result ? result.value : null;
}
