/**
 * 快捷键清单 —— 目前只用于「快捷键」帮助面板的渲染。
 *
 * 这里是一份**描述**，不是行为定义：各组件的键盘处理仍然写在各自文件里
 * （useGraph.js / NodeActions.vue / TimelineEditor.vue / BboxEditor.vue …）。
 * 改这里的 keys 不会改变实际行为，只影响面板显示。
 *
 * 后续做「自定义快捷键」时，这份表才会升级成行为的唯一来源：
 * 组件改为 matchShortcut(event, scope) 拿 id，再由这张表决定哪个键触发哪个 id。
 *
 * 字段：
 *   primary —— 常用分组，固定在左列并按此顺序排在最前，不参与自动平衡
 *   hint    —— 分组标题后的小字，说明这组键在什么情况下生效
 *   alt     —— 同一动作的备选键，和主键同一行显示（如 Delete / Backspace）
 *
 * keys 里的写法：
 *   "Mod"   —— 逻辑键，macOS 显示 ⌘、Windows 显示 Ctrl
 *   "Shift" / "Alt" / "Ctrl" —— 修饰键（Ctrl 只用于和 Mod 区分开的场景）
 *   "Space" —— 显示成「空格」
 *   "←" "→" —— 方向键，直接用字符
 *   其余按字面显示（"Z"、"["、"Delete" …）
 */

export const SHORTCUT_GROUPS = [
  {
    id: "canvas",
    primary: true,
    label: "画布",
    hint: "焦点在画布上时",
    items: [
      { keys: ["Mod", "Z"], label: "撤销上一步（最多 40 步）" },
      { keys: ["Mod", "C"], label: "复制选中节点" },
      { keys: ["Mod", "V"], label: "粘贴节点（文字 / 图片会新建节点）" },
      { keys: ["Shift", "G"], label: "把框选节点打包成素材节点" },
      { keys: ["Delete"], label: "删除选中节点", alt: ["Backspace"] },
      { keys: ["Esc"], label: "取消切线 / 关闭右键菜单" },
    ],
  },
  {
    id: "node",
    primary: true,
    label: "节点",
    hint: "",
    items: [
      { keys: ["双击空白"], label: "在鼠标位置新建节点" },
      { keys: ["双击素材"], label: "打开全屏预览" },
      { keys: ["单击标题"], label: "重命名节点" },
    ],
  },
  {
    id: "mouse",
    primary: true,
    label: "鼠标手势",
    hint: "",
    items: [
      { keys: ["拖拽空白"], label: "平移画布" },
      { keys: ["Shift", "拖拽"], label: "在空白处拖出选框，圈选多个节点" },
      { keys: ["Ctrl", "拖拽"], label: "在空白处拖出红线，切断划过的连线" },
      { keys: ["Shift", "拖节点"], label: "拖出素材影子，落到时间线 / 预处理节点即添加" },
      { keys: ["滚轮"], label: "缩放画布" },
    ],
  },
  {
    id: "input",
    primary: true,
    label: "提示词输入框",
    hint: "光标在节点提示词框里时",
    items: [
      { keys: ["@"], label: "打开资产库" },
      { keys: ["/"], label: "打开提示词库" },
      { keys: ["Mod", "Enter"], label: "把当前提示词收藏进提示词库" },
      { keys: ["Esc"], label: "退出输入 / 清空搜索" },
    ],
  },
  {
    id: "compare",
    primary: true,
    label: "预览与对比",
    hint: "全屏预览 / 对比视图里",
    items: [
      { keys: ["←"], label: "后退一帧" },
      { keys: ["→"], label: "前进一帧" },
      { keys: ["Esc"], label: "退出全屏预览" },
      { keys: ["鼠标拖拽"], label: "放大后平移画面" },
    ],
  },
  {
    id: "edit",
    label: "预览图编辑",
    hint: "全屏预览里点「编辑」后生效",
    items: [
      { keys: ["B"], label: "画笔" },
      { keys: ["E"], label: "橡皮" },
      { keys: ["H"], label: "抓手；按住空格可临时切换" },
      { keys: ["Q"], label: "切换蒙板图层（开关，不是工具）" },
      { keys: ["["], label: "笔刷变小" },
      { keys: ["]"], label: "笔刷变大" },
      { keys: ["-"], label: "蒙板强度降低" },
      { keys: ["="], label: "蒙板强度提高", alt: ["+"] },
      { keys: ["Shift", "-"], label: "蒙板强度一次调 10%" },
      { keys: ["0"], label: "蒙板强度复位" },
      { keys: ["Mod", "Z"], label: "撤销笔迹" },
      { keys: ["Mod", "Shift", "Z"], label: "恢复被撤销的笔迹", alt: ["Mod", "Y"] },
      { keys: ["Mod", "0"], label: "回到适应窗口的 100%" },
    ],
  },
  {
    id: "timeline",
    label: "时间线",
    hint: "时间线节点获得焦点时",
    items: [
      { keys: ["Space"], label: "播放 / 暂停" },
      { keys: ["S"], label: "在播放头处分割片段" },
      { keys: ["←"], label: "后退一帧" },
      { keys: ["→"], label: "前进一帧" },
      { keys: ["Shift", "←"], label: "后退一秒" },
      { keys: ["F"], label: "进入 / 退出全屏" },
      { keys: ["Delete"], label: "删除选中片段", alt: ["Backspace"] },
      { keys: ["Esc"], label: "取消选中片段" },
    ],
  },
  {
    id: "bbox",
    label: "边界框",
    hint: "边界框编辑器的画布上",
    items: [
      { keys: ["Mod", "C"], label: "复制当前画框" },
      { keys: ["Mod", "V"], label: "粘贴画框" },
      { keys: ["Delete"], label: "删除当前画框", alt: ["Backspace"] },
      { keys: ["Esc"], label: "取消选中画框" },
    ],
  },
];

/**
 * 把一个键位 token 转成显示文字。
 * "Mod" 在 Windows 上是 Ctrl、mac 上是 ⌘ —— 两套键位共用同一份数据。
 * 默认 Windows：面板初始就是这套，Mac 用户手动切。
 */
export function keyLabel(token, platform = "win") {
  const mac = platform === "mac";
  if (token === "Mod") return mac ? "⌘" : "Ctrl";
  if (token === "Alt") return mac ? "⌥" : "Alt";
  if (token === "Ctrl") return mac ? "⌃" : "Ctrl";
  if (token === "Shift") return mac ? "⇧" : "Shift";
  if (token === "Space") return "空格";
  return token;
}
