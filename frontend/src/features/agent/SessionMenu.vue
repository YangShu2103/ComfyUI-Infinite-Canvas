<template>
  <!-- 左上角是当前对话名，点一下弹出对话列表 -->
  <div ref="rootEl" class="ap-conv-wrap">
    <button
      class="ap-role"
      :class="{ 'is-on': convOpen }"
      type="button"
      :title="`${currentSessionName}（点开切换对话）`"
      :aria-label="`当前对话 ${currentSessionName}，展开全部对话`"
      :aria-expanded="convOpen"
      @click.stop="toggle"
    >
      <svg class="ap-role-ico" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
        <path
          fill-rule="evenodd"
          clip-rule="evenodd"
          fill="currentColor"
          d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6.4L6.5 21v-4H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm1.35 6.5a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0Zm3.4 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0Zm3.4 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0Z"
        />
      </svg>
      <span class="ap-session-name">{{ currentSessionName }}</span>
    </button>
    <Transition name="ap-pop">
      <div v-if="convOpen" class="ap-conv" @click.stop>
        <!-- 右上角关闭：点开之后不用再回去点一次标题 -->
        <div class="ap-conv-head">
          <span>全部对话</span>
          <button class="ap-conv-close" type="button" title="关闭" aria-label="关闭对话列表" @click="close">
            <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
            </svg>
          </button>
        </div>
        <!-- 二次确认：盖在列表上方，避免用系统 alert 打断整个页面 -->
        <Transition name="ap-pop">
          <div v-if="pendingDel" class="ap-conv-confirm" @click.stop>
            <span class="ap-conv-confirm-text">删除「{{ pendingName }}」？</span>
            <button class="ap-conv-confirm-btn" type="button" @click="pendingDel = ''">取消</button>
            <button class="ap-conv-confirm-btn is-danger" type="button" @click="confirmRemove">删除</button>
          </div>
        </Transition>
        <div class="ap-conv-list">
          <div
            v-for="s in sessions"
            :key="s.id"
            class="ap-conv-item"
            :class="{ 'is-active': s.id === currentId, 'is-confirming': s.id === pendingDel }"
            @click="pick(s.id)"
          >
            <span class="ap-conv-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="12" height="12">
                <path
                  fill-rule="evenodd"
                  clip-rule="evenodd"
                  fill="currentColor"
                  d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6.4L6.5 21v-4H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm1.2 6.5a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0Zm3.4 0a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0Zm3.4 0a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0Z"
                />
              </svg>
            </span>
            <!-- 改名的时候原地变成输入框，回车 / 失焦保存，Esc 放弃 -->
            <input
              v-if="editingId === s.id"
              ref="renameEl"
              v-model="editingName"
              class="ap-conv-rename"
              type="text"
              maxlength="30"
              spellcheck="false"
              @click.stop
              @keydown.enter.stop.prevent="commitRename"
              @keydown.esc.stop.prevent="cancelRename"
              @blur="commitRename"
            />
            <span v-else class="ap-conv-name">{{ s.name }}</span>
            <span
              v-if="editingId !== s.id"
              class="ap-conv-edit"
              role="button"
              tabindex="0"
              title="重命名这条对话"
              :aria-label="`重命名对话 ${s.name}`"
              @click.stop="startRename(s)"
              @keydown.enter.stop.prevent="startRename(s)"
            >
              <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
                <path
                  d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3zM15 6l3 3"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span
              class="ap-conv-del"
              role="button"
              tabindex="0"
              title="删除这条对话"
              :aria-label="`删除对话 ${s.name}`"
              @click.stop="remove(s.id)"
              @keydown.enter.stop.prevent="remove(s.id)"
            >
              <svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
              </svg>
            </span>
          </div>
          <div v-if="!sessions.length" class="ap-conv-empty">还没有别的对话</div>
        </div>
        <button class="ap-conv-new" type="button" @click="openNewDialog">
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
          </svg>
          新建对话
        </button>
      </div>
    </Transition>
  </div>

  <!-- 新建对话：先把名字定下来，跟着会话落盘 -->
  <FloatingWindow v-if="newOpen" title="新建对话" width="380px" height="auto" tone="chat" @close="newOpen = false">
    <div class="an">
      <div class="an-row">
        <span class="an-label">名字</span>
        <input
          ref="nameEl"
          v-model="newName"
          class="an-input"
          type="text"
          maxlength="30"
          placeholder="给这条对话起个名字"
          spellcheck="false"
        />
      </div>
      <div class="an-actions">
        <button class="an-btn" type="button" @click="newOpen = false">取消</button>
        <button class="an-btn is-primary" type="button" @click="confirmNewDialog">创建</button>
      </div>
    </div>
  </FloatingWindow>
