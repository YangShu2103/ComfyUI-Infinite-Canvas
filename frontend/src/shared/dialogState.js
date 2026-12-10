import { reactive } from "vue";

// 弹窗开关状态表：只认 key，不认识具体组件，所以各 feature 都能安全引用。
// 组件清单由装配层（src/dialogs.js）在启动时注册进来。
const state = reactive({});

export function registerDialogs(list) {
  for (const dialog of list) {
    if (!(dialog.key in state)) state[dialog.key] = false;
  }
}

export function isDialogOpen(key) {
  return !!state[key];
}

export function openDialog(key) {
  for (const name of Object.keys(state)) {
    state[name] = false;
  }
  state[key] = true;
}

export function closeDialog(key) {
  state[key] = false;
}

export function closeAllDialogs() {
  for (const name of Object.keys(state)) {
    state[name] = false;
  }
}
