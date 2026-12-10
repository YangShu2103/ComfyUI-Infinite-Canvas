/**
 * 技能模式的展示口径：安装弹窗、详情弹窗、输入区技能面板三处都用这一份，
 * 免得文案各写一套、改一处漏两处。
 */
export const SKILL_MODES = [
  { id: "addon", label: "叠加", hint: "画布能力全保留，只追加技能指令" },
  { id: "replace", label: "替换", hint: "技能指令替换画布行为层，工具可按白名单收窄" },
  { id: "chat", label: "纯聊天", hint: "不发任何工具，只做问答与写作" },
];

export function modeLabel(mode) {
  const hit = SKILL_MODES.find((item) => item.id === mode);
  return hit ? hit.label : mode;
}