</template>

<script setup>
import { computed, nextTick, ref } from "vue";
import FloatingWindow from "../../ui/FloatingWindow.vue";
import {
  sessions,
  currentId,
  switchSession,
  removeSession,
  renameSession,
  createSession,
} from "./useAgent.js";
import { useOutsideClose } from "../../shared/useFloating.js";
import "./styles/dialog.css";

const rootEl = ref(null);
const convOpen = ref(false);
// 等二次确认的那条对话（点 × 先挂到这里，气泡里出确认条，不再弹系统 alert）
const pendingDel = ref("");
const pendingName = computed(() => sessions.value.find((s) => s.id === pendingDel.value)?.name || "");

const currentSessionName = computed(
  () => sessions.value.find((s) => s.id === currentId.value)?.name || "新对话"
);

// 点面板外面收起：这段以前在 AgentPanel 的 onDocPointerDown 里按 class 判断，
// 拆成子组件后父级拿不到这里的 DOM，改成自己盯自己的根节点
useOutsideClose(rootEl, computed(() => convOpen.value || !!pendingDel.value), close);

function toggle() {
  convOpen.value = !convOpen.value;
}

function close() {
  convOpen.value = false;
  pendingDel.value = "";
}

function pick(id) {
  // 切走就收起：列表的任务完成了
  close();
  switchSession(id);
}

/** 点某条对话的 ×：先挂起，等气泡上那条确认 */
function remove(id) {
  pendingDel.value = id;
}

function confirmRemove() {
  const id = pendingDel.value;
  pendingDel.value = "";
  convOpen.value = false;
  if (id) removeSession(id);
}

// ---------------------------------------------------------------- 改名
// 用时直接在行里改，不改完不落盘：回车或失焦保存，Esc 放弃
const editingId = ref("");
const editingName = ref("");
const renameEl = ref(null);

function startRename(session) {
  pendingDel.value = "";
  editingId.value = session.id;
  editingName.value = session.name;
  nextTick(() => {
    // v-for 里的 ref 会变成数组，取第一个（同一时刻只有一行在编辑）
    const el = Array.isArray(renameEl.value) ? renameEl.value[0] : renameEl.value;
    el?.focus();
    el?.select();
  });
}

function cancelRename() {
  editingId.value = "";
  editingName.value = "";
}

async function commitRename() {
  const id = editingId.value;
  if (!id) return;
  const name = editingName.value.trim();
  const item = sessions.value.find((s) => s.id === id);
  editingId.value = "";
  editingName.value = "";
  if (!name || name === item?.name) return;
  await renameSession(id, name);
}

// ---------------------------------------------------------------- 新建对话
// 新建时先把名字定下来，跟着会话落盘
const newOpen = ref(false);
const newName = ref("");
const nameEl = ref(null);

function openNewDialog() {
  // 开弹窗前先把对话列表收起来，免得两层浮层叠在一起
  convOpen.value = false;
  newName.value = "新对话";
  newOpen.value = true;
  nextTick(() => nameEl.value?.select());
}

function confirmNewDialog() {
  newOpen.value = false;
  createSession({ name: newName.value.trim() });
}
</script>

<style scoped>
/* ------------------------------------------------------------ 对话列表气泡 */
/* 左上角是当前对话：头像 + 会话名，悬停弹出这条气泡，里面是全部对话 */
.ap-conv-wrap {
  position: relative;
  min-width: 0;
}

/* 当前对话按钮：图标 + 名字，整块可点，点开弹出对话列表 */
.ap-role {
  flex: none;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 240px;
  padding: 3px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  cursor: pointer;
  transition: background 0.15s;
}

.ap-role-ico {
  flex: none;
  display: block;
}

