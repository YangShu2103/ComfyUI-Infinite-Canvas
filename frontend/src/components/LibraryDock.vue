<template>
  <div class="library-dock">
    <!-- 右上角圆角 tab：快捷键 / 提示词 / 资产库 / 日志 -->
    <div class="library-tabs">
      <!-- 常驻显存胶囊：菜单里打开开关才出现，排在所有胶囊左边 -->
      <div v-if="memPill" class="mem-pill" :title="memTip">
        <div class="mem-metric">
          <div class="mem-line">
            <span class="mem-label">显存</span>
            <span class="mem-value">{{ memText(memStats && memStats.vram) }}</span>
          </div>
          <span class="mem-track">
            <i :style="{ width: `${memPercent(memStats && memStats.vram)}%` }" />
          </span>
        </div>
        <div class="mem-metric">
          <div class="mem-line">
            <span class="mem-label">内存</span>
            <span class="mem-value">{{ memText(memStats && memStats.ram) }}</span>
          </div>
          <span class="mem-track">
            <i :style="{ width: `${memPercent(memStats && memStats.ram)}%` }" />
          </span>
        </div>
        <button
          class="mem-clean"
          type="button"
          :title="freeLabel"
          :disabled="freeState === 'busy'"
          @click.stop="freeMemory"
        >
          <!-- 清理成功短暂换成对勾，跟菜单里那行文案同步 -->
          <svg v-if="freeState === 'done'" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <!-- 扫帚：一眼能看出是「清理」，橡皮擦容易误读成删除 -->
          <svg v-else viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path
              fill="currentColor"
              d="M19.36 2.72L20.78 4.14L15.06 9.85C16.13 11.39 16.28 13.24 15.38 14.44L9.06 8.12C10.26 7.22 12.11 7.37 13.65 8.44L19.36 2.72M5.93 17.57C3.92 15.56 2.69 13.16 2.35 10.92L7.23 8.83L14.67 16.27L12.58 21.15C10.34 20.81 7.94 19.58 5.93 17.57Z"
            />
          </svg>
        </button>
      </div>
      <button
        class="lib-tab"
        :class="{ 'is-active': panel === 'shortcut' }"
        type="button"
        title="快捷键说明"
        @click="toggle('shortcut')"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <rect x="2" y="6" width="20" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="M6 10h1M10 10h1M14 10h1M18 10h.5M6 14h12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        快捷键
      </button>
      <button
        class="lib-tab"
        :class="{ 'is-active': panel === 'prompt' }"
        type="button"
        @click="toggle('prompt')"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path
            d="M4 6h16M4 12h10M4 18h13"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
        提示词
      </button>
      <button
        class="lib-tab"
        :class="{ 'is-active': panel === 'asset' }"
        type="button"
        @click="toggle('asset')"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2" />
          <circle cx="9" cy="10" r="1.6" fill="currentColor" />
          <path d="M4.5 18l5-5 4 4 2.5-2.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
        </svg>
        资产库
      </button>
      <button
        class="lib-tab"
        :class="{ 'is-active': panel === 'log' }"
        type="button"
        @click="toggle('log')"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path
            d="M4 7h3M4 12h3M4 17h3"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          />
          <path
            d="M11 7h9M11 12h9M11 17h6"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
        日志
      </button>

      <!-- 菜单胶囊：排在日志右边，弹层向下展开，复用原右下角菜单的内容 -->
      <div class="canvas-menu" @click.stop>
        <Transition name="cm-fade">
          <div v-if="menuOpen" class="cm-pop">
            <button class="cm-item" type="button" @click="switchTheme">
              <svg v-if="isLight" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="M20.5 15.2A8.5 8.5 0 0 1 8.8 3.5a8.5 8.5 0 1 0 11.7 11.7z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linejoin="round"
                />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6" />
                <path
                  d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                />
              </svg>
              <span>{{ isLight ? "暗色模式" : "亮色模式" }}</span>
            </button>
            <!-- 释放显存 + 右侧常驻胶囊开关：整行要放两个可点区域，所以外面用 div，不再是一个 button -->
            <div class="cm-item cm-row">
              <button
                class="cm-row-main"
                type="button"
                title="卸载已加载的模型并清空显存 / 内存缓存"
                :disabled="freeState === 'busy'"
                @click="freeMemory"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <rect x="7" y="7" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6" />
                  <path
                    d="M4 10h3M4 14h3M17 10h3M17 14h3M10 4v3M14 4v3M10 17v3M14 17v3"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linecap="round"
                  />
                </svg>
                <span>{{ freeLabel }}</span>
              </button>
              <button
                class="cm-switch"
                :class="{ 'is-on': memPill }"
                type="button"
                role="switch"
                :aria-checked="memPill"
                :title="memPill ? '收起右上角的显存胶囊' : '在右上角常驻显存 / 内存胶囊'"
                @click.stop="memPill = !memPill"
              >
                <span class="cm-switch-dot" />
              </button>
            </div>
            <button class="cm-item" type="button" @click.stop="toggleFlow">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="M3 14c2.5 0 2.5-4 5-4s2.5 4 5 4 2.5-4 5-4 2.5 4 3 4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>连线流光</span>
              <span class="cm-state">{{ flowOn ? "开" : "关" }}</span>
            </button>
            <button class="cm-item is-danger" type="button" @click="exitCanvas">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 12H3M6.5 8.5L3 12l3.5 3.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>退出画布</span>
            </button>
          </div>
        </Transition>
        <button
          class="cm-fab"
          :class="{ 'is-open': menuOpen }"
          type="button"
          title="菜单"
          aria-label="菜单"
          @click.stop="toggleMenu"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path
              d="M4 7h16M4 12h16M4 17h16"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          菜单
        </button>
      </div>
    </div>

    <!-- 右侧滑出面板 -->
    <Transition name="dock">
      <section
        v-if="panel"
        class="library-panel"
        :class="{
          'is-dragging': !!dragId,
          'is-wide': panel === 'asset',
          'is-shortcut': panel === 'shortcut',
        }"
        @wheel.stop
        @mousedown.stop
      >
        <!-- 快捷键说明：纯展示，不读写任何状态 -->
        <template v-if="panel === 'shortcut'">
          <ShortcutSheet :pinned="pinned" @toggle-pin="pinned = !pinned" @close="close" />
        </template>

        <!-- 提示词 -->
        <template v-else-if="panel === 'prompt'">
          <header class="lib-head">
            <div class="lib-head-main">
              <button
                class="lib-pin"
                :class="{ 'is-on': pinned }"
                type="button"
                :title="pinned ? '取消常驻' : '常驻面板'"
                @click.stop="pinned = !pinned"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                  <path d="M12 17v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                  <path
                    d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <span class="lib-title">提示词</span>
            </div>
            <span class="lib-count">{{ filteredPrompts.length }} / {{ prompts.length }} 条</span>
          </header>

          <!-- 类型筛选：同时是拖放目标，把条目拖到某个类型上就改类型 -->
          <div class="prompt-types">
            <button
              v-for="tab in promptTabs"
              :key="tab.value"
              class="prompt-type"
              :class="{
                'is-active': promptType === tab.value,
                'is-drop': typeDrop === tab.value && !!tab.value,
              }"
              type="button"
              @click="promptType = tab.value"
              @dragover.prevent="onTypeDragOver($event, tab.value)"
              @dragleave="onTypeDragLeave($event, tab.value)"
              @drop.prevent.stop="onTypeDrop($event, tab.value)"
            >
              {{ tab.label }}<span class="prompt-type-count">{{ tab.count }}</span>
            </button>
          </div>

          <div class="lib-list">
            <article
              v-for="item in filteredPrompts"
              :key="item.id"
              class="prompt-item"
              :class="{
                'is-dragging': dragId === item.id,
                'is-drop-before': dropId === item.id && !dropAfter,
                'is-drop-after': dropId === item.id && dropAfter,
              }"
              draggable="true"
              @dblclick="onPromptClick(item)"
              @mousedown="onItemMouseDown"
              @dragstart="onPromptDragStart($event, item)"
              @dragover.prevent="onPromptDragOver($event, item)"
              @dragend="resetDrag"
              @drop.prevent.stop="onPromptDrop($event, item)"
            >
              <div class="prompt-name-row">
                <input
                  v-if="editingId === item.id"
                  ref="nameInputEl"
                  v-model="nameDraft"
                  class="prompt-name-input"
                  maxlength="60"
                  placeholder="未命名"
                  spellcheck="false"
                  @click.stop
                  @dblclick.stop
                  @keydown.enter.prevent="$event.target.blur()"
                  @keydown.esc.prevent="cancelRename($event)"
                  @blur="saveName(item)"
                />
                <button
                  v-else
                  class="prompt-name"
                  type="button"
                  :title="`${item.name || '未命名'} · 双击改名`"
                  @click.stop
                  @dblclick.stop="startRename(item)"
                >
                  {{ item.name || "未命名" }}
                </button>
                <span class="prompt-type-tag">{{ item.type || "通用" }}</span>
              </div>
              <p class="prompt-text">{{ item.text }}</p>
              <button class="item-del" type="button" title="删除" @click.stop="removePrompt(item)">
                ×
              </button>
            </article>
            <p v-if="!filteredPrompts.length" class="lib-empty">
              {{ prompts.length ? "这个类型下还没有提示词" : "还没有收藏的提示词" }}
            </p>
          </div>

          <!-- 底部收藏框：上方类型 + 名称，下方内容，收藏按钮压在文本框右下角 -->
          <div class="lib-compose">
            <div class="compose-box">
              <div class="compose-head">
                <select v-model="draftType" class="compose-type">
                  <option v-for="type in PROMPT_TYPES" :key="type" :value="type">{{ type }}</option>
                </select>
                <input
                  v-model="draftName"
                  class="compose-name"
                  maxlength="60"
                  placeholder="未命名"
                  spellcheck="false"
                />
              </div>
              <div class="compose-text-wrap">
                <textarea
                  v-model="draft"
                  class="compose-text"
                  placeholder="输入要收藏的提示词…"
                  spellcheck="false"
                  @keydown.ctrl.enter.prevent="addPrompt"
                  @keydown.meta.enter.prevent="addPrompt"
                />
                <button
                  class="compose-save"
                  type="button"
                  :disabled="!draft.trim() || saving"
                  @click="addPrompt"
                >
                  {{ saving ? "保存中" : "收藏" }}
                </button>
              </div>
            </div>
          </div>

          <footer class="lib-foot">
            {{ footerHint }}
          </footer>
        </template>

        <!-- 资产库：上方收藏管理（分类树 + 收藏素材），下方最近产出 -->
        <template v-else-if="panel === 'asset'">
          <header class="lib-head">
            <div class="lib-head-main">
              <button
                class="lib-pin"
                :class="{ 'is-on': pinned }"
                type="button"
                :title="pinned ? '取消常驻' : '常驻面板'"
                @click.stop="pinned = !pinned"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                  <path d="M12 17v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                  <path
                    d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <span class="lib-title">资产库</span>
            </div>
            <!-- 上方范围：当前画布的收藏 / 所有画布的收藏 -->
            <div class="lib-switch">
              <button
                type="button"
                :class="{ 'is-active': scope === 'current' }"
                @click="setScope('current')"
              >
                当前画布
              </button>
              <button type="button" :class="{ 'is-active': scope === 'all' }" @click="setScope('all')">
                全部画布
              </button>
            </div>
          </header>

          <!-- 上：收藏管理 -->
          <section class="manage-box">
            <div class="manage-head">
              <span class="manage-title">收藏资产</span>
              <span class="manage-hint">{{ activeLabel || "未选择分类" }}</span>
              <button
                class="manage-btn"
                type="button"
                title="在选中的分类下新建子分类"
                @click="createFolder(null)"
              >
                ＋ 分类
              </button>
            </div>
            <div class="manage-body">
              <aside class="manage-tree" @wheel.stop>
                <div
                  v-for="row in flatTree"
                  :key="row.path"
                  class="tree-row"
                  :data-row-path="row.path"
                  :class="{
                    'is-active': activePath === row.path,
                    'is-drop': !!row.path && dropPath === row.path,
                  }"
                  :style="{ paddingLeft: `${4 + row.depth * 12}px` }"
                  @click="selectFolder(row)"
                  @dragover.prevent="onFolderDragOver(row)"
                  @dragleave="onFolderDragLeave(row)"
                  @drop.prevent.stop="onFolderDrop($event, row)"
                >
                  <button
                    class="tree-caret"
                    type="button"
                    :disabled="!row.children.length || row.root"
                    @click.stop="toggleFolder(row)"
                  >
                    {{ row.children.length ? (row.root || expanded.has(row.path) ? "▾" : "▸") : "·" }}
                  </button>
                  <span class="tree-label">
                    <span class="tree-name" :title="row.path">{{ row.label }}</span>
                    <span v-if="row.orphan" class="tree-orphan">已删除</span>
                  </span>
                  <span class="tree-count">{{ row.count }}</span>
                  <span class="tree-tools">
                    <!-- 画布已删除：只能整目录删掉，不再提供「新建子分类」 -->
                    <button
                      v-if="row.orphan"
                      class="is-danger"
                      type="button"
                      title="删除这个画布的全部收藏"
                      @click.stop="removeFolder(row)"
                    >
                      <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true">
                        <path
                          d="M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </button>
                    <template v-else>
                      <button type="button" title="新建子分类" @click.stop="createFolder(row)">＋</button>
                      <template v-if="!row.root">
                        <button type="button" title="重命名分类" @click.stop="renameFolder(row)">✎</button>
                        <button type="button" title="删除分类" @click.stop="removeFolder(row)">×</button>
                      </template>
                    </template>
                  </span>
                </div>
                <p v-if="!flatTree.length" class="tree-empty">
                  {{
                    scope === "current"
                      ? currentCanvasId
                        ? "还没有收藏分类"
                        : "先打开一个画布"
                      : "还没有收藏"
                  }}
                </p>
              </aside>
              <div
                class="manage-grid"
                :class="{ 'is-drop': dropPath === GRID_DROP }"
                @wheel="closePreview"
                @dragover.prevent="onGridDragOver"
                @dragleave="onGridDragLeave"
                @drop.prevent.stop="onGridDrop"
              >
                <div
                  v-for="file in propAssets"
                  :key="assetKey(file)"
                  class="asset-cell"
                  :data-key="assetKey(file)"
                  draggable="true"
                  :title="file.filename"
                  @dragstart="onPropertyDragStart($event, file)"
                  @contextmenu.prevent="openFileMenu($event, file)"
                  @mouseenter="openPreview($event, file)"
                  @mouseleave="closePreview"
                >
                  <img
                    v-if="showThumb(file)"
                    :src="thumbUrl(file)"
                    loading="lazy"
                    decoding="async"
                    alt=""
                    @error="markThumbFailed(file)"
                  />
                  <span v-else class="asset-ext">{{ extOf(file.filename) }}</span>
                  <span v-if="file.category === 'video'" class="asset-badge">▶</span>
                  <span v-else-if="file.category === 'audio'" class="asset-badge is-audio">♪</span>
                  <span class="asset-name">{{ file.filename }}</span>
                  <button class="asset-del" type="button" title="删除" @click.stop="removePropertyFile(file)">
                    ×
                  </button>
                </div>
                <p v-if="!propAssets.length" class="lib-empty">
                  {{
                    propLoading
                      ? "加载中…"
                      : flatTree.length
                        ? "这个分类下还没有收藏的素材"
                        : "先打开一个画布"
                  }}
                </p>
              </div>
            </div>
          </section>

          <!-- 上下两区的分隔条：拖动调整高度 -->
          <div
            class="manage-split"
            :class="{ 'is-dragging': splitting }"
            title="拖动调整两区高度"
            @pointerdown.prevent="startSplit"
          >
            <span class="manage-split-grip"></span>
          </div>

          <!-- 下：最近产出（output 目录，滚到底继续加载） -->
          <section class="recent-box">
            <div class="manage-head">
              <span class="manage-title">最新素材</span>
              <span v-if="total" class="manage-hint">{{ assets.length }} / {{ total }}</span>
              <div class="lib-switch">
                <button type="button" :class="{ 'is-active': kind === 'input' }" @click="setKind('input')">
                  input
                </button>
                <button type="button" :class="{ 'is-active': kind === 'output' }" @click="setKind('output')">
                  output
                </button>
              </div>
              <button class="manage-btn" type="button" @click="openAllAssets">查看全部</button>
            </div>

            <div class="lib-cats">
              <button
                v-for="cat in CATEGORIES"
                :key="cat.value"
                type="button"
                class="lib-cat"
                :class="{ 'is-active': category === cat.value }"
                @click="setCategory(cat.value)"
              >
                {{ cat.label }}
              </button>
            </div>

            <div
              ref="gridEl"
              class="asset-grid is-recent"
              :style="recentGridStyle"
              @scroll="onGridScroll"
              @wheel="closePreview"
            >
              <div
                v-for="(file, index) in assets"
                :key="assetKey(file)"
                class="asset-cell"
                :class="{ 'is-selected': selectedKeys.has(assetKey(file)) }"
                :data-key="assetKey(file)"
                draggable="true"
                :title="file.filename"
                @click="onAssetClick($event, file, index)"
                @dragstart="onAssetDragStart($event, file)"
                @contextmenu.prevent="collectRecent(file)"
                @mouseenter="openPreview($event, file)"
                @mouseleave="closePreview"
              >
                <img
                  v-if="showThumb(file)"
                  :src="thumbUrl(file)"
                  loading="lazy"
                  decoding="async"
                  alt=""
                  @error="markThumbFailed(file)"
                />
                <span v-else class="asset-ext">{{ extOf(file.filename) }}</span>
                <span v-if="file.category === 'video'" class="asset-badge">▶</span>
                <span v-else-if="file.category === 'audio'" class="asset-badge is-audio">♪</span>
                <span class="asset-name">{{ file.filename }}</span>
              </div>
              <p v-if="loadingMore" class="lib-more">加载中…</p>
              <p v-else-if="assets.length && !hasMore" class="lib-more">
                已加载全部 {{ total }} 个
              </p>
              <p v-if="!assets.length" class="lib-empty">
                {{ loading ? "加载中…" : "这个目录里还没有素材" }}
              </p>
            </div>
          </section>

          <footer class="lib-foot">
            把下方素材拖到左边分类即可收藏；从收藏拖到画布上可直接使用
          </footer>

          <!-- 收藏素材的右键菜单：重命名 / 删除 -->
          <Teleport to="body">
            <div
              v-if="fileMenu"
              class="file-menu-mask"
              @pointerdown.self="fileMenu = null"
              @contextmenu.prevent="fileMenu = null"
              @wheel.passive="fileMenu = null"
            >
              <div class="file-menu" :style="{ left: `${fileMenu.x}px`, top: `${fileMenu.y}px` }">
                <button type="button" @click="renamePropertyFile(fileMenu.file)">重命名</button>
                <button
                  type="button"
                  class="is-danger"
                  @click="removePropertyFile(fileMenu.file)"
                >
                  删除
                </button>
              </div>
            </div>
          </Teleport>
        </template>

        <!-- 任务队列日志 -->
        <template v-else>
          <header class="lib-head">
            <div class="lib-head-main">
              <button
                class="lib-pin"
                :class="{ 'is-on': pinned }"
                type="button"
                :title="pinned ? '取消常驻' : '常驻面板'"
                @click.stop="pinned = !pinned"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                  <path d="M12 17v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                  <path
                    d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <span class="lib-title">任务队列</span>
            </div>
            <span class="lib-count" v-if="running.length || pending.length">
              {{ running.length }} 运行 · {{ pending.length }} 排队
            </span>
            <span class="lib-count" v-else-if="history.length">{{ history.length }} 条</span>
            <div class="lib-switch">
              <button type="button" :disabled="historyLoading" @click="loadHistory">刷新</button>
            </div>
          </header>

          <div class="lib-list history-list">
            <!-- 队列里还没跑完的任务：正在运行 / 排队中 -->
            <section v-if="running.length || pending.length" class="history-group">
              <h4 class="history-day">进行中</h4>
              <article
                v-for="item in running"
                :key="`run-${item.promptId}`"
                class="history-item"
              >
                <div class="history-thumb is-spinning"><span>↻</span></div>
                <div class="history-body">
                  <p class="history-name">正在执行…</p>
                  <p class="history-meta">运行中 · {{ shortId(item.promptId) }}</p>
                </div>
                <button
                  class="history-stop"
                  type="button"
                  title="停止这个任务"
                  :disabled="!!abortingId"
                  @click="abortTask(item)"
                >
                  ×
                </button>
              </article>
              <article
                v-for="item in pending"
                :key="`wait-${item.promptId}`"
                class="history-item"
              >
                <div class="history-thumb"><span>{{ item.position }}</span></div>
                <div class="history-body">
                  <p class="history-name">排队中</p>
                  <p class="history-meta">第 {{ item.position }} 位 · {{ shortId(item.promptId) }}</p>
                </div>
                <button
                  class="history-stop"
                  type="button"
                  title="从队列移出"
                  :disabled="!!abortingId"
                  @click="abortTask(item)"
                >
                  ×
                </button>
              </article>
            </section>

            <section v-for="group in historyGroups" :key="group.label" class="history-group">
              <h4 class="history-day">{{ group.label }}</h4>
              <article
                v-for="item in group.items"
                :key="item.promptId"
                class="history-item"
                @mouseenter="openHistoryPreview($event, item)"
                @mouseleave="closePreview"
              >
                <div class="history-thumb">
                  <img
                    v-if="historyThumb(item)"
                    :src="historyThumb(item)"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    @error="markHistoryThumbFailed(item)"
                  />
                  <span v-else>{{ historyExt(item) }}</span>
                </div>
                <div class="history-body">
                  <p class="history-name">{{ historyTitle(item) }}</p>
                  <p v-if="item.error" class="history-meta is-error">
                    {{ historyMeta(item) }} · {{ item.error }}
                  </p>
                  <p v-else class="history-meta">{{ historyMeta(item) }}</p>
                </div>
              </article>
            </section>
            <p v-if="!history.length && !running.length && !pending.length" class="lib-empty">
              {{ historyLoading ? "加载中…" : historyError || "还没有跑过的任务" }}
            </p>
          </div>

          <footer class="lib-foot">
            来自 ComfyUI 的队列历史，重启 ComfyUI 后会清空
          </footer>
        </template>

        <!-- 悬停素材/任务时的快速预览气泡 -->
        <Teleport to="body">
          <div
            v-if="previewCard"
            class="preview-bubble"
            :style="{
              left: `${previewCard.x}px`,
              top: `${previewCard.y}px`,
              width: previewCard.ready ? `${previewCard.width}px` : 'auto',
              height: previewCard.ready ? `${previewCard.height}px` : 'auto',
              visibility: previewCard.ready ? 'visible' : 'hidden',
            }"
          >
            <video
              v-if="previewCard.file.category === 'video'"
              :src="assetUrl(previewCard.file)"
              autoplay
              muted
              loop
              playsinline
              @loadedmetadata="fitPreview"
            />
            <img
              v-else-if="previewCard.file.category === 'photo'"
              :src="thumbUrl(previewCard.file, 640)"
              @load="fitPreview"
            />
            <div v-else class="preview-bubble-audio">音频</div>
            <span class="preview-bubble-name">{{ previewCard.file.filename }}</span>
          </div>
        </Teleport>
      </section>
    </Transition>
  </div>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { FILE_ASSET_DRAG_TYPE, PROMPT_DRAG_TYPE, useLibrary } from "../composables/useLibrary.js";
