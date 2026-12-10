// 素材 / 提示词的拖拽协议：拖拽双方（资产库面板、对话面板、画布节点）必须用同一套类型，
// 所以放在共享层，谁都不必去引另一个 feature 的实现

// 从资产库拖进画布时用的私有类型，避免和系统文件、节点素材混淆
export const FILE_ASSET_DRAG_TYPE = "application/x-infinite-canvas-file-asset";
// 从提示词面板拖到画布/节点上时用这个类型，载荷是 { id, name, text, type }
export const PROMPT_DRAG_TYPE = "application/x-infinite-canvas-prompt";

// 收藏目录（property）里的素材不在 ComfyUI 的 input/output 下，/view 取不到：
// 投放前先让后端复制一份进 input，之后按普通素材引用。
// 画布和对话面板都吃这一套，所以放在共享层
export async function propertyToInput(refs) {
  const out = [];
  for (const ref of refs) {
    if (ref.type !== "property") {
      out.push(ref);
      continue;
    }
    try {
      const response = await fetch("/infinite_canvas/api/library/property/use", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canvas: ref.canvas || "", path: ref.path || "" }),
      });
      const data = await response.json();
      if (response.ok && data.filename) {
        out.push({ filename: data.filename, subfolder: "", type: "input", name: data.name });
      }
    } catch {
      // 复制失败就跳过这一张，其余照常投放
    }
  }
  return out;
}
