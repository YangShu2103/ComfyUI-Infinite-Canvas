// 节点素材：自身 / 上游两份列表、面板媒体条的展示与拖动排序、缩略图与悬停气泡、
// 删除单张素材、空节点上传入口。拖动排序只在本节点内生效。
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { FILE_ASSET_DRAG_TYPE } from "../../../../shared/assetDrag.js";
import { setDragPreview } from "../../../../shared/dragPreview.js";
import { gestureHeld } from "../../../../shared/keyboard/keymap.js";

const ASSET_DRAG_TYPE = "application/x-infinite-canvas-asset";

export function useNodeMedia({ props, graph }) {
  // 节点自身素材（节点内堆叠预览用）
  const ownMedia = computed(() => props.data.media || []);
  // 上游带进来的素材：只在面板里展示，不算节点自身媒体
  const inputMedia = computed(() => props.data.inputMedia || []);

  const index = computed(() => {
    const len = ownMedia.value.length;
    if (!len) return 0;
    return Math.min(Math.max(props.data.index || 0, 0), len - 1);
  });

  // 面板媒体条：上游在前、自己的在后，中间用分隔线隔开
  const stripItems = computed(() => {
    const entries = inputMedia.value.map((item, i) => ({ item, group: "input", i, sep: false }));
    ownMedia.value.forEach((item, i) => {
      entries.push({ item, group: "own", i, sep: inputMedia.value.length > 0 && i === 0 });
    });
    return entries;
  });

  function select(i) {
    props.data.index = i;
  }

  // 上方操作组件实例：双击素材时直接借它进全屏预览
  const actionsRef = ref(null);

  function openPreviewPanel(i) {
    if (i !== index.value) select(i);
    actionsRef.value?.openPreviewPanel();
  }

  // 堆叠定位：当前卡片居中，左右相邻卡片向两侧错开并缩小
  function cardStyle(i) {
    const offset = i - index.value;
    const abs = Math.abs(offset);
    return {
      transform: `translateX(calc(-50% + ${offset * 38}%)) scale(${offset === 0 ? 1 : 0.92})`,
      zIndex: String(10 - abs),
      opacity: abs === 0 ? 1 : abs <= 2 ? 0.9 : 0.5,
    };
  }

  // 点非当前卡片只用于切换，不触发节点拖动
  function onCardMouseDown(event, i) {
    if (i !== index.value) event.stopPropagation();
  }

  // 缩略图加载失败（视频抽帧失败等）时退回原图，避免卡片出现空白
  const thumbFails = reactive({});

  function mediaKey(item) {
    const ref = item && item.ref;
    if (ref && ref.filename) return `${ref.type || ""}:${ref.subfolder || ""}/${ref.filename}`;
    return (item && item.id) || "";
  }

  function onThumbError(item) {
    const key = mediaKey(item);
    if (key) thumbFails[key] = true;
  }

  // 节点卡片会随缩放放大，单独要更高清的一档（1280）；素材条仍用默认 640 省流量
  function cardSrc(item) {
    const url = displaySrc(item);
    if (!url || !item || !item.ref) return url;
    return url.replace(/([?&]size=)\d+/, "$11280");
  }

  // 展示用地址：优先后端缩略图，失败或无引用（本地 blob）时用原图
  function displaySrc(item) {
    if (!item) return "";
    if (item.thumbUrl && !thumbFails[mediaKey(item)]) return item.thumbUrl;
    return item.url;
  }

  // 视频封面地址：只认服务端缩略图，拿不到就返回空串（由模板渲染占位块）
  function videoThumb(item) {
    if (!item || !item.thumbUrl) return "";
    if (thumbFails[mediaKey(item)]) return "";
    return cardSrc(item);
  }

  // 预览气泡用：视频只给封面，图片给缩略图（失败时退回原图）
  function previewThumb(item) {
    if (!item) return "";
    if (item.kind === "video") return videoThumb(item);
    if (item.kind !== "image") return "";
    return displaySrc(item);
  }

  // 面板媒体条：悬停缩略图时的快速预览气泡（Teleport 到 body，避免被节点/面板裁剪）
  const previewCard = ref(null);
  let previewTimer = null;

  function closePreview() {
    clearTimeout(previewTimer);
    previewCard.value = null;
  }

  function openPreview(event, entry) {
    clearTimeout(previewTimer);
    // 拖动过程中不弹预览
    if (dragEntry.value) return;
    const rect = event.currentTarget.getBoundingClientRect();
    previewTimer = setTimeout(() => {
      previewCard.value = {
        item: entry.item,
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
      // 音频和还没封面的视频没有尺寸可测，直接给个固定小卡片
      if (!previewThumb(entry.item)) {
        placePreview(200, 88, true);
      }
    }, 260);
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

  // 面板收起（节点取消选中）时把气泡一起关掉
  watch(
    () => props.selected,
    (open) => {
      if (!open) closePreview();
    }
  );

  // 面板媒体条：拖动排序（只在同一组内排序，不会动到别的节点）
  const dragEntry = ref(null);
  const overEntry = ref(null);

  function isSameEntry(a, b) {
    return !!a && !!b && a.group === b.group && a.i === b.i;
  }

  function isDragging(entry) {
    return isSameEntry(dragEntry.value, entry);
  }

  function isOver(entry) {
    return !!dragEntry.value && dragEntry.value.group === entry.group && isSameEntry(overEntry.value, entry);
  }

  function onStripDragStart(event, entry) {
    dragEntry.value = entry;
    overEntry.value = entry;
    closePreview();
    event.dataTransfer.effectAllowed = "copyMove";
    // 部分浏览器需要写入数据才会真正开始拖拽
    event.dataTransfer.setData("text/plain", String(entry.i));
    setDragPreview(event, [event.currentTarget]);
    // 自己的素材可以拖出媒体条：落在画布空白处会新建一个节点，
    // 落在资产库的分类上会被收藏（那边认的是资产库那套引用载荷）
    if (entry.group === "own") {
      event.dataTransfer.setData(
        ASSET_DRAG_TYPE,
        JSON.stringify({ nodeId: props.id, index: entry.i })
      );
      const ref = entry.item?.ref;
      if (ref?.filename) {
        event.dataTransfer.setData(
          FILE_ASSET_DRAG_TYPE,
          JSON.stringify([
            {
              filename: ref.filename,
              subfolder: ref.subfolder || "",
              type: ref.type || "output",
              name: entry.item.name || ref.filename,
              kind: entry.item.kind || "image",
            },
          ])
        );
      }
    }
  }

  function onStripDragOver(event, entry) {
    if (!dragEntry.value || dragEntry.value.group !== entry.group) return;
    overEntry.value = entry;
  }

  function onStripDrop(event, entry) {
    const from = dragEntry.value;
    dragEntry.value = null;
    overEntry.value = null;
    if (!from || from.group !== entry.group || from.i === entry.i) return;

    graph?.captureUndo?.(true);
    const key = entry.group === "input" ? "inputMedia" : "media";
    const list = [...(props.data[key] || [])];
    const [moved] = list.splice(from.i, 1);
    list.splice(entry.i, 0, moved);
    props.data[key] = list;
    // 自己的素材重排后，预览跟着被拖动的那张走
    if (entry.group === "own") props.data.index = entry.i;
  }

  function onStripDragEnd() {
    dragEntry.value = null;
    overEntry.value = null;
  }

  function onStripClick(entry) {
    if (entry.group === "own") props.data.index = entry.i;
  }

  // 节点被删除时只释放本地预览生成的 blob URL（/view 引用不需要释放）
  onBeforeUnmount(() => {
    closePreview();
    for (const item of props.data.media || []) {
      if (item.blob) URL.revokeObjectURL(item.url);
    }
  });

  // 删除第 i 张自身素材（只从节点上移除，input 文件保留，由资产面板统一管理）
  function removeMediaAt(i) {
    // 删除后鼠标可能停在原地不再触发 mouseleave，悬停预览气泡要主动关掉
    closePreview();
    const list = props.data.media || [];
    if (!list[i]) return;

    graph?.captureUndo?.();
    const at = index.value;
    // blob 预览地址先不回收：撤销回来还要用，节点卸载时统一释放

    const rest = list.filter((_, k) => k !== i);
    props.data.media = rest;
    // 当前预览卡跟着修正：删的是它自己就停在同一位置，删的是前面的就左移一位
    props.data.index = at > i ? at - 1 : at === i ? Math.min(i, rest.length - 1) : at;
  }

  // 上传失败后点卡片上的"重试"，用还留在内存里的原始文件重新上传
  function retryItem(item) {
    graph?.retryUpload?.(item);
  }

  // 空节点点击直接打开系统文件选择框，选中的文件追加到本节点
  const fileInput = ref(null);
  let emptyGrab = null;

  function onEmptyMouseDown(event) {
    // 按着复制手势时不要记下起点：那一下是"拖出副本"，不是"点开文件选择框"
    if (event.button !== 0 || gestureHeld("canvas.duplicateDrag", event)) return;
    emptyGrab = { x: event.clientX, y: event.clientY };
  }

  function onEmptyClick(event) {
    const start = emptyGrab;
    emptyGrab = null;
    // 拖动节点也会在同一个元素上产生 click，位移过大就不算点击
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    pickFiles();
  }

  function pickFiles() {
    // 预览模式只展示外观，不接管上传：素材由画布上的节点自己管理
    if (props.preview) return;
    if (!fileInput.value) return;
    // 重置后才能再次选中同一个文件
    fileInput.value.value = "";
    fileInput.value.click();
  }

  function onFilesPicked(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length) graph?.appendMedia?.(props.id, files);
  }

  return {
    ownMedia,
    inputMedia,
    index,
    stripItems,
    select,
    actionsRef,
    openPreviewPanel,
    cardStyle,
    onCardMouseDown,
    thumbFails,
    mediaKey,
    onThumbError,
    cardSrc,
    displaySrc,
    videoThumb,
    previewThumb,
    previewCard,
    closePreview,
    openPreview,
    fitPreview,
    placePreview,
    dragEntry,
    overEntry,
    isDragging,
    isOver,
    onStripDragStart,
    onStripDragOver,
    onStripDrop,
    onStripDragEnd,
    onStripClick,
    removeMediaAt,
    retryItem,
    fileInput,
    onEmptyMouseDown,
    onEmptyClick,
    pickFiles,
    onFilesPicked,
  };
}