import { openDialog } from "../stores/dialogs.js";
import { toast } from "../composables/useToast.js";
import { useTheme } from "../composables/useTheme.js";
import ShortcutSheet from "./ShortcutSheet.vue";

const { isLight, toggleTheme } = useTheme();
const graph = inject("canvasGraph");

// 菜单胶囊里的开关与动作：和原 CanvasMenu 保持一致
const flowOn = computed(() => graph?.edgeFlow?.value !== false);
function toggleFlow() {
  graph?.toggleEdgeFlow?.();
}

// 被嵌进 ComfyUI 弹窗时通知外层关闭；直接打开页面（本地调试）时退回上一页或 ComfyUI 首页
const embedded = ref(false);

const freeState = ref("idle");
let freeTimer = null;
const freeLabel = computed(
  () =>
    ({
      idle: "释放显存",
      busy: "正在释放…",
      done: "显存已释放",
      error: "释放失败",
    })[freeState.value]
);

async function freeMemory() {
  if (freeState.value === "busy") return;
  freeState.value = "busy";
  clearTimeout(freeTimer);
  try {
    const response = await fetch("/infinite_canvas/api/free", { method: "POST" });
    if (!response.ok) throw new Error(String(response.status));
    freeState.value = "done";
    // 清理完数字要立刻降下来，不等下一次轮询
    if (memPill.value) loadMemStats();
  } catch {
    freeState.value = "error";
  }
  freeTimer = setTimeout(() => {
    freeState.value = "idle";
  }, 2000);
}

