/**
 * 产物全屏预览的状态：点开哪一张、切到第几张。
 *
 * 放模块级是因为点开在消息卡片里、关闭在面板的 Esc 里，两处拿同一份；
 * 面板收起再打开时预览本来就该没了，所以不需要持久化。
 */
import { ref } from "vue";

export const preview = ref(null); // { media: [...], index: n }

export function openPreview(res, index) {
  const item = res?.items?.[index];
  // 文本 / 未知类型没有能看的内容，不弹预览
  if (!item || !["image", "video", "audio"].includes(item.kind)) return;
  preview.value = { media: res.items, index };
}

export function closePreview() {
  preview.value = null;
}
