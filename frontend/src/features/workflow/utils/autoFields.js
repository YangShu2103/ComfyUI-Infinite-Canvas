// 导入 API 工作流时自动启用哪些参数。
//
// 两类规则：
// 1. 按输入名——跨节点通用，比如 seed / width / aspect_ratio
// 2. 按节点类型——某类节点的某个输入固定是什么控件，比如 ImagePicker 的 image_paths
//
// 只收「每次生成都可能调」和「画布上必须有的」：种子、宽高、批量、宽高比、
// 提示词、图像列表、LoRA。
//
// 提示词有两种常见形态，都要认：
//   a) 单独一个 PrimitiveStringMultiline 节点，再连线喂给编码节点
//   b) 直接写在编码节点的 prompt 输入上（TextEncodeQwenImage21、
//      MiniMaxH3ReferenceToVideo 这类）——没有外接文本节点
// 两种落到画布上都是顶部那个大输入框。
//
// 步数 / CFG / 引导强度 / 重绘幅度属于「调好一次就不动」的采样参数，
// 放上来只会把参数区塞满，需要时在字段配置里手动勾；
// 采样器 / 调度器 / 模型名这类更是配置一次就不动，而且多是下拉框——
// 导入时拿不到选项列表，启用了个空框反而碍事。

// ResolutionSelector 的宽高比选项，和后端 _BBOX_ASPECT_RATIOS 保持一致
const ASPECT_RATIO_OPTIONS = [
  "1:1 (Square)",
  "2:3 (Portrait Photo)",
  "3:2 (Photo)",
  "3:4 (Portrait Standard)",
  "4:3 (Standard)",
  "9:16 (Portrait Widescreen)",
  "16:9 (Widescreen)",
  "21:9 (Ultrawide)",
];

// 按输入名匹配
const AUTO_INPUTS = {
  // 提示词直接写在编码节点上（没外接文本节点）：它就是主提示词，名字不用显示。
  // negative_prompt 不在此列——反向词调好一次基本不动，塞进参数区只会占版面
  prompt: { type: "textarea", label: "", primary: true },
  seed: { type: "random", label: "种子" },
  noise_seed: { type: "random", label: "噪声种子" },
  width: { type: "number", label: "宽度" },
  height: { type: "number", label: "高度" },
  batch_size: { type: "number", label: "批量大小" },
  megapixels: { type: "number", label: "百万像素" },
  aspect_ratio: { type: "select", label: "宽高比", options: ASPECT_RATIO_OPTIONS },
};

// 按节点类型匹配：这类节点的这个输入固定是什么
const AUTO_NODES = {
  // 图像选择器：输入是一串 JSON 文件路径，画布上按「图像列表」接管
  ImagePicker: { key: "image_paths", type: "image_list", label: "" },
  // 多行文本节点就是提示词本身，不用另起名字，直接当主提示词
  PrimitiveStringMultiline: { key: "value", type: "textarea", label: "", primary: true },
  // 多 LoRA 加载器：把 lora_bundle 交给画布上的 LoRA 编辑器
  NdSuperLoraLoader: { key: "lora_bundle", type: "lora", label: "多lora加载器" },
};

// 从 API 格式工作流里挑出该自动启用的字段。
// 只认字面量：数组是连线，对象是内部状态，都交给上游 / 运行时决定
export function autoFieldsOf(workflow) {
  const result = [];
  if (!workflow || typeof workflow !== "object") return result;

  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node || typeof node !== "object") continue;
    const inputs = node.inputs || {};
    const classType = String(node.class_type || "");
    const handled = new Set();

    const byNode = AUTO_NODES[classType];
    // image_list 的初值常见是空数组 []：它仍然是「可挂图」的字段，空着也该暴露到画布上，
    // 否则这个工作流看起来就没有图片输入。其它类型（如 lora_bundle）保持原判据
    const emptyListOk = byNode && byNode.type === "image_list" && Array.isArray(inputs[byNode.key]);
    if (byNode && byNode.key in inputs && (!Array.isArray(inputs[byNode.key]) || emptyListOk)) {
      const value = inputs[byNode.key];
      if (emptyListOk || (value !== null && typeof value !== "object")) {
        const field = {
          nodeId: String(nodeId),
          key: byNode.key,
          type: byNode.type,
          label: byNode.label,
        };
        if (byNode.primary) field.primary = true;
        if (byNode.options) field.options = [...byNode.options];
        result.push(field);
        handled.add(byNode.key);
      }
    }

    for (const [key, value] of Object.entries(inputs)) {
      if (handled.has(key)) continue;
      const rule = AUTO_INPUTS[key];
      if (!rule) continue;
      if (value === null || typeof value === "object") continue;
      const field = {
        nodeId: String(nodeId),
        key,
        type: rule.type,
        label: rule.label,
      };
      if (rule.primary) field.primary = true;
      if (rule.options) field.options = [...rule.options];
      result.push(field);
    }
  }

  // 主提示词只能有一个：同一个工作流里有多个文本节点时只认第一个
  let primaryTaken = false;
  for (const field of result) {
    if (!field.primary) continue;
    if (primaryTaken) delete field.primary;
    else primaryTaken = true;
  }
  return result;
}