// ------------------------------------------------------------ 显存 / 内存胶囊
// 开启后常驻在右上角胶囊行最左边，每 3 秒问一次后端（后端转发 ComfyUI /system_stats）
const MEM_PILL_KEY = "infinite-canvas:mem-pill";
const MEM_POLL_MS = 3000;
const GB = 1024 ** 3;

const memPill = ref(localStorage.getItem(MEM_PILL_KEY) === "1");
// null = 还没拿到数据；memError = 这次请求失败，胶囊显示「—」
const memStats = ref(null);
const memError = ref(false);
let memTimer = null;

function memPercent(part) {
  if (!part || !part.total) return 0;
  return Math.min(100, Math.max(0, (part.used / part.total) * 100));
}

function gbText(bytes) {
  return `${(bytes / GB).toFixed(1)}G`;
}

function memText(part) {
  if (memError.value) return "—";
  // 首次还没回来：占位，避免胶囊宽度跳一下
  if (!part) return "…";
  // 没有显存的设备（纯 CPU / 部分 MPS）后端会给 total = 0
  if (!part.total) return "—";
  return `${gbText(part.used)} / ${gbText(part.total)}`;
}

const memTip = computed(() => {
  if (memError.value) return "读不到 ComfyUI 的显存 / 内存占用";
  if (!memStats.value) return "正在读取 ComfyUI 的显存 / 内存占用";
  const { vram, ram } = memStats.value;
  return `ComfyUI 已用显存 ${gbText(vram.used)} / ${gbText(vram.total)}，已用内存 ${gbText(ram.used)} / ${gbText(ram.total)}`;
});

async function loadMemStats() {
  try {
    const response = await fetch("/infinite_canvas/api/system-stats");
    if (!response.ok) throw new Error(String(response.status));
    memStats.value = await response.json();
    memError.value = false;
  } catch {
    memError.value = true;
  }
}

function stopMemTimer() {
  clearInterval(memTimer);
  memTimer = null;
}

function startMemTimer() {
  stopMemTimer();
  if (memPill.value) {
    loadMemStats();
    // 页面在后台只保留定时器空转，切回前台再补一次，避免白请求
    memTimer = setInterval(() => {
      if (!document.hidden) loadMemStats();
    }, MEM_POLL_MS);
  }
}

function onVisibilityChange() {
  if (memPill.value && !document.hidden) loadMemStats();
}

watch(memPill, (on) => {
  localStorage.setItem(MEM_PILL_KEY, on ? "1" : "0");
  startMemTimer();
});

function switchTheme() {
  toggleTheme();
}

function exitCanvas() {
  closeMenu();
  if (embedded.value) {
    window.parent.postMessage({ type: "infinite-canvas:close" }, window.location.origin);
    return;
  }
  if (document.referrer) {
    window.history.back();
    return;
  }
  // 没有来源页（比如直接输入地址打开）就回 ComfyUI 首页
  window.location.href = "/";
}

const { panel, menuOpen, targetCount, toggle, close, toggleMenu, closeMenu, insertPrompt, captureActive, promptsVersion } =
  useLibrary();

// 销钉：开启后点击画布不收起面板，状态记在浏览器本地
const PIN_KEY = "infinite-canvas:dock-pinned";
const pinned = ref(localStorage.getItem(PIN_KEY) !== "0");
watch(pinned, (value) => {
  localStorage.setItem(PIN_KEY, value ? "1" : "0");
});

function onDocPointerDown(event) {
  // 点菜单胶囊外部时收起菜单面板
  if (menuOpen.value && event.target instanceof Element && !event.target.closest(".canvas-menu")) {
    closeMenu();
  }
  if (!panel.value || pinned.value) return;
  // 右键菜单是 Teleport 到 body 的，点它不算点到面板外面
  if (event.target instanceof Element && event.target.closest(".library-dock, .file-menu-mask")) {
    return;
  }
  close();
}

// 画布节点右键「收藏资产」写入后由 App 派发：面板开着就刷新树和素材
function onAssetsChanged(event) {
  const detail = event.detail || {};
  if (detail.error) toast.error(detail.error);
  else toast(`已收藏到 ${String(detail.path || "").split("/").pop() || "分类"}`);
  if (panel.value !== "asset") return;
  currentCanvasId.value = readCanvasId();
  loadPropertyTree();
}

onMounted(() => {
  embedded.value = window.self !== window.top;
  document.addEventListener("pointerdown", onDocPointerDown, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("infinite-canvas:assets-changed", onAssetsChanged);
  window.addEventListener("infinite-canvas:canvas-switched", onCanvasSwitched);
  window.addEventListener("infinite-canvas:canvases-changed", onCanvasesChanged);
  window.addEventListener("infinite-canvas:library-collect", onLibraryCollect);
  window.addEventListener("infinite-canvas:library-collect-hover", onLibraryCollectHover);
  if (memPill.value) startMemTimer();
});

// 切换 / 新建画布：面板常驻时也得跟着换成新画布的分类和收藏
function onCanvasSwitched() {
  resetTreeState();
  currentCanvasId.value = readCanvasId();
  loadCanvasTitles();
  if (panel.value === "asset") loadPropertyTree();
}

// 画布列表变了（新建 / 改名 / 删除）：树根上的画布名要跟着刷新
function onCanvasesChanged() {
  loadCanvasTitles();
  if (panel.value !== "asset") return;
  // 删掉的是当前画布时，退回第一个
  currentCanvasId.value = readCanvasId();
  loadPropertyTree();
}

const footerHint = computed(() => {
  if (!targetCount.value) return "未选中节点时，双击条目会复制到剪贴板";
  if (targetCount.value === 1) return "双击条目插入到选中的节点（框内全选可整段替换）";
  return `双击条目会同时插入到选中的 ${targetCount.value} 个节点`;
});

// 没有可写入的节点时，点击条目复制到剪贴板，结果走全局提示
async function onPromptClick(item) {
  const result = await insertPrompt(item.text);
  if (result === "copied") toast("已复制到剪贴板");
  else if (result === "failed") toast.error("复制失败，请手动选择文本");
}

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("infinite-canvas:assets-changed", onAssetsChanged);
  window.removeEventListener("infinite-canvas:library-collect", onLibraryCollect);
  window.removeEventListener("infinite-canvas:library-collect-hover", onLibraryCollectHover);
  clearTimeout(freeTimer);
  stopMemTimer();
  stopHistoryTimer();
  closeHistorySocket();
});

const prompts = ref([]);
// 提示词类型：目前固定三种，老数据没有 type 时按「通用」处理
const PROMPT_TYPES = ["通用", "风格模块", "反推模版"];
const promptType = ref("通用");
const draftType = ref("通用");
const draftName = ref("");
const draft = ref("");
const saving = ref(false);
// 正在重命名的那条提示词，以及输入框里的临时名称
const editingId = ref("");
const nameDraft = ref("");
const nameInputEl = ref(null);

const promptTabs = computed(() => {
  const countOf = (type) =>
    prompts.value.filter((item) => (item.type || "通用") === type).length;
  // 「全部」放在最后，三种类型按通用 → 风格模块 → 反推模版排列
  return [
    ...PROMPT_TYPES.map((type) => ({ value: type, label: type, count: countOf(type) })),
    { value: "", label: "全部", count: prompts.value.length },
  ];
});

const filteredPrompts = computed(() =>
  promptType.value
    ? prompts.value.filter((item) => (item.type || "通用") === promptType.value)
    : prompts.value
);

// ------------------------------------------------------------ 拖拽排序 / 改类型
const dragId = ref("");
const dropId = ref("");
const dropAfter = ref(false);
const typeDrop = ref("");

function onPromptDragStart(event, item) {
  // 改名输入框里不启动拖拽，否则选词会被拖走
  if (editingId.value === item.id) {
    event.preventDefault();
    return;
  }
  dragId.value = item.id;
  dropId.value = "";
  typeDrop.value = "";
  // 允许拖到画布/节点上（copy）与面板内排序（move）两种落点
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("text/plain", item.id);
  // 画布和节点读这份数据：把提示词内容直接带过去，不依赖面板状态
  event.dataTransfer.setData(
    PROMPT_DRAG_TYPE,
    JSON.stringify({
      id: item.id,
      name: item.name || "",
      text: item.text || "",
      type: item.type || "通用",
    })
  );
  // 自定义拖拽影子：一张小卡片（名称 + 类型），热点放在顶部正中，
  // 卡片显示在光标正下方，既不挡光标也不挡类型胶囊
  const ghost = document.createElement("div");
  ghost.style.cssText =
    "position:fixed;top:-200px;left:-200px;width:190px;height:66px;pointer-events:none;";
  const card = document.createElement("div");
  card.style.cssText =
    "position:absolute;left:20px;top:20px;width:150px;height:30px;box-sizing:border-box;display:flex;align-items:center;gap:6px;padding:0 10px;border:1px solid var(--c-accent);border-radius:8px;background:var(--c-surface-3);color:var(--c-text);font-size:11px;box-shadow:0 6px 16px rgba(0,0,0,0.35);overflow:hidden;white-space:nowrap;";
  const name = document.createElement("span");
  name.style.cssText =
    "flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:600;";
  name.textContent = item.name || item.text.slice(0, 18) || "提示词";
  const tag = document.createElement("span");
  tag.style.cssText =
    "flex:0 0 auto;height:16px;padding:0 6px;border-radius:999px;background:var(--c-accent-weak);color:var(--c-accent-ink);font-size:10px;line-height:16px;";
  tag.textContent = item.type || "通用";
  card.append(name, tag);
  ghost.appendChild(card);
  document.body.appendChild(ghost);
  event.dataTransfer.setDragImage(ghost, 95, 0);
  requestAnimationFrame(() => ghost.remove());
}

function onPromptDragOver(event, item) {
  if (!dragId.value || dragId.value === item.id) {
    dropId.value = "";
    return;
  }
  event.dataTransfer.dropEffect = "move";
  const rect = event.currentTarget.getBoundingClientRect();
  dropAfter.value = event.clientY > rect.top + rect.height / 2;
  dropId.value = item.id;
  typeDrop.value = "";
}

function resetDrag() {
  dragId.value = "";
  dropId.value = "";
  typeDrop.value = "";
}

async function onPromptDrop(event, item) {
  const movingId = dragId.value;
  const after = dropAfter.value;
  resetDrag();
  if (!movingId || movingId === item.id) return;
  await reorderPrompt(movingId, item.id, after);
}

async function reorderPrompt(movingId, targetId, after) {
  const list = prompts.value.slice();
  const from = list.findIndex((entry) => entry.id === movingId);
  if (from < 0) return;
  const [moved] = list.splice(from, 1);
  let to = list.findIndex((entry) => entry.id === targetId);
  if (to < 0) to = list.length;
  if (after) to += 1;
  list.splice(to, 0, moved);
  prompts.value = list;
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: list.map((entry) => entry.id) }),
    });
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 保存失败保持本地顺序，下次打开面板会重新拉取
  }
}

function onTypeDragOver(event, value) {
  if (!dragId.value || !value) {
    typeDrop.value = "";
    return;
  }
  event.dataTransfer.dropEffect = "move";
  typeDrop.value = value;
  dropId.value = "";
}

function onTypeDragLeave(event, value) {
  if (typeDrop.value === value) typeDrop.value = "";
}

async function onTypeDrop(event, value) {
  const movingId = dragId.value;
  resetDrag();
  if (!movingId || !value) return;
  const item = prompts.value.find((entry) => entry.id === movingId);
  if (!item || (item.type || "通用") === value) return;
  await changePromptType(item, value);
}

async function changePromptType(item, type) {
  prompts.value = prompts.value.map((entry) =>
    entry.id === item.id ? { ...entry, type } : entry
  );
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type }),
      }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 失败时保留本地修改，下次打开面板会重新拉取
  }
}

