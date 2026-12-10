/**
 * 浮层栈：全屏遮罩类弹窗（FloatingWindow）挂载时入栈，卸载时出栈。
 * 下层常驻面板（如 AgentPanel）响应 Esc 前先问一句 hasOverlay()，
 * 有弹窗开着就把 Esc 让给它，避免一次按键把弹窗和下层一起关掉。
 */
const layers = [];

export function pushOverlay(token) {
  layers.push(token);
  return token;
}

export function popOverlay(token) {
  const index = layers.indexOf(token);
  if (index >= 0) layers.splice(index, 1);
}

export function hasOverlay() {
  return layers.length > 0;
}