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
