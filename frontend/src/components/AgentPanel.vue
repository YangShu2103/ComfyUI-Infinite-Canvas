<template>
  <section
    class="agent-panel"
    @click.stop
    @keydown.stop
    @dragover.prevent="onPanelDragOver"
    @dragleave.prevent="onPanelDragLeave"
    @drop.prevent="onDrop"
  >
    <header class="ap-head">
      <div class="ap-title">
        <!-- 左上角是当前对话名，点一下弹出对话列表 -->
        <div class="ap-conv-wrap">
          <button
            class="ap-role"
            :class="{ 'is-on': convOpen }"
            type="button"
            :title="`${currentSessionName}（点开切换对话）`"
            :aria-label="`当前对话 ${currentSessionName}，展开全部对话`"
            :aria-expanded="convOpen"
            @click.stop="toggleConv"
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
                <button class="ap-conv-close" type="button" title="关闭" aria-label="关闭对话列表" @click="closeConv">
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
                  <button class="ap-conv-confirm-btn is-danger" type="button" @click="confirmRemoveConv">删除</button>
                </div>
              </Transition>
              <div class="ap-conv-list">
                <div
                  v-for="s in sessions"
                  :key="s.id"
                  class="ap-conv-item"
                  :class="{ 'is-active': s.id === currentId, 'is-confirming': s.id === pendingDel }"
                  @click="pickConv(s.id)"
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
                    @click.stop="removeConv(s.id)"
                    @keydown.enter.stop.prevent="removeConv(s.id)"
                  >
                    <svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
                    </svg>
                  </span>
                </div>
                <div v-if="!sessions.length" class="ap-conv-empty">还没有别的对话</div>
              </div>
              <button class="ap-conv-new" type="button" @click="startNewSession">
                <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
                </svg>
                新建对话
              </button>
            </div>
          </Transition>
        </div>
      </div>
      <div class="ap-head-actions">
        <div v-if="messages.length" class="ap-clear-wrap">
          <button
            class="ap-icon"
            :class="{ 'is-on': clearOpen }"
            type="button"
            title="清空消息"
            aria-label="清空消息"
            :aria-expanded="clearOpen"
            @click.stop="clearOpen = !clearOpen"
          >
            <!-- 橡皮擦而不是垃圾桶：这里只清掉当前对话的消息，对话本身还在列表里，
                 用垃圾桶会让人以为要点「删除这条对话」 -->
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path
                d="M7 21 2.7 16.7c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <path
                d="M22 21H7M5 11l9 9"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <!-- 清空是不可撤销的，点一下先问一句；气泡挂在按钮下面，
               不遮消息区、也不用弹整屏对话框 -->
          <Transition name="ap-drop">
            <div v-if="clearOpen" class="ap-clear-pop" role="dialog" aria-label="清空消息确认" @click.stop>
              <p class="ap-clear-pop-title">清空当前对话的消息？</p>
              <p class="ap-clear-pop-hint">对话本身会保留，清空后不能撤销</p>
              <div class="ap-clear-pop-actions">
                <button class="ap-clear-pop-btn" type="button" @click="clearOpen = false">取消</button>
                <button class="ap-clear-pop-btn is-danger" type="button" @click="confirmClear">清空</button>
              </div>
            </div>
          </Transition>
        </div>
        <button
          class="ap-icon"
          type="button"
          title="模型配置"
          aria-label="模型配置"
          @click="openSettings"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path
              d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button class="ap-close" type="button" title="关闭" aria-label="关闭" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </header>

    <FloatingWindow
      v-if="newOpen"
      title="新建对话"
      width="380px"
      height="auto"
      tone="chat"
      @close="newOpen = false"
    >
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

    <!-- 安装技能：上传后先把包解析出来给用户看，确认名字 / 模式才落盘 -->
    <FloatingWindow
      v-if="installOpen"
      title="安装技能"
      width="400px"
      height="auto"
      tone="chat"
      @close="closeInstall"
    >
      <div class="an">
        <template v-if="!installDone">
          <div class="an-row">
            <span class="an-label">名字</span>
            <input
              v-model="installName"
              class="an-input"
              type="text"
              maxlength="40"
              spellcheck="false"
              placeholder="技能显示名"
            />
          </div>
          <div class="an-row">
            <span class="an-label">ID</span>
            <input
              v-model="installId"
              class="an-input"
              type="text"
              maxlength="40"
              spellcheck="false"
              placeholder="目录名，同名会提示覆盖"
            />
          </div>
          <div class="an-row">
            <span class="an-label">说明</span>
            <p class="an-desc">{{ installStage && installStage.skill ? installStage.skill.description || "（技能包里没写说明）" : "" }}</p>
          </div>
          <div class="an-row">
            <span class="an-label">模式</span>
            <div class="an-modes">
              <button
                v-for="m in SKILL_MODES"
                :key="m.id"
                class="an-mode"
                :class="{ 'is-on': installMode === m.id }"
                type="button"
                @click="installMode = m.id"
              >
                <b>{{ m.label }}</b>
                <span>{{ m.hint }}</span>
              </button>
            </div>
          </div>
          <div v-if="installStage && installStage.files && installStage.files.length" class="an-row">
            <span class="an-label">文件</span>
            <p class="an-desc">{{ installStage.files.join("、") }}</p>
          </div>
          <div v-if="installError" class="an-error">{{ installError }}</div>
          <div class="an-actions">
            <template v-if="installConflict">
              <button class="an-btn" type="button" @click="closeInstall">取消</button>
              <button class="an-btn" type="button" @click="commitInstall({ rename: true })">改名并存</button>
              <button class="an-btn is-danger" type="button" @click="commitInstall({ force: true })">覆盖</button>
            </template>
            <template v-else>
              <button class="an-btn" type="button" @click="closeInstall">取消</button>
              <button class="an-btn is-primary" type="button" :disabled="installBusy" @click="commitInstall({})">
                {{ installBusy ? "安装中…" : "安装" }}
              </button>
            </template>
          </div>
        </template>
        <template v-else>
          <p class="an-desc">已安装「{{ installDone.name }}」。</p>
          <div class="an-actions">
            <button class="an-btn" type="button" @click="closeInstall">稍后</button>
            <button class="an-btn is-primary" type="button" @click="useInstalledSkill">立即切换</button>
          </div>
        </template>
      </div>
    </FloatingWindow>

    <!-- 技能详情：技能行右侧铅笔打开（正文 / 文件 / 改名改模式 / 删除） -->
    <FloatingWindow
      v-if="detailOpen"
      title="技能详情"
      width="400px"
      height="auto"
      tone="chat"
      @close="closeSkillDetail"
    >
      <div class="an">
        <template v-if="skillDetail">
          <div class="mg-head">
            <span class="mg-name">{{ skillDetail.name }}</span>
            <span class="mg-meta">{{ modeLabel(skillDetail.mode) }}</span>
          </div>
          <p v-if="detailFile" class="mg-file-head">
            <button class="mg-back" type="button" @click="detailFile = null">← 回到正文</button>
            <span class="mg-meta">{{ detailFile.path }}</span>
          </p>
          <pre class="mg-body">{{ detailFile ? detailFile.content : skillDetail.body || "（SKILL.md 没有正文）" }}</pre>
          <p v-if="detailFile ? detailFile.truncated : skillDetail.truncated" class="mg-note">
            超过 4 万字，只显示前 4 万字
          </p>
          <div v-if="skillDetail.files && skillDetail.files.length" class="mg-files">
            <button
              v-for="f in skillDetail.files"
              :key="f.path"
              class="mg-file"
              :class="{ 'is-on': detailFile && detailFile.path === f.path }"
              type="button"
              :disabled="detailFileBusy"
              @click="openDetailFile(f.path)"
            >
              {{ f.path }}<em>{{ fmtBytes(f.size) }}</em>
            </button>
          </div>
          <div class="an-row">
            <span class="an-label">名字</span>
            <input v-model="detailName" class="an-input" type="text" maxlength="60" spellcheck="false" />
          </div>
          <div class="an-row">
            <span class="an-label">模式</span>
            <div class="an-modes">
              <button
                v-for="m in SKILL_MODES"
                :key="m.id"
                class="an-mode"
                :class="{ 'is-on': detailMode === m.id }"
                type="button"
                @click="detailMode = m.id"
              >
                <b>{{ m.label }}</b>
                <span>{{ m.hint }}</span>
              </button>
            </div>
          </div>
          <div v-if="detailError" class="an-error">{{ detailError }}</div>
          <div v-if="detailPendingDel" class="mg-del">
            <span>删除「{{ skillDetail.name }}」？正文和 references 会一起删掉。</span>
            <div class="an-actions">
              <button class="an-btn" type="button" @click="detailPendingDel = ''">取消</button>
              <button class="an-btn is-danger" type="button" :disabled="detailBusy" @click="deleteSkillFromDetail">
                删除
              </button>
            </div>
          </div>
          <div v-else class="an-actions">
            <button class="an-btn is-danger" type="button" @click="detailPendingDel = skillDetail.id">删除</button>
            <button class="an-btn is-primary" type="button" :disabled="detailBusy" @click="saveSkillDetail">
              {{ detailBusy ? "保存中…" : "保存" }}
            </button>
          </div>
        </template>
        <template v-else>
          <!-- 详情没读出来（后端旧版本 / 技能刚被删）：给一句原因和一个关闭，
               不要留一个空弹窗 -->
          <p class="an-desc">{{ detailError || "读取中…" }}</p>
          <div class="an-actions">
            <button class="an-btn" type="button" @click="closeSkillDetail">关闭</button>
          </div>
        </template>
      </div>
    </FloatingWindow>

    <div class="ap-main">
      <div ref="bodyEl" class="ap-body" @scroll.passive="onBodyScroll">
        <div v-if="!messages.length" class="ap-empty">
          <p>我可以帮你操作画布：建节点、填参数、跑图、跑视频、改图。</p>
          <p class="ap-empty-hint">
            说「画一只橘猫」直接出图；说「把刚才那张发给我」会贴到对话里；说「建个节点叫 X」才动画布。
          </p>
        </div>
        <div
          v-for="(msg, i) in messages"
          :key="i"
          class="ap-msg"
          :class="`is-${msg.role}`"
          :data-msg-i="i"
        >
        <!-- 切换技能：只在消息流里插一条分隔线，不是真消息（不落盘、不发给模型） -->
        <div v-if="msg.role === 'divider'" class="ap-divider">
          <span>{{ msg.text }}</span>
        </div>
        <div v-if="msg.role !== 'divider' && hasBubble(msg)" class="ap-bubble" :class="{ 'is-error': msg.error }">
          <!-- 附件缩略图：图片可点开新标签页看原图 -->
          <div v-if="msg.images && msg.images.length" class="ap-attachments">
            <a
              v-for="(img, j) in msg.images"
              :key="j"
              :href="img"
              target="_blank"
              rel="noopener"
              class="ap-attachment"
            >
              <img :src="img" alt="附件" />
            </a>
          </div>
          <!-- 附件：视频 / 音频只列名字（文件在 input 目录里），
               粘贴的长文本收成一张卡片（正文随消息发给模型，这里不铺开） -->
          <div v-if="msg.files && msg.files.length" class="ap-file-list">
            <template v-for="(f, j) in msg.files" :key="j">
              <span v-if="f.kind === 'text'" class="ap-file-card">
                <span class="ap-file-ico" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="19" height="19">
                    <path
                      d="M7.5 2.5h6.2L19 7.8V19a2 2 0 0 1-2 2H7.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2z"
                      fill="currentColor"
                      opacity=".85"
                    />
                    <path d="M13.7 2.5 19 7.8h-5.3z" fill="currentColor" opacity=".45" />
                    <path
                      d="M9.5 10.6h5M12 10.6v5.4"
                      stroke="var(--c-surface-3)"
                      stroke-width="1.8"
                      stroke-linecap="round"
                    />
                  </svg>
                </span>
                <span class="ap-file-body">
                  <span class="ap-file-name">{{ f.name }}</span>
                  <span class="ap-file-meta">{{ textMeta(f) }}</span>
                </span>
              </span>
              <span v-else class="ap-file-chip" :title="f.name">
                <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
                  <path
                    v-if="f.kind === 'video'"
                    d="M4 6.5h11a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 15 17.5H4A1.5 1.5 0 0 1 2.5 16V8A1.5 1.5 0 0 1 4 6.5zm12.5 3.2l5-3v10.6l-5-3z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linejoin="round"
                  />
                  <path
                    v-else
                    d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm10-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linejoin="round"
                  />
                </svg>
                {{ f.name }}
              </span>
            </template>
          </div>
          <!-- 思考过程：默认折叠，流式期间自动展开 -->
          <details v-if="msg.reasoning" class="ap-think" :open="msg.streaming && !msg.text">
            <summary>思考过程</summary>
            <div class="ap-think-body">{{ msg.reasoning }}</div>
          </details>
          <!-- 正文：去掉 canvas_ops 代码块，只展示给用户看的部分 -->
          <span v-if="msg.streaming && !msg.text && !msg.reasoning" class="ap-typing" aria-label="生成中">
            <i /><i /><i />
          </span>
          <!-- 正文：普通段落直接铺在面板上；``` 围栏渲染成代码块（语言标签 + 复制） -->
          <template v-if="msg.role === 'assistant'">
            <template v-for="(part, pi) in msgParts(msg)" :key="pi">
              <div v-if="part.kind === 'code'" class="ap-code">
                <div class="ap-code-head">
                  <span class="ap-code-lang">{{ part.lang || "text" }}</span>
                  <button
                    class="ap-code-copy"
                    type="button"
                    title="复制"
                    aria-label="复制这段文本"
                    @click="copyCode(part.text)"
                  >
                    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                      <rect
                        x="9"
                        y="9"
                        width="11"
                        height="11"
                        rx="2"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                      />
                      <path
                        d="M15 6.5v-1a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2h1"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                </div>
                <pre class="ap-code-body">{{ part.text }}</pre>
              </div>
              <span v-else class="ap-plain" v-text="part.text" />
            </template>
          </template>
          <span v-else-if="displayText(msg)" v-text="displayText(msg)" />
          <!-- 工具调用轨迹：读类工具静默执行，点开能看到它这次实际拿到的内容 -->
          <div v-if="msg.toolTrace && msg.toolTrace.length" class="ap-trace">
            <button
              v-for="(t, k) in msg.toolTrace"
              :key="k"
              class="ap-trace-item"
              :class="{ 'is-fail': t.ok === false, 'is-open': t.open, 'is-flat': !t.text }"
              type="button"
              :disabled="!t.text"
              :title="t.error || (t.text ? '点开看这次调用返回了什么' : '')"
              @click="toggleTrace(t)"
            >
              <span>{{ toolLabel(t.name) }}{{ t.ok === false ? "失败" : "" }}</span>
              <svg
                v-if="t.text"
                class="ap-trace-caret"
                viewBox="0 0 24 24"
                width="9"
                height="9"
                aria-hidden="true"
              >
                <path
                  d="M6 9l6 6 6-6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
          <!-- 展开的返回内容：按工具整理成人能读的几行，不是原始 JSON -->
          <pre
            v-for="(t, k) in (msg.toolTrace || []).filter((item) => item.open && item.text)"
            :key="`trace-${k}`"
            class="ap-trace-detail"
          >{{ t.text }}</pre>
          <!-- 失败原因：以前只在模型那边留一份，界面上只剩「失败」两个字，
               分不清是版本不一致、权限问题还是真没找到 -->
          <div v-if="traceError(msg)" class="ap-trace-error">{{ traceError(msg) }}</div>
          <!-- 写类工具确认卡：用户点执行后才真正改画布，结果回传后端继续循环 -->
          <div v-if="msg.pendingOps && msg.pendingOps.length" class="ap-ops">
            <div v-for="(op, k) in msg.pendingOps" :key="k" class="ap-op-item">
              <span class="ap-op-icon">⚡</span>
              <span class="ap-op-desc">{{ toolLabel(op.name) }}：{{ toolArgsDesc(op.name, op.args) }}</span>
              <span v-if="op.state === 'running'" class="ap-op-state">执行中…</span>
              <span v-else-if="op.state === 'done'" class="ap-op-state" :class="{ 'is-error': op.result && op.result.error }">
                {{ op.result && op.result.message ? op.result.message : "已完成" }}
              </span>
              <span v-else-if="op.state === 'dismissed'" class="ap-op-state">已忽略</span>
            </div>
            <div v-if="msg.pendingOps.some((op) => op.state === 'pending')" class="ap-op-actions">
              <button
                v-for="(op, k) in msg.pendingOps.filter((o) => o.state === 'pending')"
                :key="k"
                class="ap-op-run"
                type="button"
                @click="runToolOp(msg, op)"
              >
                执行「{{ toolLabel(op.name) }}」
              </button>
              <button
                class="ap-op-dismiss"
                type="button"
                @click="dismissPendingOps(msg)"
              >
                全部忽略
              </button>
            </div>
          </div>
        </div>
        <!-- 用户消息的操作行：悬停时在气泡下方露出时间和复制按钮。
             绝对定位挂在气泡下沿，不占高度、不会把下一条消息往下挤 -->
        <div v-if="msg.role === 'user'" class="ap-msg-acts">
          <span v-if="formatTime(msg.ts)" class="ap-msg-time">{{ formatTime(msg.ts) }}</span>
          <button
            v-if="msg.text"
            class="ap-msg-act"
            type="button"
            title="复制这条消息"
            aria-label="复制这条消息"
            @click.stop="copyMsgText(msg)"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <rect
                x="9"
                y="9"
                width="11"
                height="11"
                rx="2"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
              />
              <path
                d="M15 6.5v-1a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V13a2 2 0 0 0 2 2h1"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>
        <!-- 生成产物铺在气泡外：气泡只有 86% 宽，图片挤在里面看不清 -->
        <div v-if="msg.generating" class="ap-gen is-running">
          <span class="ap-gen-dot" aria-hidden="true" />
          <div class="ap-gen-run">
            <span>
              正在跑工作流{{ msg.generating.args && msg.generating.args.workflow ? `「${msg.generating.args.workflow}」` : "" }}…
            </span>
            <span class="ap-gen-note">出图几十秒、视频几分钟，先别关面板</span>
          </div>
          <button
            class="ap-gen-stop"
            type="button"
            :disabled="msg.stopping"
            title="中断这个任务"
            @click="stopGenerating(msg)"
          >
            {{ msg.stopping ? "中断中…" : "中断" }}
          </button>
        </div>
        <div v-for="(res, ri) in msg.results || []" :key="`res-${ri}`" class="ap-gen">
          <div class="ap-gen-head">
            <span class="ap-gen-name">{{ res.label || res.workflow || "生成结果" }}</span>
            <button
              v-if="res.refs && res.refs.length"
              class="ap-gen-act"
              type="button"
              title="把这次生成的产物摆到画布上"
              @click="addResultToCanvas(res)"
            >
              加到画布
            </button>
          </div>
          <div v-if="res.items.length" class="ap-gen-grid" :class="`is-${res.items.length > 1 ? 'multi' : 'single'}`">
            <!-- 产物可以直接拖到画布：落空白处新建节点，落节点上给它追加素材；
                 点一下走节点那套全屏预览（滚轮缩放 / 放大后拖动 / 底部素材条） -->
            <div
              v-for="(item, ii) in res.items"
              :key="ii"
              class="ap-gen-item"
              :class="`is-${item.kind || 'image'}`"
              role="button"
              tabindex="0"
              draggable="true"
              :title="`${item.name}　点击全屏预览，拖到画布新建节点 / 拖到节点上追加素材`"
              @click="openPreview(res, ii)"
              @keydown.enter.prevent="openPreview(res, ii)"
              @dragstart="onItemDragStart($event, res, ii)"
            >
              <img
                v-if="item.kind === 'image'"
                :src="item.thumbUrl || item.url"
                :alt="item.name"
                loading="lazy"
                draggable="false"
              />
              <!-- 视频不自动播：一屏好几条时一起响太吵，给播放控件让用户自己点 -->
              <video
                v-else-if="item.kind === 'video'"
                :src="item.url"
                controls
                playsinline
                preload="metadata"
                draggable="false"
                @click.stop
              />
              <audio
                v-else-if="item.kind === 'audio'"
                :src="item.url"
                controls
                preload="metadata"
                draggable="false"
                @click.stop
              />
              <span v-else class="ap-gen-file">{{ item.name }}</span>
            </div>
          </div>
          <pre v-for="(text, ti) in res.texts" :key="`t${ti}`" class="ap-gen-text">{{ text }}</pre>
        </div>
        <!-- 这条回复是哪个技能、哪个模型答的：切换后历史里仍标着当时那个。
             时间跟在后面，悬停整条消息时才露出来 -->
        <div
          v-if="msg.role === 'assistant' && (msg.model || msg.skill || msg.ts)"
          class="ap-msg-model"
        >
          <span v-if="msg.model || msg.skill" class="ap-msg-model-name">{{
            [skillNameOf(msg.skill), msg.model].filter(Boolean).join(" · ")
          }}</span>
          <span v-if="formatTime(msg.ts)" class="ap-msg-time">{{ formatTime(msg.ts) }}</span>
        </div>
      </div>
      </div>

      <!-- 右侧轮次圆点：每一轮用户提问一颗，点一下跳到那条，悬停看原话 -->
      <div v-if="turns.length > 1" ref="railEl" class="ap-dots">
        <!-- 一条 10 颗高的窗口，整条圆点在里面上下滚（不是逐颗跳）：
             两端淡出表示上面 / 下面还有轮次，滚到头时对应那一端不淡 -->
        <div
          ref="clipEl"
          class="ap-dot-clip"
          :class="{ 'no-fade-top': !fadeTop, 'no-fade-bottom': !fadeBottom }"
        >
          <div ref="stackEl" class="ap-dot-stack" :style="{ '--stack-y': `-${stackOffset}px` }">
            <button
              v-for="(t, k) in turns"
              :key="t.msgIndex"
              class="ap-dot"
              :class="{ 'is-active': activeTurn === k }"
              type="button"
              :aria-label="`跳到第 ${k + 1} 轮`"
              @click="jumpToTurn(t)"
              @mouseenter="showTurnTip(t, $event)"
              @mouseleave="hoverTurn = null"
              @focus="showTurnTip(t, $event)"
              @blur="hoverTurn = null"
            >
              <span class="ap-dot-i" />
            </button>
          </div>
        </div>
        <Transition name="ap-dot-tip">
          <div v-if="hoverTurn" class="ap-dot-tip" :style="tipStyle">{{ hoverTurn.text }}</div>
        </Transition>
      </div>

      <!-- 滚上去了：在输入框正上方居中给一个「回到底部」 -->
      <Transition name="ap-jump">
        <button
          v-if="!atBottom"
          class="ap-jump"
          type="button"
          title="回到底部"
          aria-label="回到底部"
          @click="jumpToBottom"
        >
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
            <path
              d="M12 4v13M6.5 12.5 12 18l5.5-5.5"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </Transition>
    </div>

    <!-- 输入区：左下角「+」加文件，右下角是上下文用量 / 模型 / 发送；支持拖拽与粘贴 -->
    <footer class="ap-input" :class="{ 'is-drop': dropActive }">
      <div v-if="pendingFiles.length" class="ap-pending">
        <div
          v-for="(att, i) in pendingFiles"
          :key="att.id"
          class="ap-pending-item"
          :class="`is-${att.kind}`"
          :title="att.kind === 'text' ? '' : att.name"
        >
          <!-- 粘贴的长文本：没有文件实体，只留一张卡片，正文随消息一起发出去 -->
          <template v-if="att.kind === 'text'">
            <span class="ap-file-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="19" height="19">
                <path
                  d="M7.5 2.5h6.2L19 7.8V19a2 2 0 0 1-2 2H7.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2z"
                  fill="currentColor"
                  opacity=".85"
                />
                <path d="M13.7 2.5 19 7.8h-5.3z" fill="currentColor" opacity=".45" />
                <path
                  d="M9.5 10.6h5M12 10.6v5.4"
                  stroke="var(--c-surface-3)"
                  stroke-width="1.8"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <span class="ap-file-body">
              <span class="ap-file-name">{{ att.name }}</span>
              <span class="ap-file-meta">{{ textMeta(att) }}</span>
            </span>
            <button
              class="ap-file-del"
              type="button"
              title="移除"
              @click="pendingFiles.splice(i, 1)"
            >
              <svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true">
                <path
                  d="M6 6l12 12M18 6L6 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.4"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </template>
          <template v-else>
            <img v-if="att.kind === 'image'" :src="att.url" alt="" />
            <video
              v-else-if="att.kind === 'video'"
              :src="att.url"
              muted
              playsinline
              preload="metadata"
            />
            <span v-else class="ap-pending-kind">音频</span>
            <span v-if="att.kind !== 'image'" class="ap-pending-name">{{ att.name }}</span>
            <span v-if="att.pending" class="ap-pending-loading" aria-hidden="true" />
            <button
              class="ap-pending-del"
              type="button"
              title="移除"
              @click="pendingFiles.splice(i, 1)"
            >
              <svg viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
              </svg>
            </button>
          </template>
        </div>
      </div>
      <!-- 当前技能：切换技能是对话内的设置变更，不新开会话、不清历史，
           所以常驻在输入框上方，随时看得见、点 × 就能退回画布助手 -->
      <div class="ap-skill-bar">
        <span class="ap-skill-chip" :title="currentSkillItem ? currentSkillItem.description : ''">
          <svg class="ap-skill-ico" viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
            <path
              d="M12 3l2.4 5.2 5.6.7-4.1 3.9 1 5.6-4.9-2.7-4.9 2.7 1-5.6L4 8.9l5.6-.7z"
              fill="currentColor"
            />
          </svg>
          <span class="ap-skill-name">{{ currentSkillItem ? currentSkillItem.name : "画布助手" }}</span>
          <span v-if="currentSkillItem && !currentSkillItem.builtin" class="ap-skill-mode">
            {{ modeLabel(currentSkillItem.mode) }}
          </span>
          <button
            v-if="currentSkill !== 'canvas'"
            class="ap-skill-x"
            type="button"
            title="切回画布助手"
            aria-label="切回画布助手"
            @click="switchSkill('canvas')"
          >
            <svg viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
          </button>
        </span>
        <button class="ap-skill-pick" type="button" @click="toggleSkillMenu">
          切换技能
        </button>
      </div>
      <div class="ap-field">
        <!-- 输入框里敲 / 弹出来的技能面板：↑↓ 选、回车确认 -->
        <Transition name="ap-pop">
          <div v-if="skillMenuOpen" class="ap-skill-menu" @click.stop>
            <div class="ap-skill-menu-head">
              <span>选择技能 · 已安装 {{ installedCount }} 个</span>
              <em>↑↓ 选择 · 回车确认</em>
            </div>
            <!-- 列表自己滚，头部不跟着走 -->
            <div class="ap-skill-list">
              <div
                v-for="(s, i) in skills"
                :key="s.id"
                class="ap-skill-item"
                :class="{ 'is-active': i === skillIndex, 'is-current': s.id === currentSkill }"
                role="button"
                tabindex="0"
                @click="switchSkill(s.id)"
                @keydown.enter.prevent="switchSkill(s.id)"
                @mouseenter="skillIndex = i"
              >
                <span class="ap-skill-item-top">
                  <b>{{ s.name }}</b>
                  <!-- 模式标签：叠加 / 替换 / 纯聊天，一眼能看出这个技能怎么接管对话。
                       内置两个自带「内置」，模式是固定的，不再重复标注 -->
                  <i v-if="!s.builtin" class="ap-skill-mode">{{ modeLabel(s.mode) }}</i>
                  <i v-if="s.builtin">内置</i>
                  <i v-if="s.id === currentSkill" class="is-on">使用中</i>
                  <!-- 内置技能没有文件可改，不显示铅笔 -->
                  <button
                    v-if="!s.builtin"
                    class="ap-skill-edit"
                    type="button"
                    title="查看 / 编辑这个技能"
                    aria-label="编辑技能"
                    @click.stop="openSkillDetail(s.id)"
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
                  </button>
                </span>
                <span class="ap-skill-item-desc">{{ s.description || "（没有说明）" }}</span>
              </div>
              <div v-if="!skills.length" class="ap-skill-menu-empty">还没有技能，点左下角「+」安装</div>
            </div>
          </div>
        </Transition>
        <textarea
          v-model="draft"
          class="ap-textarea"
          rows="3"
          name="ic-agent-draft"
          autocomplete="off"
          placeholder="输入消息，敲 / 切换技能，可拖入图片 / 视频 / 音频…"
          @keydown="onKeydown"
          @paste="onPaste"
        />
        <div class="ap-field-bar">
          <!-- 左下角：加文件。菜单先只放「添加文件」，后面要加「引用对话中的文件」
               「截图提问」这类入口，往这里继续排就行 -->
          <div class="ap-plus-wrap">
            <button
              class="ap-plus"
              :class="{ 'is-on': plusOpen }"
              type="button"
              title="添加"
              aria-label="添加"
              @click="plusOpen = !plusOpen"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              </svg>
            </button>
            <!-- 菜单挂在按钮自己的容器里：浮在按钮正上方、向右展开 -->
            <Transition name="ap-menu">
              <div v-if="plusOpen" class="ap-plus-menu">
                <button class="ap-plus-item" type="button" @click="pickFiles">
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                    <path
                      d="M20 11.5l-7.6 7.6a4.6 4.6 0 0 1-6.5-6.5l7.7-7.7a3.1 3.1 0 0 1 4.4 4.4l-7.7 7.7a1.6 1.6 0 0 1-2.2-2.2l7-7"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                  <span>添加文件</span>
                  <em>图片 / 视频 / 音频</em>
                </button>
                <button class="ap-plus-item" type="button" @click="pickSkillPack">
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                    <path
                      d="M12 3l2.4 5.2 5.6.7-4.1 3.9 1 5.6-4.9-2.7-4.9 2.7 1-5.6L4 8.9l5.6-.7z"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.6"
                      stroke-linejoin="round"
                    />
                  </svg>
                  <span>安装技能</span>
                  <em>.zip / .md</em>
                </button>
              </div>
            </Transition>
          </div>
          <input
            ref="fileEl"
            type="file"
            accept="image/*,video/*,audio/*"
            multiple
            hidden
            @change="onFiles"
          />
          <!-- 技能包：zip 里放 SKILL.md + references，或者直接传一个 .md -->
          <input
            ref="skillFileEl"
            type="file"
            accept=".zip,.md,application/zip,text/markdown"
            hidden
            @change="onSkillPack"
          />
          <div class="ap-field-right">
            <!-- 上下文用量：点开看分段构成。浮层挂在这个 wrapper 里，所以
                 left:50% 就是用量条的中点，浮层会贴着它正上方展开 -->
            <div class="ap-usage-wrap">
              <button
                class="ap-usage"
                type="button"
                :aria-expanded="usageOpen"
                @click.stop="usageOpen = !usageOpen"
              >
                <span class="ap-usage-bar" aria-hidden="true">
                  <i :style="{ width: `${Math.min(usagePercent, 100)}%` }" />
                </span>
                <span class="ap-usage-text">{{ usageLabel }}</span>
              </button>
              <Transition name="ap-pop">
                <div v-if="usageOpen" class="ap-usage-pop" @click.stop>
                  <div class="ap-usage-pop-title">上下文用量</div>
                  <div class="ap-usage-pop-main">
                    <strong class="ap-usage-pop-pct">{{ usage ? `${usagePercent}%` : "—" }}</strong>
                    <span class="ap-usage-pop-sub">
                      <template v-if="usage">已使用 {{ fmtTokens(usagePrompt) }} / {{ fmtTokens(usageLimit) }}</template>
                      <template v-else>回复结束后更新</template>
                    </span>
                  </div>
                  <div v-if="usage" class="ap-usage-seg" aria-hidden="true">
                    <i class="is-system" :style="{ width: `${usageShare(usageParts.system)}%` }" />
                    <i class="is-tools" :style="{ width: `${usageShare(usageParts.tools)}%` }" />
                    <i class="is-messages" :style="{ width: `${usageShare(usageParts.messages)}%` }" />
                  </div>
                  <div v-if="usage" class="ap-usage-legend">
                    <span><i class="is-system" />系统提示词<b>{{ usageShare(usageParts.system) }}%</b></span>
                    <span><i class="is-tools" />工具定义<b>{{ usageShare(usageParts.tools) }}%</b></span>
                    <span><i class="is-messages" />对话消息<b>{{ usageShare(usageParts.messages) }}%</b></span>
                  </div>
                </div>
              </Transition>
            </div>
            <!-- 模型切换：按连接分组列出配置过的模型，改完立刻对后续消息生效 -->
            <div class="ap-msw">
              <button
                class="ap-model"
                :class="{ 'is-on': modelMenuOpen }"
                type="button"
                title="切换模型（右键 / 齿轮打开模型配置）"
                @click.stop="toggleModelMenu()"
                @contextmenu.prevent.stop="openSettings"
              >
                <span class="ap-model-name">{{ currentModel || "未配置模型" }}</span>
                <svg viewBox="0 0 24 24" width="9" height="9" aria-hidden="true">
                  <path
                    d="M6 9l6 6 6-6"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <Transition name="ap-pop">
                <div v-if="modelMenuOpen" class="ap-msw-pop" @click.stop>
                  <input
                    v-model="modelQuery"
                    class="ap-msw-search"
                    type="text"
                    placeholder="搜索模型"
                    spellcheck="false"
                    @keydown.stop
                  />
                  <div class="ap-msw-list">
                    <div v-for="p in filteredProviders" :key="p.id" class="ap-msw-group">
                      <div class="ap-msw-group-name">{{ p.name || p.id }}</div>
                      <button
                        v-for="m in filteredModels(p)"
                        :key="m"
                        class="ap-msw-item"
                        :class="{ 'is-active': p.id === currentProvider && m === currentModel }"
                        type="button"
                        :title="m"
                        @click="pickModel(p.id, m)"
                        @mouseenter="openThinkTip($event, p.id, m)"
                        @mouseleave="closeThinkTipSoon"
                      >
                        <span class="ap-msw-item-name">{{ m }}</span>
                        <!-- 开了思考的模型：右侧小箭头提示「悬停还有东西」 -->
                        <svg
                          v-if="thinkingEnabled(p.id, m)"
                          class="ap-msw-item-more"
                          viewBox="0 0 24 24"
                          width="11"
                          height="11"
                          aria-hidden="true"
                        >
                          <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                      </button>
                    </div>
                    <div v-if="!providers.length" class="ap-msw-none">
                      还没有配置模型，点下面「管理模型配置」加一个连接
                    </div>
                    <div v-else-if="!filteredProviders.length" class="ap-msw-none">没有匹配的模型</div>
                  </div>
                  <button class="ap-msw-more" type="button" @click="openSettings">
                    管理模型配置…
                  </button>
                </div>
              </Transition>
            </div>
            <!-- 思考强度气泡：悬停模型行时在右侧弹出，用 Teleport + fixed 定位，
                 列表滚动不会把它裁掉 -->
            <Teleport to="body">
              <Transition name="ap-fade">
                <div
                  v-if="thinkTip.open"
                  class="ap-think-tip"
                  :style="{ left: thinkTip.x + 'px', top: thinkTip.y + 'px' }"
                  @mouseenter="keepThinkTip"
                  @mouseleave="closeThinkTipSoon"
                  @click.stop
                >
                  <div class="ap-think-tip-head">
                    <span class="ap-think-tip-title">思考强度</span>
                    <span class="ap-think-tip-model">{{ thinkTip.model }}</span>
                  </div>
                  <div class="ap-think-tip-row">
                    <button
                      v-for="level in thinkTipLevels"
                      :key="level"
                      class="ap-think-tip-level"
                      :class="{ 'is-active': level === thinkTipLevel }"
                      type="button"
                      @click="pickThinkingFor(level)"
                    >
                      {{ level === "default" ? "默认" : level }}
                    </button>
                  </div>
                  <div class="ap-think-tip-note">只影响这条对话后续的消息，历史不变</div>
                </div>
              </Transition>
            </Teleport>
            <button
              v-if="streaming"
              class="ap-send"
              type="button"
              title="停止生成"
              @click="stopStream"
            >
              <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" />
              </svg>
            </button>
            <button
              v-else
              class="ap-send"
              type="button"
              title="发送"
              :disabled="!draft.trim() && !pendingFiles.length"
              @click="send"
            >
              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                <path
                  d="M12 19V5M6 11l6-6 6 6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.9"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </footer>
  </section>

  <!-- 产物全屏预览：直接复用节点上的预览面板，缩放 / 拖动 / 素材条都是同一套手感。
       挂到 body，避免被面板的宽高和层叠上下文裁掉 -->
  <Teleport to="body">
    <div v-if="preview" class="ap-preview" @pointerdown.self="closePreview">
      <PreviewPane
        :key="preview.index"
        :item="preview.media[preview.index]"
        :media="preview.media.length > 1 ? preview.media : []"
        :index="preview.index"
        @select="preview.index = $event"
      />
      <button class="ap-preview-exit" type="button" title="关闭 (Esc)" @click="closePreview">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M6 6l12 12M18 6L6 18"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import {
  sessions,
  currentId,
  messages,
  streaming,
  draft,
  pendingFiles,
  usage,
  rememberUsage,
  abortStream,
  setStreamController,
  clearMessages,
  loadSessions,
  switchSession,
  createSession,
  removeSession,
  renameSession,
  flushMessages,
  viewUrlOf,
  thumbUrlOf,
  providers,
  currentProvider,
  currentModel,
  loadAgentConfig,
  providerById,
  setModel,
  currentThinking,
  thinkingEnabled,
  setThinking,
  skills,
  currentSkill,
  skillById,
  skillNameOf,
  loadSkills,
  setSkill,
  fetchSkillDetail,
  fetchSkillFile,
  saveSkill,
  removeSkill,
} from "../composables/useAgent.js";
import { toast } from "../composables/useToast.js";
import { openDialog } from "../stores/dialogs.js";
// 拖产物进画布复用资产库那套私有类型：画布那边已经有「落空白处建节点 /
// 落节点上追加素材」的分支，这里只管把引用塞进去，不重复实现投放逻辑
import { FILE_ASSET_DRAG_TYPE, propertyToInput } from "../composables/useLibrary.js";
// 点开产物用节点上的预览面板，缩放、拖动、素材条都是用户已经熟悉的那套
import PreviewPane from "./Node/editors/PreviewPane.vue";
// 新建对话弹窗跟模型配置、画布管理用同一个浮窗，遮罩 / Esc 的行为一致
import FloatingWindow from "./FloatingWindow/index.vue";

const graph = inject("canvasGraph");

const emit = defineEmits(["close"]);

// draft / pendingFiles 来自 useAgent（模块级）：收起面板再打开，没发出去的草稿和
// 待发送附件还在；换会话 / 新建会话时由 clearComposer() 清空
const bodyEl = ref(null);

// ---------------------------------------------------------------- 会话
const currentSessionName = computed(
  () => sessions.value.find((s) => s.id === currentId.value)?.name || "新对话"
);

async function pickSession(id) {
  await switchSession(id);
}

// ---------------------------------------------------------------- 新建对话弹窗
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

function startNewSession() {
  openNewDialog();
}

// ---------------------------------------------------------------- 对话列表气泡
// 左上角是当前对话，点一下弹出对话列表
const convOpen = ref(false);
// 等二次确认的那条对话（点 × 先挂到这里，气泡里出确认条，不再弹系统 alert）
const pendingDel = ref("");
const pendingName = computed(() => sessions.value.find((s) => s.id === pendingDel.value)?.name || "");

function toggleConv() {
  convOpen.value = !convOpen.value;
}

function closeConv() {
  convOpen.value = false;
  pendingDel.value = "";
}

function pickConv(id) {
  // 切走就收起：列表的任务完成了
  convOpen.value = false;
  pendingDel.value = "";
  pickSession(id);
}

/** 点某条对话的 ×：先挂起，等气泡上那条确认 */
function removeConv(id) {
  pendingDel.value = id;
}

function confirmRemoveConv() {
  const id = pendingDel.value;
  pendingDel.value = "";
  convOpen.value = false;
  if (id) removeSession(id);
}

// ---------------------------------------------------------------- 清空消息
// 清空不可撤销，点一下先在按钮下面弹气泡确认，不直接执行
const clearOpen = ref(false);

function confirmClear() {
  clearOpen.value = false;
  clearMessages();
  toast("已清空消息");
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

// 点面板其他地方时收起对话列表 / 加号菜单 / 用量浮层 / 模型菜单
function onDocPointerDown(event) {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".ap-plus-wrap") && !event.target.closest(".ap-plus-menu")) plusOpen.value = false;
  if (!event.target.closest(".ap-skill-menu") && !event.target.closest(".ap-skill-pick")) {
    skillMenuOpen.value = false;
  }
  if (!event.target.closest(".ap-usage") && !event.target.closest(".ap-usage-pop")) usageOpen.value = false;
  // 清空确认气泡：点到别处就收起（等于放弃这次清空）
  if (!event.target.closest(".ap-clear-wrap")) clearOpen.value = false;
  // 思考强度气泡是 Teleport 到 body 的，不在 .ap-msw 里，得单独放行
  if (!event.target.closest(".ap-msw") && !event.target.closest(".ap-think-tip")) closeModelMenu();
  if (!event.target.closest(".ap-conv-wrap")) {
    convOpen.value = false;
    pendingDel.value = "";
  } else if (!event.target.closest(".ap-conv-confirm")) {
    // 气泡里点到别处 = 放弃这次删除
    pendingDel.value = "";
  }
}

// ---------------------------------------------------------------- 附件（图片 / 视频 / 音频）
// 图片读成 data URL 随消息发送，配置了视觉模型时上游能直接看图；
// 视频 / 音频先传到 ComfyUI 的 input 目录，消息里只留 {filename, subfolder, type} 引用
// ——几十 MB 的 base64 塞进对话既撑爆请求体，模型也吃不下。
// pendingFiles 在 useAgent 里（模块级），关面板不丢
const dragging = ref(false);
const fileEl = ref(null);
const plusOpen = ref(false);
const MAX_FILES = 6;
const MAX_IMAGE = 8 * 1024 * 1024; // 单张图 8MB
const MAX_MEDIA = 64 * 1024 * 1024; // 单个视频 / 音频 64MB
// 粘贴多长的文本才折成卡片：18 行以上、或 2000 字以上。
// 阈值太低会把「两句话分行写」也收走，太高又拦不住整段日志
const TEXT_CARD_LINES = 18;
const TEXT_CARD_CHARS = 2000;
// 节点媒体条拖出来的私有类型；和 App.vue、Node/index.vue 保持同一个字符串
const NODE_MEDIA_DRAG_TYPE = "application/x-infinite-canvas-asset";

// 修饰键拖素材（画布手势）落在面板上时也会点亮输入区：
// 那条路径不走 HTML5 拖放，拿不到 dragover，只能看 useGraph 的状态
const dropActive = computed(() => dragging.value || !!graph?.mediaDragOverAgent?.value);

let attSeq = 0;
function nextAttId() {
  attSeq += 1;
  return `att-${Date.now()}-${attSeq}`;
}

function kindOf(file) {
  const type = file.type || "";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "";
}

function pickFiles() {
  plusOpen.value = false;
  fileEl.value?.click();
}

function onFiles(event) {
  addFiles(event.target.files);
  event.target.value = "";
}

function onPaste(event) {
  const data = event.clipboardData;
  if (!data) return;
  const files = data.files;
  if (files && files.length) {
    event.preventDefault();
    addFiles(files);
    return;
  }
  // 纯文本：短的照常插进输入框，长文本（代码、日志、文章）收成一张卡片。
  // 否则输入框被撑成一面墙，想补一句话还得先滚到底
  const text = data.getData("text/plain") || "";
  if (!text) return;
  if (text.split("\n").length >= TEXT_CARD_LINES || text.length >= TEXT_CARD_CHARS) {
    if (addPastedText(text)) event.preventDefault();
  }
}

// 面板整体都能接拖放：除了系统文件，还能接资产库的文件和画布节点上的素材
function hasAcceptedDrag(event) {
  const types = Array.from(event.dataTransfer?.types || []);
  return (
    types.includes("Files") ||
    types.includes(FILE_ASSET_DRAG_TYPE) ||
    types.includes(NODE_MEDIA_DRAG_TYPE)
  );
}

function onPanelDragOver(event) {
  if (!hasAcceptedDrag(event)) return;
  dragging.value = true;
}

function onPanelDragLeave(event) {
  // 在面板内部子元素之间移动不算离开
  if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
  dragging.value = false;
}

// 拖到面板外松手 / 按 Esc 取消时，dragleave 不一定补发，这里兜一次底
function resetPanelDrag() {
  dragging.value = false;
}

function onDrop(event) {
  dragging.value = false;
  const dt = event.dataTransfer;
  if (!dt) return;
  // 节点媒体条：载荷只有 {nodeId, index}，按画布数据取回那一条素材
  const nodeRaw = dt.getData(NODE_MEDIA_DRAG_TYPE);
  if (nodeRaw) {
    try {
      const { nodeId, index } = JSON.parse(nodeRaw);
      const node = (graph?.nodes?.value || []).find((item) => item.id === nodeId);
      const media = (node?.data?.media || [])[index];
      if (media?.ref?.filename) {
        addRefs([{ ...media.ref, name: media.name, kind: media.kind }]);
      }
    } catch {
      // 数据不合法就忽略这次拖放
    }
    return;
  }
  // 资产库：和拖到画布是同一种载荷，收藏目录先复制进 input
  const libraryRaw = dt.getData(FILE_ASSET_DRAG_TYPE);
  if (libraryRaw) {
    let refs = [];
    try {
      const parsed = JSON.parse(libraryRaw);
      refs = (Array.isArray(parsed) ? parsed : [parsed]).filter((ref) => ref && ref.filename);
    } catch {
      return;
    }
    if (refs.some((ref) => ref.type === "property")) {
      propertyToInput(refs).then((next) => addRefs(next));
      return;
    }
    addRefs(refs);
    return;
  }
  addFiles(dt.files);
}

// 画布上按住修饰键拖节点素材时，useGraph 把这一批素材发过来
function onAgentAttach(event) {
  const items = event.detail?.items || [];
  addRefs(
    items
      .filter((item) => item?.ref?.filename)
      .map((item) => ({ ...item.ref, name: item.name, kind: item.kind }))
  );
}

function kindOfName(name) {
  const ext = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "";
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"].includes(ext)) return "image";
  if (["mp4", "webm", "mov", "mkv", "m4v"].includes(ext)) return "video";
  if (["mp3", "wav", "flac", "m4a", "ogg", "aac"].includes(ext)) return "audio";
  return "";
}

// 画布 / 资产库里的素材已经在 ComfyUI 的目录里了，不再上传：
// 视频音频直接留引用；图片要转 data URL 才能发多模态，转完才算可发送
async function addRefs(refs) {
  for (const ref of refs) {
    if (pendingFiles.value.length >= MAX_FILES) {
      toast.info(`一次最多带 ${MAX_FILES} 个附件`);
      break;
    }
    const kind = ref.kind || kindOfName(ref.filename);
    if (!kind) continue;
    const target = {
      filename: ref.filename,
      subfolder: ref.subfolder || "",
      type: ref.type || "input",
    };
    const name = ref.name || ref.filename;
    if (kind !== "image") {
      pendingFiles.value.push(
        reactive({
          id: nextAttId(),
          kind,
          name,
          url: viewUrlOf(target),
          pending: false,
          ref: target,
          error: "",
        })
      );
      continue;
    }
    // 先拿 /view 当预览，dataUrl 转完再补上；没有 dataUrl 的图片发送时会被跳过
    const att = reactive({
      id: nextAttId(),
      kind,
      name,
      url: viewUrlOf(target),
      dataUrl: "",
      pending: true,
    });
    pendingFiles.value.push(att);
    try {
      const response = await fetch(viewUrlOf(target));
      if (!response.ok) throw new Error("读取失败");
      const blob = await response.blob();
      att.dataUrl = await readDataUrl(new File([blob], ref.filename, { type: blob.type || "image/png" }));
      att.pending = false;
    } catch {
      removePending(att);
      toast.error(`「${name}」读取失败，没加进来`);
    }
  }
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function addFiles(fileList) {
  if (!fileList) return;
  for (const file of Array.from(fileList)) {
    if (pendingFiles.value.length >= MAX_FILES) break;
    const kind = kindOf(file);
    if (!kind) continue;
    if (kind === "image") {
      if (file.size > MAX_IMAGE) continue;
      const att = reactive({ id: nextAttId(), kind, name: file.name, url: "", dataUrl: "" });
      pendingFiles.value.push(att);
      readDataUrl(file)
        .then((dataUrl) => {
          att.dataUrl = dataUrl;
          att.url = dataUrl;
        })
        .catch(() => removePending(att));
      continue;
    }
    // 视频 / 音频：先落进 input 目录，成功之后再算「可发送」
    if (file.size > MAX_MEDIA) continue;
    const att = reactive({ id: nextAttId(), kind, name: file.name, url: "", pending: true, ref: null, error: "" });
    pendingFiles.value.push(att);
    uploadAttachment(file, att);
  }
}

function removePending(att) {
  const i = pendingFiles.value.indexOf(att);
  if (i >= 0) pendingFiles.value.splice(i, 1);
}

// 粘贴的长文本折成一张卡片：正文原样留在 att.text 里，发送时拼进请求正文。
// 返回 false 表示没折（附件已满 / 空文本），此时让浏览器照常粘进输入框
function addPastedText(raw) {
  if (pendingFiles.value.length >= MAX_FILES) return false;
  const body = raw.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  if (!body.trim()) return false;
  let name = "粘贴文本.txt";
  let n = 1;
  while (pendingFiles.value.some((f) => f.name === name)) {
    n += 1;
    name = `粘贴文本 ${n}.txt`;
  }
  pendingFiles.value.push(
    reactive({
      id: nextAttId(),
      kind: "text",
      name,
      text: body,
      lines: body.split("\n").length,
      size: new Blob([body]).size,
    })
  );
  return true;
}

function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// 文本卡片第二行：TXT · 128 行 · 15.6 KB
// 刷新后读回来的卡片只有正文没有 lines / size，这里按正文兜底算一遍
function textMeta(f) {
  const body = typeof f.text === "string" ? f.text : "";
  const lines = Number(f.lines) || (body ? body.split("\n").length : 0);
  const size = Number(f.size) || (body ? new Blob([body]).size : 0);
  return `TXT · ${lines} 行 · ${fmtBytes(size)}`;
}

async function uploadAttachment(file, att) {
  try {
    const dataUrl = await readDataUrl(file);
    const res = await fetch("/infinite_canvas/api/media/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: dataUrl, name: file.name }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.filename) throw new Error(data?.error || `上传失败（${res.status}）`);
    att.ref = {
      filename: data.filename,
      subfolder: data.subfolder || "",
      type: data.type || "input",
    };
    att.url = `/view?${new URLSearchParams(att.ref).toString()}`;
    att.error = "";
  } catch (err) {
    att.error = err.message || "上传失败";
  } finally {
    att.pending = false;
  }
}

// ---------------------------------------------------------------- 模型切换
// 配置本身在独立弹窗里（components/dialogs/AgentSettings.vue），面板只负责「用哪个」
const modelMenuOpen = ref(false);
const modelQuery = ref("");
// 当前连接：用量上限等展示口径跟着它走
const currentProviderCfg = computed(() => providerById(currentProvider.value) || null);

function filteredModels(provider) {
  const query = modelQuery.value.trim().toLowerCase();
  return (provider.models || []).filter((name) => !query || name.toLowerCase().includes(query));
}

// 搜索只过滤模型行：连接名不参与匹配，免得搜 "qwen" 时把整组带出来
const filteredProviders = computed(() => providers.value.filter((p) => filteredModels(p).length));

function toggleModelMenu() {
  if (modelMenuOpen.value) {
    modelMenuOpen.value = false;
    return;
  }
  // 打开前补拉一次：设置弹窗里刚加的模型要能直接看到
  if (!providers.value.length) loadAgentConfig();
  modelQuery.value = "";
  modelMenuOpen.value = true;
}

function closeModelMenu() {
  hideThinkTip();
  modelMenuOpen.value = false;
}

// 切换模型：立刻对后续消息生效，历史保留；选择记在这条会话里
function pickModel(providerId, model) {
  hideThinkTip();
  setModel(providerId, model);
  modelMenuOpen.value = false;
}

// 思考强度气泡：悬停「开了思考」的模型行才出现，位置按该行算
const thinkTip = reactive({ open: false, provider: "", model: "", x: 0, y: 0 });
// 鼠标从模型行移到气泡上有几十像素空隙，直接关会闪，给一个小延迟
let thinkTipTimer = 0;

const thinkTipLevels = computed(() => {
  const provider = providerById(thinkTip.provider);
  return (provider && provider.thinking_values) || [];
});

// 气泡里高亮的档位：只有「气泡指向的模型就是当前模型」时才显示会话当前值，
// 否则说明还没选它，不标任何档，避免误读成这个模型已经是高
const thinkTipLevel = computed(() => {
  const same =
    thinkTip.provider === currentProvider.value && thinkTip.model === currentModel.value;
  return same ? currentThinking.value : "";
});

function openThinkTip(event, providerId, model) {
  if (!thinkingEnabled(providerId, model)) return;
  window.clearTimeout(thinkTipTimer);
  const rect = event.currentTarget.getBoundingClientRect();
  const width = 208;
  const height = 132;
  // 右边放不下就翻到左侧，上下都夹在视口内
  const right = rect.right + 8;
  thinkTip.x = right + width > window.innerWidth - 8 ? Math.max(8, rect.left - width - 8) : right;
  thinkTip.y = Math.min(Math.max(8, rect.top - 6), window.innerHeight - height - 8);
  thinkTip.provider = providerId;
  thinkTip.model = model;
  thinkTip.open = true;
}

function keepThinkTip() {
  window.clearTimeout(thinkTipTimer);
}

function closeThinkTipSoon() {
  window.clearTimeout(thinkTipTimer);
  thinkTipTimer = window.setTimeout(() => {
    thinkTip.open = false;
  }, 140);
}

function hideThinkTip() {
  window.clearTimeout(thinkTipTimer);
  thinkTip.open = false;
}

// 选档位 = 用「这个模型 + 这个强度」：模型不同就先切过去，避免出现
// 「切到 A 模型却用着 B 模型的强度」这种对不上的状态
function pickThinkingFor(level) {
  if (thinkTip.provider !== currentProvider.value || thinkTip.model !== currentModel.value) {
    setModel(thinkTip.provider, thinkTip.model);
  }
  setThinking(level);
}

function openSettings() {
  modelMenuOpen.value = false;
  openDialog("agent-settings");
}

// ---------------------------------------------------------------- 技能
// 技能是对话级设置：切换不新开会话、也不清历史，下一条消息生效。
// 入口两个：输入框里敲 /（↑↓ 选、回车确认），以及输入框上方的技能 chip。
const skillMenuOpen = ref(false);
const skillIndex = ref(0);
const currentSkillItem = computed(() => skillById(currentSkill.value));

const SKILL_MODES = [
  { id: "addon", label: "叠加", hint: "画布能力全保留，只追加技能指令" },
  { id: "replace", label: "替换", hint: "技能指令替换画布行为层，工具可按白名单收窄" },
  { id: "chat", label: "纯聊天", hint: "不发任何工具，只做问答与写作" },
];

function openSkillMenu() {
  const at = skills.value.findIndex((item) => item.id === currentSkill.value);
  skillIndex.value = Math.max(0, at);
  skillMenuOpen.value = true;
}

function toggleSkillMenu() {
  if (skillMenuOpen.value) {
    skillMenuOpen.value = false;
    return;
  }
  openSkillMenu();
}

function switchSkill(id) {
  const item = setSkill(id);
  skillMenuOpen.value = false;
  plusOpen.value = false;
  if (!item) return;
  // 分隔线只是界面提示：落盘和发给模型的请求都会按 role 过滤掉。
  // 空对话里还没什么可分隔的，就只靠上面的 chip 表达
  if (messages.value.length) {
    messages.value.push({ role: "divider", text: `已切换到「${item.name}」` });
    nextTick(scrollToEnd);
  }
}

// ---------------------------------------------------------------- 安装技能
// 上传 → 后端解包解析 → 这里弹确认窗（可改名 / 改模式）→ 确认后才落盘
const skillFileEl = ref(null);
const installOpen = ref(false);
const installBusy = ref(false);
const installStage = ref(null); // { token, skill, files }
const installName = ref("");
const installId = ref("");
const installMode = ref("addon");
const installError = ref("");
const installConflict = ref(false);
const installDone = ref(null);

function pickSkillPack() {
  plusOpen.value = false;
  skillFileEl.value?.click();
}

async function onSkillPack(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (!/\.(zip|md|markdown)$/i.test(file.name)) {
    toast.error("只支持 .zip 或 .md 技能包");
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    toast.error("技能包太大了（上限 5MB）");
    return;
  }
  const form = new FormData();
  form.append("file", file, file.name);
  installStage.value = null;
  installDone.value = null;
  installError.value = "";
  installConflict.value = false;
  installBusy.value = true;
  try {
    const res = await fetch("/infinite_canvas/api/agent/skills/install", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok || !data.token) {
      toast.error(data.error || "技能包解析失败");
      return;
    }
    installStage.value = data;
    installName.value = data.skill.name || "";
    installId.value = data.skill.id || "";
    installMode.value = data.skill.mode || "addon";
    installOpen.value = true;
  } catch {
    toast.error("上传失败，请重试");
  } finally {
    installBusy.value = false;
  }
}

async function commitInstall({ force = false, rename = false } = {}) {
  if (!installStage.value || installBusy.value) return;
  installBusy.value = true;
  installError.value = "";
  // 改名并存：只在原 id 后面加后缀，用户还能再手改一次
  const id = rename ? `${installId.value || installStage.value.skill.id}-2` : installId.value;
  try {
    const res = await fetch("/infinite_canvas/api/agent/skills/commit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: installStage.value.token,
        id,
        name: installName.value,
        mode: installMode.value,
        force,
      }),
    });
    const data = await res.json();
    if (res.status === 409) {
      installConflict.value = true;
      installError.value = `已有同名技能「${data.name || id}」：可以改名并存，或直接覆盖`;
      return;
    }
    if (!res.ok || !data.skill) {
      installError.value = data.error || "安装失败";
      return;
    }
    installConflict.value = false;
    installDone.value = data.skill;
    await loadSkills();
    toast(`已安装「${data.skill.name}」`);
  } catch {
    installError.value = "安装失败，请重试";
  } finally {
    installBusy.value = false;
  }
}

function closeInstall() {
  installOpen.value = false;
  installStage.value = null;
  installDone.value = null;
  installError.value = "";
  installConflict.value = false;
}

function useInstalledSkill() {
  const item = installDone.value;
  closeInstall();
  if (item) switchSkill(item.id);
}

// ---------------------------------------------------------------- 技能详情
// 技能行右侧的铅笔打开：正文 / 文件清单 / 改名 / 改模式 / 删除。
// 内置技能没有文件可改，列表里不给铅笔
const detailOpen = ref(false);
const skillDetail = ref(null); // {id, name, mode, body, files…}
const detailBusy = ref(false);
const detailError = ref("");
const detailName = ref("");
const detailMode = ref("addon");
const detailPendingDel = ref("");
// 正在看哪个文件：null = 看 SKILL.md 正文
const detailFile = ref(null); // {path, content, truncated}
const detailFileBusy = ref(false);

// 面板头部「已安装 N 个」：只数外部技能，内置的画布助手 / 纯聊天不算装进来的
const installedCount = computed(() => skills.value.filter((item) => !item.builtin).length);

function modeLabel(mode) {
  const hit = SKILL_MODES.find((item) => item.id === mode);
  return hit ? hit.label : mode;
}

async function openSkillDetail(id) {
  skillMenuOpen.value = false;
  detailOpen.value = true;
  skillDetail.value = null;
  detailFile.value = null;
  detailError.value = "";
  detailPendingDel.value = "";
  await loadSkillDetail(id);
}

async function openDetailFile(path) {
  if (!skillDetail.value || detailFileBusy.value) return;
  detailFileBusy.value = true;
  detailError.value = "";
  try {
    detailFile.value = await fetchSkillFile(skillDetail.value.id, path);
  } catch (err) {
    detailError.value = err.message;
  } finally {
    detailFileBusy.value = false;
  }
}

async function loadSkillDetail(id) {
  detailError.value = "";
  detailBusy.value = true;
  try {
    const data = await fetchSkillDetail(id);
    skillDetail.value = data;
    detailName.value = data.name || "";
    detailMode.value = data.mode || "addon";
    // 重新读详情（比如刚保存完）时回到正文，别停在某个旧文件上
    detailFile.value = null;
  } catch (err) {
    detailError.value = err.message;
  } finally {
    detailBusy.value = false;
  }
}

function closeSkillDetail() {
  detailOpen.value = false;
  skillDetail.value = null;
  detailFile.value = null;
  detailError.value = "";
  detailPendingDel.value = "";
}

async function saveSkillDetail() {
  if (!skillDetail.value || detailBusy.value) return;
  detailBusy.value = true;
  detailError.value = "";
  try {
    await saveSkill(skillDetail.value.id, {
      name: detailName.value,
      mode: detailMode.value,
    });
    toast("已保存");
    // 重新拉一次：名字 / 模式以磁盘上的 frontmatter 为准，避免界面和文件不一致
    await loadSkillDetail(skillDetail.value.id);
  } catch (err) {
    detailError.value = err.message;
  } finally {
    detailBusy.value = false;
  }
}

async function deleteSkillFromDetail() {
  const id = detailPendingDel.value;
  if (!id || detailBusy.value) return;
  const name = skillDetail.value ? skillDetail.value.name : id;
  detailBusy.value = true;
  detailError.value = "";
  try {
    await removeSkill(id);
    toast(`已删除「${name}」`);
    closeSkillDetail();
  } catch (err) {
    detailError.value = err.message;
  } finally {
    detailBusy.value = false;
  }
}

// ---------------------------------------------------------------- 上下文用量
// 后端每轮请求前推一次 { prompt, limit, parts }；还没跑过任何一轮时按配置里的
// 上限先显示 0，不至于空着
const usageOpen = ref(false);
const usagePrompt = computed(() => usage.value?.prompt || 0);
const usageLimit = computed(
  () => usage.value?.limit || (Number(currentProviderCfg.value?.context_tokens) || 128) * 1024
);
const usageParts = computed(() => usage.value?.parts || { system: 0, tools: 0, messages: 0 });
const usagePercent = computed(() => {
  const limit = usageLimit.value || 1;
  return Math.round((usagePrompt.value / limit) * 1000) / 10;
});

// 图例和分段条都按「占上下文上限」算：三段加起来正好等于顶部那个百分比，
// 条上剩下的灰色轨道就是还没用到的额度。
// （以前是按「占已用量」算的，三段必然铺满整条，看不出还剩多少）
function usageShare(value) {
  const limit = usageLimit.value || 1;
  return Math.round(((Number(value) || 0) / limit) * 1000) / 10;
}

function fmtTokens(n) {
  const value = Number(n) || 0;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return String(value);
}

// 还没跑过任何一轮时显示「—」而不是 0：0 会让人以为这轮没算
const usageLabel = computed(() =>
  usage.value
    ? `${fmtTokens(usagePrompt.value)} / ${fmtTokens(usageLimit.value)}`
    : `— / ${fmtTokens(usageLimit.value)}`
);


// ---------------------------------------------------------------- 对话（SSE 流式）
// 消息与请求句柄都在 useAgent 的模块级状态里：关面板不丢对话、不断流
let controller = null;

function onKeydown(event) {
  // 技能面板开着时键盘归它用：↑↓ 选、回车确认、Esc 关掉
  if (skillMenuOpen.value) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const total = skills.value.length;
      if (total) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        skillIndex.value = (skillIndex.value + step + total) % total;
      }
      return;
    }
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      const item = skills.value[skillIndex.value];
      if (item) switchSkill(item.id);
      return;
    }
  }
  // 输入框还空着时敲 / 弹技能面板；选完不会在框里留下 "/xxx"
  if (event.key === "/" && !draft.value.trim()) {
    event.preventDefault();
    openSkillMenu();
    return;
  }
  if (event.key !== "Enter") return;
  if (event.isComposing || event.shiftKey || streaming.value) return;
  event.preventDefault();
  send();
}

// 视频 / 音频模型吃不下，但得让它知道有这些东西：拼一行说明进请求正文。
// 粘贴的长文本反过来——模型必须看到全文，只报个文件名等于没给。
// 只影响发给模型的 content，气泡里显示的仍然是用户原话
function withFileNote(msg) {
  const files = msg.files || [];
  if (!files.length) return msg.text;
  const notes = [];
  const texts = [];
  for (const f of files) {
    if (f.kind === "text") {
      texts.push(`--- ${f.name} ---\n${f.text || ""}`);
    } else {
      notes.push(`${f.name}（${f.kind === "video" ? "视频" : "音频"}，已上传到 input 目录）`);
    }
  }
  const parts = [];
  if (msg.text) parts.push(msg.text);
  if (texts.length) parts.push(texts.join("\n\n"));
  if (notes.length) parts.push(`[附件：${notes.join("、")}]`);
  return parts.join("\n\n");
}

async function send() {
  const text = draft.value.trim();
  // 只发「已经就绪」的附件：图片要有 data URL，视频 / 音频要已经传进 input 目录，
  // 粘贴的文本卡片本身就是正文，不需要上传
  const attachments = pendingFiles.value.filter((f) =>
    f.kind === "image"
      ? !!f.dataUrl
      : f.kind === "text"
        ? !!f.text
        : !!f.ref && !f.error
  );
  if ((!text && !attachments.length) || streaming.value) return;
  // 发问前先强制上报一次画布：不等 2 秒防抖，避免后端拿着旧快照回答
  // 「画布是空的」这类和眼前不一致的话
  try {
    await graph.reportCanvasSnapshot?.();
  } catch {
    /* 上报失败不影响提问 */
  }
  const userMsg = { role: "user", text, ts: Date.now() };
  const images = attachments.filter((f) => f.kind === "image").map((f) => f.dataUrl);
  const files = attachments
    .filter((f) => f.kind !== "image")
    .map((f) =>
      f.kind === "text"
        ? { name: f.name, kind: "text", size: f.size, lines: f.lines, text: f.text }
        : { name: f.name, kind: f.kind, ref: f.ref }
    );
  if (images.length) userMsg.images = images;
  if (files.length) userMsg.files = files;
  messages.value.push(userMsg);
  draft.value = "";
  pendingFiles.value = [];
  // 占位的助手消息：流式过程中逐段追加 text
  const reply = reactive({
    role: "assistant",
    text: "",
    reasoning: "",
    error: false,
    streaming: true,
    // 回复开始的时间：悬停时显示在「技能 · 模型」脚注后面
    ts: Date.now(),
    // 这次回答用的模型：气泡下方标出来，切换模型后历史里仍能分清是谁答的
    model: currentModel.value,
    // 用的哪个技能：脚注是「技能名 · 模型」
    skill: currentSkill.value,
    toolTrace: [],
    // 待确认的写类工具：[{commandId, name, args, state, result}]
    pendingOps: [],
    // 正在跑的工作流（generate 工具）：{name, args}
    generating: null,
    // 点了「中断」正在等后端响应：按钮变「中断中…」，防重复点
    stopping: false,
    // 生成产物：[{workflow, items: [{url, thumbUrl, name, kind}], texts: [], refs: []}]
    results: [],
  });
  messages.value.push(reply);
  nextTick(scrollToEnd);

  controller = new AbortController();
  setStreamController(controller);
  streaming.value = true;
  try {
    const res = await fetch("/infinite_canvas/api/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // 画布 id：后端按画布取快照、按画布隔离挂起的工具
        canvas: graph.canvasIdOf?.() || "",
        // 对话框下方选的连接 / 模型：会话绑定，切换后立刻对后续消息生效
        provider: currentProvider.value,
        model: currentModel.value,
        // 思考强度：连接里自定义的可选值之一（default = 不发参数）
        thinking: currentThinking.value,
        // 当前技能：后端按它的 mode 决定 system 尾段和工具集
        skill: currentSkill.value,
        messages: messages.value
          // 切换技能的分隔线只是界面提示，不发给模型
          .filter((m) => m.role !== "divider")
          .filter((m) => !m.error && (m.text || (m.images && m.images.length) || (m.files && m.files.length)))
          .map((m) => ({ role: m.role, content: withFileNote(m), images: m.images })),
      }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      let errText = `请求失败（${res.status}）`;
      try {
        const data = await res.json();
        if (data.error) errText = data.error;
      } catch {
        /* 非 JSON 错误体 */
      }
      throw new Error(errText);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of frame.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          let obj;
          try {
            obj = JSON.parse(payload);
          } catch {
            continue;
          }
          if (obj.error) throw new Error(obj.error);
          // 上下文用量：只用上游实测值（后端每轮结束后推一次），估算不显示。
          // 流式期间界面保持上一轮的数，不会先跳一个估的数字再改
          if (obj.usage && obj.usage.real) {
            usage.value = obj.usage;
            rememberUsage(obj.usage);
          }
          if (obj.reasoning) {
            reply.reasoning += obj.reasoning;
            nextTick(scrollToEnd);
          }
          if (obj.delta) {
            reply.text += obj.delta;
            nextTick(scrollToEnd);
          }
          // 读类工具执行完毕：记一笔轨迹
          if (obj.tool_done) {
            reply.toolTrace = reply.toolTrace || [];
            reply.toolTrace.push({
              name: obj.tool_done.name,
              kind: "read",
              ok: obj.tool_done.ok,
              error: obj.tool_done.error || "",
              // 返回内容整理成人能读的几行，点开轨迹时展开
              text: traceText(obj.tool_done.name, obj.tool_done.detail),
              open: false,
            });
            nextTick(scrollToEnd);
          }
          // 写类工具：挂出确认卡，等用户执行后回传结果
          if (obj.tool_call) {
            handleToolCall(reply, obj.tool_call);
          }
          // 生成类工具开跑：先挂个「正在跑工作流」的占位。
          // 生成要几十秒到几分钟，没有占位用户会以为对话卡死了；
          // 取素材（show_asset）是秒回，挂上去只会闪一下，不挂
          if (obj.tool_start) {
            if (obj.tool_start.name === "generate") {
              reply.generating = {
                name: obj.tool_start.name,
                args: obj.tool_start.args || {},
              };
              nextTick(scrollToEnd);
            }
          }
          // 生成 / 取素材的结果：图片、视频、文本直接铺在对话里
          if (obj.result) {
            reply.generating = null;
            reply.results = reply.results || [];
            reply.results.push(makeResult(obj.result));
            nextTick(scrollToEnd);
          }
          // 生成失败（工作流报错、超时、没有产物）/ 找不到素材 / 用户中断
          if (obj.tool_fail) {
            reply.generating = null;
            reply.stopping = false;
            if (obj.tool_fail.cancelled) {
              // 主动中断不是错误：不标红，只留一句说明
              reply.text = reply.text || "（已中断生成）";
            } else {
              reply.error = true;
              const prefix = obj.tool_fail.name === "generate" ? "生成失败：" : "";
              reply.text = reply.text || `${prefix}${obj.tool_fail.error}`;
            }
            nextTick(scrollToEnd);
          }
        }
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      reply.text = reply.text || "（已停止）";
    } else {
      reply.error = true;
      reply.text = reply.text || err.message;
    }
  } finally {
    reply.streaming = false;
    streaming.value = false;
    controller = null;
    setStreamController(null);
    // 流式结束后解析操作指令块
    parseOps(reply);
    // 回复落盘（含图片消息），会话列表同步更新
    flushMessages();
  }
}

// ---------------------------------------------------------------- 画布操作指令
// agent 回复末尾可能带 ```canvas_ops 代码块，解析成操作列表显示确认卡
const OPS_RE = /```canvas_ops\s*([\s\S]*?)```/;