// 下方默认看 output（产出），可以切到 input
const kind = ref("output");
// 二级分类：全部 / 图片 / 视频 / 音频
// 文本不在这里出现：画布里的资产库只放能拖出来建节点的媒体，
// 文本的管理和预览都放到「资产管理」对话框里
const CATEGORIES = [
  { value: "all", label: "全部" },
  { value: "photo", label: "图片" },
  { value: "video", label: "视频" },
  { value: "audio", label: "音频" },
];
const category = ref("all");
// 下方「最新素材」一次拉一页，滚到底自动加载下一页
const PAGE_LIMIT = 60;
const assets = ref([]);
const total = ref(0);
const loading = ref(false);
const loadingMore = ref(false);
const exhausted = ref(false);
const gridEl = ref(null);
const hasMore = computed(() => !exhausted.value && assets.value.length < total.value);

// ---------------------------------------------------------------- 上下两区高度
// 拖动分隔条调整「收藏资产」和「最新素材」的高度，结果记在浏览器里
const SPLIT_KEY = "infinite-canvas:asset-split";
const MIN_RECENT_H = 96;
// 0 表示用默认的两行网格高度
const recentHeight = ref(0);
const splitting = ref(false);
const recentGridStyle = computed(() =>
  recentHeight.value ? { height: `${recentHeight.value}px`, aspectRatio: "auto" } : {}
);

function readSplit() {
  try {
    const saved = Number(localStorage.getItem(SPLIT_KEY));
    if (Number.isFinite(saved) && saved >= MIN_RECENT_H) recentHeight.value = Math.round(saved);
  } catch {
    /* 隐私模式下忽略 */
  }
}

function saveSplit() {
  try {
    localStorage.setItem(SPLIT_KEY, String(recentHeight.value || 0));
  } catch {
    /* 隐私模式下忽略 */
  }
}

// 下方最多占到面板底部留出上方 250px，避免把收藏区压没
function maxRecentHeight() {
  const panel = gridEl.value?.closest(".library-panel");
  const height = panel?.getBoundingClientRect().height || 500;
  return Math.max(MIN_RECENT_H, height - 250);
}

