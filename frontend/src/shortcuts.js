/**
 * 快捷键注册表 —— 面板渲染和按键匹配的唯一事实来源。
 *
 * 每条动作：
 *   id        稳定标识。用户改键按它存，**不能随便改**，改了旧配置就失效
 *   combos    生效的组合键。第一个是主键（可改），后面的是固定备选（如 Mod+Y）
 *   bindable  是否参与 matchShortcut。鼠标手势、双击这类没有键位的写 false
 *   label     面板里的说明
 *
 * 分组的 scope 决定谁有资格响应：canvas / editor / timeline / bbox / compare / prompt。
 * 同一个键在不同 scope 里各管各的（Delete 在画布删节点、在时间线删片段），不算冲突。
 *
 * 键位写法：
 *   "Mod"     逻辑键：macOS 显示 ⌘、Windows 显示 Ctrl，两套共用一份数据
 *   "Ctrl"    显式 Ctrl，只用于和 Mod 区分的场景（macOS 上才有意义）
 *   "Alt" "Shift"
 *   "Space"   显示成「空格」
 *   "Escape"  显示成「Esc」；方向键写 "ArrowLeft" 等，显示成箭头
 *   其余按字面：字母大写（"B"）、符号原样（"["）、"Delete" "Backspace"
 *
 * 当前进度：只有 editor 组接上了匹配（bindable: true），
 * 其余组的 bindable 还是 false —— 面板照常显示，但改键不生效，等后续逐个迁移。
 */

export const SHORTCUT_GROUPS = [
  {
    id: "canvas",
    primary: true,
    scope: "canvas",
    label: "画布",
    hint: "焦点在画布上时",
    items: [
      { id: "canvas.undo", combos: [["Mod", "Z"]], label: "撤销上一步（最多 40 步）" },
      { id: "canvas.copy", combos: [["Mod", "C"]], label: "复制选中节点" },
      { id: "canvas.paste", combos: [["Mod", "V"]], label: "粘贴节点（文字 / 图片会新建节点）" },
      { id: "canvas.pack", combos: [["Shift", "G"]], label: "把框选节点打包成素材节点" },
      { id: "canvas.delete", combos: [["Delete"], ["Backspace"]], label: "删除选中节点" },
      { id: "canvas.escape", combos: [["Escape"]], label: "取消切线 / 关闭右键菜单" },
    ],
  },
  {
    id: "node",
    primary: true,
    scope: "canvas",
    label: "节点",
    hint: "",
    items: [
      { combos: [["双击空白"]], label: "在鼠标位置新建节点" },
      { combos: [["双击素材"]], label: "打开全屏预览" },
      { combos: [["单击标题"]], label: "重命名节点" },
    ],
  },
  {
    id: "mouse",
    primary: true,
    scope: "canvas",
    label: "鼠标手势",
    hint: "",
    items: [
      { combos: [["拖拽空白"]], label: "平移画布" },
      { combos: [["Shift", "拖拽"]], label: "在空白处拖出选框，圈选多个节点" },
      { combos: [["Ctrl", "拖拽"]], label: "在空白处拖出红线，切断划过的连线" },
      { combos: [["Shift", "拖节点"]], label: "拖出素材影子，落到时间线 / 预处理节点即添加" },
      { combos: [["滚轮"]], label: "缩放画布" },
    ],
  },
  {
    id: "input",
    primary: true,
    scope: "prompt",
    label: "提示词输入框",
    hint: "光标在节点提示词框里时",
    items: [
      { combos: [["@"]], label: "打开资产库" },
      { combos: [["/"]], label: "打开提示词库" },
      { combos: [["Mod", "Enter"]], label: "把当前提示词收藏进提示词库" },
      { combos: [["Escape"]], label: "退出输入 / 清空搜索" },
    ],
  },
  {
    id: "compare",
    primary: true,
    scope: "compare",
    label: "预览与对比",
    hint: "全屏预览 / 对比视图里",
    items: [
      { combos: [["ArrowLeft"]], label: "后退一帧" },
      { combos: [["ArrowRight"]], label: "前进一帧" },
      { combos: [["Escape"]], label: "退出全屏预览" },
      { combos: [["鼠标拖拽"]], label: "放大后平移画面" },
    ],
  },
  {
    id: "edit",
    scope: "editor",
    label: "预览图编辑",
    hint: "全屏预览里点「编辑」后生效",
    items: [
      { id: "edit.brush", combos: [["B"]], label: "画笔" },
      { id: "edit.eraser", combos: [["E"]], label: "橡皮" },
      { id: "edit.hand", combos: [["H"]], label: "抓手（拖动查看画面）" },
      { id: "edit.maskToggle", combos: [["Q"]], label: "切换蒙板图层（开关，不是工具）" },
      { id: "edit.brushSmaller", combos: [["["]], label: "笔刷变小" },
      { id: "edit.brushBigger", combos: [["]"]], label: "笔刷变大" },
      { id: "edit.maskWeaker", combos: [["-"]], label: "蒙板强度降低" },
      { id: "edit.maskStronger", combos: [["="], ["+"]], label: "蒙板强度提高" },
      { id: "edit.maskWeakerBig", combos: [["Shift", "-"]], label: "蒙板强度一次调 10%" },
      { id: "edit.maskReset", combos: [["0"]], label: "蒙板强度复位" },
      { id: "edit.undo", combos: [["Mod", "Z"]], label: "撤销笔迹" },
      {
        id: "edit.redo",
        combos: [["Mod", "Shift", "Z"], ["Mod", "Y"]],
        label: "恢复被撤销的笔迹",
      },
      { id: "edit.resetView", combos: [["Mod", "0"]], label: "回到适应窗口的 100%" },
      { id: "edit.panHold", combos: [["Space"]], label: "按住空格临时切换到抓手" },
    ],
  },
  {
    id: "timeline",
    scope: "timeline",
    label: "时间线",
    hint: "时间线节点获得焦点时",
    items: [
      { combos: [["Space"]], label: "播放 / 暂停" },
      { combos: [["S"]], label: "在播放头处分割片段" },
      { combos: [["ArrowLeft"]], label: "后退一帧" },
      { combos: [["ArrowRight"]], label: "前进一帧" },
      { combos: [["Shift", "ArrowLeft"]], label: "后退一秒" },
      { combos: [["F"]], label: "进入 / 退出全屏" },
      { combos: [["Delete"], ["Backspace"]], label: "删除选中片段" },
      { combos: [["Escape"]], label: "取消选中片段" },
    ],
  },
  {
    id: "bbox",
    scope: "bbox",
    label: "边界框",
    hint: "边界框编辑器的画布上",
    items: [
      { combos: [["Mod", "C"]], label: "复制当前画框" },
      { combos: [["Mod", "V"]], label: "粘贴画框" },
      { combos: [["Delete"], ["Backspace"]], label: "删除当前画框" },
      { combos: [["Escape"]], label: "取消选中画框" },
    ],
  },
];

// 第一期的可改范围：只有预览图编辑。其余组显式标 false，
// 面板里照常显示，等对应组件迁移过来再打开
for (const group of SHORTCUT_GROUPS) {
  for (const item of group.items) {
    item.bindable = group.id === "edit" && !!item.id;
  }
}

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
  if (token === "Escape") return "Esc";
  if (token === "ArrowLeft") return "←";
  if (token === "ArrowRight") return "→";
  if (token === "ArrowUp") return "↑";
  if (token === "ArrowDown") return "↓";
  return token;
}