// ---------------------------------------------------------------- 工具调用（真 agent）
// 后端通过 SSE 推 tool_call（写类，需确认）/ tool_done（读类，已执行）事件。
// 写类工具挂到消息的 pendingOps 上显示确认卡，用户执行后把结果回传后端继续循环。
const TOOL_LABELS = {
  add_node: "新建节点",
  set_prompt: "设置提示词",
  set_param: "设置参数",
  run_node: "运行节点",
  connect_nodes: "连接节点",
  delete_node: "删除节点",
  attach_media: "挂载素材",
  list_nodes: "查看画布节点",
  get_node: "读取节点详情",
  list_workflows: "查看工作流列表",
  get_workflow_fields: "查看工作流字段",
  list_assets: "查看素材库",
  list_prompts: "查看提示词库",
  generate: "生成内容",
  show_asset: "展示素材",
};

function toolLabel(name) {
  return TOOL_LABELS[name] || name;
}

// 工具失败的原因：取第一条带 error 的失败记录，界面上留一行说明
function traceError(msg) {
  const failed = (msg.toolTrace || []).find((t) => t.ok === false && t.error);
  return failed ? failed.error : "";
}

// 轨迹标签点开 / 收起：没有返回内容（失败、老消息）时不动
function toggleTrace(trace) {
  if (!trace.text) return;
  trace.open = !trace.open;
  nextTick(scrollToEnd);
}

