// 全站统一的拖拽预览：和资产库「多图拖拽」保持同一套观感——
// 最多三张叠成一摞（右下错开），右下角圆形角标标出总张数。
// 每层可以是格子元素（克隆后保留缩略图 / 文件名 / 视频角标），也可以直接给缩略图地址。

const MAX_LAYERS = 3;
const GAP = 7;
const MIN_SIZE = 64;
const MAX_SIZE = 120;

// 只在面板上出现的操作按钮不跟着拖拽影像走（否则会拖出一颗 × / 重试按钮）
const DROP_CONTROLS = ".asset-del, .card-delete, .strip-delete, .pp-card-del, .card-upload";

function cleanClone(source) {
  const clone = source.cloneNode(true);
  clone.classList.remove("is-selected", "is-dragging", "is-over", "is-active");
  clone.querySelectorAll(DROP_CONTROLS).forEach((el) => el.remove());
  // 拖拽影像要立刻截图，缩略图强制同步解码，避免叠出来的是空白块
  clone.querySelectorAll("img").forEach((img) => {
    img.loading = "eager";
    img.decoding = "sync";
  });
  return clone;
}

function thumbLayer(src) {
  const node = document.createElement("div");
  if (!src) return node;
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.style.cssText = "display:block;width:100%;height:100%;object-fit:cover;";
  node.appendChild(img);
  return node;
}

// layers：从底层到顶层，最后一项盖在最上面；count 是实际拖拽张数（可能多于 3）
export function setDragPreview(event, layers, { size, count } = {}) {
  if (!event?.dataTransfer) return;
  const stack = (layers || []).filter(Boolean).slice(-MAX_LAYERS);
  if (!stack.length) return;

  const top = stack[stack.length - 1];
  const rect = top instanceof HTMLElement ? top.getBoundingClientRect() : null;
  const cardSize = Math.round(Math.max(MIN_SIZE, Math.min(MAX_SIZE, size || rect?.width || 96)));
  const total = Number.isFinite(count) ? count : stack.length;
  const stackSize = cardSize + GAP * (stack.length - 1);

  const wrapper = document.createElement("div");
  wrapper.style.cssText = [
    "position:fixed",
    "top:-1000px",
    "left:-1000px",
    `width:${stackSize}px`,
    `height:${stackSize}px`,
    "pointer-events:none",
  ].join(";");

  stack.forEach((layer, i) => {
    const node = layer instanceof HTMLElement ? cleanClone(layer) : thumbLayer(layer);
    const base = [
      "position:absolute",
      `left:${i * GAP}px`,
      `top:${i * GAP}px`,
      `width:${cardSize}px`,
      `height:${cardSize}px`,
      "margin:0",
      "padding-top:0",
      "overflow:hidden",
      "border-radius:10px",
      "background:var(--c-panel-2)",
      "box-shadow:0 6px 18px rgba(0,0,0,.35)",
    ];
    // 只有克隆出来的格子需要覆盖尺寸；缩略图层由 img 铺满
    node.style.cssText = layer instanceof HTMLElement
      ? [node.style.cssText, ...base].join(";")
      : [
          ...base,
          "display:flex",
          "align-items:center",
          "justify-content:center",
        ].join(";");
    wrapper.appendChild(node);
  });

  if (total > 1) {
    const badge = document.createElement("div");
    badge.textContent = String(total);
    badge.style.cssText = [
      "position:absolute",
      "right:0",
      "bottom:0",
      "min-width:20px",
      "height:20px",
      "padding:0 5px",
      "border-radius:999px",
      "background:var(--c-accent)",
      "color:var(--c-on-accent)",
      "font-size:11px",
      "font-weight:600",
      "line-height:20px",
      "text-align:center",
    ].join(";");
    wrapper.appendChild(badge);
  }

  document.body.appendChild(wrapper);
  event.dataTransfer.setDragImage(wrapper, cardSize / 2, cardSize / 2);
  setTimeout(() => wrapper.remove(), 0);
}