function startSplit(event) {
  const grid = gridEl.value;
  if (!grid) return;
  splitting.value = true;
  const startY = event.clientY;
  const startH = grid.getBoundingClientRect().height;
  document.body.style.cursor = "row-resize";
  document.body.style.userSelect = "none";

  const onMove = (moveEvent) => {
    const next = Math.round(startH - (moveEvent.clientY - startY));
    recentHeight.value = Math.min(Math.max(next, MIN_RECENT_H), maxRecentHeight());
  };
  const onUp = () => {
    splitting.value = false;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    saveSplit();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

readSplit();

function openAllAssets() {
  closePreview();
  openDialog("assets");
}

// ---------------------------------------------------------------- 收藏资产（property）
// 收藏按「property/<画布 id>/<分类>/…」用文件夹管理，分类树由后端返回
const LAST_CANVAS_KEY = "infinite-canvas:last";
// current = 只看当前画布收藏，all = 所有画布（树根就是 property 目录）
const scope = ref("current");
const currentCanvasId = ref("");
const propTree = ref([]);
const expanded = ref(new Set());
const activePath = ref("");
const propAssets = ref([]);
const propLoading = ref(false);
// 拖拽悬停中的分类，仅用于高亮
const dropPath = ref("");

function readCanvasId() {
  try {
    return localStorage.getItem(LAST_CANVAS_KEY) || "";
  } catch {
    return "";
  }
}

// 当前视野的根目录对应的 canvas 参数：全部画布时传空串
function scopeCanvas() {
  return scope.value === "current" ? currentCanvasId.value : "";
}

// 共享资产：不属于任何画布，所有画布的树里都能看到、都能往里拖素材
const sharedTree = ref([]);

function sharedRootNode() {
  return {
    name: "_shared",
    label: "共享资产",
    count: sharedTree.value.reduce((sum, node) => sum + (node.count || 0), 0),
    children: sharedTree.value,
    shared: true,
  };
}

// 把一棵收藏树拍平；ctxCanvas 决定增删改落到哪个目录，base 是这棵树在 property 里的前缀
function flattenRows(nodes, depth, ctxCanvas, base, labelPath, out) {
  for (const node of nodes || []) {
    const real = base ? `${base}/${node.path}` : node.path;
    const label = node.label || node.name;
    const nextLabel = labelPath ? `${labelPath} / ${label}` : label;
    out.push({
      ...node,
      label,
      depth,
      path: real,
      ctx: { canvas: ctxCanvas, path: real },
      labelPath: nextLabel,
    });
    if (expanded.value.has(real)) {
      flattenRows(node.children, depth + 1, ctxCanvas, base, nextLabel, out);
    }
  }
}

const canvasRootName = computed(
  () => canvasTitles.value[currentCanvasId.value] || currentCanvasId.value
);

// 树根：当前画布时是「画布自己的目录 + 共享资产」，全部画布时是「共享资产 + 各画布」
const flatTree = computed(() => {
  const out = [];
  const addRoot = (node, ctxCanvas, ctxPath) => {
    out.push({
      ...node,
      label: node.label || node.name,
      depth: 0,
      root: true,
      path: ctxPath,
      ctx: { canvas: ctxCanvas, path: ctxPath },
      labelPath: node.label || node.name,
    });
  };
  const addSharedRows = () => {
    addRoot(sharedRootNode(), "", "_shared");
    flattenRows(sharedTree.value, 1, "", "_shared", "共享资产", out);
  };

  if (scope.value === "current") {
    if (!currentCanvasId.value) return [];
    addSharedRows();
    addRoot(
      {
        name: canvasRootName.value,
        label: canvasRootName.value,
        count: propTree.value.reduce((sum, node) => sum + (node.count || 0), 0),
        children: propTree.value,
      },
      currentCanvasId.value,
      ""
    );
    flattenRows(propTree.value, 1, currentCanvasId.value, "", canvasRootName.value, out);
    return out;
  }

  addSharedRows();
  for (const node of propTree.value) {
    const label = canvasTitles.value[node.name] || node.label || node.name;
    addRoot({ ...node, label }, "", node.path);
    flattenRows(node.children, 1, "", "", label, out);
  }
  return out;
});

// 画布 id → 画布名：「全部画布」时树根是各画布 id，换成名字更好认
const canvasTitles = ref({});

async function loadCanvasTitles() {
  try {
    const response = await fetch("/infinite_canvas/api/canvases");
    const data = await response.json();
    const map = {};
    for (const canvas of data.canvases || []) {
      if (canvas?.id) map[canvas.id] = canvas.name || canvas.id;
    }
    canvasTitles.value = map;
  } catch {
    canvasTitles.value = {};
  }
}

// 选中的分类：activePath 用于树高亮，activeCtx 是真实目录，activeLabel 是面包屑
const activeCtx = ref({ canvas: "", path: "" });
const activeLabel = ref("");

function collectPaths(nodes, base, out) {
  for (const node of nodes || []) {
    out.add(base ? `${base}/${node.path}` : node.path);
    collectPaths(node.children, base, out);
  }
  return out;
}

// 每个视野第一次拿到树时展开根目录，之后保留用户的展开/收起状态
let treeInitialized = false;
// 用户是否手动点过分类：点过就一直尊重他的选择，没点过就默认选中第一个
let pathChosen = false;

async function fetchTree(query) {
  try {
    const response = await fetch(`/infinite_canvas/api/library/property/tree${query}`);
    const data = await response.json();
    return data.tree || [];
  } catch {
    return [];
  }
}

async function loadPropertyTree() {
  if (scope.value === "current" && !currentCanvasId.value) {
    propTree.value = [];
    sharedTree.value = [];
    propAssets.value = [];
    return;
  }
  if (!Object.keys(canvasTitles.value).length) loadCanvasTitles();
  const canvas = scopeCanvas();
  const query = canvas ? `?canvas=${encodeURIComponent(canvas)}` : "";
  const [own, shared] = await Promise.all([fetchTree(query), fetchTree("?shared=1")]);
  propTree.value = own;
  sharedTree.value = shared;

  // 展开状态按「真实路径」记，树变了要清掉已经不存在的路径
  const paths = collectPaths(own, "", new Set());
  collectPaths(shared, "_shared", paths);
  expanded.value = new Set([...expanded.value].filter((path) => paths.has(path)));
  if (!treeInitialized) {
    const first = new Set(own.map((node) => node.path));
    for (const node of shared) first.add(`_shared/${node.path}`);
    expanded.value = first;
    treeInitialized = true;
  }

  // 选中的分类没了就回退到第一个可选分类，根节点本身也可以选
  if (!pathChosen || (!paths.has(activePath.value) && activePath.value !== "")) {
    selectFirstFolder();
  } else if (activePath.value === "" && scope.value === "all") {
    selectFirstFolder();
  }
  await loadPropertyAssets();
}

// 默认选中第一个非根分类（没有就选中第一个根节点）
function selectFirstFolder() {
  pathChosen = false;
  const first = flatTree.value.find((row) => !row.root) || flatTree.value[0];
  if (!first) {
    activePath.value = "";
    activeCtx.value = { canvas: "", path: "" };
    activeLabel.value = "";
    return;
  }
  activePath.value = first.path;
  activeCtx.value = { ...first.ctx };
  activeLabel.value = first.labelPath;
}

async function loadPropertyAssets() {
  const ctx = { ...activeCtx.value };
  const current = scope.value === "current";
  if (current && !currentCanvasId.value) {
    propAssets.value = [];
    return;
  }
  if (!ctx.canvas && !ctx.path) {
    propAssets.value = [];
    return;
  }
  propLoading.value = true;
  try {
    const params = new URLSearchParams({ canvas: ctx.canvas, path: ctx.path });
    const response = await fetch(`/infinite_canvas/api/library/property/assets?${params}`);
    const data = await response.json();
    // 期间切了分类，这次结果作废
    if (activeCtx.value.path !== ctx.path || activeCtx.value.canvas !== ctx.canvas) return;
    // 后端返回的 path 就是以 ctx 根目录为基准的相对路径，直接拿来用
    propAssets.value = (data.files || []).map((file) => ({
      ...file,
      property: true,
      canvas: ctx.canvas,
      refPath: file.path,
    }));
  } catch {
    propAssets.value = [];
  } finally {
    propLoading.value = false;
  }
}

function setScope(next) {
  if (scope.value === next) return;
  scope.value = next;
  resetTreeState();
  if (next === "current") currentCanvasId.value = readCanvasId();
  else loadCanvasTitles();
  loadPropertyTree();
}

// 换画布 / 换视野时清掉选择与展开状态，重新从默认分类开始
function resetTreeState() {
  activePath.value = "";
  activeCtx.value = { canvas: "", path: "" };
  activeLabel.value = "";
  expanded.value = new Set();
  treeInitialized = false;
  pathChosen = false;
}

function selectFolder(row) {
  pathChosen = true;
  activePath.value = row.path;
  activeCtx.value = { ...row.ctx };
  activeLabel.value = row.labelPath;
  loadPropertyAssets();
  // 点有下级的分类顺手展开，收起交给左侧小箭头
  if (row.children?.length && !expanded.value.has(row.path)) toggleFolder(row);
}

function toggleFolder(row) {
  // 根节点（画布 / 共享资产）始终展开，没有收起的概念
  if (row.root || !row.children?.length) return;
  const next = new Set(expanded.value);
  if (next.has(row.path)) next.delete(row.path);
  else next.add(row.path);
  expanded.value = next;
}

async function postProperty(action, payload) {
  try {
    const response = await fetch(`/infinite_canvas/api/library/property/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
      toast.error(data.error || "操作失败");
      return null;
    }
    return data;
  } catch {
    toast.error("操作失败");
    return null;
  }
}

// 新建分类：parent 行决定建在哪个目录（画布目录 / 共享资产）
async function createFolder(parentRow) {
  const ctx = parentRow ? parentRow.ctx : activeCtx.value;
  if (!ctx.canvas && !ctx.path) {
    toast.info("先打开一个画布");
    return;
  }
  const name = window.prompt("新建分类名称", "");
  if (!name || !name.trim()) return;
  const data = await postProperty("folder", {
    canvas: ctx.canvas,
    path: ctx.path,
    name: name.trim(),
  });
  if (!data) return;
  if (ctx.path) expanded.value = new Set([...expanded.value, ctx.path]);
  pathChosen = true;
  await loadPropertyTree();
  toast("已新建分类");
}

async function renameFolder(row) {
  // 画布 / 共享资产的根目录就是目录本身，改名会丢关联
  if (row.root) return;
  const name = window.prompt("分类名称", row.name);
  if (!name || !name.trim() || name.trim() === row.name) return;
  const data = await postProperty("rename", {
    canvas: row.ctx.canvas,
    path: row.ctx.path,
    name: name.trim(),
  });
  if (!data) return;
  // 选中的是这棵子树时，路径跟着改名
  const parent = row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
  const nextPath = parent ? `${parent}/${name.trim()}` : name.trim();
  if (activePath.value === row.path || activePath.value.startsWith(`${row.path}/`)) {
    activePath.value = activePath.value.replace(row.path, nextPath);
    pathChosen = false;
  }
  await loadPropertyTree();
}

async function removeFolder(row) {
  // 已删除画布留下的收藏目录（orphan 根）也允许删：那是一整块无主资产，只能整体清掉
  if (row.root && !row.orphan) return;
  const name = row.label || row.name;
  const ok = window.confirm(
    row.orphan
      ? `删除「${name}」的全部收藏？这个画布已经删掉了，目录里的素材会一起删除，且无法恢复。`
      : `删除分类「${name}」？里面的收藏素材会一起删除。`
  );
  if (!ok) return;
  const data = await postProperty("remove", { canvas: row.ctx.canvas, path: row.ctx.path });
  if (!data) return;
  if (activePath.value === row.path || activePath.value.startsWith(`${row.path}/`)) {
    pathChosen = false;
  }
  await loadPropertyTree();
}

// 收藏：把 input/output 或另一个收藏目录里的文件复制进目标分类
async function collectInto(ctx, refs) {
  if (!ctx || (!ctx.canvas && !ctx.path) || !refs.length) return;
  const data = await postProperty("add", {
    canvas: ctx.canvas,
    path: ctx.path,
    sources: refs,
  });
  if (!data) return;
  toast(data.skipped ? `已收藏，${data.skipped} 个跳过` : "已收藏");
  await loadPropertyTree();
}

// 画布上按住修饰键拖节点素材时不走 HTML5 拖放，拿不到 drop 事件：
// useGraph 在松手时把素材和坐标发过来，这里按落点找分类
function onLibraryCollectHover(event) {
  // 指针手势没有 dragover，高亮只能由 useGraph 按落点算出来推过来
  dropPath.value = event.detail?.key || "";
}

function onLibraryCollect(event) {
  const detail = event.detail || {};
  const refs = (detail.items || [])
    .filter((item) => item?.ref?.filename)
    .map((item) => ({
      filename: item.ref.filename,
      subfolder: item.ref.subfolder || "",
      type: item.ref.type || "output",
    }));
  if (!refs.length) return;
  const hit = document.elementFromPoint(detail.x, detail.y);
  // 落在分类行上：收藏进那一类；落在右侧网格上：收藏进当前选中的分类
  const rowPath = hit?.closest?.(".tree-row")?.dataset?.rowPath;
  if (rowPath) {
    const row = flatTree.value.find((item) => item.path === rowPath);
    // 画布 / 共享资产的根目录不是分类，不收素材
    if (row && !row.root) collectInto(row.ctx, refs);
    return;
  }
  if (hit?.closest?.(".manage-grid")) {
    if (!activeCtx.value.canvas && !activeCtx.value.path) return;
    collectInto(activeCtx.value, refs);
  }
}

function onFolderDragOver(row) {
  // 画布根节点不是分类，不收素材
  if (row.root) return;
  dropPath.value = row.path;
}
function onFolderDragLeave(row) {
  if (dropPath.value === row.path) dropPath.value = "";
}

// 拖到右侧收藏网格上 = 收藏到当前选中的分类
const GRID_DROP = "__grid__";

function onGridDragOver() {
  // 根节点（画布 / 共享资产）本身不是分类，不接
  if (!activeCtx.value.canvas && !activeCtx.value.path) return;
  dropPath.value = GRID_DROP;
}

function onGridDragLeave(event) {
  // 在网格内部移动（格子之间）不算离开
  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
    return;
  }
  if (dropPath.value === GRID_DROP) dropPath.value = "";
}

async function onGridDrop(event) {
  dropPath.value = "";
  // 从资源管理器 / 其他软件拖进来的文件，直接上传到当前选中的分类
  const files = dragFiles(event);
  if (files.length) {
    await uploadInto(activeCtx.value, files);
    return;
  }
  await collectInto(activeCtx.value, readDragRefs(event));
}

// 外部拖入的文件（内部拖拽走数据载荷，没有真实文件）
function dragFiles(event) {
  return Array.from(event.dataTransfer?.files || []);
}

async function uploadInto(ctx, files) {
  if (!ctx || (!ctx.canvas && !ctx.path) || !files.length) return;
  const form = new FormData();
  form.append("canvas", ctx.canvas || "");
  form.append("path", ctx.path || "");
  for (const file of files) form.append("files", file, file.name);
  try {
    const response = await fetch("/infinite_canvas/api/library/property/upload", {
      method: "POST",
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(data.error || "收藏失败");
      return;
    }
    const saved = data.saved?.length || 0;
    if (saved) toast(`已收藏 ${saved} 个素材`);
    else toast.info("没有可收藏的素材");
    await loadPropertyTree();
  } catch {
    toast.error("收藏失败");
  }
}

// 从拖拽事件里取出素材引用（下方素材和收藏素材共用同一种载荷）
function readDragRefs(event) {
  const raw = event.dataTransfer?.getData(FILE_ASSET_DRAG_TYPE);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (ref) => ref && (ref.path || ref.filename)
    );
  } catch {
    return [];
  }
}

async function onFolderDrop(event, row) {
  dropPath.value = "";
  if (row.root) return;
  const files = dragFiles(event);
  if (files.length) {
    await uploadInto(row.ctx, files);
    return;
  }
  await collectInto(row.ctx, readDragRefs(event));
}

// 从收藏里拖出去：载荷带 property 标记，画布那边先复制进 input 再建节点
function onPropertyDragStart(event, file) {
  closePreview();
  if (!event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", file.filename);
  event.dataTransfer.setData(
    FILE_ASSET_DRAG_TYPE,
    JSON.stringify([
      {
        type: "property",
        canvas: file.canvas,
        path: file.refPath,
        filename: file.filename,
      },
    ])
  );
}

// 收藏素材的右键菜单（重命名 / 删除）
const fileMenu = ref(null);

function openFileMenu(event, file) {
  closePreview();
  fileMenu.value = {
    file,
    x: Math.min(event.clientX, window.innerWidth - 130),
    y: Math.min(event.clientY, window.innerHeight - 90),
  };
}

async function removePropertyFile(file) {
  fileMenu.value = null;
  // 格子被删掉后不会再触发 mouseleave，气泡得手动收
  closePreview();
  if (!window.confirm(`删除「${file.filename}」？删除后无法恢复。`)) return;
  const data = await postProperty("remove", { canvas: file.canvas, path: file.refPath });
  if (!data) return;
  closePreview();
  toast("已删除");
  await loadPropertyTree();
}

async function renamePropertyFile(file) {
  fileMenu.value = null;
  closePreview();
  const dot = file.filename.lastIndexOf(".");
  const ext = dot > 0 ? file.filename.slice(dot) : "";
  const base = dot > 0 ? file.filename.slice(0, dot) : file.filename;
  const name = window.prompt("重命名素材", base);
  if (!name || !name.trim() || name.trim() === base) return;
  // 沿用原扩展名：没有扩展名会被当成未知类型，素材就从列表里消失了
  const data = await postProperty("rename", {
    canvas: file.canvas,
    path: file.refPath,
    name: `${name.trim()}${ext}`,
  });
  if (!data) return;
  toast("已重命名");
  await loadPropertyAssets();
}

// 右键产出素材：直接收藏到左侧选中的分类（多选时整批一起收藏）
function collectRecent(file) {
  closePreview();
  if (!activeCtx.value.canvas && !activeCtx.value.path) {
    toast.info("先在左侧选一个分类");
    return;
  }
  const key = assetKey(file);
  const picked =
    selectedKeys.value.has(key) && selectedKeys.value.size > 1
      ? assets.value.filter((item) => selectedKeys.value.has(assetKey(item)))
      : [file];
  collectInto(
    activeCtx.value,
    picked.map((item) => ({
      type: item.type || kind.value,
      subfolder: item.subfolder || "",
      filename: item.filename,
    }))
  );
}


// ---------------------------------------------------------------- 任务队列日志
// 后端转发 ComfyUI 的 /history（只读、不落盘），重启 ComfyUI 后自然清空
const history = ref([]);
// 队列里还没跑完的任务（/queue 的 queue_running / queue_pending）
const running = ref([]);
const pending = ref([]);
const historyLoading = ref(false);
const historyError = ref("");
let historyTimer = 0;
let historySocket = null;
let historyRefreshTimer = 0;
// 正在请求时又收到刷新请求，等这次结束后立刻再拉一次，避免错过刚跑完的任务
let historyPending = false;

async function loadHistory() {
  if (historyLoading.value) {
    historyPending = true;
    return;
  }
  historyLoading.value = true;
  try {
    const response = await fetch("/infinite_canvas/api/queue/history?limit=60");
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || "读取队列历史失败");
    history.value = data.items || [];
    running.value = data.running || [];
    pending.value = data.pending || [];
    historyError.value = "";
  } catch (error) {
    historyError.value = error?.message || "读取队列历史失败";
  } finally {
    historyLoading.value = false;
    if (historyPending) {
      historyPending = false;
      loadHistory();
    }
  }
}

// prompt id 是 uuid，列表里只露前 8 位做区分
function shortId(promptId) {
  return String(promptId || "").slice(0, 8);
}

// 停止正在运行的任务 / 把排队中的任务移出队列，后端会区分这两种情况
const abortingId = ref("");

async function abortTask(item) {
  if (abortingId.value) return;
  abortingId.value = item.promptId;
  try {
    const response = await fetch("/infinite_canvas/api/queue/abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_id: item.promptId }),
    });
    if (response.ok) {
      // 通知画布把对应节点的运行/排队状态复位，两边状态保持一致
      window.dispatchEvent(
        new CustomEvent("infinite-canvas:queue-abort", {
          detail: { promptId: item.promptId },
        })
      );
    }
    await loadHistory();
  } catch {
    // 取消失败就交给下一轮轮询刷新
  } finally {
    abortingId.value = "";
  }
}

function stopHistoryTimer() {
  clearInterval(historyTimer);
  historyTimer = 0;
}

// ComfyUI 的 /ws 会广播执行事件，面板开着时靠它立刻刷新，轮询只做兜底
const HISTORY_EVENTS = new Set([
  "status",
  "execution_start",
  "execution_cached",
  "execution_success",
  "execution_error",
  "execution_interrupted",
]);

function refreshFromEvent() {
  clearTimeout(historyRefreshTimer);
  historyRefreshTimer = setTimeout(loadHistory, 300);
}

function connectHistorySocket() {
  if (historySocket && historySocket.readyState <= WebSocket.OPEN) return;
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  // 独立的 clientId：进度类消息只推给提交任务的客户端，这里只要广播事件
  const clientId = `ic_log_${Date.now().toString(36)}`;
  const socket = new WebSocket(`${scheme}://${location.host}/ws?clientId=${clientId}`);
  historySocket = socket;
  socket.onmessage = (event) => {
    let message = null;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (HISTORY_EVENTS.has(message?.type)) refreshFromEvent();
  };
  socket.onerror = () => {
    // 连不上就退回轮询
    if (historySocket === socket) historySocket = null;
  };
  socket.onclose = () => {
    if (historySocket === socket) historySocket = null;
    // 面板还开着就隔几秒重连，期间靠轮询兜底
    if (panel.value === "log") {
      historyRefreshTimer = setTimeout(() => {
        if (panel.value === "log") connectHistorySocket();
      }, 3000);
    }
  };
}

function closeHistorySocket() {
  clearTimeout(historyRefreshTimer);
  historyRefreshTimer = 0;
  if (!historySocket) return;
  // 主动关闭不触发重连
  historySocket.onclose = null;
  historySocket.close();
  historySocket = null;
}

// 按完成日期分组（今天 / 昨天 / X 月 X 日），后端已按时间倒序
const historyGroups = computed(() => {
  const groups = [];
  for (const item of history.value) {
    const label = dayLabel(item.finishedAt);
    let group = groups[groups.length - 1];
    if (!group || group.label !== label) {
      group = { label, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
});

function dayLabel(stamp) {
  if (!stamp) return "未知时间";
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (stamp >= todayStart) return "今天";
  if (stamp >= todayStart - 86400000) return "昨天";
  const date = new Date(stamp);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function historyTitle(item) {
  return item.files[0]?.filename || (item.status === "error" ? "执行失败" : "无产物");
}

function historyExt(item) {
  const name = item.files[0]?.filename || "";
  const ext = name.split(".").pop();
  return ext && ext !== name ? ext.toUpperCase().slice(0, 4) : "—";
}

// 任务产物转成预览气泡要的素材结构：缩略图接口只认 input / output
function historyPreviewFile(item) {
  const file = item.files?.[0];
  if (!file) return null;
  if (file.type !== "output" && file.type !== "input") return null;
  const name = file.filename || "";
  let category = "other";
  if (/\.(png|jpe?g|webp|gif|bmp|tiff)$/i.test(name)) category = "photo";
  else if (/\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(name)) category = "video";
  else if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(name)) category = "audio";
  if (category === "other") return null;
  return { ...file, category };
}

function openHistoryPreview(event, item) {
  const file = historyPreviewFile(item);
  if (file) openPreview(event, file);
}

function statusText(item) {
  if (item.status === "interrupted") return "已中断";
  if (item.status === "error") return "失败";
  if (item.status === "success") return "完成";
  return "未知";
}

// 文件名下面那行：状态 · 耗时 · 产物数量
function historyMeta(item) {
  const parts = [statusText(item)];
  if (item.duration != null) parts.push(`${item.duration.toFixed(2)}s`);
  if (item.files.length > 1) parts.push(`${item.files.length} 个产物`);
  return parts.join(" · ");
}

// 缩略图走资产库同一个接口，只支持 input / output；temp 里的预览图给扩展名占位
function historyThumb(item) {
  const file = item.files?.[0];
  if (!file) return "";
  if (file.type !== "output" && file.type !== "input") return "";
  if (!/\.(png|jpe?g|webp|gif|bmp|tiff|mp4|webm|mov|mkv|avi|m4v)$/i.test(file.filename)) {
    return "";
  }
  if (thumbFailed.value[`${file.type}/${file.subfolder}/${file.filename}`]) return "";
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type,
    size: "320",
    // v=源文件 mtime：同名文件重新生成后换掉浏览器缓存的旧缩略图
    v: String(file.updated || 0),
    // 缩略图接口升级（保留 alpha），刷掉浏览器 immutable 缓存
    tv: "2",
  });
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

function markHistoryThumbFailed(item) {
  const file = item.files?.[0];
  if (!file) return;
  thumbFailed.value = {
    ...thumbFailed.value,
    [`${file.type}/${file.subfolder}/${file.filename}`]: true,
  };
}

watch(panel, (value) => {
  stopHistoryTimer();
  closeHistorySocket();
  if (value === "prompt") loadPrompts();
  if (value === "asset") {
    // 画布可能刚切换过，进面板时重新读一次当前画布 id
    currentCanvasId.value = readCanvasId();
    loadAssets();
    loadPropertyTree();
  } else closePreview();
  // 日志面板开着时定时刷新，刚跑完的任务会自动出现
  if (value === "log") {
    loadHistory();
    connectHistorySocket();
    // WebSocket 负责"一有事件就立刻刷"，5 秒轮询只做断线/丢事件的兜底
    historyTimer = setInterval(loadHistory, 5000);
  }
});

watch(kind, () => {
  if (panel.value === "asset") loadAssets();
});

watch(category, () => {
  if (panel.value === "asset") loadAssets();
});

// 节点里按 Ctrl+Enter 收藏了一条：面板开着就立刻刷新列表，
// 否则用户会以为没存进去
watch(promptsVersion, () => {
  if (panel.value === "prompt") loadPrompts();
});

async function loadPrompts() {
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts");
    const data = await response.json();
    prompts.value = data.prompts || [];
  } catch {
    prompts.value = [];
  }
}

async function addPrompt() {
  const text = draft.value.trim();
  if (!text || saving.value) return;
  saving.value = true;
  try {
    const response = await fetch("/infinite_canvas/api/library/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: draftName.value.trim(), text, type: draftType.value }),
    });
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
    draft.value = "";
    draftName.value = "";
  } catch {
    // 接口不可用时保留输入内容，等下次重试
  } finally {
    saving.value = false;
  }
}

// 点条目前记住当前聚焦的输入框，双击插入时仍能按原光标位置写入；
// 这里不能 preventDefault，否则浏览器不会再发起原生拖拽
function onItemMouseDown(event) {
  if (event.target.closest(".prompt-name-input")) return;
  captureActive();
}

// 点名称进入重命名；名称区域在整卡片里，必须阻止冒泡，否则会触发"插入提示词"
async function startRename(item) {
  editingId.value = item.id;
  nameDraft.value = item.name || "";
  await nextTick();
  const el = Array.isArray(nameInputEl.value) ? nameInputEl.value[0] : nameInputEl.value;
  el?.focus();
  el?.select();
}

function cancelRename(event) {
  editingId.value = "";
  event.target.blur();
}

// 失焦自动保存；名称没变就不发请求
async function saveName(item) {
  if (editingId.value !== item.id) return;
  editingId.value = "";
  const name = nameDraft.value.trim();
  if (name === (item.name || "")) return;
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 改名失败保持原样，下次打开面板会重新拉取
  }
}

async function removePrompt(item) {
  try {
    const response = await fetch(
      `/infinite_canvas/api/library/prompts/${encodeURIComponent(item.id)}`,
      { method: "DELETE" }
    );
    const data = await response.json();
    if (data.prompts) prompts.value = data.prompts;
  } catch {
    // 删除失败就保持原样
  }
}

function fetchAssets(offset, assetKind, assetCategory) {
  const params = new URLSearchParams({
    type: assetKind,
    category: assetCategory,
    offset: String(offset),
    limit: String(PAGE_LIMIT),
    // 画布里的资产库不展示文本文件，后端在分页前就剔掉，total 才不会多算
    hide: "text",
  });
  return fetch(`/infinite_canvas/api/library/assets?${params.toString()}`).then(
    (response) => response.json()
  );
}

async function loadAssets() {
  loading.value = true;
  const currentKind = kind.value;
  const currentCategory = category.value;
  try {
    const data = await fetchAssets(0, currentKind, currentCategory);
    // 期间切了 input/output 或分类，这一页结果作废
    if (kind.value !== currentKind || category.value !== currentCategory) return;
    assets.value = data.files || [];
    total.value = Number(data.total) || assets.value.length;
    exhausted.value = false;
  } catch {
    assets.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
    nextTick(() => {
      if (gridEl.value) gridEl.value.scrollTop = 0;
    });
  }
}

async function loadMore() {
  if (loading.value || loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  const currentKind = kind.value;
  const currentCategory = category.value;
  try {
    const data = await fetchAssets(assets.value.length, currentKind, currentCategory);
    if (kind.value !== currentKind || category.value !== currentCategory) return;
    const next = data.files || [];
    // 服务端按修改时间排序，期间有新文件会让偏移量错位，按 key 去重
    const seen = new Set(assets.value.map(assetKey));
    for (const file of next) {
      const key = assetKey(file);
      if (!seen.has(key)) {
        seen.add(key);
        assets.value.push(file);
      }
    }
    total.value = Number(data.total) || total.value;
    if (!next.length) exhausted.value = true;
  } catch {
    // 拉取失败就停在当前这一页，下次滚动再试
  } finally {
    loadingMore.value = false;
  }
}

function onGridScroll(event) {
  const el = event.currentTarget;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) loadMore();
}

function setKind(next) {
  if (kind.value === next) return;
  kind.value = next;
  clearSelection();
}

function setCategory(next) {
  if (category.value === next) return;
  category.value = next;
  clearSelection();
}

function assetKey(file) {
  // 收藏素材没有 input/output 的概念，用「画布 + 画布内路径」当唯一键
  if (file.property) return `property/${file.canvas}/${file.refPath}`;
  return `${file.type}/${file.subfolder}/${file.filename}`;
}

// 图片和视频都有缩略图（视频是后端抽帧的封面），音频只有图标
function canThumb(file) {
  return file.category === "photo" || file.category === "video";
}

// 缩略图生成失败（比如服务器没装 PyAV/OpenCV 抽不了视频帧）时退回扩展名占位
const thumbFailed = ref({});

function showThumb(file) {
  return canThumb(file) && !thumbFailed.value[assetKey(file)];
}

function markThumbFailed(file) {
  thumbFailed.value = { ...thumbFailed.value, [assetKey(file)]: true };
}

// 缩略图只用于网格展示；v= 用源文件的 mtime，源图更新后能拿到新缩略图
// size 是后端缩略图最长边档位：网格 320，悬停气泡放大展示用 640
function thumbUrl(file, size = 320) {
  if (file.property) {
    const params = new URLSearchParams({
      canvas: file.canvas || "",
      path: file.refPath || "",
      size: String(size),
      v: String(file.updated || 0),
    });
    return `/infinite_canvas/api/library/property/thumb?${params.toString()}`;
  }
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    size: String(size),
    v: String(file.updated || 0),
    // 缩略图接口升级（保留 alpha），刷掉浏览器 immutable 缓存
    tv: "2",
  });
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

// 原图地址：拖到画布、预览视频时用；v=mtime 避免同名文件被覆盖后播到旧内容
function assetUrl(file) {
  if (file.property) {
    const params = new URLSearchParams({
      canvas: file.canvas || "",
      path: file.refPath || "",
      v: String(file.updated || 0),
    });
    return `/infinite_canvas/api/library/property/file?${params.toString()}`;
  }
  const params = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || "",
    type: file.type || kind.value,
    v: String(file.updated || 0),
  });
  return `/view?${params.toString()}`;
}