// 读类工具返回的内容 -> 展开时显示的几行文字。
// 后端传的是瘦身后的 JSON 串，解析失败（被截断）就原样显示，至少不丢信息。
// 按工具分别整理：用户点「查看工作流字段」想看的是字段名，不是 JSON 括号。
function traceText(name, detail) {
  if (!detail) return "";
  let data;
  try {
    data = JSON.parse(detail);
  } catch {
    return detail;
  }
  if (!data || typeof data !== "object") return String(data);

  if (name === "list_workflows") {
    const list = data.workflows || [];
    return list.length ? list.map((w, i) => `${i + 1}. ${w}`).join("\n") : "（还没有工作流）";
  }
  if (name === "list_assets") {
    const files = data.files || [];
    if (!files.length) return "（没找到文件）";
    return files
      .map((f) => `${f.filename}${f.subfolder ? `（${f.subfolder}）` : ""} · ${f.type}`)
      .join("\n");
  }
  if (name === "get_workflow_fields") {
    const fields = data.fields || [];
    if (!fields.length) return `（${data.workflow || "该工作流"} 没有暴露字段）`;
    return fields.map((f) => `${f.label || f.key}｜${f.key}｜${f.type}`).join("\n");
  }
  if (name === "list_prompts") {
    // 列表：名字（类型）+ 前 200 字预览；按名字取单条时回来的是完整原文
    const list = data.prompts || [];
    if (list.length) {
      return list
        .map((p) => `${p.name}（${p.type}）${p.preview ? `\n  ${p.preview}` : ""}`)
        .join("\n");
    }
    if (data.text) return `${data.name || "提示词"}（${data.type || ""}）\n${data.text}`;
    return "（提示词库还是空的）";
  }
  if (name === "list_nodes") {
    const nodes = data.nodes || [];
    if (!nodes.length) return "（画布上还没有节点）";
    return nodes
      .map((n) => `${n.title} · ${n.type}${n.workflow ? ` · ${n.workflow}` : ""}`)
      .join("\n");
  }
  if (name === "get_node") {
    const lines = [`${data.title || data.id || "节点"}${data.type ? ` · ${data.type}` : ""}`];
    if (data.workflow) lines.push(`工作流：${data.workflow}`);
    for (const [nodeId, fields] of Object.entries(data.params || {}).slice(0, 6)) {
      if (fields && typeof fields === "object") {
        for (const [key, value] of Object.entries(fields).slice(0, 12)) {
          lines.push(`${key} = ${typeof value === "object" ? JSON.stringify(value) : value}`);
        }
      } else {
        lines.push(`${nodeId} = ${fields}`);
      }
    }
    return lines.join("\n");
  }
  return JSON.stringify(data, null, 2);
}

