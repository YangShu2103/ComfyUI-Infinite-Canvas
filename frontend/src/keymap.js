/**
 * 键位绑定：把「哪个键触发哪个动作」从组件里抽出来。
 *
 * 三层关系：
 *   注册表（shortcuts.js）→ 生效绑定（默认 + 用户覆盖）→ matchShortcut(event, scope)
 *
 * 组件只认动作 id，不再写 `key === "b"`：
 *   const id = matchShortcut(event, "editor");
 *   if (id === "edit.brush") ...
 *
 * 存储：只存用户改过的项（diff），默认值永远留在注册表里。
 * 这样以后加动作、调默认键，不会把用户的旧配置顶死。
 * 第一期存 localStorage（全局一份，跟着浏览器走）；接后端时把 persist() 换掉即可。
 */
import { computed, reactive } from "vue";
import { keyOf } from "./utils/keys.js";
import { keyLabel, SHORTCUT_GROUPS } from "./shortcuts.js";

const STORAGE_KEY = "infinite-canvas:keymap";
const MODIFIERS = ["Mod", "Ctrl", "Alt", "Shift"];
// 浏览器/系统会先一步截走的组合，录制时直接拒绝，免得改完按不出来
const RESERVED_KEYS = new Set(["escape", "f5", "f11", "f12"]);
const RESERVED_MOD_KEYS = new Set(["w", "t", "n", "r", "q", "l"]);

function isMacPlatform() {
  if (typeof navigator === "undefined") return false;
  const hint = `${navigator.platform || ""} ${navigator.userAgent || ""}`;
  return /mac|iphone|ipad/i.test(hint);
}

export const IS_MAC = isMacPlatform();

function readOverrides() {
  const out = {};
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    if (!raw || typeof raw !== "object") return out;
    for (const [id, combo] of Object.entries(raw)) {
      if (Array.isArray(combo) && combo.length && combo.every((t) => typeof t === "string")) {
        out[id] = combo;
      }
    }
  } catch {
    // 读不出来就当没改过，默认键位永远可用
  }
  return out;
}

// 用户覆盖：actionId -> 主键组合
export const overrides = reactive(readOverrides());

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // 隐私模式写不了，就只在这次会话里生效
  }
}

// id -> 动作（带 scope），匹配和冲突检测都从这里查
const ACTION_MAP = new Map();
for (const group of SHORTCUT_GROUPS) {
  for (const item of group.items) {
    if (item.id) ACTION_MAP.set(item.id, { ...item, scope: group.scope, group: group.id });
  }
}

export function getAction(id) {
  return ACTION_MAP.get(id) || null;
}

export function isBindable(id) {
  return !!ACTION_MAP.get(id)?.bindable;
}

// 生效组合：第一组可能被用户改过，后面的备选键保持默认
export function effectiveCombos(item) {
  if (!item || !item.combos) return [];
  const own = overrides[item.id];
  if (!own) return item.combos;
  return [own, ...item.combos.slice(1)];
}

export function isCustomized(id) {
  return !!overrides[id];
}

export const hasCustom = computed(() => Object.keys(overrides).length > 0);

// ---------------------------------------------------------------- 匹配

function modFlags(combo) {
  const flags = { mod: false, ctrl: false, alt: false, shift: false };
  for (const token of combo) {
    if (token === "Mod") flags.mod = true;
    else if (token === "Ctrl") flags.ctrl = true;
    else if (token === "Alt") flags.alt = true;
    else if (token === "Shift") flags.shift = true;
  }
  return flags;
}

function keyTokenOf(combo) {
  return combo.find((token) => !MODIFIERS.includes(token)) || "";
}

// 符号键（[ ] = - + 等）的字符本身已经包含了 Shift 的结果，
// 再要求 shiftKey 精确相等会双重计数（Shift+= 打出来的是 "+"）。
// 所以符号键忽略 Shift 标志，字母和数字仍要求精确。
function isSymbolKey(token) {
  return token.length === 1 && !/[a-z0-9]/i.test(token);
}