function extOf(name) {
  return (name.split(".").pop() || "?").toUpperCase().slice(0, 4);
}

function onAssetDragStart(event, file) {
  closePreview();
  const key = assetKey(file);
  // 拖的是已选中的素材且选中多张：一起拖走；否则只拖当前这张，已有选择保持不变
  const picked =
    selectedKeys.value.has(key) && selectedKeys.value.size > 1
      ? assets.value.filter((item) => selectedKeys.value.has(assetKey(item)))
      : [file];
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData("text/plain", picked.map((item) => item.filename).join("\n"));
  event.dataTransfer.setData(
    FILE_ASSET_DRAG_TYPE,
    JSON.stringify(
      picked.map((item) => ({
        filename: item.filename,
        subfolder: item.subfolder || "",
        type: item.type || kind.value,
      }))
    )
  );
  if (picked.length > 1) setDragStack(event, picked, file);
}

// 多选拖拽：把前几张素材的格子克隆出来叠成一小摞（图片、视频、音频各自保留原本的缩略图 / 角标），
// 右下角再标一下总张数
function setDragStack(event, files, dragged) {
  const cell = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!cell) return;
  const rect = cell.getBoundingClientRect();
  const size = Math.max(64, Math.min(120, rect.width || 96));
  const gap = 7;

  const wrapper = document.createElement("div");
  wrapper.style.cssText = [
    "position:fixed",
    "top:-1000px",
    "left:-1000px",
    `width:${size + gap * 2}px`,
    `height:${size + gap * 2}px`,
    "pointer-events:none",
  ].join(";");

  const cells = [...(cell.parentElement?.querySelectorAll(".asset-cell") || [])];
  const draggedKey = assetKey(dragged);
  // 先画另外几层，最后画当前拖的这张，保证它在最上面
  const others = files.filter((item) => assetKey(item) !== draggedKey).slice(0, 2);
  const layers = [...others, dragged];

  layers.forEach((file, i) => {
    const source =
      cells.find((el) => el.dataset.key === assetKey(file)) || (file === dragged ? cell : null);
    if (!source) return;
    const clone = source.cloneNode(true);
    clone.classList.remove("is-selected");
    // 拖拽影像要立刻截图，缩略图强制同步解码，避免叠出来的是空白块
    clone.querySelectorAll("img").forEach((img) => {
      img.loading = "eager";
      img.decoding = "sync";
    });
    clone.style.cssText = [
      "position:absolute",
      `left:${i * gap}px`,
      `top:${i * gap}px`,
      `width:${size}px`,
      `height:${size}px`,
      "margin:0",
      "padding-top:0",
      "border-radius:10px",
      "box-shadow:0 6px 18px rgba(0,0,0,.35)",
    ].join(";");
    wrapper.appendChild(clone);
  });

  const count = document.createElement("div");
  count.textContent = String(files.length);
  count.style.cssText = [
    "position:absolute",
    `right:0`,
    `bottom:0`,
    "min-width:20px",
    "height:20px",
    "padding:0 5px",
    "border-radius:999px",
    "background:var(--c-accent)",
    "color:var(--c-on-accent)",
    "font-size:11px",
    "font-weight:600",
    "line-height:20px",
    "text-align:center",
  ].join(";");
  wrapper.appendChild(count);

  document.body.appendChild(wrapper);
  event.dataTransfer.setDragImage(wrapper, size / 2, size / 2);
  setTimeout(() => wrapper.remove(), 0);
}