function handleToolCall(reply, tc) {
  reply.pendingOps = reply.pendingOps || [];
  // auto 是后端标出来的低风险操作（建节点 / 连线 / 填提示词参数 / 挂素材）：
  // 等价于一次手动点击，而且都进了撤销栈，直接执行不再等用户点确认
  const op = {
    commandId: tc.command_id,
    name: tc.name,
    args: tc.args || {},
    state: "pending", // pending | running | done | dismissed
    result: null,
    auto: !!tc.auto,
  };
  // 自动执行的操作不等用户点确认：先跑完，再把结果卡片放进去。
  // 不能先 push 再执行，否则会闪一下「执行」按钮又立刻消失
  if (op.auto) {
    runToolOp(reply, op).then(() => {
      reply.pendingOps.push(op);
      nextTick(scrollToEnd);
    });
    return;
  }
  reply.pendingOps.push(op);
  nextTick(scrollToEnd);
}

// 工具参数的一句话描述（确认卡用）
function toolArgsDesc(name, args) {
  switch (name) {
    case "add_node": return `「${args.title || "未命名"}」${args.prompt ? "，提示词已备" : ""}`;
    case "set_prompt": return `「${args.nodeTitle}」提示词`;
    case "set_param": return `「${args.nodeTitle}」${args.field} = ${args.value}`;
    case "run_node": return `运行「${args.nodeTitle}」`;
    case "connect_nodes": return `「${args.from}」→「${args.to}」`;
    case "delete_node": return `删除「${args.nodeTitle}」`;
    case "attach_media": return `「${args.nodeTitle}」挂载 ${args.filename}`;
    default: return JSON.stringify(args);
  }
}

