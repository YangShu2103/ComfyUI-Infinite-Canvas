// 画布尺寸与布局常量：节点默认尺寸、排布间距、自适应容忍度、各类节点默认宽高。
// 默认节点按 16:9 出图：宽度 454、高度 226，使素材卡片区域（内容区 × 84%）正好 16:9，
// 这样跑出 16:9 的图时节点尺寸不会再跳动
const NODE_WIDTH = 454;
const NODE_HEIGHT = 226;
// 纵向排布间距：给节点悬停操作条留出空间，上下游节点、粘贴副本都用这个间距
const NODE_GAP_Y = 72;
// 内容区相对节点外框的内缩：左右/上下各 10px 内边距 + 1px 边框
const NODE_PADDING = 22;
const MAX_NODE_H = 900;
// 自适应尺寸的容忍比例：分辨率按 8/16/32 对齐会让比例有 1% 左右的偏差，
// 差在 2% 以内视为同一比例，不调整节点尺寸；16:10、4:3 这类真实差异仍会生效
const FIT_TOLERANCE_RATIO = 0.02;
const FIT_TOLERANCE_MIN = 3;
// 节点里当前素材卡片只占内容区宽度的 84%（两侧留出堆叠卡片的错位空间），
// 自适应尺寸要按卡片实际显示区域算，否则图片会被居中裁切
const CARD_WIDTH_RATIO = 0.84;
const DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 0.7 };
// 预处理节点默认尺寸：总素材区 + 约 2.2 个任务可见
const PREPROCESS_WIDTH = 620;
const PREPROCESS_HEIGHT = 880;
// 文本节点默认尺寸：标题 + 一块够写长提示词的输入框
const PROMPT_WIDTH = 460;
const PROMPT_HEIGHT = 280;

export { NODE_WIDTH, NODE_HEIGHT, NODE_GAP_Y, NODE_PADDING, MAX_NODE_H,
  FIT_TOLERANCE_RATIO, FIT_TOLERANCE_MIN, CARD_WIDTH_RATIO, DEFAULT_VIEWPORT,
  PREPROCESS_WIDTH, PREPROCESS_HEIGHT, PROMPT_WIDTH, PROMPT_HEIGHT };