// ------------------------------------------------------------ 资产多选
const selectedKeys = ref(new Set());
let anchorIndex = -1;

function clearSelection() {
  if (!selectedKeys.value.size) return;
  selectedKeys.value = new Set();
  anchorIndex = -1;
}

function onAssetClick(event, file, index) {
  const key = assetKey(file);
  if (event.shiftKey && anchorIndex >= 0) {
    // Shift：从锚点到当前格子的连续区间
    const start = Math.min(anchorIndex, index);
    const end = Math.max(anchorIndex, index);
    const next = new Set();
    for (let i = start; i <= end; i += 1) {
      const item = assets.value[i];
      if (item) next.add(assetKey(item));
    }
    selectedKeys.value = next;
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    // Ctrl / ⌘：逐张切换
    const next = new Set(selectedKeys.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selectedKeys.value = next;
    anchorIndex = index;
    return;
  }
  selectedKeys.value = new Set([key]);
  anchorIndex = index;
}

// 悬停素材时的快速预览气泡：和节点媒体条一样的气泡（Teleport 到 body，避免被面板裁剪）
const previewCard = ref(null);
let previewTimer = null;

function closePreview() {
  clearTimeout(previewTimer);
  previewCard.value = null;
}

function openPreview(event, file) {
  clearTimeout(previewTimer);
  const rect = event.currentTarget.getBoundingClientRect();
  previewTimer = setTimeout(() => {
    previewCard.value = {
      file,
      rect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        height: rect.height,
      },
      x: rect.right + 12,
      y: rect.top,
      width: 0,
      height: 0,
      ready: false,
    };
    // 音频没有尺寸可测，直接给个固定小卡片
    if (file.category !== "photo" && file.category !== "video") {
      placePreview(200, 88, true);
    }
  }, 220);
}

// 资源加载完成后按真实宽高比定气泡尺寸（上限 360），气泡高度自适应、由资源填满
function fitPreview(event) {
  const card = previewCard.value;
  const el = event.currentTarget;
  if (!card || !el) return;
  const width = el.naturalWidth || el.videoWidth || 0;
  const height = el.naturalHeight || el.videoHeight || 0;
  if (!width || !height) return;
  const maxWidth = 360;
  const maxHeight = Math.min(520, window.innerHeight - 80);
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  placePreview(Math.round(width * scale), Math.round(height * scale), true);
}

// 根据缩略图位置摆放气泡：优先右侧，放不下翻到左侧，再夹在视口内
function placePreview(width, height, ready) {
  const card = previewCard.value;
  if (!card) return;
  const gap = 12;
  let x = card.rect.right + gap;
  if (x + width > window.innerWidth - 8) x = card.rect.left - gap - width;
  x = Math.min(Math.max(8, x), window.innerWidth - width - 8);
  let y = card.rect.top + card.rect.height / 2 - height / 2;
  y = Math.min(Math.max(8, y), window.innerHeight - height - 8);
  previewCard.value = {
    ...card,
    x: Math.round(x),
    y: Math.round(y),
    width,
    height,
    ready,
  };
}
</script>

<style scoped>
.library-dock {
  position: absolute;
  top: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;
}

.library-tabs {
  display: flex;
  gap: 8px;
  pointer-events: auto;
}

.lib-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  cursor: pointer;
  transition: color 0.18s ease, border-color 0.18s ease, background 0.18s ease;
}

.lib-tab:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
}

.lib-tab.is-active {
  border-color: var(--c-accent);
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

/* 常驻显存胶囊：与右侧胶囊同高同款描边，内容分成显存 / 内存两格 + 清理按钮 */
.mem-pill {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 30px;
  padding: 0 6px 0 12px;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 11px;
}

.mem-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 72px;
}

.mem-line {
  display: flex;
  align-items: baseline;
  gap: 5px;
  line-height: 1;
  white-space: nowrap;
}

.mem-label {
  color: var(--c-muted);
  font-size: 10px;
}

.mem-value {
  font-variant-numeric: tabular-nums;
}

.mem-track {
  display: block;
  height: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-text) 14%, transparent);
  overflow: hidden;
}

.mem-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--c-accent);
  transition: width 0.3s ease;
}

.mem-clean {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.mem-clean:hover {
  background: var(--c-hover);
  color: var(--c-strong-text);
}

.mem-clean:disabled {
  opacity: 0.55;
  cursor: default;
}

/* 菜单胶囊：排在日志右边，弹层向下展开 */
.canvas-menu {
  position: relative;
  pointer-events: auto;
}

.cm-fab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: var(--c-surface);
  color: var(--c-text);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.18s ease, border-color 0.18s ease, background 0.18s ease;
}

.cm-fab:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
}

.cm-fab.is-open {
  border-color: var(--c-accent);
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

.cm-fab svg,
.cm-item svg {
  pointer-events: none;
}

.cm-pop {
  position: absolute;
  top: 38px;
  right: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 160px;
  padding: 5px;
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface);
  box-shadow: 0 20px 48px var(--c-shadow);
}

.cm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-text);
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.cm-item:hover {
  background: var(--c-hover);
  color: var(--c-strong-text);
}

.cm-item:disabled {
  opacity: 0.65;
  cursor: default;
}

.cm-item:disabled:hover {
  background: transparent;
  color: var(--c-text);
}

.cm-item.is-danger {
  color: var(--c-danger);
}

.cm-item.is-danger:hover {
  background: color-mix(in srgb, var(--c-danger) 12%, transparent);
}

/* 开关状态文字靠右 */
.cm-state {
  margin-left: auto;
  color: var(--c-muted);
  font-size: 12px;
}

/* 「释放显存」这一行拆成两个可点区域：左边清理，右边常驻胶囊开关 */
.cm-row {
  padding: 0 10px 0 0;
  cursor: default;
}

.cm-row-main {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0 8px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.cm-row-main:disabled {
  opacity: 0.65;
  cursor: default;
}

.cm-switch {
  position: relative;
  flex: 0 0 auto;
  width: 30px;
  height: 17px;
  padding: 0;
  border: 1px solid var(--c-line-strong);
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.cm-switch-dot {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--c-surface);
  box-shadow: 0 1px 2px var(--c-shadow);
  transition: transform 0.15s ease, background 0.15s ease;
}

.cm-switch.is-on {
  border-color: var(--c-accent);
  background: var(--c-accent);
}

.cm-switch.is-on .cm-switch-dot {
  transform: translateX(13px);
  background: var(--c-on-accent);
}

.cm-fade-enter-active,
.cm-fade-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.cm-fade-enter-from,
.cm-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.library-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  width: min(340px, 34vw);
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--c-line-strong);
  border-radius: 14px;
  background: var(--c-surface);
  box-shadow: 0 20px 48px var(--c-shadow);
  pointer-events: auto;
}

/* 资产库改成上下布局后要更宽：左边分类树，右边素材网格 */
.library-panel.is-wide {
  width: min(560px, 48vw);
}

/* 快捷键说明比资产库再宽一点：Windows 下 Ctrl 键帽更宽，
   两列要留够说明文字的折行空间，否则会挤出孤字 */
.library-panel.is-shortcut {
  width: min(720px, 56vw);
}

.dock-enter-from,
.dock-leave-to {
  opacity: 0;
  transform: translateX(28px);
}

.dock-enter-active,
.dock-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.lib-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 12px 8px;
  flex: 0 0 auto;
}

.lib-head-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.lib-pin {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  cursor: pointer;
  transition: color 0.18s ease, background-color 0.18s ease, border-color 0.18s ease;
}

.lib-pin:hover {
  color: var(--c-text);
  background: var(--c-hover);
}

.lib-pin.is-on {
  border-color: color-mix(in srgb, var(--accent-yellow) 45%, transparent);
  background: color-mix(in srgb, var(--accent-yellow) 14%, transparent);
  color: var(--accent-yellow);
}

.lib-title {
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
}

.lib-count {
  color: var(--c-muted);
  font-size: 11px;
}

.lib-switch {
  display: flex;
  gap: 4px;
  margin-left: auto;
  padding: 2px;
  border-radius: 8px;
  background: var(--c-surface-3);
}

.lib-switch button {
  height: 22px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
  cursor: pointer;
}

.lib-switch button.is-active {
  background: var(--c-surface);
  color: var(--c-text);
}

.lib-cats {
  display: flex;
  gap: 6px;
  padding: 0 12px 10px;
  flex: 0 0 auto;
}

.lib-cat {
  height: 24px;
  padding: 0 12px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
  cursor: pointer;
  transition: color 0.16s ease, border-color 0.16s ease, background 0.16s ease;
}

.lib-cat:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
}

.lib-cat.is-active {
  border-color: color-mix(in srgb, var(--c-accent) 60%, transparent);
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

/* 底部收藏框：一个整框装名称 + 内容 */
.lib-compose {
  flex: 0 0 auto;
  padding: 0 12px 10px;
}

.compose-box {
  border: 1px solid var(--c-line-strong);
  border-radius: 10px;
  background: var(--c-surface-3);
  overflow: hidden;
  transition: border-color 0.16s ease;
}

.compose-box:focus-within {
  border-color: var(--c-accent);
}

.compose-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--c-line);
}

.compose-type {
  flex: 0 0 auto;
  height: 22px;
  padding: 0 4px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-muted);
  font-size: 11px;
  outline: none;
}

.compose-name {
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  width: auto;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  outline: none;
}

.compose-text-wrap {
  position: relative;
}

.compose-text {
  display: block;
  width: 100%;
  min-height: 74px;
  max-height: 180px;
  /* 给右下角的收藏按钮留出位置，长文本不会压到按钮下面 */
  padding: 8px 10px 34px;
  border: 0;
  background: transparent;
  color: var(--c-text);
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
}

.compose-save {
  position: absolute;
  right: 8px;
  bottom: 8px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--accent-yellow);
  border-radius: 7px;
  background: var(--accent-yellow);
  color: var(--c-on-accent);
  font-size: 12px;
  cursor: pointer;
}

.compose-save:disabled {
  opacity: 0.45;
  cursor: default;
}

/* 提示词类型筛选：胶囊 tabs，同时作为拖放目标 */
.prompt-types {
  flex: 0 0 auto;
  display: flex;
  gap: 6px;
  padding: 0 12px 8px;
  overflow-x: auto;
}

.prompt-type {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--c-line);
  border-radius: 999px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.16s ease, border-color 0.16s ease, background 0.16s ease;
}

.prompt-type:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
}

.prompt-type.is-active {
  border-color: color-mix(in srgb, var(--c-accent) 60%, transparent);
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

/* 拖到胶囊上：实心高亮 + 外圈光环，避免和常态胶囊分不清 */
.prompt-type.is-drop {
  border-color: var(--c-accent);
  border-style: solid;
  background: var(--c-accent);
  color: var(--c-on-accent);
  box-shadow: 0 0 0 3px var(--c-accent-weak);
}

.prompt-type.is-drop .prompt-type-count {
  opacity: 0.9;
}

.prompt-type-count {
  font-size: 10px;
  opacity: 0.75;
}

/* 拖拽中：胶囊整体提亮，右侧给一行操作提示 */
.library-panel.is-dragging .prompt-type {
  border-color: var(--c-border-strong);
  color: var(--c-text);
}

/* 悬停中的目标胶囊始终压过拖拽态的提亮 */
.library-panel.is-dragging .prompt-type.is-drop {
  border-color: var(--c-accent);
  background: var(--c-accent);
  color: var(--c-on-accent);
}

.lib-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.prompt-item {
  position: relative;
  padding: 9px 28px 9px 10px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-surface);
  cursor: grab;
  transition: border-color 0.16s ease, background 0.16s ease;
}