// ---------------------------------------------------------------- 生成产物
// 地址拼法（viewUrlOf / thumbUrlOf）和落盘还原（resultsFromRefs）在 useAgent.js，
// 这里只负责把后端推来的一次结果整理成消息上的产物记录
//
// 后端推来的结果 -> 消息上的一条产物记录。
// version 用收到结果的时间戳：同名文件重新生成时绕开浏览器缓存里的旧图 / 旧视频
function makeResult(payload) {
  const version = String(Date.now());
  const refs = (payload.images || []).filter((item) => item && item.filename);
  return {
    // label 是产物区的标题：生成用工作流名，取素材用「素材」
    label: payload.title || payload.workflow || "",
    workflow: payload.workflow || "",
    // refs 只留引用，落盘用（url / thumbUrl 是运行时字段，刷新后按 refs 重建）
    refs: refs.map((item) => ({
      name: item.name || item.filename,
      filename: item.filename,
      subfolder: item.subfolder || "",
      type: item.type || "output",
      kind: item.kind || "image",
    })),
    items: refs.map((item) => ({
      name: item.name || item.filename,
      filename: item.filename,
      kind: item.kind || "image",
      url: viewUrlOf(item, version),
      thumbUrl: thumbUrlOf(item, version),
    })),
    texts: (payload.texts || []).filter((text) => typeof text === "string"),
  };
}

// ---------------------------------------------------------------- 全屏预览
// 和节点上「全屏预览」是同一个组件（PreviewPane）：滚轮缩放、放大后拖动、
// 底部素材条切换都在里面，这里只负责开哪一张、点外面 / Esc 关掉
const preview = ref(null); // { media: [...], index: n }

function openPreview(res, index) {
  const item = res?.items?.[index];
  // 文本 / 未知类型没有能看的内容，不弹预览
  if (!item || !["image", "video", "audio"].includes(item.kind)) return;
  preview.value = { media: res.items, index };
}

function closePreview() {
  preview.value = null;
}

// 换会话时把预览关掉：留着看的是上一个对话的图，容易误会
watch(currentId, () => closePreview());

// 拖产物到画布：载荷和资产库拖图完全一致（[{filename, subfolder, type}]），
// 所以落空白处新建节点、落节点上追加素材都由画布那段代码接管
function onItemDragStart(event, res, index) {
  const ref = res?.refs?.[index];
  if (!ref || !ref.filename || !event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", ref.filename);
  event.dataTransfer.setData(
    FILE_ASSET_DRAG_TYPE,
    JSON.stringify([
      { filename: ref.filename, subfolder: ref.subfolder || "", type: ref.type || "output" },
    ])
  );
  // 用格子本身当拖拽影子：默认的"网页链接"样式看不出拖的是哪张图
  const cell = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!cell) return;
  const rect = cell.getBoundingClientRect();
  event.dataTransfer.setDragImage(
    cell,
    Math.min(rect.width / 2, 56),
    Math.min(rect.height / 2, 42)
  );
}

// 把这次生成的产物摆到画布上：新开一个节点，素材直接用现成的 /view 引用
function addResultToCanvas(res) {
  const items = graph.itemsFromRefs?.(res.refs || []);
  if (!items || !items.length) return;
  // 单独进撤销栈：加错了能 Ctrl+Z 退回去
  graph.captureUndo?.();
  // 落在当前视窗中心，并复用画布的占位计算：被占用了就往下挪，不会压在已有节点上
  const slot = graph.slotInView?.() || { x: (graph.viewport?.value?.x || 0) + 240, y: (graph.viewport?.value?.y || 0) + 180 };
  const id = graph.addNode(slot);
  if (!id) return;
  graph.appendItems?.(id, items);
  // 节点标题用工作流名（取素材时是「素材」），方便一眼看出这批文件是哪来的
  const title = res.label || res.workflow;
  if (title) graph.renameNode?.(id, title);
}

async function runToolOp(reply, op) {
  if (op.state === "running" || op.state === "done") return;
  op.state = "running";
  op.result = null;
  // 每个工具操作单独进撤销栈：AI 改错了能 Ctrl+Z 退回去，和手动操作一致
  graph.captureUndo?.();
  let result;
  try {
    result = await executeTool(op.name, op.args);
  } catch (err) {
    result = { error: true, message: err.message };
  }
  op.result = result;
  op.state = "done";
  // 先把最新画布上报后端再回传结果：否则助手下一步 list_nodes / get_node
  // 读到的还是执行前的旧快照，会出现「刚建好却说画布是空的」
  try {
    await graph.reportCanvasSnapshot?.();
  } catch {
    /* 上报失败不影响工具结果 */
  }
  // 把执行结果回传后端，唤醒挂起的工具循环
  try {
    await fetch("/infinite_canvas/api/agent/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas: graph.canvasIdOf?.() || "",
        command_id: op.commandId,
        result,
      }),
    });
  } catch {
    /* 回传失败时后端会超时，不影响前端展示 */
  }
  nextTick(scrollToEnd);
}

// 忽略：除了把卡片标成已忽略，还得告诉后端，否则它会一直挂着等这个结果
// （后端最多等 300 秒才超时，期间这条对话就一直是「卡住」的状态）
function dismissPendingOps(msg) {
  for (const op of msg.pendingOps || []) {
    if (op.state !== "pending") continue;
    op.state = "dismissed";
    fetch("/infinite_canvas/api/agent/tool-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas: graph.canvasIdOf?.() || "",
        command_id: op.commandId,
        result: { dismissed: true, message: "用户忽略了该操作，没有执行" },
      }),
    }).catch(() => {});
  }
}

// 把工具调用映射到 useGraph 的现有方法
async function executeTool(name, args) {
  switch (name) {
    case "add_node": {
      const wf = await graph.ensureWorkflows?.();
      if (!wf) throw new Error("没有可用工作流，请先在「工作流配置」里上传工作流");
      // 用户点名的节点常常已经在画布上，模型却又调了一次 add_node：
      // 直接复用同名节点，避免画布上出现两个同名节点、后续按名字操作时命中错的那个
      const wanted = String(args.title || "").trim();
      const key = wanted ? normTitle(wanted) : "";
      const existing = key
        ? (graph.nodes?.value || []).find(
            (n) => n.type === "workflow" && normTitle(n.data?.title) === key
          )
        : null;
      if (existing) {
        const target = graph.findNode?.(existing.id) || existing;
        if (args.workflow) {
          target.data.workflow = args.workflow;
          target.data.params = {};
        }
        if (args.prompt) await graph.setNodePrompt(target.id, args.prompt);
        return { ok: true, message: `节点「${target.data?.title || wanted}」已存在，直接复用（未新建）` };
      }
      // 落在当前视窗中心，并复用画布的占位计算（撞上已有节点就往下挪）：
      // 以前是固定坐标 + 粗略碰撞，连续建几个就叠在一起
      const id = graph.addNode(graph.slotInView?.() || { x: 0, y: 0 });
      if (!id) throw new Error("新建节点失败");
      // 指定了工作流就换掉默认的：以前这个参数被静默忽略，模型以为绑上了其实没有
      if (args.workflow) {
        const node = graph.findNode?.(id);
        if (node) {
          node.data.workflow = args.workflow;
          node.data.params = {};
        }
      }
      if (args.title) {
        // renameNode 找不到节点时返回空串。这里必须当成失败，
        // 否则会出现「提示已建好 → 实际还叫节点1 → 下一步按名字找不到」的连锁错误
        const applied = graph.renameNode(id, args.title);
        if (!applied) throw new Error(`节点已创建但改名「${args.title}」失败`);
      }
      if (args.prompt) await graph.setNodePrompt(id, args.prompt);
      return { ok: true, message: `已新建节点「${args.title || ""}」` };
    }
    case "set_prompt": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      await graph.setNodePrompt(node.id, args.text || "");
      return { ok: true, message: `已设置「${args.nodeTitle}」提示词` };
    }
    case "set_param": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      // 先拿到字段定义再写：下拉框要按 options 校准，数字字段要转成数字，
      // 直接写原值会在运行时被 ComfyUI 校验拒掉，而且报错看不出是哪个字段
      const fields = await fetchWorkflowFields(node.data.workflow);
      const target = fields.find((f) => f.key === args.field || f.label === args.field);
      if (!target) throw new Error(`节点「${args.nodeTitle}」没有字段「${args.field}」`);
      const value = fitFieldValue(target, args.value);
      const params = { ...(node.data.params || {}) };
      params[target.nodeId] = { ...(params[target.nodeId] || {}), [target.key]: value };
      // 走画布的统一写入：store 与 v-model 两份对象一起更新，
      // 否则快照里还是旧参数，助手会误以为没设置成功
      graph.writeParams?.(node.id, params) ?? (node.data.params = params);
      return { ok: true, message: `已设置「${args.nodeTitle}」${target.label || target.key}` };
    }
    case "run_node": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      // mode=rerun：原地重跑，先丢弃节点上已有的产物，新结果覆盖回该节点。
      // 否则（默认 dispatch）和画布上点运行一致：有产物就派发下游，原节点保留
      const rerun = String(args.mode || "").trim() === "rerun";
      if (rerun) {
        graph.setNodeMedia?.(node.id, []);
        graph.runShotNode(node.id);
        return { ok: true, message: `已原地重跑「${args.nodeTitle}」，原有产物已丢弃，新结果会覆盖到该节点` };
      }
      const inPlace = !!node.data?.fromPreprocess;
      const ownCount = (node.data?.media || []).length;
      const inputCount = (node.data?.inputMedia || []).length;
      const targetId = !inPlace && ownCount ? graph.spawnChildNode(node.id) : node.id;
      graph.runShotNode(targetId);
      return {
        ok: true,
        message:
          targetId === node.id
            ? `已提交运行「${args.nodeTitle}」${inputCount ? `，用 ${inputCount} 张上游素材作输入` : ""}，结果会填到这个节点`
            : `「${args.nodeTitle}」自身已有 ${ownCount} 张产物，已派发一个新的下游节点运行，`
              + "结果落在新节点上（画布上会多出一个节点）",
      };
    }
    case "connect_nodes": {
      const from = findNodeByTitle(args.from);
      const to = findNodeByTitle(args.to);
      if (!from) throw new Error(`找不到上游节点「${args.from}」`);
      if (!to) throw new Error(`找不到下游节点「${args.to}」`);
      if (from.id === to.id) throw new Error(`「${args.from}」和「${args.to}」是同一个节点，不能自己连自己`);
      // 重复连线会画出两条重叠的线，也重复触发素材继承：已经连上就跳过
      const linked = (graph.edges?.value || []).some(
        (edge) => edge.source === from.id && edge.target === to.id
      );
      if (!linked) graph.addEdge(from.id, null, to.id, null);
      graph.inheritMedia(from.id, to.id);
      // 把继承到的素材数量回给模型：它据此就知道下游已经拿到上游的图、
      // 下一步直接跑下游节点即可，不用再跑一遍上游
      const fed = (graph.findNode?.(to.id)?.data?.inputMedia || to.data?.inputMedia || []).length;
      return {
        ok: true,
        message:
          `${linked ? "原本已相连" : "已连接"}「${args.from}」→「${args.to}」` +
          (fed ? `，${args.to} 现有 ${fed} 张输入素材` : ""),
      };
    }
    case "delete_node": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      graph.deleteNode(node.id);
      return { ok: true, message: `已删除节点「${args.nodeTitle}」` };
    }
    case "attach_media": {
      const node = findNodeByTitle(args.nodeTitle);
      if (!node) throw nodeNotFound(args.nodeTitle);
      const file = await fetchAssetFile(args.filename);
      if (!file) throw new Error(`素材库里找不到「${args.filename}」`);
      const ok = graph.appendMedia(node.id, [file]);
      if (!ok) throw new Error(`挂载素材到「${args.nodeTitle}」失败`);
      return { ok: true, message: `已把「${args.filename}」挂到「${args.nodeTitle}」` };
    }
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

// 展示文本：流式期间直接显示 text；结束后显示去掉 ops 块的 displayText；
// 历史消息没有 displayText 字段，兜底用 text（并去掉 ops 块）
function displayText(msg) {
  if (msg.displayText !== undefined) return msg.displayText;
  return (msg.text || "").replace(OPS_RE, "").trim();
}

// ---------------------------------------------------------------- 正文分片
// ```lang ... ``` 渲染成带语言标签和复制按钮的代码块，其余按原样铺开。
// 提示词这类内容用户要整段复制走，包在普通段落里只能手动框选
const CODE_FENCE_RE = /```([^\n`]*)\n?([\s\S]*?)```/g;

function msgParts(msg) {
  const text = displayText(msg) || "";
  if (!text) return [];
  const parts = [];
  let last = 0;
  CODE_FENCE_RE.lastIndex = 0;
  let hit;
  while ((hit = CODE_FENCE_RE.exec(text)) !== null) {
    const before = text.slice(last, hit.index).replace(/^\n+|\n+$/g, "");
    if (before) parts.push({ kind: "text", text: before });
    parts.push({
      kind: "code",
      lang: (hit[1] || "").trim().slice(0, 16),
      text: hit[2].replace(/\n$/, ""),
    });
    last = hit.index + hit[0].length;
  }
  let rest = text.slice(last);
  // 流式期间围栏还没闭合：先把后半段当代码块显示，
  // 否则会先铺成普通文字、等 ``` 落下来再整块跳成代码块
  const open = rest.lastIndexOf("```");
  if (open >= 0) {
    const head = rest.slice(0, open).replace(/^\n+|\n+$/g, "");
    if (head) parts.push({ kind: "text", text: head });
    const after = rest.slice(open + 3);
    const nl = after.indexOf("\n");
    parts.push({
      kind: "code",
      lang: (nl >= 0 ? after.slice(0, nl) : after).trim().slice(0, 16),
      text: nl >= 0 ? after.slice(nl + 1) : "",
    });
  } else {
    rest = rest.replace(/^\n+|\n+$/g, "");
    if (rest) parts.push({ kind: "text", text: rest });
  }
  return parts;
}

// 复制：navigator.clipboard 只在 secure context 存在，
// 用 http://192.168.x.x:8188 打开 ComfyUI 时是 undefined，得退回隐藏 textarea
async function copyText(value) {
  const text = String(value || "");
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒 / 非安全上下文：走下面的兜底 */
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.cssText = "position:fixed;top:-1000px;left:-1000px;opacity:0;";
  document.body.appendChild(el);
  el.select();
  el.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  el.remove();
  return ok;
}

async function copyCode(text) {
  const ok = await copyText(text);
  if (ok) toast("已复制");
  else toast.error("复制失败，请手动选中");
}

// 悬停操作行里的复制：整条消息的正文（不含 canvas_ops 这类内部块）
async function copyMsgText(msg) {
  const ok = await copyText(String(msg.text || ""));
  if (ok) toast("已复制");
  else toast.error("复制失败，请手动选中");
}

// 消息时间：今天只显示时分；昨天 / 更早补上日期，
// 免得跨天的长对话里一串 17:05 分不清是哪天
function formatTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return "";
  const date = new Date(n);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const today = new Date();
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(today) - startOfDay(date)) / 86400000);
  if (days === 0) return `${hh}:${mm}`;
  if (days === 1) return `昨天 ${hh}:${mm}`;
  if (date.getFullYear() === today.getFullYear()) return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

// 气泡里没有任何内容时整块不渲染：只挂了生成产物的助手消息不该留一个空框
function hasBubble(msg) {
  return !!(
    msg.streaming ||
    msg.reasoning ||
    displayText(msg) ||
    (msg.images && msg.images.length) ||
    (msg.files && msg.files.length) ||
    (msg.toolTrace && msg.toolTrace.length) ||
    (msg.pendingOps && msg.pendingOps.length)
  );
}

