/**
 * 关掉浏览器的自动填充。
 *
 * 画布里的输入框会被 Chrome 当成登录表单：一点进 API Key 就弹出「已保存的账号 / 密码」，
 * 底部「搜索节点」被填进一个手机号。这些提示既挡视线，又容易把用户的隐私信息填进
 * 一个根本不该出现它们的地方。
 *
 * 逐个 input 手写 autocomplete 太容易漏（现在 50 个，以后还会加），所以统一在元素
 * 插入 DOM 时补齐：
 *   - 密码框用 new-password：off 对密码框无效，Chrome 照样推荐已保存的密码
 *   - 其它输入一律 off
 *   - 顺带给 1Password / LastPass / Bitwarden 加忽略标记
 * 元素插入时就已经打好标记，早于用户聚焦，不会被「聚焦时才处理」的时机问题坑到。
 */

// 这些类型浏览器本来就不填，跳过（也避免给 file / range 加没用的属性）
const SKIP_TYPES = new Set([
  "checkbox",
  "radio",
  "file",
  "range",
  "color",
  "hidden",
  "submit",
  "button",
  "reset",
  "image",
]);

let seq = 0;

function annotate(el) {
  if (el.dataset.icAutofill === "1") return;
  el.dataset.icAutofill = "1";

  const type = (el.getAttribute("type") || "text").toLowerCase();
  if (SKIP_TYPES.has(type)) return;

  if (!el.hasAttribute("autocomplete")) {
    el.setAttribute("autocomplete", type === "password" ? "new-password" : "off");
  }
  // 各家密码管理器的自定义忽略标记，认不认识都无所谓，多写几个不亏
  el.setAttribute("data-lpignore", "true");
  el.setAttribute("data-1p-ignore", "");
  el.setAttribute("data-bwignore", "true");
  // 没有 name 的输入框会被 Chrome 按位置猜用途，给个它认不出来的名字
  if (!el.getAttribute("name")) {
    seq += 1;
    el.setAttribute("name", `ic-field-${seq}`);
  }
}

function sweep(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches("input, textarea")) annotate(root);
  root.querySelectorAll("input, textarea").forEach(annotate);
}

/** 在 main.js 里调一次即可；返回卸载函数（HMR / 测试用） */
export function installAutofillGuard() {
  sweep(document.documentElement);

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        // 只看元素节点：文本节点不可能带输入框
        if (node.nodeType === 1) sweep(node);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  return () => observer.disconnect();
}
