// 字段类型推断与判定：工作流配置里的「节点预览」和「字段配置」弹窗共用这一份。
// 两处必须猜出同样的类型，否则在预览里启用一个输入、再打开弹窗会看到不同的控件

export const TYPE_OPTIONS = [
  { value: "text", label: "文本" },
  { value: "textarea", label: "多行文本" },
  { value: "number", label: "数字" },
  { value: "slider", label: "滑块" },
  { value: "select", label: "下拉框" },
  { value: "switch", label: "开关" },
  { value: "image", label: "图像（单张）" },
  { value: "image_list", label: "图像列表" },
  { value: "audio", label: "音频" },
  { value: "video", label: "视频" },
  { value: "random", label: "随机数" },
  { value: "lora", label: "多LoRA加载器" },
  { value: "bbox", label: "边界框" },
];

export const MEDIA_LABELS = {
  image: "第一张图像",
  image_list: "全部图像（按上游在前、自身在后排列）",
  audio: "第一个音频",
  video: "第一个视频",
};

// 单张媒体字段可以指定序号（0 起）；"自动" 时按节点编号升序领取
export const MEDIA_INDEX_MAX = 8;
export const MEDIA_UNITS = { image: "张", audio: "个", video: "个" };

// 文本类字段：能当主提示词，也在参数网格里占一整行
export function isTextType(type) {
  return type === "text" || type === "textarea";
}

export function isMediaType(type) {
  return !!MEDIA_LABELS[type];
}

export function isSingleMedia(type) {
  return type === "image" || type === "audio" || type === "video";
}

export function isBboxValue(value) {
  return !!value && typeof value === "object" && Array.isArray(value.__value__);
}

// 按值的形状猜一个合理的默认类型
export function guessFieldType(value, key) {
  if (isBboxValue(value)) return "bbox";
  if (typeof value === "boolean") return "switch";
  if (typeof value === "number") return "number";
  // ND Super LoRA Loader 这类节点的 lora_bundle：JSON 字符串数组
  if (/lora.*bundle/i.test(key)) return "lora";
  const text = String(value || "");
  if (/text|prompt|string|caption/i.test(key) || text.includes("\n") || text.length > 40) {
    return "textarea";
  }
  return "text";
}

// ---------------------------------------------------------------- ComfyUI 类型 -> 画布控件
// 只看工作流里的值分不出 COMBO（模型名和普通字符串长得一样），
// 所以启用字段时按 /object_info 给的真实类型挑控件，见 matchFieldType。

// 这几个字段在任何节点上都要走画布自己的控件，不能被 ComfyUI 类型覆盖：
// ImagePicker 的 image_paths 是 STRING，但画布上要当图像列表用
const CUSTOM_KEYS = new Map([
  ["image_paths", "image_list"],
  ["lora_bundle", "lora"],
]);

/**
 * 按 ComfyUI 的真实类型给出初始控件类型。
 *
 * @param {object} opts
 * @param {string} opts.key      输入名
 * @param {string} opts.nodeType 节点类名
 * @param {string} opts.kind     ComfyUI 类型（COMBO / INT / FLOAT / BOOLEAN / STRING…）
 * @param {object} opts.meta     min / max / step / multiline 等
 * @returns {string|null} 命中的画布控件类型，判断不了时返回 null（调用方退回 guessFieldType）
 */
export function matchFieldType({ key, nodeType, kind, meta }) {
  // 1. 画布自己的控件优先：图像列表 / 多 LoRA / 边界框语义和 ComfyUI 类型无关
  const custom = CUSTOM_KEYS.get(key);
  if (custom) return custom;
  if (nodeType === "MossBbox" || /bbox/i.test(String(nodeType || ""))) return "bbox";
  if (!kind) return null;

  const type = String(kind).toUpperCase();
  // 2. 下拉框：有选项才用下拉，没选项用文本兜底
  if (type === "COMBO") return "select";
  // 3. 布尔就是开关
  if (type === "BOOLEAN") return "switch";
  // 4. 数值：有 min/max 才给滑块，否则数字框（种子、步数这类范围夸张的不适合滑块）
  if (type === "INT" || type === "FLOAT") {
    const hasRange =
      meta && Number.isFinite(Number(meta.min)) && Number.isFinite(Number(meta.max));
    return hasRange ? "slider" : "number";
  }
  // 5. 文本：multiline 才用多行，其余一律单行
  if (type === "STRING") {
    return meta && meta.multiline ? "textarea" : "text";
  }
  return null;
}

// 数值类控件的取值范围，直接从 ComfyUI 的元信息搬过来
export function rangeOf(meta) {
  const result = {};
  if (!meta) return result;
  for (const field of ["min", "max", "step"]) {
    const value = Number(meta[field]);
    if (Number.isFinite(value)) result[field] = value;
  }
  return result;
}

// 一行摘要，用于「默认值: xxx」这类只读展示
export function fieldPreview(value) {
  if (isBboxValue(value)) return `${value.__value__.length} 个框`;
  if (typeof value === "string") return value ? `"${value.slice(0, 60)}"` : '""';
  if (value === true || value === false) return String(value);
  return String(value);
}

export function toNumber(raw) {
  if (raw === "" || raw === null || raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}