function parseOps(msg) {
  const match = OPS_RE.exec(msg.text || "");
  if (!match) {
    msg.displayText = msg.text;
    return;
  }
  // 兼容旧版 canvas_ops 块：转成工具调用确认卡的形式
  msg.displayText = (msg.text || "").replace(OPS_RE, "").trim();
  try {
    const ops = JSON.parse(match[1]);
    if (Array.isArray(ops) && ops.length) {
      msg.pendingOps = ops
        .filter((op) => op && typeof op.op === "string")
        .map((op, i) => ({
          commandId: `legacy_${i}`,
          name: LEGACY_OP_TO_TOOL[op.op] || op.op,
          args: legacyOpArgs(op),
          state: "pending",
          result: null,
        }));
    }
  } catch {
    /* JSON 不合法就当普通文本 */
    msg.displayText = msg.text;
  }
}

// 旧版 canvas_ops 的操作名 → 工具名映射（历史消息兼容）
const LEGACY_OP_TO_TOOL = {
  addNode: "add_node",
  setPrompt: "set_prompt",
  setParam: "set_param",
  runNode: "run_node",
  connect: "connect_nodes",
  deleteNode: "delete_node",
  attachMedia: "attach_media",
};

function legacyOpArgs(op) {
  switch (op.op) {
    case "addNode": return { title: op.title, prompt: op.prompt };
    case "setPrompt": return { nodeTitle: op.nodeTitle, text: op.text };
    case "setParam": return { nodeTitle: op.nodeTitle, field: op.field, value: op.value };
    case "runNode": return { nodeTitle: op.nodeTitle };
    case "connect": return { from: op.from, to: op.to };
    case "deleteNode": return { nodeTitle: op.nodeTitle };
    case "attachMedia": return { nodeTitle: op.nodeTitle, filename: op.filename };
    default: return {};
  }
}

// 名字匹配用的归一化：去掉所有空白和零宽字符，再忽略大小写。
// 清单里看着一模一样的「节点1」，实际可能带了个不可见字符或行尾空格，
// 严格相等就会「列表里有、按名字却找不到」
const INVISIBLE_RE = /[\s\u200b-\u200f\u2028\u2029\ufeff]/g;
function normTitle(value) {
  return String(value || "")
    .replace(INVISIBLE_RE, "")
    // 模型常把说明一起抄进名字：B [workflow]、B（类型: workflow）、「B」，统一剥掉
    .replace(/[「」『』"'`]/g, "")
    .replace(/[\[(（][^\])）]*[\])）]/g, "")
    .replace(/[\]:：]+$/, "")
    .toLowerCase();
}

function findNodeByTitle(title) {
  const wanted = String(title || "").trim();
  if (!wanted) return null;

  // 1. 精确：store 里刚建好、还没同步到 v-model 的节点也能命中
  if (typeof graph?.findNodeByTitle === "function") {
    const hit = graph.findNodeByTitle(wanted);
    if (hit) return hit;
  }

  // 2. 归一化后相等；3. 唯一前缀（模型常把标题截断成半截）
  const list = graph?.nodes?.value || [];
  const key = normTitle(wanted);
  if (!key) return null;
  const exact = list.filter((n) => normTitle(n.data?.title) === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return exact[0];
  const prefixed = list.filter((n) => normTitle(n.data?.title).startsWith(key));
  return prefixed.length === 1 ? prefixed[0] : null;
}

// 找不到节点时把画布上真实的节点名带上：模型下一轮就能改对名字，
// 不用拿着一个不存在的名字反复重试（界面上也不再只有一句「找不到」）
function nodeNotFound(title) {
  const names = (graph?.nodes?.value || [])
    .slice(0, 20)
    .map((n) => n.data?.title)
    .filter(Boolean);
  const hint = names.length ? `，当前画布上有：${names.map((n) => `「${n}」`).join("、")}` : "，当前画布上没有节点";
  return new Error(`找不到节点「${title}」${hint}`);
}

// 按文件名从素材库取回 File 对象（input / output 都找）
async function fetchAssetFile(filename) {
  for (const type of ["input", "output"]) {
    const res = await fetch(
      `/infinite_canvas/api/library/assets?type=${type}&q=${encodeURIComponent(filename)}&limit=10`
    );
    const data = await res.json().catch(() => null);
    const hit = (data?.files || []).find((a) => a.filename === filename);
    if (!hit) continue;
    // 原图走 ComfyUI 的 /view 接口
    const params = new URLSearchParams({
      filename: hit.filename,
      subfolder: hit.subfolder || "",
      type: hit.type || type,
    });
    const fileRes = await fetch(`/view?${params.toString()}`);
    if (!fileRes.ok) continue;
    const blob = await fileRes.blob();
    return new File([blob], filename, { type: blob.type || "image/png" });
  }
  return null;
}

async function fetchWorkflowFields(workflow) {
  const res = await fetch(`/infinite_canvas/api/workflows/${encodeURIComponent(workflow)}/fields`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.fields || [];
}

// 把模型给的值对齐到字段的真实取值：下拉框必须是选项原文。
// 模型常把「16:9 (Widescreen)」写成「16:9」，写进参数后提交时会被 ComfyUI 校验拒掉，
// 而且报错里看不出是哪个字段，所以在写入前先宽松匹配一次，匹配不上直接报错。
function fitFieldValue(field, value) {
  const kind = field?.type;
  const label = field?.label || field?.key || "";
  if (kind === "select") {
    const options = field.options || [];
    if (!options.length) return value;
    const text = String(value ?? "").trim();
    if (options.includes(text)) return text;
    const probe = text.toLowerCase().replace(/\s+/g, "");
    const same = options.find(
      (option) => String(option).toLowerCase().replace(/\s+/g, "") === probe
    );
    if (same) return same;
    const hits = probe
      ? options.filter((option) =>
          String(option).toLowerCase().replace(/\s+/g, "").startsWith(probe)
        )
      : [];
    if (hits.length === 1) return hits[0];
    throw new Error(`「${label}」不接受「${text}」，只能取：${options.join("、")}`);
  }
  if (["number", "slider", "random"].includes(kind) && typeof value === "string") {
    const text = value.trim();
    if (!text) return value;
    const number = Number(text);
    if (!Number.isFinite(number)) throw new Error(`「${label}」需要数字，收到「${text}」`);
    return number;
  }
  if ((kind === "text" || kind === "textarea") && typeof value !== "string") {
    return String(value);
  }
  return value;
}

function stopStream() {
  // 先让后端把正在跑的工作流中断掉，再断 SSE：
  // 只断流的话 ComfyUI 里那个任务会继续跑到结束，白烧显卡
  fetch("/infinite_canvas/api/agent/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ canvas: graph.canvasIdOf?.() || "" }),
  }).catch(() => {
    /* 后端没连上也要断流 */
  });
  // 流断了就收不到 tool_fail，「正在跑」得自己收掉，否则会一直挂在那儿
  const last = messages.value[messages.value.length - 1];
  if (last && last.role === "assistant") last.generating = null;
  // 必须用模块级的句柄：面板收起会卸载组件，再打开时本地的 controller 已经是 null，
  // 只有 useAgent 里那份还指着真正在跑的请求
  abortStream();
}

// 任务卡上的「中断」：只停当前这个工作流，对话继续
async function stopGenerating(msg) {
  if (!msg.generating || msg.stopping) return;
  msg.stopping = true;
  try {
    const res = await fetch("/infinite_canvas/api/agent/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvas: graph.canvasIdOf?.() || "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.action === "idle") {
      // 任务其实已经跑完了，只是结果还没推下来：等 SSE 推 result，别把卡片清早了
      msg.stopping = false;
      return;
    }
    msg.generating = null;
    // 复位：同一条消息后面再跑生成时，按钮不能还停在「中断中…」
    msg.stopping = false;
    toast("已中断");
  } catch {
    msg.stopping = false;
    toast.error("中断失败，请重试");
  }
}

// 「回到底部」按钮：离开底部才出现。阈值比轮次高亮的 12px 松一点，
// 免得滚到离底还有十几像素时按钮还在闪
const atBottom = ref(true);

function updateAtBottom() {
  const body = bodyEl.value;
  if (!body) return;
  atBottom.value = body.scrollTop + body.clientHeight >= body.scrollHeight - 24;
}

function jumpToBottom() {
  const body = bodyEl.value;
  if (!body) return;
  body.scrollTo({ top: body.scrollHeight, behavior: "smooth" });
}

function scrollToEnd() {
  const el = bodyEl.value;
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  // 贴到底了，「回到底部」按钮该收起来；内容还没排好时这里读到的是旧高度，
  // 后面那次真实的滚动事件会再纠正一次
  updateAtBottom();
}

// ---------------------------------------------------------------- 右侧轮次圆点
// 每轮用户提问一颗点，长对话里用来定位 / 回跳。
// 整条点摞在一条 10 颗高的窗口里上下滚：滚动时整条跟着走，而不是高亮一颗颗跳
// （按页切会在翻页时「高亮突然从这头跳到那头」，看着很闹）
const railEl = ref(null);
const clipEl = ref(null);
const stackEl = ref(null);
const hoverTurn = ref(null);
const activeTurn = ref(0);
// 点摞往上滚了多少（px），以及窗口两端要不要淡出
const stackOffset = ref(0);
const fadeTop = ref(false);
const fadeBottom = ref(false);
// 气泡贴边时的对齐方式（-50 居中 / 0 顶对齐 / -100 底对齐），由悬停位置算出来
const tipShift = ref(-50);

// 悬停气泡里显示的原话：图片 / 附件先点名，再接正文
function turnPreview(msg) {
  const parts = [];
  const imgs = (msg.images && msg.images.length) || 0;
  if (imgs) parts.push(`[${imgs} 张图]`);
  for (const f of msg.files || []) parts.push(`[${f.name}]`);
  const text = (msg.text || "").trim();
  if (text) parts.push(text);
  return parts.join(" ");
}

const turns = computed(() => {
  const list = [];
  messages.value.forEach((m, i) => {
    if (m.role !== "user") return;
    const text = turnPreview(m);
    if (!text) return;
    list.push({ msgIndex: i, text });
  });
  return list;
});

// 让当前轮那颗尽量待在窗口中间：offset = 它到点摞顶部的距离 - 半个窗口。
// 两头夹住（0 ～ 点摞高 - 窗口高），所以最顶 / 最底时点摞顶到窗口边就停住，
// 不会滚出一片空白；对应那一端也就没有可淡的内容
function layoutDots() {
  const clip = clipEl.value;
  const stack = stackEl.value;
  if (!clip || !stack) return;
  // 换会话时 activeTurn 可能还指着上一条对话的轮次，夹一下再用
  const idx = Math.min(Math.max(activeTurn.value, 0), stack.children.length - 1);
  const active = stack.children[idx];
  if (!active) return;
  // 量的是那条 10 颗高的窗口（不是整条导轨，导轨有整屏高，永远滚不动）
  const winH = clip.clientHeight;
  const max = Math.max(0, stack.scrollHeight - winH);
  const center = active.offsetTop + active.offsetHeight / 2;
  const off = Math.min(Math.max(center - winH / 2, 0), max);
  stackOffset.value = off;
  // 留半像素余量：滚动动画中途的中间态不要闪一下「两端都实心」
  fadeTop.value = off > 0.5;
  fadeBottom.value = off < max - 0.5;
}

const tipStyle = computed(() => {
  if (!hoverTurn.value) return {};
  return { top: `${hoverTurn.value.top}px`, transform: `translateY(${tipShift.value}%)` };
});

function showTurnTip(turn, event) {
  const dot = event.currentTarget;
  const rail = railEl.value;
  if (!rail) return;
  // 点摞带 transform，offsetTop 拿到的是没位移的位置，得用 rect 差算真实位置
  const rect = dot.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  const center = rect.top - railRect.top + rect.height / 2;
  const h = rail.clientHeight;
  // 气泡最多三行（约 70px）：贴到两头时改成顶对齐 / 底对齐，别被面板裁掉
  const TIP_H = 70;
  tipShift.value = center - TIP_H / 2 < 0 ? 0 : center + TIP_H / 2 > h ? -100 : -50;
  hoverTurn.value = { ...turn, top: center };
}

function jumpToTurn(turn) {
  const body = bodyEl.value;
  if (!body) return;
  const el = body.querySelector(`[data-msg-i="${turn.msgIndex}"]`);
  if (!el) return;
  const top =
    el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 8;
  body.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

// 当前停在哪一轮，滚动按帧节流。
// 先判「滚到底了」——长对话滚到最底下时，最后一轮的消息顶早就落在屏幕中间，
// 按「顶边以上最后一条」算是永远轮不到它，高亮会一直停在倒数第 5 颗
let turnRaf = 0;

function onBodyScroll() {
  // 按钮状态同步更新，不受下面轮次计算的节流影响
  updateAtBottom();
  if (turnRaf) return;
  turnRaf = requestAnimationFrame(() => {
    turnRaf = 0;
    const body = bodyEl.value;
    if (!body || !turns.value.length) return;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 12) {
      activeTurn.value = turns.value.length - 1;
      return;
    }
    const bodyTop = body.getBoundingClientRect().top;
    let cur = 0;
    turns.value.forEach((t, k) => {
      const el = body.querySelector(`[data-msg-i="${t.msgIndex}"]`);
      if (el && el.getBoundingClientRect().top - bodyTop <= 56) cur = k;
    });
    activeTurn.value = cur;
  });
}

// 面板宽度 / 高度变了，窗口高度跟着变，点摞得重新夹一次
let railObserver = null;
function attachRailObserver() {
  if (typeof ResizeObserver === "undefined") return;
  if (!railObserver) railObserver = new ResizeObserver(() => layoutDots());
  railObserver.disconnect();
  if (clipEl.value) railObserver.observe(clipEl.value);
}

// 当前轮变了就重新滚一下点摞：有 transition，看着是整条平滑地滚过去
watch(activeTurn, () => layoutDots());

// 换会话 / 来新消息：圆点数量变了，把悬停气泡收掉并重新定位当前轮
watch(
  () => turns.value.length,
  () => {
    hoverTurn.value = null;
    nextTick(() => {
      attachRailObserver();
      onBodyScroll();
      layoutDots();
    });
  }
);

onMounted(() => {
  window.addEventListener("keydown", onEsc, true);
  window.addEventListener("infinite-canvas:agent-attach", onAgentAttach);
  window.addEventListener("dragend", resetPanelDrag, true);
  window.addEventListener("drop", resetPanelDrag, true);
  document.addEventListener("pointerdown", onDocPointerDown);
  nextTick(() => {
    attachRailObserver();
    layoutDots();
  });
  // 先拉模型配置和技能列表再拉会话：switchSession 恢复会话绑定的模型 / 技能时
  // 需要知道有哪些连接、哪些技能
  loadAgentConfig().then(() => loadSkills()).then(() => loadSessions()).then(() => {
    // 内存里已经有对话就别再回拉：面板收起是卸载组件，重开时如果无脑 switchSession，
    // 它会 abort 掉进行中的请求、再用服务端历史盖掉内存里的实时消息（服务端这时还没存
    // 这一轮）。只有「刷新后第一次打开」（messages 为空）才需要从服务端恢复
    if (messages.value.length) {
      nextTick(scrollToEnd);
      return;
    }
    // 刷新后接着上次会话：loadSessions 已经把 currentId 填好了，这里必须强制拉一次消息，
    // 否则 switchSession 会认为「就是当前会话」直接返回，面板永远是空的
    if (currentId.value) switchSession(currentId.value, true);
    nextTick(scrollToEnd);
  });
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onEsc, true);
  window.removeEventListener("infinite-canvas:agent-attach", onAgentAttach);
  window.removeEventListener("dragend", resetPanelDrag, true);
  window.removeEventListener("drop", resetPanelDrag, true);
  document.removeEventListener("pointerdown", onDocPointerDown);
  if (railObserver) railObserver.disconnect();
});

function onEsc(event) {
  if (event.key !== "Escape") return;
  // 预览开着时 Esc 只关预览，别顺手把整个面板也关了
  if (preview.value) {
    event.stopPropagation();
    closePreview();
    return;
  }
  // 浮层同理：先收浮层，再按一次才关面板
  if (modelMenuOpen.value) {
    event.stopPropagation();
    closeModelMenu();
    return;
  }
  if (usageOpen.value) {
    event.stopPropagation();
    usageOpen.value = false;
    return;
  }
  if (plusOpen.value) {
    event.stopPropagation();
    plusOpen.value = false;
    return;
  }
  if (skillMenuOpen.value) {
    event.stopPropagation();
    skillMenuOpen.value = false;
    return;
  }
  // 清空确认气泡也先收，别一按 Esc 连面板一起关掉
  if (clearOpen.value) {
    event.stopPropagation();
    clearOpen.value = false;
    return;
  }
  emit("close");
}
</script>

<style scoped>
.agent-panel {
  position: absolute;
  /* 贴左侧通栏：面板从左边出来，右边留给「快捷键 / 提示词 / 资产库 / 日志」，
     两边不再抢位置 */
  left: 12px;
  top: 12px;
  bottom: 12px;
  z-index: 7;
  display: flex;
  flex-direction: column;
  /* 宽度按截图比例约视口 27%，上限 520px。
     下限给到 380px：320px 时气泡里一行只放得下十来个字，配置行的输入框也挤得没法看 */
  width: clamp(380px, 27vw, 520px);
  /* 窗口再窄（手机 / 半屏）就按视口让位，别顶出画布右侧 */
  max-width: calc(100vw - 24px);
  border: 1px solid var(--c-line);
  border-radius: 14px;
  background: color-mix(in srgb, var(--c-surface) 96%, transparent);
  box-shadow: 0 16px 40px var(--c-shadow);
  backdrop-filter: blur(12px);
  overflow: hidden;
}

.ap-head {
  position: relative;
  /* 对话列表气泡要盖在下面的消息区上，所以顶栏自己得有一层 */
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
}

.ap-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--c-accent);
  font-size: 13px;
  font-weight: 600;
  min-width: 0;
}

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

/* 二次确认条：贴在列表上方，和删除按钮同宽，不遮挡整页 */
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

.ap-head-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ap-icon,
.ap-close {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ap-icon:hover,
.ap-close:hover {
  background: var(--c-hover);
  color: var(--c-strong-text);
}

.ap-icon.is-on {
  color: var(--c-accent);
  background: var(--c-accent-weak);
}

/* 清空确认气泡：挂在按钮正下方、右对齐，不遮消息区也不用整屏对话框 */
.ap-clear-wrap {
  position: relative;
  display: flex;
}

.ap-clear-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 6;
  width: 188px;
  padding: 9px 10px 8px;
  box-sizing: border-box;
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface-3);
  box-shadow: 0 12px 28px var(--c-shadow);
  /* 缩放从按钮那一角长出来 */
  transform-origin: 100% 0;
}

