// 节点运行：等上游、等素材上传、拼装参数后提交给 ComfyUI，以及中断 / 重新运行。
import { ref } from "vue";

export function useNodeRun({
  props,
  flow,
  graph,
  ownMedia,
  inputMedia,
  mediaNames,
  buildMediaRanks,
  resolveValue,
  fields,
  loadFields,
  upstreamPrompts,
  promptField,
  isBusy,
  isWaiting,
  isUploading,
  closePreview,
}) {
  const runError = ref("");

  // 当前节点还没结束的上游（上传 / 等待 / 排队 / 运行 / 刚完成）
  function busyUpstreamIds() {
    const upstream = flow.edges.value
      .filter((edge) => edge.target === props.id)
      .map((edge) => edge.source);
    return upstream.filter((id) => graph.nodeBusy?.(id));
  }

  // 轮询等上游全部结束；上游节点被删或被手动中断都会放开，避免一直卡住。
  // 不设超时：上游可能是跑一两个小时的视频任务，提前放开会让下游拿不到它的产物
  function waitUpstreamsIdle(targetId) {
    if (!busyUpstreamIds().length) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const gone = !flow.nodes.value.some((node) => node.id === targetId);
        // 等待期间被手动中断：等待状态已被清掉，直接放弃这次提交
        const cancelled = graph.runStates?.[targetId]?.status !== "waiting";
        const idle = !busyUpstreamIds().length;
        if (gone || cancelled || idle) {
          clearInterval(timer);
          resolve();
        }
      }, 300);
    });
  }

  function onRunClick() {
    if (isBusy.value || isWaiting.value) {
      interruptRun();
      return;
    }
    run();
  }

  // 中断：等待上游的直接放弃这次派发（还没提交给 ComfyUI）；
  // 运行中的取消执行，排队中的从队列里删掉（后端按队列状态自动区分）
  async function interruptRun() {
    runError.value = "";
    if (isWaiting.value) {
      graph.clearWaiting(props.id);
      return;
    }
    await graph.abortPrompt(props.id);
  }

  // 重新运行：先清空自身素材，让 run() 原地回填，避免每次抽卡都派生新的下游节点
  function rerun() {
    if (!props.data.workflow) {
      runError.value = "先在左侧选择工作流";
      return;
    }
    if (isBusy.value || isWaiting.value || isUploading.value) return;
    closePreview();
    props.data.media = [];
    props.data.index = 0;
    run();
  }

  // 运行：有自身素材时立刻派生下游节点承接产物（空节点即出现），
  // 素材还在上传就先在它身上显示"文件上传中…"，上传落定后再真正提交；当前节点不被阻塞。
  // 允许连续点击派发多个节点，每次点击都独立等待素材后各自提交
  async function run() {
    if (!props.data.workflow) {
      runError.value = "先在左侧选择工作流";
      return;
    }

    runError.value = "";

    // 预处理派发的分镜节点：分镜素材是上游素材，产物回填到它自己，
    // 所以永远原地重跑，不再派生新节点
    const inPlace = !!props.data.fromPreprocess;
    // 预览模式没有画布，产物一律回填到这一个节点上
    const targetId =
      !props.preview && !inPlace && ownMedia.value.length ? graph.spawnChildNode(props.id) : props.id;
    const spawnedChild = targetId !== props.id;

    try {
      // 上游还在上传/等待/排队/运行/刚完成时不能直接提交，否则拿不到上游产物：
      // 先以"等待中"占住下游节点，等上游结束再提交（状态保留到 trackPrompt 接管）
      if (busyUpstreamIds().length) {
        graph.markWaiting(targetId);
        await waitUpstreamsIdle(targetId);
        // 等待期间用户点了中断：等待状态已被清掉，这次派发直接作废
        if (graph.runStates?.[targetId]?.status !== "waiting") return;
      }
      // 自己或上游节点的素材还在上传时，不打断用户操作：等这些素材上传落定再提交
      const uploadIds = [...ownMedia.value, ...inputMedia.value]
        .filter((item) => item.pending && item.id)
        .map((item) => item.id);
      if (uploadIds.length) {
        if (targetId !== props.id) graph.markUploading(targetId);
        await graph.waitForUploads(uploadIds);
        if ([...ownMedia.value, ...inputMedia.value].some((item) => item.error)) {
          throw new Error("有素材上传失败，请在卡片上重试");
        }
      }
      // 素材引用带 type/subfolder：产物在 output 目录时由后端按需接入 input 再提交。
      // 分镜节点的参考素材来自上游（分镜素材 + 上一分镜产物），自身媒体是产物不能当输入
      const sourceMedia = inPlace ? inputMedia.value : ownMedia.value;
      const imageRefs = sourceMedia
        .filter((item) => item.kind === "image" && item.ref?.filename)
        .map((item) => ({ ...(item.masked?.ref || item.ref) }));

      // 暴露字段的值；没填过的用工作流里的默认值
      await loadFields();
      const params = {};
      // 媒体池共用；每个单张字段用哪张由节点编号升序的序号决定
      const mediaPools = {
        image: mediaNames("image"),
        audio: mediaNames("audio"),
        video: mediaNames("video"),
      };
      const mediaRanks = buildMediaRanks(fields.value);
      for (const field of fields.value) {
        params[field.nodeId] = params[field.nodeId] || {};
        params[field.nodeId][field.key] = resolveValue(field, mediaPools, mediaRanks);
      }

      // 上游文本节点按连线顺序拼接，放在自身提示词前面一起提交；
      // 只影响提交内容，不改动面板里自己的提示词
      const upstreamText = upstreamPrompts.value
        .map((item) => (item.text || "").trim())
        .filter(Boolean)
        .join("\n");
      if (upstreamText && promptField.value) {
        const { nodeId, key } = promptField.value;
        params[nodeId] = params[nodeId] || {};
        params[nodeId][key] = [upstreamText, params[nodeId][key]]
          .filter((value) => value != null && String(value).trim() !== "")
          .join("\n");

        // 派生出的下游节点：把这次实际提交的提示词写进它的参数，
        // 打开下游节点看到的就是「上游文本 + 自身提示词」，再次运行也沿用它
        if (spawnedChild) {
          const child = flow.findNode(targetId);
          if (child) {
            const next = { ...(child.data.params || {}) };
            next[nodeId] = { ...(next[nodeId] || {}), [key]: params[nodeId][key] };
            child.data.params = next;
          }
        }
      }

      // 等待期间节点可能被删掉，这种情况就不再提交（预览模式没有画布节点表，跳过这个校验）
      if (!props.preview && !flow.nodes.value.some((node) => node.id === targetId)) {
        return;
      }

      const { promptId, previewNodes } = await graph.submitExecution({
        workflow: props.data.workflow,
        params,
        imageRefs,
      });
      graph.trackPrompt(targetId, promptId, 0, previewNodes);
    } catch (error) {
      // 提交/上传失败时清掉等待状态和刚派生出的空节点（复用的节点保留，里面有上次的产物）
      graph.clearWaiting(targetId);
      if (spawnedChild) {
        graph.clearUploading(targetId);
        flow.removeNodes([targetId]);
        if (props.data.childId === targetId) props.data.childId = "";
      }
      runError.value = error.message || "运行失败";
    }
  }

  return { runError, busyUpstreamIds, waitUpstreamsIdle, onRunClick, interruptRun, rerun, run };
}