.ap-role:hover,
.ap-role.is-on {
  background: var(--c-hover);
}

/* 对话列表气泡：挂在当前对话按钮下面，条目多了自己滚动 */
.ap-conv {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  z-index: 40;
  width: 236px;
  padding: 5px;
  border: 1px solid var(--c-line);
  border-radius: 12px;
  background: var(--c-surface);
  box-shadow: 0 12px 32px var(--c-shadow);
}

/* 气泡顶部：标题 + 右上角关闭 */
.ap-conv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 2px 5px 7px;
  color: var(--c-muted);
  font-size: 11.5px;
}

.ap-conv-close {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-conv-close:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

/* 二次确认：浮在气泡顶部，脱离文档流，不会把列表往下挤 */
.ap-conv-confirm {
  position: absolute;
  left: 4px;
  right: 4px;
  top: 4px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 4px 0 7px;
  box-sizing: border-box;
  border: 1px solid var(--c-line-strong);
  border-radius: 8px;
  background: var(--c-surface-3);
  box-shadow: 0 8px 20px var(--c-shadow);
}

.ap-conv-confirm-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--c-text);
  font-size: 11.5px;
}

.ap-conv-confirm-btn {
  flex: none;
  padding: 2px 7px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  line-height: 1.4;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}

.ap-conv-confirm-btn:hover {
  color: var(--c-text);
  border-color: var(--c-line-strong);
}

.ap-conv-confirm-btn.is-danger {
  color: var(--c-danger);
  border-color: var(--c-danger);
}

.ap-conv-confirm-btn.is-danger:hover {
  background: var(--c-danger);
  color: var(--c-surface);
}

/* 等待确认的那一条：压一层底色，一眼看出要删谁 */
.ap-conv-item.is-confirming {
  background: var(--c-hover);
  box-shadow: inset 0 0 0 1px var(--c-danger);
}

.ap-conv-list {
  max-height: 268px;
  overflow-y: auto;
}

.ap-conv-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 6px;
  border-radius: 8px;
  color: var(--c-text);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.12s;
}

.ap-conv-item:hover {
  background: var(--c-hover);
}

/* 当前这条对话：底色压一层 + 名字变主题色 */
.ap-conv-item.is-active {
  background: var(--c-hover);
  color: var(--c-accent);
  font-weight: 600;
}

.ap-conv-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 对话图标：列表每行前面的小气泡 */
.ap-conv-ico {
  flex: none;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 6px;
  background: var(--c-surface-3);
  color: var(--c-muted);
}

.ap-conv-item.is-active .ap-conv-ico {
  background: var(--c-accent-weak);
  color: var(--c-accent);
}

/* 改名时原地变成的输入框：跟名字占同一格，行高不变 */
.ap-conv-rename {
  flex: 1;
  min-width: 0;
  padding: 1px 5px;
  border: 1px solid var(--c-accent);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}

/* 改名：和删除一样，悬停这一行才出现 */
.ap-conv-edit {
  flex: none;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  color: var(--c-muted);
  opacity: 0;
  cursor: pointer;
  transition: opacity 0.12s, color 0.12s;
}

.ap-conv-item:hover .ap-conv-edit {
  opacity: 1;
}

.ap-conv-edit:hover {
  color: var(--c-accent);
}

/* 删除：悬停这一行才冒出来的小叉 */
.ap-conv-del {
  flex: none;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  color: var(--c-muted);
  opacity: 0;
  cursor: pointer;
  transition: opacity 0.12s, color 0.12s;
}

.ap-conv-item:hover .ap-conv-del {
  opacity: 1;
}

.ap-conv-del:hover {
  color: var(--c-danger);
}

.ap-conv-empty {
  padding: 8px 6px;
  color: var(--c-muted);
  font-size: 12px;
}

/* 气泡底部的新建入口 */
.ap-conv-new {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: 4px;
  padding: 8px;
  border: 0;
  border-top: 1px solid var(--c-line);
  border-radius: 8px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-conv-new:hover {
  background: var(--c-hover);
  color: var(--c-accent);
}

/* 当前对话名：和头像同一个按钮，超长就省略 */
.ap-session-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--c-accent);
  font-size: 13px;
  font-weight: 600;
}
</style>