.ap-clear-pop-title {
  margin: 0;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.ap-clear-pop-hint {
  margin: 3px 0 9px;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.5;
}

.ap-clear-pop-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.ap-clear-pop-btn {
  padding: 3px 9px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}

.ap-clear-pop-btn:hover {
  color: var(--c-text);
  border-color: var(--c-line-strong);
}

.ap-clear-pop-btn.is-danger {
  color: var(--c-danger);
  border-color: var(--c-danger);
}

.ap-clear-pop-btn.is-danger:hover {
  background: var(--c-danger);
  color: var(--c-surface);
}

/* 气泡从按钮下方落下来（和 .ap-pop 的向上浮区分开） */
.ap-drop-enter-active,
.ap-drop-leave-active {
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-drop-enter-from,
.ap-drop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.96);
}


/* 思考过程：折叠区，弱化展示 */
.ap-think {
  margin-bottom: 6px;
  color: var(--c-muted);
  font-size: 11.5px;
  line-height: 1.6;
}

.ap-think summary {
  cursor: pointer;
  user-select: none;
  width: fit-content;
}

.ap-think-body {
  margin-top: 4px;
  padding: 6px 8px;
  border-left: 2px solid var(--c-line-strong);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 220px;
  overflow-y: auto;
}

/* 操作确认卡 */
.ap-ops {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--c-accent) 30%, var(--c-line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--c-accent) 5%, var(--c-inset));
  /* 气泡上的 pre-wrap 会继承下来：参数文本里带换行时整段会一个字一行 */
  white-space: normal;
  overflow-wrap: anywhere;
}

.ap-op-item {
  /* 用 grid 而不是 flex：flex + min-width:0 在长文件名 / 带换行的文本上
     会被压成一列一个字（竖排），grid 的 1fr 不会出现这种收缩 */
  display: grid;
  /* 只留两列：第三列（执行结果）另起一行。
     工具返回的结果有时很长（「已把 xxx 挂到 yyy」），放同一行会把描述挤成一条竖线 */
  grid-template-columns: 16px minmax(0, 1fr);
  align-items: start;
  column-gap: 6px;
  padding: 3px 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--c-text);
}

.ap-op-icon {
  width: 16px;
  text-align: center;
  line-height: 1.6;
  color: var(--c-accent);
}

.ap-op-desc {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: normal;
}

.ap-op-actions {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

.ap-op-run,
.ap-op-dismiss {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: filter 0.15s, background 0.15s;
}

.ap-op-run {
  background: var(--c-accent);
  color: var(--c-on-accent);
}

.ap-op-run:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ap-op-run:disabled {
  opacity: 0.6;
  cursor: default;
}

.ap-op-dismiss {
  background: transparent;
  border: 1px solid var(--c-line-strong);
  color: var(--c-muted);
}

.ap-op-dismiss:hover:not(:disabled) {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-op-result {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--c-muted);
}

.ap-op-result.is-error {
  color: var(--c-danger);
}

/* 工具调用轨迹：读类工具静默执行后的小标签 */
.ap-trace {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.ap-trace-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: var(--c-inset);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  line-height: 1.6;
  cursor: pointer;
  transition: color 0.14s ease, background 0.14s ease;
}

/* 没有可展开内容（失败 / 老消息）时不做成按钮的样子，免得点了没反应 */
.ap-trace-item.is-flat {
  cursor: default;
}

.ap-trace-item:hover:not(.is-flat) {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-trace-item.is-open {
  color: var(--c-text);
}

.ap-trace-item.is-fail {
  color: var(--c-danger);
}

/* 小箭头：展开时转 180°，一眼看出这块能点 */
.ap-trace-caret {
  flex: none;
  opacity: 0.7;
  transition: transform 0.16s ease;
}

.ap-trace-item.is-open .ap-trace-caret {
  transform: rotate(180deg);
}

/* 展开后的返回内容：等宽、可横向滚动，最多 180px 高，不把对话顶走 */
.ap-trace-detail {
  margin: 5px 0 0;
  padding: 7px 9px;
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--c-line);
  border-radius: 8px;
  background: var(--c-inset);
  color: var(--c-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.6;
  white-space: pre;
}

/* 失败原因：一行小字，折行显示，不占太多高度 */
.ap-trace-error {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--c-danger);
  opacity: 0.85;
  word-break: break-word;
}

.ap-op-state {
  /* 执行结果另起一行，和描述文字同列对齐；内容再长也只占这一行 */
  grid-column: 2;
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--c-muted);
  overflow-wrap: anywhere;
}

.ap-op-state.is-error {
  color: var(--c-danger);
}

.ap-fade-enter-active,
.ap-fade-leave-active {
  transition: opacity 0.15s;
}

.ap-fade-enter-from,
.ap-fade-leave-to {
  opacity: 0;
}

/* 消息区 + 右侧圆点的定位容器：圆点不能放进滚动区，
   否则会跟着消息一起滚走 */
.ap-main {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}

/* 回到底部：贴在输入框上方居中，滚上去了才出现。
   用 margin 做水平居中，transform 留给进出动画（translateX 会被覆盖） */
.ap-jump {
  position: absolute;
  left: 50%;
  bottom: 10px;
  margin-left: -13px;
  z-index: 4;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--c-accent) 55%, transparent);
  border-radius: 50%;
  /* 底色用不透明的 surface 掺一点强调色：浮在正文上也不会透字，
     又能一眼看出是「高亮」的那个 */
  background: color-mix(in srgb, var(--c-accent) 14%, var(--c-surface-3));
  color: var(--c-accent);
  cursor: pointer;
  box-shadow: 0 6px 18px var(--c-shadow);
  transition: background 0.14s, color 0.14s, border-color 0.14s;
}

.ap-jump:hover {
  background: var(--c-accent);
  border-color: var(--c-accent);
  color: var(--c-surface);
}

.ap-jump-enter-active,
.ap-jump-leave-active {
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-jump-enter-from,
.ap-jump-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.9);
}

.ap-body {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  /* 一问一答之间留出呼吸：气泡本身不加高，靠消息间距拉开，
     上一条回复（含脚注）和用户气泡、用户气泡和下一条回复都隔开。
     28px 也是给用户消息的悬停操作行留的位置——那一行挂在气泡下沿 3px 处、
     高 20px，20px 间距时会压到下一条消息上 */
  gap: 28px;
}

/* 右侧轮次圆点：一列小点，宽度只占消息区的内边距（12px），不压住气泡。
   居中排布 + 固定间距：点之间不是「按消息真实高度」排的，拉满整列反而像刻度尺，
   两轮对话时一头一尾也看着别扭 */
.ap-dots {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  width: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 导轨本身别挡鼠标，只有那摞点接管事件 */
  pointer-events: none;
}

/* 一条 10 颗高的窗口：点摞在这里面上下滚，超出的裁掉。
   两端用 mask 淡出，表示上面 / 下面还有轮次；
   滚到头时点摞会贴住窗口边，对应那一端没有可淡的内容（另外也把 mask 关掉，
   免得最靠边那颗被啃掉一半） */
.ap-dot-clip {
  position: relative;
  width: 12px;
  height: calc(10 * 21px - 9px); /* 10 颗 × (12 + 9) - 一个间距 */
  max-height: 100%;
  overflow: hidden;
  pointer-events: none;
  --dot-fade: 44px;
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
}

/* 已经在最顶 / 最底：对应那一端不淡，最靠边那颗保持实心 */
.ap-dot-clip.no-fade-top {
  -webkit-mask-image: linear-gradient(
    to bottom,
    #000 0,
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    #000 0,
    #000 calc(100% - var(--dot-fade)),
    transparent 100%
  );
}

.ap-dot-clip.no-fade-bottom {
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 var(--dot-fade),
    #000 100%
  );
  mask-image: linear-gradient(to bottom, transparent 0, #000 var(--dot-fade), #000 100%);
}

/* 头尾都在一屏里：不用淡 */
.ap-dot-clip.no-fade-top.no-fade-bottom {
  -webkit-mask-image: none;
  mask-image: none;
}

/* 整条点摞：位置由 --stack-y 决定，带过渡，滚起来是整条滑过去而不是逐颗跳 */
.ap-dot-stack {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  transform: translateY(var(--stack-y, 0px));
  transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.3, 1);
  pointer-events: auto;
}

.ap-dot {
  flex: none;
  display: grid;
  place-items: center;
  width: 12px;
  height: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

/* 主题色但压得很淡：一排实心点太抢眼，这排只是定位用的辅助元素 */
.ap-dot-i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--c-accent) 42%, transparent);
  transition: transform 0.15s, background 0.15s;
}

.ap-dot:hover .ap-dot-i,
.ap-dot.is-active .ap-dot-i {
  background: color-mix(in srgb, var(--c-accent) 85%, transparent);
  transform: scale(1.35);
}

/* 悬停时贴圆点左侧弹出的原话：最多三行，超出省略 */
.ap-dot-tip {
  position: absolute;
  right: calc(100% + 6px);
  width: max-content;
  max-width: 210px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--c-line-strong);
  background: var(--c-surface-3);
  color: var(--c-text);
  font-size: 11.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  box-shadow: 0 6px 16px var(--c-shadow);
  pointer-events: none;
}

/* transform 是内联的对齐偏移，动画只做透明度，避免两边打架 */
.ap-dot-tip-enter-active,
.ap-dot-tip-leave-active {
  transition: opacity 0.12s ease;
}

.ap-dot-tip-enter-from,
.ap-dot-tip-leave-to {
  opacity: 0;
}

.ap-empty {
  margin: auto;
  text-align: center;
  color: var(--c-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.ap-empty-hint {
  margin-top: 6px;
  color: var(--c-muted-2);
  font-size: 11.5px;
}

.ap-msg {
  display: flex;
  /* 用户消息的操作行绝对定位挂在气泡下沿，靠它当定位参照 */
  position: relative;
}

.ap-msg.is-user {
  justify-content: flex-end;
}

/* 助手消息竖排：气泡下面还要挂生成产物，图片网格得占满面板宽度，
   塞进 86% 宽的气泡里只能看到一条缝 */
.ap-msg.is-assistant {
  flex-direction: column;
  align-items: flex-start;
}

.ap-bubble {
  /* 面板变宽后气泡也要收着点：一行 90 多个字读起来很累，超过 560px 就折行 */
  max-width: min(86%, 560px);
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--c-inset);
  color: var(--c-text);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 助手回复不套底色：正文直接铺在面板上（读起来像文档），
   只有代码块 / 产物 / 确认卡这些「特殊内容」才各自带框。
   拉满宽度是因为里面还要挂工具轨迹和卡片，按 86% 收着右边会空出一条 */
.ap-msg.is-assistant .ap-bubble {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
}

/* 出错仍要显眼：留一块淡红底，不然错误信息混在正文里看不出来 */
.ap-msg.is-assistant .ap-bubble.is-error {
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--c-danger) 35%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--c-danger) 10%, transparent);
}

/* 普通段落：保留原文换行，段落之间用外边距隔开 */
.ap-plain {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 代码块：语言标签 + 复制按钮 + 等宽正文。
   提示词这类内容整段要复制走，包在正文里只能手动框选 */
.ap-code {
  margin: 8px 0;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
  overflow: hidden;
}

.ap-code-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--c-text) 7%, transparent);
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1;
}

.ap-code-lang {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: lowercase;
  letter-spacing: 0.02em;
}

.ap-code-copy {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-code-copy:hover {
  background: color-mix(in srgb, var(--c-text) 10%, transparent);
  color: var(--c-text);
}

.ap-code-body {
  margin: 0;
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--c-text);
  white-space: pre-wrap;
  word-break: break-word;
  /* 长提示词（几千字）不把整段对话顶出屏幕，框内滚动，复制走按钮 */
  max-height: 420px;
  overflow: auto;
}

/* 用户消息：中性灰底，不套主题色——黄色底上正文发灰、附件卡片和底色糊成一片，
   主题色留给按钮和强调元素，对话本身保持安静 */
.ap-msg.is-user .ap-bubble {
  background: color-mix(in srgb, var(--c-text) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--c-text) 10%, transparent);
}

/* 出错的消息：红色调，提示可重试 */
.ap-bubble.is-error {
  background: color-mix(in srgb, var(--c-danger) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--c-danger) 35%, transparent);
  color: var(--c-danger);
}

/* ------------------------------------------------------------ 生成产物 */
.ap-gen {
  width: 100%;
  margin-top: 10px;
  padding: 8px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-inset);
}

/* 跑工作流时的占位：一个呼吸的圆点 + 一句「别关面板」 */
.ap-gen.is-running {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  font-size: 12px;
  color: var(--c-muted);
}

.ap-gen-run {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  /* 占满剩余宽度，中断按钮才会被推到最右边 */
  flex: 1;
}

/* 运行中的任务卡：右侧「中断」，只停这个工作流，对话继续 */
.ap-gen-stop {
  flex: none;
  margin-left: auto;
  padding: 3px 9px;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
  transition: color 0.12s, border-color 0.12s;
}

.ap-gen-stop:hover:not(:disabled) {
  color: var(--c-danger);
  border-color: color-mix(in srgb, var(--c-danger) 55%, transparent);
}

.ap-gen-stop:disabled {
  opacity: 0.6;
  cursor: default;
}

.ap-gen-dot {
  flex: none;
  width: 7px;
  height: 7px;
  /* 和第一行文字的视觉中线对齐 */
  margin-top: 5px;
  border-radius: 50%;
  background: var(--c-accent);
  animation: ap-gen-pulse 1.2s ease-in-out infinite;
}

@keyframes ap-gen-pulse {
  0%,
  100% {
    opacity: 0.3;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}

.ap-gen-note {
  font-size: 11px;
  opacity: 0.7;
}

.ap-gen-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.ap-gen-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--c-muted);
}

.ap-gen-act {
  flex: none;
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-text);
  font-size: 11px;
  cursor: pointer;
}

.ap-gen-act:hover {
  border-color: var(--c-accent);
  color: var(--c-accent);
}

.ap-gen-grid {
  display: grid;
  gap: 6px;
}

/* 多图：统一 4:3 裁切。不同比例混在一起时，不裁就没法对齐格子，
   竖图旁边会空出一大块；单张仍然按原始比例显示，不牺牲构图 */
.ap-gen-grid.is-multi {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.ap-gen-grid.is-multi .ap-gen-item.is-image,
.ap-gen-grid.is-multi .ap-gen-item.is-video {
  aspect-ratio: 4 / 3;
}

.ap-gen-grid.is-multi .ap-gen-item.is-image img,
.ap-gen-grid.is-multi .ap-gen-item.is-video video {
  height: 100%;
  /* 多图模式下取消单图的 360px 封顶：格子已经是固定比例了 */
  max-height: none;
  object-fit: cover;
}

/* 音频 / 其它文件在 4:3 的格子里会被拉长，让它们按自身高度贴顶 */
.ap-gen-grid.is-multi .ap-gen-item.is-audio {
  align-self: start;
}

.ap-gen-grid.is-single {
  grid-template-columns: minmax(0, 1fr);
}

/* 单图：按原始比例显示，框跟着图收缩并居中。
   不留 max-height + contain 那种左右灰边 —— 一张 9:16 的竖图应该就是窄窄一条，
   而不是塞进一个 4:3 的框里两边填空 */
.ap-gen-grid.is-single .ap-gen-item.is-image {
  width: fit-content;
  max-width: 100%;
  margin: 0 auto;
}

.ap-gen-grid.is-single .ap-gen-item.is-image img {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 360px;
}

.ap-gen-item {
  display: block;
  border-radius: 8px;
  overflow: hidden;
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
  /* 点一下全屏预览，拖出去也能放到画布上 */
  cursor: zoom-in;
}

.ap-gen-item:active {
  cursor: grabbing;
}

/* 全屏预览：和节点上那套完全一致（滚轮缩放 / 放大后拖动 / 底部素材条），
   只是外框由面板自己提供，盖在对话面板之上 */
.ap-preview {
  position: fixed;
  inset: 0;
  z-index: 2600;
  display: flex;
  padding: 24px;
  background: var(--c-surface);
}

.ap-preview :deep(.preview-stage) {
  flex: 1;
  min-width: 0;
  border-radius: 0;
}

/* 退出按钮：位置和样式照抄节点的 .preview-exit，用户不用重新找 */
.ap-preview-exit {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--c-border-strong);
  border-radius: 50%;
  background: color-mix(in srgb, var(--c-surface) 86%, transparent);
  color: var(--c-text);
  cursor: pointer;
}

.ap-preview-exit:hover {
  color: var(--c-accent);
  border-color: var(--c-accent);
}

.ap-gen-item img,
.ap-gen-item video {
  display: block;
  width: 100%;
  height: auto;
  /* 竖图 / 长视频封顶，避免一条产物把整段对话顶到屏幕外 */
  max-height: 360px;
  object-fit: contain;
}

.ap-gen-item audio {
  display: block;
  width: 100%;
}

.ap-gen-file {
  display: block;
  padding: 10px;
  font-size: 12px;
  word-break: break-all;
}

/* 文本类产物（SaveText 之类）：等宽排版，长行折行不横向滚动 */
.ap-gen-text {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 流式回复尚未吐出内容时的三点动画 */
.ap-typing {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  vertical-align: middle;
}

.ap-typing i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--c-muted);
  animation: ap-typing 1.2s ease-in-out infinite;
}

.ap-typing i:nth-child(2) {
  animation-delay: 0.15s;
}

.ap-typing i:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes ap-typing {
  0%,
  60%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }
  30% {
    opacity: 1;
    transform: translateY(-2px);
  }
}

.ap-input {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  /* 圆角和高亮虚线常驻（常态透明），只淡入淡出颜色：
     否则高亮撤掉的瞬间圆角跟着回到 0，底色还在渐隐，会闪一下直角 */
  border-radius: 12px;
  background: transparent;
  transition: background-color 0.15s ease;
}

/* 拖文件 / 素材悬停在输入区上时高亮：底色 + 虚线描边，两种拖拽（HTML5 与修饰键手势）都走这里。
   虚线用伪元素画，outline 的圆角在各浏览器上不一致 */
.ap-input.is-drop {
  background: var(--c-accent-weak);
}

.ap-input::after {
  content: "";
  position: absolute;
  inset: 4px;
  border: 1px dashed transparent;
  border-radius: 10px;
  pointer-events: none;
  transition: border-color 0.15s ease;
}

.ap-input.is-drop::after {
  border-color: var(--c-accent);
}

/* 待发送附件缩略图 */
.ap-pending {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ap-pending-item {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--c-line-strong);
}

.ap-pending-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 粘贴的长文本：不是缩略图，是一张「文件卡」——图标 + 文件名 + 行数体积。
   覆盖掉方格的固定尺寸和 overflow，否则第二行会被裁掉 */