.prompt-item:hover {
  border-color: color-mix(in srgb, var(--c-accent) 55%, transparent);
  background: var(--c-surface-3);
}

.prompt-item.is-dragging {
  opacity: 0.45;
}

/* 拖拽时的插入位置指示线 */
.prompt-item.is-drop-before::before,
.prompt-item.is-drop-after::after {
  content: "";
  position: absolute;
  left: 4px;
  right: 4px;
  height: 2px;
  border-radius: 2px;
  background: var(--c-accent);
}

.prompt-item.is-drop-before::before {
  top: -5px;
}

.prompt-item.is-drop-after::after {
  bottom: -5px;
}

.prompt-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  min-height: 18px;
}

/* 提示词类型角标 */
.prompt-type-tag {
  flex: 0 0 auto;
  margin-left: auto;
  height: 16px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--c-surface-3);
  color: var(--c-muted);
  font-size: 10px;
  line-height: 16px;
}

.prompt-name {
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: text;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.prompt-name:hover {
  color: var(--c-accent-ink);
}

.prompt-name-input {
  width: 100%;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--c-accent);
  border-radius: 6px;
  background: var(--c-surface);
  color: var(--c-text);
  font-size: 12px;
  font-weight: 600;
  outline: none;
}

.prompt-text {
  margin: 0;
  display: -webkit-box;
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  /* 双击条目会触发填节点/复制，避免顺手选中正文 */
  user-select: none;
}

.item-del {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--c-muted);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.item-del:hover {
  background: color-mix(in srgb, var(--c-text) 8%, transparent);
  color: var(--c-danger);
}

.asset-grid {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0 12px 12px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  align-content: start;
  gap: 8px;
}

/* 资产库上区：左侧分类树 + 右侧收藏素材 */
.manage-box {
  flex: 1 1 auto;
  min-height: 120px;
  display: flex;
  flex-direction: column;
  margin: 0 12px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-surface-3);
  overflow: hidden;
}

/* 上下两区之间的拖拽分隔条：细横线 + 中间一小段抓手 */
.manage-split {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  height: 14px;
  margin: 0 12px;
  cursor: row-resize;
  touch-action: none;
}

.manage-split-grip {
  width: 34px;
  height: 3px;
  border-radius: 2px;
  background: var(--c-line);
  transition: background 0.15s ease, width 0.15s ease;
}

.manage-split:hover .manage-split-grip,
.manage-split.is-dragging .manage-split-grip {
  width: 52px;
  background: var(--c-accent);
}

.manage-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  padding: 6px 8px;
  border-bottom: 1px solid var(--c-line);
}

.manage-title {
  flex: 0 0 auto;
  color: var(--c-text);
  font-size: 11px;
  font-weight: 600;
}

.manage-hint {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--c-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.manage-btn {
  flex: 0 0 auto;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--c-line);
  border-radius: 6px;
  background: transparent;
  color: var(--c-muted);
  font-size: 11px;
  cursor: pointer;
}

.manage-btn:hover {
  color: var(--c-text);
  border-color: var(--c-border-strong);
}

.manage-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}

.manage-tree {
  flex: 0 0 152px;
  overflow-y: auto;
  padding: 4px 2px;
  border-right: 1px solid var(--c-line);
}

.tree-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 3px;
  height: 24px;
  padding-right: 4px;
  border-radius: 6px;
  color: var(--c-muted);
  font-size: 11px;
  cursor: pointer;
  user-select: none;
}

.tree-row:hover {
  background: color-mix(in srgb, var(--c-text) 6%, transparent);
  color: var(--c-text);
}

.tree-row.is-active {
  background: var(--c-accent-weak);
  color: var(--c-accent-ink);
}

/* 拖素材到分类上时的落点高亮 */
.tree-row.is-drop {
  border-radius: 8px;
  outline: 1px dashed var(--c-accent);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--c-accent) 16%, transparent);
}

.tree-caret {
  flex: 0 0 12px;
  width: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 9px;
  line-height: 1;
  cursor: pointer;
}

.tree-caret:disabled {
  cursor: default;
  opacity: 0.5;
}

/* 名称和「已删除」标记贴在一起，剩余宽度由这层吃掉，标记不再被推到最右边 */
.tree-label {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.tree-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-count {
  flex: 0 0 auto;
  color: var(--c-muted);
  font-size: 10px;
}

/* 画布已删除但收藏保留的标记 */
.tree-orphan {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--c-danger) 18%, transparent);
  color: var(--c-danger);
  font-size: 9px;
  line-height: 14px;
}

/* 操作按钮浮在行尾上方，数量原地隐藏：悬停时布局不跳动 */
.tree-tools {
  position: absolute;
  right: 2px;
  top: 50%;
  transform: translateY(-50%);
  display: none;
  gap: 2px;
}

.tree-row:hover .tree-tools {
  display: flex;
}

.tree-row:hover .tree-count {
  visibility: hidden;
}

.tree-tools button {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--c-muted);
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
}

.tree-tools button:hover {
  background: color-mix(in srgb, var(--c-text) 12%, transparent);
  color: var(--c-text);
}

/* 删除整块无主收藏：红色垃圾桶，和新建 / 重命名区分开 */
.tree-tools button.is-danger {
  display: grid;
  place-items: center;
  color: var(--c-danger);
}

.tree-tools button.is-danger:hover {
  background: color-mix(in srgb, var(--c-danger) 18%, transparent);
  color: var(--c-danger);
}

.tree-empty {
  margin: 8px 6px;
  color: var(--c-muted);
  font-size: 10px;
  line-height: 1.5;
}

.manage-grid {
  flex: 1 1 auto;
  min-width: 0;
  overflow-y: auto;
  padding: 6px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(74px, 1fr));
  align-content: start;
  gap: 6px;
}

/* 拖素材到收藏网格上：整个网格作为落点高亮 */
.manage-grid.is-drop {
  border-radius: 10px;
  outline: 1px dashed var(--c-accent);
  outline-offset: -3px;
  background: color-mix(in srgb, var(--c-accent) 10%, transparent);
}

/* 资产库下区：最新素材，固定 6 列 × 2 行的高度，多了在里面滚动 */
.recent-box {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  margin: 0 12px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  overflow: hidden;
}

.recent-box .lib-cats {
  padding: 6px 8px 0;
}

/* 6 个方块 + 间距 + 内边距换算下来，容器高 ≈ 宽的 1/2.9 刚好两行 */
.asset-grid.is-recent {
  flex: 0 0 auto;
  width: 100%;
  aspect-ratio: 2.9 / 1;
  padding: 8px;
  grid-template-columns: repeat(6, 1fr);
  gap: 6px;
}

/* 收藏素材右上角的删除按钮：悬停才出现 */
.asset-del {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 1;
  display: none;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.62);
  color: #f4f4f8;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.asset-cell:hover .asset-del {
  display: grid;
}

/* 删除按钮和视频角标位置重叠，悬停时只留删除 */
.asset-cell:hover .asset-badge {
  display: none;
}

.asset-del:hover {
  background: var(--c-danger);
}

/* 收藏素材右键菜单 */
.file-menu-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
}

.file-menu {
  position: fixed;
  min-width: 118px;
  padding: 6px;
  border: 1px solid var(--c-line);
  border-radius: 10px;
  background: var(--c-panel);
  box-shadow: 0 10px 30px var(--c-shadow);
  backdrop-filter: blur(10px);
}

.file-menu button {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--c-text);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.file-menu button:hover {
  background: var(--c-hover);
}

.file-menu button.is-danger {
  color: var(--c-danger);
}

.asset-cell {
  position: relative;
  /* 用 padding-top 撑正方形：grid 自动行高不认 aspect-ratio，行会被压矮导致方块互相压盖 */
  padding-top: 100%;
  overflow: hidden;
  border: 1px solid var(--c-line);
  border-radius: 9px;
  /* 透明区域透出棋盘格：带蒙板的图片能直接看出涂抹范围 */
  background-color: var(--c-surface-2);
  background-image:
    linear-gradient(
      45deg,
      rgba(255, 255, 255, 0.14) 25%,
      transparent 25%,
      transparent 75%,
      rgba(255, 255, 255, 0.14) 75%
    ),
    linear-gradient(
      45deg,
      rgba(255, 255, 255, 0.14) 25%,
      transparent 25%,
      transparent 75%,
      rgba(255, 255, 255, 0.14) 75%
    );
  background-size: 12px 12px;
  background-position: 0 0, 6px 6px;
  cursor: grab;
  user-select: none;
}

.asset-cell:hover {
  border-color: color-mix(in srgb, var(--c-accent) 55%, transparent);
}

.asset-cell.is-selected {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 1px var(--c-accent) inset;
}

.asset-cell.is-selected::after {
  content: "✓";
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--c-accent);
  color: var(--c-on-accent);
  font-size: 10px;
  line-height: 1;
}

.asset-cell img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.asset-ext {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--c-muted);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.asset-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 10px 5px 4px;
  overflow: hidden;
  color: #f4f4f8;
  font-size: 10px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
}

/* 视频/音频角标：视频有缩略图，再叠一个播放符号 */
.asset-badge {
  position: absolute;
  top: 5px;
  right: 5px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: #f4f4f8;
  font-size: 9px;
  line-height: 1;
}

.asset-badge.is-audio {
  color: var(--accent-yellow, #f2ff59);
}

.lib-empty {
  grid-column: 1 / -1;
  margin: 18px 0;
  color: var(--c-muted-2);
  font-size: 12px;
  text-align: center;
}

.lib-more {
  grid-column: 1 / -1;
  margin: 4px 0 8px;
  color: var(--c-muted-2);
  font-size: 11px;
  text-align: center;
}

.lib-foot {
  flex: 0 0 auto;
  padding: 8px 12px 10px;
  border-top: 1px solid var(--c-line);
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.4;
}

/* 悬停预览气泡（Teleport 到 body） */
.preview-bubble {
  position: fixed;
  z-index: 40;
  overflow: hidden;
  border: 1px solid var(--c-line-strong);
  border-radius: 14px;
  background: var(--c-surface);
  box-shadow: 0 18px 44px var(--c-shadow);
  pointer-events: none;
}

.preview-bubble img,
.preview-bubble video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
  /* 蒙板区域显示为棋盘格 */
  background-color: var(--c-surface-2);
  background-image:
    linear-gradient(45deg, rgba(255, 255, 255, 0.14) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.14) 75%),
    linear-gradient(45deg, rgba(255, 255, 255, 0.14) 25%, transparent 25%, transparent 75%, rgba(255, 255, 255, 0.14) 75%);
  background-size: 12px 12px;
  background-position: 0 0, 6px 6px;
}

.preview-bubble-audio {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--c-muted);
  font-size: 13px;
}

.preview-bubble-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 18px 10px 8px;
  overflow: hidden;
  color: #eaeaef;
  font-size: 11px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.78));
}

/* 任务队列日志 */
.history-list {
  gap: 0;
}

.history-group:first-child .history-day {
  margin-top: 2px;
}

.history-day {
  margin: 10px 0 4px;
  color: var(--c-muted);
  font-size: 11px;
  font-weight: 500;
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 9px;
  padding: 6px;
  border-radius: 9px;
}

.history-item:hover {
  background: var(--c-surface-3);
}

.history-thumb {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 7px;
  background: var(--c-surface-2);
  color: var(--c-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

/* 运行中的任务用旋转箭头代替缩略图 */
.history-thumb.is-spinning span {
  animation: history-spin 1.1s linear infinite;
  font-size: 15px;
}

@keyframes history-spin {
  to {
    transform: rotate(360deg);
  }
}

.history-thumb img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

/* 文件名在上、状态/耗时在下，上下贴住整行的 40px 高度 */
.history-body {
  flex: 1 1 auto;
  min-width: 0;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 2px;
}

.history-name {
  margin: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-meta {
  margin: 0;
  display: -webkit-box;
  overflow: hidden;
  color: var(--c-muted);
  font-size: 11px;
  line-height: 1.4;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.history-meta.is-error {
  color: var(--c-danger);
}

/* 停止运行中 / 移除排队中的任务 */
.history-stop {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0 0 1px;
  border: 1px solid var(--c-line);
  border-radius: 7px;
  background: transparent;
  color: var(--c-muted);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.history-stop:hover:not(:disabled) {
  border-color: var(--c-danger);
  color: var(--c-danger);
}

.history-stop:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