// 事件里的空格是 " "，注册表里写的是 "Space"：统一成同一个 token 再比
function eventKeyToken(event) {
  const key = keyOf(event);
  if (key === " " || key.toLowerCase() === "spacebar") return "Space";
  return key;
}

export function matchesCombo(event, combo) {
  if (!combo || !combo.length) return false;
  const flags = modFlags(combo);
  const wantCtrl = flags.ctrl || (flags.mod && !IS_MAC);
  const wantMeta = flags.mod && IS_MAC;
  if (event.ctrlKey !== wantCtrl) return false;
  if (event.metaKey !== wantMeta) return false;
  if (event.altKey !== flags.alt) return false;
  const key = keyTokenOf(combo);
  if (!isSymbolKey(key) && event.shiftKey !== flags.shift) return false;
  return eventKeyToken(event).toLowerCase() === key.toLowerCase();
}

/**
 * 在某个作用域里解析这次按键，返回动作 id；没命中返回 null。
 * 修饰键要求「不多不少」：绑了 Ctrl+Shift+Z，单按 Ctrl+Z 不会命中。
 */
export function matchShortcut(event, scope) {
  if (!event || event.defaultPrevented) return null;
  for (const item of ACTION_MAP.values()) {
    if (!item.bindable || item.scope !== scope) continue;
    if (effectiveCombos(item).some((combo) => matchesCombo(event, combo))) return item.id;
  }
  return null;
}

// ---------------------------------------------------------------- 录制

/**
 * 把一次 keydown 转成组合键；只按了修饰键、或按的是保留键时返回 null。
 */
export function comboFromEvent(event) {
  const key = eventKeyToken(event);
  const lower = key.toLowerCase();
  if (!key || ["shift", "control", "alt", "meta", "os", "process"].includes(lower)) return null;
  if (RESERVED_KEYS.has(lower)) return null;

  const combo = [];
  if (IS_MAC ? event.metaKey : event.ctrlKey) combo.push("Mod");
  if (IS_MAC && event.ctrlKey) combo.push("Ctrl");
  if (event.altKey) combo.push("Alt");
  if (event.shiftKey) combo.push("Shift");

  let token = key;
  if (token.length === 1) token = token.toUpperCase();
  if (combo.includes("Mod") && RESERVED_MOD_KEYS.has(token.toLowerCase())) return null;
  combo.push(token);
  return combo;
}

// 冲突判定用的规范串：修饰键顺序固定，字母统一小写
function canonCombo(combo) {
  const flags = modFlags(combo);
  const parts = [];
  if (flags.mod) parts.push("mod");
  if (flags.ctrl) parts.push("ctrl");
  if (flags.alt) parts.push("alt");
  if (flags.shift) parts.push("shift");
  parts.push(keyTokenOf(combo).toLowerCase());
  return parts.join("+");
}

// 同作用域内找占用同一组合的动作（备选键也算占用）
export function findConflict(scope, combo, excludeId = "") {
  const target = canonCombo(combo);
  for (const item of ACTION_MAP.values()) {
    if (!item.bindable || item.scope !== scope || item.id === excludeId) continue;
    if (effectiveCombos(item).some((own) => canonCombo(own) === target)) return item;
  }
  return null;
}

/**
 * 改键。成功返回 { ok: true }，冲突返回 { ok: false, error }。
 * 冲突时保持原绑定不动，让用户在面板里重按一个键。
 */
export function setCombo(id, combo) {
  const item = ACTION_MAP.get(id);
  if (!item) return { ok: false, error: "这个动作不支持改键" };
  const conflict = findConflict(item.scope, combo, id);
  if (conflict) return { ok: false, error: `和「${conflict.label}」冲突了` };
  overrides[id] = combo;
  persist();
  return { ok: true };
}

export function resetCombo(id) {
  if (!overrides[id]) return;
  delete overrides[id];
  persist();
}

export function resetAllCombos() {
  for (const id of Object.keys(overrides)) delete overrides[id];
  persist();
}

// 组合键的显示文字，用于提示语和 toast
export function comboText(combo, platform = IS_MAC ? "mac" : "win") {
  return combo.map((token) => keyLabel(token, platform)).join(" + ");
}