.ap-pending-item.is-text {
  display: flex;
  align-items: center;
  gap: 8px;
  width: auto;
  height: auto;
  max-width: 100%;
  padding: 7px 8px 7px 9px;
  border-radius: 10px;
  background: var(--c-surface-3);
  overflow: visible;
}

.ap-file-ico {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--c-text) 8%, transparent);
  color: var(--c-muted);
}

.ap-file-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ap-file-name {
  max-width: 176px;
  font-size: 12px;
  line-height: 1.35;
  color: var(--c-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ap-file-meta {
  font-size: 10.5px;
  line-height: 1.3;
  color: var(--c-muted);
}

.ap-file-del {
  flex: none;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  opacity: 0.65;
}

.ap-file-del:hover {
  opacity: 1;
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
}

.ap-pending-del {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  cursor: pointer;
}

/* 消息气泡里的附件缩略图 */
.ap-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}

.ap-attachment {
  width: 64px;
  height: 64px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--c-line);
  display: block;
}

.ap-attachment img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 视频 / 音频附件：格子里放名字，图本身在 input 目录里 */
.ap-pending-item video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ap-pending-kind {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  background: var(--c-surface-3);
  color: var(--c-muted);
  font-size: 11px;
}

.ap-pending-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 2px 4px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 9px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 上传中：压一层遮罩 + 转圈，避免用户以为已经可以发了 */
.ap-pending-loading {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.4);
}

.ap-pending-loading::after {
  content: "";
  width: 12px;
  height: 12px;
  border: 1.5px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  border-radius: 50%;
  animation: ap-spin 0.8s linear infinite;
}

@keyframes ap-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 气泡里的视频 / 音频附件：只列文件名 */
.ap-file-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}

.ap-file-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--c-text) 8%, transparent);
  color: var(--c-muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ap-file-chip svg {
  flex: none;
}

/* 气泡里的文本卡片：和待发送区同一套视觉，尺寸收一点。
   底色比气泡再抬 5%，边框用正文色的 14%——气泡改成中性灰之后，
   原来那条 --c-line 细边在中灰底上几乎看不见 */
.ap-file-card {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 100%;
  padding: 6px 9px 6px 8px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--c-text) 14%, transparent);
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
}

.ap-file-card .ap-file-name {
  max-width: 200px;
}

/* 左下角的「+」：点开是加文件菜单。
   菜单不挂在 wrap 上，而是浮到整个输入框上方——挂在 wrap 上会盖住输入框里的字 */
/* 加号按钮的定位容器：菜单相对它浮在按钮正上方、向右展开 */
.ap-plus-wrap {
  position: relative;
  flex: none;
}

/* 加文件：实底圆形按钮。透明背景在深色输入框里几乎看不见，
   做成有填充的圆钮，和右边发送按钮同高 */
.ap-plus {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
  color: var(--c-text);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-plus:hover,
.ap-plus.is-on {
  background: color-mix(in srgb, var(--c-text) 20%, transparent);
  color: var(--c-text);
}

/* 菜单展开时「+」转 45° 变成「×」：同一颗按钮表达开 / 关 */
.ap-plus.is-on {
  transform: rotate(45deg);
}

.ap-plus-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 12;
  min-width: 208px;
  padding: 4px;
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface);
  box-shadow: 0 12px 30px var(--c-shadow);
  /* 从按钮那一角长出来，和「+」转 45° 的动作同一个起点 */
  transform-origin: left bottom;
}

/* 菜单进出：淡入 + 上浮 + 轻微放大，比单纯淡入更有"从按钮弹出"的感觉 */
.ap-menu-enter-active,
.ap-menu-leave-active {
  transition: opacity 0.14s ease, transform 0.14s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-menu-enter-from,
.ap-menu-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.96);
}

.ap-plus-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.ap-plus-item:hover {
  background: var(--c-hover);
}

.ap-plus-item em {
  margin-left: auto;
  color: var(--c-muted);
  font-style: normal;
  font-size: 10.5px;
}

/* 输入框外壳：左下角加文件，右下角用量 / 模型 / 发送 */
.ap-field {
  --ap-bar-h: 44px; /* 底栏高度：按钮 28px + 上下内边距 8px×2 */
  position: relative;
}

.ap-textarea {
  display: block; /* 去掉行内元素底部那几像素基线间隙，底栏才能和边框对齐 */
  width: 100%;
  resize: none;
  /* 下内边距留出整条底栏：滚到底时最后一行停在底栏上方，不会钻到按钮底下 */
  padding: 9px 11px var(--ap-bar-h);
  border: 1px solid var(--c-line-strong);
  border-radius: 12px;
  background: var(--c-surface-3);
  color: var(--c-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  transition: border-color 0.15s;
}

.ap-textarea::placeholder {
  color: var(--c-muted);
}

.ap-textarea:focus {
  border-color: var(--c-accent);
}

/* 底栏：浮在输入框底部，从下往上渐隐。
   渐变不是为了好看——textarea 的下内边距只在「滚到最底」时保护最后一行，
   停在中间位置时文字照样会经过底部这条带。实色底会把字硬生生盖掉，
   渐变则让经过的文字自然淡出。和节点上提示词框（.panel-footer）同一套做法。
   pointer-events: none 让渐变区不挡文字的选择与滚动，只有按钮接收事件 */
.ap-field-bar {
  position: absolute;
  left: 1px;
  right: 1px;
  bottom: 1px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px;
  border-radius: 0 0 11px 11px;
  background: linear-gradient(
    to top,
    var(--c-surface-3) 0%,
    var(--c-surface-3) 54%,
    transparent 100%
  );
  pointer-events: none;
}

.ap-field-bar > * {
  pointer-events: auto;
}

.ap-field-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* 用量条的定位容器：浮层相对它居中，才能贴着用量条正上方展开 */
.ap-usage-wrap {
  position: relative;
  display: flex;
}

/* 上下文用量：一条细进度条 + 数字，点开看构成 */
.ap-usage {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 7px;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-text) 7%, transparent);
  color: var(--c-muted);
  font-family: inherit;
  font-size: 10.5px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.ap-usage:hover {
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
  color: var(--c-text);
}

.ap-usage-bar {
  width: 34px;
  height: 3px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--c-text) 14%, transparent);
  overflow: hidden;
}

.ap-usage-bar i {
  display: block;
  height: 100%;
  background: var(--c-accent);
  transition: width 0.2s;
}

.ap-usage-text {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 模型切换：底栏右侧的胶囊按钮 + 向上展开的弹层 */
.ap-msw {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
}

.ap-model {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  padding: 3px 8px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.ap-model-name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.ap-model:hover,
.ap-model.is-on {
  border-color: var(--c-accent);
  color: var(--c-text);
}

/* 弹层贴按钮上沿展开：底栏在最下面，往下展开会顶出面板 */
.ap-msw-pop {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 15;
  display: flex;
  flex-direction: column;
  width: 268px;
  max-height: 340px;
  padding: 8px;
  border: 1px solid var(--c-line-strong);
  border-radius: 12px;
  background: var(--c-surface);
  box-shadow: 0 14px 34px var(--c-shadow);
}

.ap-msw-search {
  flex: 0 0 auto;
  height: 28px;
  margin-bottom: 6px;
  padding: 0 8px;
  border: 1px solid var(--c-line-strong);
  border-radius: 8px;
  background: var(--c-surface-2);
  color: var(--c-text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
}

.ap-msw-search:focus {
  border-color: var(--c-accent);
}

.ap-msw-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.ap-msw-group + .ap-msw-group {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--c-line);
}

.ap-msw-group-name {
  padding: 3px 8px;
  color: var(--c-muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
}

.ap-msw-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

/* 名字过长时自己省略，别把右侧的小箭头挤出去 */
.ap-msw-item-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ap-msw-item-more {
  flex: 0 0 auto;
  color: var(--c-muted-2);
}

.ap-msw-item:hover .ap-msw-item-more {
  color: var(--c-text);
}

.ap-msw-item:hover {
  background: var(--c-hover);
}

.ap-msw-item.is-active {
  background: var(--c-accent-weak);
  color: var(--c-accent);
}

.ap-msw-none {
  padding: 6px 9px;
  color: var(--c-muted);
  font-size: 11.5px;
}

.ap-msw-more {
  flex: 0 0 auto;
  margin-top: 6px;
  padding: 6px 8px;
  border: 0;
  border-top: 1px solid var(--c-line);
  background: transparent;
  color: var(--c-accent);
  font-family: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}

/* 思考强度气泡：悬停模型行时浮在列表右侧 */
.ap-think-tip {
  position: fixed;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 208px;
  padding: 10px 11px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-surface-2);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
}

.ap-think-tip-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.ap-think-tip-title {
  /* 不能被右边的模型名挤成两行（「思考强 / 度」） */
  flex: 0 0 auto;
  white-space: nowrap;
  color: var(--c-text);
  font-size: 11px;
  font-weight: 600;
}

.ap-think-tip-model {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--c-muted-2);
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}

.ap-think-tip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.ap-think-tip-level {
  padding: 4px 10px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.ap-think-tip-level:hover {
  border-color: var(--c-border-strong);
  color: var(--c-text);
}

.ap-think-tip-level.is-active {
  border-color: color-mix(in srgb, var(--c-accent) 55%, transparent);
  background: var(--c-accent-weak);
  color: var(--c-accent);
}

.ap-think-tip-note {
  color: var(--c-muted-2);
  font-size: 10.5px;
  line-height: 1.45;
}

.ap-msw-more:hover {
  background: var(--c-hover);
}

/* 助手回复用的模型：气泡下方一行小字 */
.ap-msg-model {
  margin-top: 4px;
  padding-left: 2px;
  color: var(--c-muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  /* 时间跟在模型名后面同一行 */
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 用户消息的操作行：时间 + 复制按钮，挂在气泡下沿，悬停整条消息才出现 */
.ap-msg-acts {
  position: absolute;
  top: calc(100% + 3px);
  right: 2px;
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0;
  /* 隐藏时点不到，免得挡住下一条消息 */
  pointer-events: none;
  transition: opacity 0.12s;
  /* 热区（::after）是 .ap-msg 的最后一个子元素，默认会画在这一行上面、
     把复制按钮的点击吞掉；提一层让它压在热区之上 */
  z-index: 1;
}

/* 悬停热区：气泡下面那一带（放时间和复制按钮的地方）也算进 hover 范围。
   .ap-msg 的高度只到气泡底部，操作行在它外面 —— 没有这层垫子时，
   鼠标从气泡往下挪 3px 就掉出 .ap-msg，操作行瞬间隐藏，根本点不到复制。
   绝对定位，不占布局高度，也不会挡住下一条消息（离它还有 2px） */
.ap-msg.is-user::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 100%;
  height: 26px;
}

.ap-msg:hover .ap-msg-acts,
.ap-msg-acts:focus-within {
  opacity: 1;
  pointer-events: auto;
}

.ap-msg-act {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}

.ap-msg-act:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

/* 消息时间：用户那条在操作行里，助手那条跟在「技能 · 模型」后面 */
.ap-msg-time {
  color: var(--c-muted);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

/* 助手脚注里的时间平时不显示，悬停整条消息才露出来，
   不抢「技能 · 模型」的注意力 */
.ap-msg-model .ap-msg-time {
  opacity: 0;
  transition: opacity 0.12s;
}

.ap-msg:hover .ap-msg-model .ap-msg-time {
  opacity: 1;
}

/* 用量浮层：贴着用量条正上方展开（left:50% 对准它的中点，再用负 margin 拉回半个宽度）。
   宽度固定，所以负 margin 写死比 translateX 好——transform 留给进出动画 */
.ap-usage-pop {
  position: absolute;
  left: 50%;
  margin-left: -126px;
  bottom: calc(100% + 8px);
  z-index: 14;
  width: 252px;
  padding: 12px;
  border: 1px solid var(--c-line-strong);
  border-radius: 12px;
  background: var(--c-surface);
  box-shadow: 0 14px 34px var(--c-shadow);
  /* 从底部中点长出来，视觉上和用量条连着 */
  transform-origin: 50% 100%;
}

/* 弹出 / 收起：淡入 + 上浮一点点 + 轻微放大 */
.ap-pop-enter-active,
.ap-pop-leave-active {
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ap-pop-enter-from,
.ap-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}

.ap-usage-pop-title {
  color: var(--c-muted);
  font-size: 12px;
}

/* 大号百分比 + 具体用量同一行，百分比当主数字 */
.ap-usage-pop-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 3px;
}

.ap-usage-pop-pct {
  color: var(--c-text);
  font-size: 20px;
  font-weight: 500;
  line-height: 1.15;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.ap-usage-pop-sub {
  color: var(--c-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.ap-usage-seg {
  display: flex;
  gap: 2px;
  height: 7px;
  margin: 11px 0 10px;
  border-radius: 4px;
  overflow: hidden;
  background: color-mix(in srgb, var(--c-text) 10%, transparent);
}

.ap-usage-seg i,
.ap-usage-legend i {
  display: block;
}

.ap-usage-seg i {
  height: 100%;
  /* 占比很小时也留一丝可见宽度，不然整段直接消失 */
  min-width: 2px;
}

/* 三段各用一个色相：系统提示词紫、工具定义绿、对话消息琥珀。
   原来全是 accent 的三档深浅，挤在一起分不出来。
   项目里没有多色板（只有 accent 黄 + 灰阶），所以这里直接给三个中明度色——
   它们在 #14141a 和 #ffffff 两种底上都能读清，不用跟着主题换 */
.ap-usage-pop {
  --seg-system: #8b7cf6;
  --seg-tools: #10b981;
  --seg-messages: #f59e0b;
}

.ap-usage-seg .is-system,
.ap-usage-legend .is-system {
  background: var(--seg-system);
}

.ap-usage-seg .is-tools,
.ap-usage-legend .is-tools {
  background: var(--seg-tools);
}

.ap-usage-seg .is-messages,
.ap-usage-legend .is-messages {
  background: var(--seg-messages);
}

.ap-usage-legend {
  display: flex;
  flex-direction: column;
  gap: 7px;
  color: var(--c-muted);
  font-size: 12px;
}

.ap-usage-legend span {
  display: flex;
  align-items: center;
  gap: 7px;
}

.ap-usage-legend i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.ap-usage-legend b {
  margin-left: auto;
  color: var(--c-text);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.ap-send {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--c-accent);
  color: var(--c-on-accent);
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}

.ap-send:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ap-send:disabled {
  background: var(--c-line-strong);
  color: var(--c-muted);
  cursor: default;
}

/* ------------------------------------------------------------ 新建对话弹窗 */
.an {
  display: flex;
  flex-direction: column;
  gap: 14px;
  color: var(--c-text);
}

.an-row {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.an-label {
  color: var(--c-muted);
  font-size: 11.5px;
}

.an-input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface-3);
  color: var(--c-text);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}

.an-input:focus {
  border-color: var(--c-accent);
}

.an-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.an-btn {
  padding: 7px 14px;
  border: 1px solid var(--c-line-strong);
  border-radius: 9px;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.an-btn:hover {
  background: var(--c-hover);
}

.an-btn.is-primary {
  border-color: transparent;
  background: var(--c-accent);
  color: var(--c-on-accent);
  font-weight: 600;
}

.an-btn.is-primary:hover {
  filter: brightness(1.08);
}

/* ------------------------------------------------------------ 安装技能弹窗 */
.an-desc {
  margin: 0;
  color: var(--c-text);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.an-error {
  color: var(--c-danger);
  font-size: 11.5px;
  line-height: 1.5;
}

.an-modes {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.an-mode {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border: 1px solid var(--c-line-strong);
  border-radius: 9px;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.an-mode b {
  font-size: 12px;
}

.an-mode span {
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.45;
}

.an-mode.is-on {
  border-color: var(--c-accent);
  background: color-mix(in srgb, var(--c-accent) 10%, transparent);
}

/* 危险操作：跟对话窗一样只靠红字和描边，不铺一块实心红 */
.an-btn.is-danger {
  border-color: color-mix(in srgb, var(--c-danger) 45%, transparent);
  background: transparent;
  color: var(--c-danger);
  font-weight: 600;
}

.an-btn.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--c-danger) 12%, transparent);
  border-color: var(--c-danger);
}

.an-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

/* ------------------------------------------------------------ 技能 chip / 面板 */
/* 输入框上方常驻一行：左边是当前技能（可点 × 切回），右边是切换入口 */
.ap-skill-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 2px;
}

.ap-skill-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 72%;
  padding: 3px 7px;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: var(--c-surface-3);
  color: var(--c-text);
  font-size: 11.5px;
}

.ap-skill-ico {
  flex: none;
  color: var(--c-accent);
}

.ap-skill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ap-skill-x {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.ap-skill-x:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-skill-pick {
  margin-left: auto;
  padding: 3px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.ap-skill-pick:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

/* 敲 / 弹出的技能面板：浮在输入框正上方，和加号菜单同一套视觉。
   这里不滚：头部要一直停在顶上，只让下面的列表滚 */
.ap-skill-menu {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 13;
  padding: 5px;
  border: 1px solid var(--c-line-strong);
  border-radius: 12px;
  background: var(--c-surface);
  box-shadow: 0 14px 34px var(--c-shadow);
}

/* 技能列表：技能一多就自己滚，头部（选择技能 · 已安装 N 个）不动 */
.ap-skill-list {
  max-height: 244px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.ap-skill-menu-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px 6px;
  color: var(--c-muted);
  font-size: 11px;
}

.ap-skill-menu-head em {
  font-style: normal;
}

.ap-skill-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.ap-skill-item.is-active {
  background: var(--c-hover);
}

.ap-skill-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}

/* 编辑图标：钉在标题行最右边，不跟着文字跑 */
.ap-skill-edit {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
}

.ap-skill-edit:hover {
  background: var(--c-hover);
  color: var(--c-text);
}

.ap-skill-item-top i {
  color: var(--c-muted);
  font-style: normal;
  font-size: 10px;
}

/* 模式标签：叠加 / 替换 / 纯聊天。列表行和输入框上方的 chip 共用 */
.ap-skill-mode {
  flex: none;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, currentColor 38%, transparent);
  border-radius: 5px;
  color: var(--c-muted);
  font-style: normal;
  font-size: 10px;
  line-height: 14px;
  white-space: nowrap;
}

.ap-skill-item-top i.is-on {
  color: var(--c-accent);
}

.ap-skill-item-desc {
  color: var(--c-muted);
  font-size: 11.5px;
  line-height: 1.45;
}

.ap-skill-menu-empty {
  padding: 10px 8px;
  color: var(--c-muted);
  font-size: 12px;
}

/* ------------------------------------------------------------ 技能详情窗口 */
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

/* 切换技能的分隔线：老消息在新设置之前，视觉上切一刀 */
.ap-msg.is-divider {
  display: block;
  padding: 2px 0;
}

.ap-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--c-muted);
  font-size: 11px;
}

.ap-divider::before,
.ap-divider::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--c-line);
}

</style>