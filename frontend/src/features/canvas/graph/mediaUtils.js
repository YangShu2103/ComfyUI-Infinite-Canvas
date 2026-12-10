// 素材地址与序列化工具：/view 与缩略图地址、类型猜测、id 生成、运行时字段的剥离与还原。
// ComfyUI 的 /view 地址：素材存在 input 目录，产物存在 output 目录，前端只存引用
// version 是缓存标识：同名文件被重新生成时 filename 不变，靠它绕开浏览器缓存的旧视频 / 旧图
function mediaUrl(ref, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "input",
  });
  if (version) params.set("v", String(version));
  return `/view?${params.toString()}`;
}

function guessKind(filename) {
  if (/\.(png|jpe?g|webp|gif|bmp|tiff)$/i.test(filename || "")) return "image";
  if (/\.(mp4|webm|mov|mkv|avi)$/i.test(filename || "")) return "video";
  if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(filename || "")) return "audio";
  return "image";
}

function newId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// 缩略图地址：后端按 ref 生成并缓存 WebP，只用于节点/面板展示；执行、下载、预览仍用原图
// size 是缩略图最长边档位（320 / 640 / 960），节点卡片会放大，所以默认用 640
// version 是缓存标识：同名文件被重新生成时 filename 不变，靠它让浏览器换掉旧缩略图
function mediaThumbUrl(ref, size = 640, version = "") {
  const params = new URLSearchParams({
    filename: ref.filename || "",
    subfolder: ref.subfolder || "",
    type: ref.type || "input",
    size: String(size),
    // 缩略图接口升级（保留 alpha）后用它刷掉浏览器里 immutable 缓存的旧图
    tv: "2",
  });
  if (version) params.set("v", String(version));
  return `/infinite_canvas/api/library/thumb?${params.toString()}`;
}

// 序列化时去掉运行时字段（url / thumbUrl 由 ref 推导，file 是上传中的本地文件，
// pending / error 只代表这一次上传的状态）
function stripMediaItem(item) {
  const { url, thumbUrl, blob, file, pending, error, ...rest } = item;
  return rest;
}

// 反序列化时根据 ref 还原 /view 地址与原图缩略图地址（JSON 里只存引用，不存完整 URL）
function hydrateMediaItem(item) {
  if (!item) return item;
  if (!item.ref || !item.ref.filename) return item;
  return { ...item, url: mediaUrl(item.ref, item.id), thumbUrl: mediaThumbUrl(item.ref, 640, item.id) };
}

// 素材指纹：除了 id 还带上文件名。
// 裁剪/扩图回写时是就地替换，id 保持不变但内容已经变了
function mediaKeyOf(node) {
  return (node.data?.media || [])
    .map((item) => `${item.id}/${item.ref?.filename || ""}`)
    .join(",");
}

export { mediaUrl, guessKind, newId, mediaThumbUrl, stripMediaItem, hydrateMediaItem, mediaKeyOf };
