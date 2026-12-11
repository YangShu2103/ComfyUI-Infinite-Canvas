<template>
  <!-- 生成产物铺在气泡外：气泡只有 86% 宽，图片挤在里面看不清 -->
  <div v-if="msg.generating" class="ap-gen is-running">
    <span class="ap-gen-dot" aria-hidden="true" />
    <div class="ap-gen-run">
      <span>{{ generatingTitle }}</span>
      <!-- 采样百分比来自 ComfyUI 的 /ws；只拿到队列位置时不画进度条 -->
      <div
        v-if="progressPct !== null"
        class="ap-gen-bar"
        role="progressbar"
        :aria-valuenow="progressPct"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <i :style="{ width: `${progressPct}%` }" />
      </div>
      <span class="ap-gen-note">{{ generatingNote }}</span>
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
        @click="pushResultToCanvas(res)"
      >
        加到画布
      </button>
      <!-- 只有一个文本产物时，动作和图片卡一样放在标题行里 -->
      <div v-if="res.texts && res.texts.length === 1" class="ap-gen-headacts">
        <button
          class="ap-gen-act"
          type="button"
          title="把这段文字建成画布上的文本节点"
          @click="pushTextToCanvas(res.texts[0], res.label || res.workflow)"
        >
          加到画布
        </button>
        <button
          class="ap-gen-act"
          type="button"
          title="复制这段文字"
          @click="copyResultText(res.texts[0])"
        >
          复制
        </button>
      </div>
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
    <!-- 文本产物（反推 / 打标 / 润色这类工作流）。
         一段的时候动作在标题行里；多段（打标一次出好几条）每段各自带动作，
         标题行放不下，退化成贴在各自文本框上方 -->
    <template v-for="(text, ti) in res.texts" :key="`t${ti}`">
      <div v-if="res.texts.length > 1" class="ap-gen-textbar">
        <span class="ap-gen-textno">文本 {{ ti + 1 }}</span>
        <button
          class="ap-gen-act"
          type="button"
          title="把这段文字建成画布上的文本节点"
          @click="pushTextToCanvas(text, res.label || res.workflow)"
        >
          加到画布
        </button>
        <button
          class="ap-gen-act"
          type="button"
          title="复制这段文字"
          @click="copyResultText(text)"
        >
          复制
        </button>
      </div>
      <pre class="ap-gen-text">{{ text }}</pre>
    </template>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { toast } from "../../../shared/useToast.js";
import { FILE_ASSET_DRAG_TYPE } from "../../../shared/assetDrag.js";
import { setDragPreview } from "../../../shared/dragPreview.js";
import { copyText } from "../utils/agentText.js";
import { useAgentTools } from "../useAgentTools.js";
import { openPreview } from "../useAgentPreview.js";

const props = defineProps({
  // 一条助手消息：只用到 generating / stopping / results 三个字段
  msg: { type: Object, required: true },
});

const { addResultToCanvas, addTextToCanvas, stopGenerating } = useAgentTools();

// 图片 / 视频产物的「加到画布」：和文本产物一样给一句反馈，
// 取不到素材时不能点了没反应
function pushResultToCanvas(res) {
  if (addResultToCanvas(res)) toast("已加到画布");
  else toast.error("加到画布失败");
}

// 文本产物的两个小动作：复制到剪贴板 / 建成画布上的文本节点
async function copyResultText(text) {
  const ok = await copyText(String(text || ""));
  if (ok) toast("已复制");
  else toast.error("复制失败，请手动选中");
}

function pushTextToCanvas(text, label) {
  if (addTextToCanvas(text, label)) toast("已加到画布");
  else toast.error("加到画布失败");
}

// 生成状态由后端 SSE 的 progress 帧更新：{status, pct, value, max, position}
const progressPct = computed(() => {
  const gen = props.msg.generating;
  return gen && typeof gen.pct === "number" ? gen.pct : null;
});

const generatingTitle = computed(() => {
  const gen = props.msg.generating || {};
  const workflow = gen.args && gen.args.workflow ? `「${gen.args.workflow}」` : "";
  if (gen.status === "failed") return `工作流执行失败${workflow}`;
  if (gen.status === "finished") return "生成完成，正在整理产物…";
  // 先判采样：进度帧是合并进 generating 的，排队时留下的 position 可能还在
  if (gen.status === "sampling" && typeof gen.pct === "number") {
    return `正在跑工作流${workflow} ${gen.pct}%`;
  }
  if (gen.status === "queued") {
    return `排队中${gen.position ? `（第 ${gen.position} 位）` : ""}${workflow ? ` ${workflow}` : ""}`;
  }
  return `正在跑工作流${workflow}…`;
});

const generatingNote = computed(() => {
  const gen = props.msg.generating || {};
  if (gen.status === "queued") return "排在别的任务后面，轮到后会自动开始";
  if (gen.status === "finished") return "产物马上铺到对话里";
  if (gen.status === "sampling" && gen.max) {
    const value = gen.value ?? "?";
    return `采样 ${value}/${gen.max}`;
  }
  if (gen.status === "failed") return "看对话里的失败原因，或稍后重试";
  return "出图几十秒、视频几分钟，先别关面板";
});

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
  // 和其他素材入口共用同一套堆叠影像；图片 / 视频用缩略图，音频等仍克隆格子显示名称
  const item = res.items?.[index];
  const layer =
    item && (item.kind === "image" || item.kind === "video")
      ? item.thumbUrl || event.currentTarget
      : event.currentTarget;
  setDragPreview(event, [layer]);
}
</script>

<style scoped>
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

/* 运行中的任务卡：右侧「中断」，只停这个工作流，对话继续。
   卡片里是「标题 / 进度条 / 采样」三行，按钮单独居中，不跟着第一行贴顶 */
.ap-gen-stop {
  flex: none;
  align-self: center;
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

/* 采样进度条：宽度按 ComfyUI /ws 的 value/max 算 */
.ap-gen-bar {
  height: 3px;
  margin: 3px 0 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-accent) 18%, var(--c-line));
  overflow: hidden;
}

.ap-gen-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--c-accent);
  transition: width 0.25s ease;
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

/* 标题行右侧的按钮组：文本产物和图片产物一样，动作跟标题同一行 */
.ap-gen-headacts {
  display: flex;
  gap: 6px;
  margin-left: auto;
}

.ap-gen-headacts .ap-gen-act {
  margin-left: 0;
}

/* 标题行下面直接跟文本框：别再叠一份上间距 */
.ap-gen-head + .ap-gen-text {
  margin-top: 0;
}

/* 多段文本时每段上方的小工具条：左侧标序号，右侧是动作 */
.ap-gen-textbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.ap-gen-textbar .ap-gen-act {
  margin-left: 0;
}

.ap-gen-textno {
  margin-right: auto;
  font-size: 11px;
  color: var(--c-muted);
}

/* 紧跟着工具条的文本框：别再多叠一份上间距，否则按钮和文字离太远 */
.ap-gen-textbar + .ap-gen-text {
  margin-top: 4px;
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
</style>
