<template>
  <!-- 技能详情：技能行右侧铅笔打开（正文 / 文件 / 改名改模式 / 删除） -->
  <FloatingWindow v-if="visible" title="技能详情" width="400px" height="auto" tone="chat" @close="close">
    <div class="an">
      <template v-if="detail">
        <div class="mg-head">
          <span class="mg-name">{{ detail.name }}</span>
          <span class="mg-meta">{{ modeLabel(detail.mode) }}</span>
        </div>
        <p v-if="file" class="mg-file-head">
          <button class="mg-back" type="button" @click="file = null">← 回到正文</button>
          <span class="mg-meta">{{ file.path }}</span>
        </p>
        <pre class="mg-body">{{ file ? file.content : detail.body || "（SKILL.md 没有正文）" }}</pre>
        <p v-if="file ? file.truncated : detail.truncated" class="mg-note">超过 4 万字，只显示前 4 万字</p>
        <div v-if="detail.files && detail.files.length" class="mg-files">
          <button
            v-for="f in detail.files"
            :key="f.path"
            class="mg-file"
            :class="{ 'is-on': file && file.path === f.path }"
            type="button"
            :disabled="fileBusy"
            @click="openFile(f.path)"
          >
            {{ f.path }}<em>{{ fmtBytes(f.size) }}</em>
          </button>
        </div>
        <div class="an-row">
          <span class="an-label">名字</span>
          <input v-model="name" class="an-input" type="text" maxlength="60" spellcheck="false" />
        </div>
        <div class="an-row">
          <span class="an-label">模式</span>
          <div class="an-modes">
            <button
              v-for="m in SKILL_MODES"
              :key="m.id"
              class="an-mode"
              :class="{ 'is-on': mode === m.id }"
              type="button"
              @click="mode = m.id"
            >
              <b>{{ m.label }}</b>
              <span>{{ m.hint }}</span>
            </button>
          </div>
        </div>
        <div v-if="error" class="an-error">{{ error }}</div>
        <div v-if="pendingDel" class="mg-del">
          <span>删除「{{ detail.name }}」？正文和 references 会一起删掉。</span>
          <div class="an-actions">
            <button class="an-btn" type="button" @click="pendingDel = ''">取消</button>
            <button class="an-btn is-danger" type="button" :disabled="busy" @click="remove">删除</button>
          </div>
        </div>
        <div v-else class="an-actions">
          <button class="an-btn is-danger" type="button" @click="pendingDel = detail.id">删除</button>
          <button class="an-btn is-primary" type="button" :disabled="busy" @click="save">
            {{ busy ? "保存中…" : "保存" }}
          </button>
        </div>
      </template>
      <template v-else>
        <!-- 详情没读出来（后端旧版本 / 技能刚被删）：给一句原因和一个关闭，
             不要留一个空弹窗 -->
        <p class="an-desc">{{ error || "读取中…" }}</p>
        <div class="an-actions">
          <button class="an-btn" type="button" @click="close">关闭</button>
        </div>
      </template>
    </div>
  </FloatingWindow>
</template>

<script setup>
import { ref } from "vue";
import FloatingWindow from "../../ui/FloatingWindow.vue";
import { fetchSkillDetail, fetchSkillFile, saveSkill, removeSkill } from "./useAgent.js";
import { toast } from "../../shared/useToast.js";
import { SKILL_MODES, modeLabel } from "../../shared/utils/skillModes.js";
import { fmtBytes } from "../../shared/utils/bytes.js";
import "./styles/dialog.css";

const visible = ref(false);
const detail = ref(null); // {id, name, mode, body, files…}
const busy = ref(false);
const error = ref("");
const name = ref("");
const mode = ref("addon");
const pendingDel = ref("");
// 正在看哪个文件：null = 看 SKILL.md 正文
const file = ref(null); // {path, content, truncated}
const fileBusy = ref(false);

/** 技能行右侧铅笔调这里：先清空上一份详情，再读新的 */
async function open(id) {
  visible.value = true;
  detail.value = null;
  file.value = null;
  error.value = "";
  pendingDel.value = "";
  await load(id);
}

async function load(id) {
  error.value = "";
  busy.value = true;
  try {
    const data = await fetchSkillDetail(id);
    detail.value = data;
    name.value = data.name || "";
    mode.value = data.mode || "addon";
    // 重新读详情（比如刚保存完）时回到正文，别停在某个旧文件上
    file.value = null;
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function openFile(path) {
  if (!detail.value || fileBusy.value) return;
  fileBusy.value = true;
  error.value = "";
  try {
    file.value = await fetchSkillFile(detail.value.id, path);
  } catch (err) {
    error.value = err.message;
  } finally {
    fileBusy.value = false;
  }
}

function close() {
  visible.value = false;
  detail.value = null;
  file.value = null;
  error.value = "";
  pendingDel.value = "";
}

async function save() {
  if (!detail.value || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await saveSkill(detail.value.id, { name: name.value, mode: mode.value });
    toast("已保存");
    // 重新拉一次：名字 / 模式以磁盘上的 frontmatter 为准，避免界面和文件不一致
    await load(detail.value.id);
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function remove() {
  const id = pendingDel.value;
  if (!id || busy.value) return;
  const label = detail.value ? detail.value.name : id;
  busy.value = true;
  error.value = "";
  try {
    await removeSkill(id);
    toast(`已删除「${label}」`);
    close();
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.mg-name {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text);
  font-size: 12.5px;
}

.mg-meta {
  color: var(--c-muted);
  font-size: 11px;
}

.mg-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

/* 正文：只读一段，超长自己滚，不把弹窗顶出屏幕。
   底色用对话区那档 --c-inset，比面板再暗一档，正文像消息流一样沉下去 */
.mg-body {
  margin: 0;
  max-height: 180px;
  overflow-y: auto;
  padding: 8px 10px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
  color: var(--c-text);
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.mg-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* 文件 chip 可点：点了把上面的正文块换成这个文件的内容 */
.mg-file {
  padding: 2px 7px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 10.5px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.mg-file:hover:not(:disabled) {
  border-color: var(--c-line-strong);
  color: var(--c-text);
}

.mg-file.is-on {
  border-color: var(--c-accent);
  color: var(--c-accent);
}

.mg-file:disabled {
  opacity: 0.6;
  cursor: default;
}

.mg-file em {
  margin-left: 5px;
  font-style: normal;
  opacity: 0.75;
}

.mg-file-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}

.mg-back {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.mg-back:hover {
  color: var(--c-text);
}

.mg-note {
  margin: 0;
  color: var(--c-muted-2);
  font-size: 10.5px;
}

.mg-del {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--c-danger);
  border-radius: 10px;
  background: var(--c-danger-soft, color-mix(in srgb, var(--c-danger) 10%, transparent));
  color: var(--c-text);
  font-size: 11.5px;
  line-height: 1.5;
}
</style>
