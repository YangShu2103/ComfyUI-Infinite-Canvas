// 预处理节点：把分镜派发成下游节点、串行等待上游、字段按分镜解析、取消与等待连线维护。
import { computed, nextTick, reactive, ref, watch } from "vue";
import { mediaUrl, mediaThumbUrl, guessKind, newId, mediaKeyOf } from "./mediaUtils.js";
import { NODE_WIDTH, NODE_HEIGHT, NODE_GAP_Y, PREPROCESS_WIDTH } from "./constants.js";
import { defaultWorkflow } from "./workflowCache.js";
import { loadWorkflowFields } from "../../../shared/useWorkflowFields.js";

export function useGraphPreprocess({
  flow,
  nodes,
  edges,
  layoutRevision,
  runStates,
  preprocessStates,
  baseData,
  nextTitle,
  waitForUploads,
  placeClearBelow,
  addEdge,
  inheritMedia,
  nextNodeSeq,
  nextEdgeSeq,
  submitExecution,
  markUploading,
  clearUploading,
  nodeBusy,
  markWaiting,
  clearWaiting,
  markScheduling,
  clearScheduling,
  trackPrompt,
  abortPrompt,
}) {
  // ------------------------------------------------------------ 预处理
  // 创建下游节点时要把分镜提示词写进工作流第一个文本字段。
  // 字段定义统一走 useWorkflowFields 的共用缓存，它自己监听 workflows-changed 作废
  const fetchWorkflowFields = loadWorkflowFields;

  // 分镜下游节点的落位：没勾「继承」的分镜在预处理节点右侧一列往下排；
  // 勾了的分镜接在前一个分镜节点右侧偏下，形成斜向串联
  function shotNodePosition(source, index, prevNode = null) {
    if (prevNode) {
      const prevW = Math.max(NODE_WIDTH, Number(prevNode.data?.w) || NODE_WIDTH);
      return {
        x: Math.round(prevNode.position.x + prevW + 88),
        y: Math.round(prevNode.position.y + 56),
      };
    }
    const sourceW = Math.max(PREPROCESS_WIDTH, Number(source.data?.w) || PREPROCESS_WIDTH);
    const x = Math.round(source.position.x + sourceW + 88);
    const y = Math.round(
      placeClearBelow(
        x,
        Math.round(source.position.y + index * (NODE_HEIGHT + NODE_GAP_Y)),
        NODE_WIDTH,
        NODE_HEIGHT,
        source.id
      )
    );
    return { x, y };
  }

  // 为一个分镜新建普通节点：分镜素材作为它的上游素材，自己直接跑工作流、产物回填自身
  function createShotNode(preprocessId, shot, index, prevNode = null) {
    const source = flow.findNode(preprocessId);
    if (!source) return "";
    const id = String(nextNodeSeq());
    flow.addNodes([
      {
        id,
        type: "workflow",
        position: shotNodePosition(source, index, prevNode),
        data: {
          ...baseData(`任务 ${index + 1}`),
          // 任务角标单独显示，节点名走普通节点的「节点n」
          title: nextTitle("节点"),
          workflow: shot.workflow || defaultWorkflow(),
          params: JSON.parse(JSON.stringify(shot.params || {})),
          randomFields: JSON.parse(JSON.stringify(shot.randomFields || {})),
          // 分镜素材只进上游素材，节点自身媒体留给运行产物
          media: [],
          index: 0,
          inputMedia: (shot.media || []).map((item) => ({ ...item, sourceId: preprocessId })),
          // 标记来源：重新运行时复用同一个节点，不再派生子节点
          fromPreprocess: true,
          preprocessId,
          shotId: shot.id,
          // 画布上标识这个节点属于哪个任务
          taskLabel: `任务 ${index + 1}`,
        },
      },
    ]);
    addEdge(preprocessId, null, id, null);
    return id;
  }

  // 复用的分镜节点如果连线被用户删掉了，运行前补回来
  function ensureShotEdge(preprocessId, targetId) {
    if (edges.value.some((edge) => edge.source === preprocessId && edge.target === targetId)) {
      return;
    }
    addEdge(preprocessId, null, targetId, null);
  }

  // 分镜改了素材 / 工作流 / 参数后，重新运行要同步到已存在的分镜节点。
  // 分镜素材始终作为上游素材，节点自身媒体保留上一次的产物直到新结果落定
  function applyShotToNode(target, shot, preprocessId, index = NaN) {
    const data = target.data || (target.data = {});
    data.workflow = shot.workflow || defaultWorkflow();
    data.params = JSON.parse(JSON.stringify(shot.params || {}));
    data.randomFields = JSON.parse(JSON.stringify(shot.randomFields || {}));
    // 来自其他上游（例如上一分镜的产物）的素材原样保留
    const inherited = (data.inputMedia || []).filter((item) => item.sourceId !== preprocessId);
    const shotIds = new Set((shot.media || []).map((item) => item.id));
    data.inputMedia = [
      ...(shot.media || []).map((item) => ({ ...item, sourceId: preprocessId })),
      ...inherited,
    ];
    // 旧版把分镜素材当成节点自身媒体，这里清掉，避免和上游素材重复
    data.media = (data.media || []).filter((item) => !shotIds.has(item.id));
    data.index = 0;
    data.fromPreprocess = true;
    data.preprocessId = preprocessId;
    data.shotId = shot.id;
    if (Number.isFinite(index)) data.taskLabel = `任务 ${index + 1}`;
  }

  // 把分镜提示词写进工作流暴露的第一个文本字段；没有文本字段时留在 promptDraft
  async function applyShotPrompt(target, shot) {
    const prompt = shot.prompt || "";
    target.data.promptDraft = prompt;
    if (!prompt || !target.data.workflow) return;
    const fields = await fetchWorkflowFields(target.data.workflow);
    const field = fields.find((item) => item.type === "textarea" || item.type === "text");
    if (!field) return;
    // 拉字段期间节点可能已被删掉
    const alive = flow.findNode(target.id);
    if (!alive) return;
    const params = { ...(alive.data.params || {}) };
    params[field.nodeId] = { ...(params[field.nodeId] || {}), [field.key]: prompt };
    alive.data.params = params;
  }

  // ComfyUI 的图片/音频输入用的是 "子目录/文件名" 这种相对路径
  function shotFileName(ref) {
    if (!ref?.filename) return "";
    return ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;
  }

  function shotRandomInt(field) {
    const min = Number(field.min ?? 0);
    const max = Number(field.max ?? 4294967295);
    const lo = Number.isFinite(min) ? Math.max(0, Math.ceil(min)) : 0;
    const hi = Number.isFinite(max) && max >= lo ? Math.floor(max) : 4294967295;
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  // 分镜节点提交时的字段取值：媒体字段从分镜素材解析，随机字段每次刷新
  function resolveShotField(data, field, media) {
    const fallback = field.default === undefined || field.default === null ? "" : field.default;
    const stored = data.params?.[field.nodeId]?.[field.key];
    const value = stored === undefined ? fallback : stored;
    if (field.type === "image" || field.type === "audio" || field.type === "video") {
      const item = media.find((entry) => entry.kind === field.type && entry.ref?.filename);
      return item ? shotFileName(item.masked?.ref || item.ref) : fallback;
    }
    if (field.type === "image_list") {
      const names = media
        .filter((entry) => entry.kind === "image" && entry.ref?.filename)
        .map((entry) => shotFileName(entry.masked?.ref || entry.ref));
      if (!names.length) return fallback;
      return typeof field.default === "string" ? JSON.stringify(names) : names;
    }
    if (field.type === "random") {
      // 和普通节点一致：默认每次运行重新取，骰子固定后才用存下来的值
      if (data.randomFields?.[field.id] === false) return value;
      return shotRandomInt(field);
    }
    return value;
  }

  // 分镜节点这一轮的运行 Promise：提交完就 resolve，失败则 reject
  const shotRuns = new Map();

  // 上游里还在忙的节点：正在运行 / 排队 / 上传，或者这一轮刚被派发还没提交完
  function busyUpstreamsOf(nodeId) {
    return edges.value
      .filter((edge) => edge.target === nodeId)
      .map((edge) => edge.source)
      .filter((id) => nodeBusy(id) || shotRuns.has(id));
  }

  // 勾了「继承」的任务要接着用上一个任务的文本产物（比如反推出来的提示词）：
  // 找到等待边指向上游任务，再取它的文本（纯文本时上游自己就是文本节点），
  // 并补一条 文本 → 本节点 的连线
  function inheritedTextSource(nodeId) {
    const waitEdge = edges.value.find((edge) => edge.target === nodeId && edge.data?.wait);
    if (!waitEdge) return null;
    const prev = flow.findNode(waitEdge.source);
    if (!prev) return null;
    const textNode =
      prev.type === "text"
        ? prev
        : prev.data?.textNodeId
          ? flow.findNode(prev.data.textNodeId)
          : null;
    if (!textNode) return null;
    // 上游自己就是文本节点时，等待边本身就是那条来源连线
    if (textNode.id !== nodeId && !edges.value.some((edge) => edge.source === textNode.id && edge.target === nodeId)) {
      addEdge(textNode.id, null, nodeId, null);
    }
    return textNode;
  }

  // 任务子节点上一轮跑出纯文本会变成文本节点；重新派发前还原成工作流节点，
  // 工作流 / 参数随后由 applyShotToNode 从任务里重新写回
  function restoreShotNode(node) {
    const data = node.data || {};
    const restored = {
      ...node,
      type: "workflow",
      data: {
        ...baseData("节点"),
        title: data.title || nextTitle("节点"),
        autoTitle: data.autoTitle !== false,
        fromPreprocess: true,
        preprocessId: data.preprocessId,
        shotId: data.shotId,
        taskLabel: data.taskLabel,
        media: [],
        index: 0,
      },
    };
    nodes.value = nodes.value.map((item) => (item.id === node.id ? restored : item));
    return restored;
  }

  // 上游没结束就先挂"等待中"，等全部空闲再提交（和画布上手动点运行的等待流程一致）。
  // 返回 false 表示等待期间被中断 / 节点被删，这次不再提交。
  // 不设超时：上游可能是跑两小时的视频任务，提前放开会让下游拿不到它的产物
  async function waitUpstreamsFree(nodeId) {
    if (!busyUpstreamsOf(nodeId).length) return true;
    markWaiting(nodeId);
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const gone = !flow.findNode(nodeId);
        // 等待期间被手动中断：等待状态已被清掉，直接放弃这次提交
        const cancelled = runStates[nodeId]?.status !== "waiting";
        const idle = !busyUpstreamsOf(nodeId).length;
        if (gone || cancelled || idle) {
          clearInterval(timer);
          resolve(!cancelled);
        }
      }, 300);
    });
  }

  // 跑一个分镜节点：分镜素材是它的上游素材（inputMedia），节点直接提交自己的工作流，
  // 产物回填到它自己；不再派生中间节点。预处理节点最多有几十个分镜，
  // 所以直接在这里提交，不依赖节点组件是否在视口内渲染。
  // gate：本轮上一个任务的提交 Promise，用来保证提交顺序和任务顺序一致
  async function runShotNode(nodeId, gate = null) {
    const node = flow.findNode(nodeId);
    if (!node) return;
    const workflow = node.data.workflow;
    if (!workflow) throw new Error("任务还没有选择工作流");

    // 入口先占位，且必须在第一个 await 之前：下面的等上游 / 拉字段 / 等上传
    // 都是异步的，这几百毫秒里 runStates 还没有这个节点，下游的 waitUpstreamsFree
    // 查 nodeBusy 会得到「空闲」，于是下游不等上游产物就提交给 ComfyUI——
    // AI 连着发多个 run_node（A→B→C）时必然踩到，表现就是 B 没用到 A 的图
    markScheduling(nodeId);
    // 中途放弃时要把占位撤掉。只清自己那一种状态：可能已被 waiting / queued 接管
    const dropPlaceholder = () => {
      clearWaiting(nodeId);
      clearScheduling(nodeId);
    };

    try {
      // 勾了"等待上一个分镜"的分镜节点会有一条来自上一分镜的连线：
      // 上游还在跑就先进入等待态，跑完再拿它的产物提交
      if (!(await waitUpstreamsFree(nodeId))) {
        dropPlaceholder();
        return;
      }
      if (!flow.findNode(nodeId)) {
        dropPlaceholder();
        return;
      }

      // 等上一个任务真正提交出去再提交自己，避免字段请求慢的任务被后面的插队
      if (gate) await gate;
      if (!flow.findNode(nodeId)) {
        dropPlaceholder();
        return;
      }

      const media = node.data.inputMedia || [];
      const uploadIds = media
        .filter((item) => item.pending && item.id)
        .map((item) => item.id);
      if (uploadIds.length) {
        markUploading(nodeId);
        await waitForUploads(uploadIds);
        clearUploading(nodeId);
        const failed = media.find((item) => item.error);
        if (failed) throw new Error(`素材「${failed.name}」上传失败，请重试`);
      }

      const fields = await fetchWorkflowFields(workflow);
      const params = {};
      for (const field of fields) {
        params[field.nodeId] = params[field.nodeId] || {};
        params[field.nodeId][field.key] = resolveShotField(node.data, field, media);
      }

      // 继承了上一个任务：把它的文本产物（反推结果）拼到本任务的提示词前面，
      // 和普通节点的「上游文本节点」表现一致
      const upstreamText = String(inheritedTextSource(nodeId)?.data?.text || "").trim();
      if (upstreamText) {
        const field = fields.find((item) => item.type === "textarea" || item.type === "text");
        if (field) {
          params[field.nodeId] = params[field.nodeId] || {};
          params[field.nodeId][field.key] = [upstreamText, params[field.nodeId][field.key]]
            .filter((value) => value != null && String(value).trim() !== "")
            .join("\n");
        }
      }

      // 拉字段 / 等上传期间节点可能已被删掉
      if (!flow.findNode(nodeId)) {
        dropPlaceholder();
        return;
      }

      // 和普通节点一致：把上游素材里的图片按顺序交给工作流的载图节点
      const imageRefs = media
        .filter((item) => item.kind === "image" && item.ref?.filename)
        .map((item) => {
          const ref = item.masked?.ref || item.ref;
          return {
            filename: ref.filename,
            subfolder: ref.subfolder || "",
            type: ref.type || "input",
          };
        });
      const { promptId, previewNodes } = await submitExecution({ workflow, params, imageRefs });
      trackPrompt(nodeId, promptId, 0, previewNodes);
    } catch (error) {
      dropPlaceholder();
      clearUploading(nodeId);
      throw error;
    }
  }

  // 派发一个分镜（不阻塞），Promise 存起来供等待开关使用。
  // 必须在派发循环里同步调用：继承任务判断上游是否在忙，靠的就是这里的登记
  function dispatchShot(nodeId, gate = null) {
    const running = runShotNode(nodeId, gate);
    shotRuns.set(nodeId, running);
    running
      .catch(() => {})
      .finally(() => {
        if (shotRuns.get(nodeId) === running) shotRuns.delete(nodeId);
      });
    return running;
  }

  // 等分镜这一轮真正跑完：先等提交，再等节点自身的运行态结束。
  // 不设超时，长任务（视频类）跑多久就等多久，取消时状态会被清掉自然退出
  async function waitShotSettled(nodeId) {
    const running = shotRuns.get(nodeId);
    if (running) {
      try {
        await running;
      } catch {
        // 提交失败就不用再等运行态了
      }
    }
    if (!flow.findNode(nodeId)) return;

    const isActive = () => {
      const state = runStates[nodeId];
      return !!state && ["uploading", "waiting", "queued", "running"].includes(state.status);
    };
    while (isActive()) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  function setPreprocessState(nodeId, patch) {
    preprocessStates[nodeId] = { ...(preprocessStates[nodeId] || {}), ...patch };
  }

  // 每次派发一个令牌：取消时把令牌作废，正在等待的旧流程不再回写状态
  const preprocessRuns = new Map();

  // 取消派发：分镜节点里运行中的中断执行、排队中的移出队列、等待中的直接放弃；
  // 已经产出的节点和素材保留不动
  async function cancelPreprocess(nodeId) {
    preprocessRuns.delete(nodeId);
    const source = flow.findNode(nodeId);
    delete preprocessStates[nodeId];
    if (!source) return;
    const tasks = [];
    for (const shot of source.data.shots || []) {
      const id = shot.nodeId;
      if (!id || !flow.findNode(id)) continue;
      const status = runStates[id]?.status;
      if (status === "waiting" || status === "uploading") {
        // 还没提交给 ComfyUI，本地状态直接清掉即可
        clearWaiting(id);
        clearUploading(id);
        continue;
      }
      tasks.push(abortPrompt(id));
    }
    await Promise.allSettled(tasks);
  }

  // 等待开关用连线表达：勾选的分镜节点连到上一个分镜节点，
  // 这样它走的就是画布现有的"上游跑完再提交"流程，预处理节点不参与排队控制
  function syncWaitEdges(preprocessId, entries) {
    const desired = new Set();
    for (let i = 1; i < entries.length; i += 1) {
      if (entries[i].wait) desired.add(`${entries[i - 1].id}->${entries[i].id}`);
    }
    const isWaitEdge = (edge) => {
      if (!edge.data?.wait) return false;
      const from = flow.findNode(edge.source);
      const to = flow.findNode(edge.target);
      return from?.data?.preprocessId === preprocessId && to?.data?.preprocessId === preprocessId;
    };
    const obsolete = new Set();
    for (const edge of edges.value) {
      if (!isWaitEdge(edge)) continue;
      if (!desired.has(`${edge.source}->${edge.target}`)) obsolete.add(edge.id);
    }
    if (obsolete.size) edges.value = edges.value.filter((edge) => !obsolete.has(edge.id));

    for (const pair of desired) {
      const [sourceId, targetId] = pair.split("->");
      const exists = edges.value.some(
        (edge) => edge.source === sourceId && edge.target === targetId
      );
      if (!exists) {
        const edgeId = `e${nextEdgeSeq()}`;
        edges.value = [
          ...edges.value,
          {
            id: edgeId,
            type: "canvas",
            source: sourceId,
            sourceHandle: null,
            target: targetId,
            targetHandle: null,
            data: { wait: true },
          },
        ];
      }
      // 继承：把上一个任务节点的当前产物挂进下游节点的上游素材。
      // 这里直接写 edges 绕过了画布的连线继承逻辑，必须手动补一次，
      // 否则继承的分镜（比如前两个任务已锁定、后加的任务）提交时拿不到上游产物
      inheritMedia(sourceId, targetId);
    }
  }

  // 预处理节点运行：按分镜建立 / 复用节点，然后一次性全部派发。
  // 等待开关由分镜节点之间的连线 + 节点自身等待流程处理，这里只负责编排
  async function runPreprocess(nodeId) {
    const source = flow.findNode(nodeId);
    if (!source || preprocessStates[nodeId]?.status === "running") return;

    // 本次派发的令牌：取消后旧流程不再继续派发或回写状态
    const token = {};
    preprocessRuns.set(nodeId, token);
    const isCancelled = () => preprocessRuns.get(nodeId) !== token;

    const shots = source.data.shots || [];
    const picked = [];
    for (let i = 0; i < shots.length; i += 1) {
      const shot = shots[i];
      // 不限制素材/提示词：空分镜也派发，直接按工作流出图；已锁定的任务不需要工作流
      if (!shot.workflow && !shot.locked) {
        setPreprocessState(nodeId, {
          status: "error",
          message: `任务 ${i + 1} 还没有选择工作流`,
        });
        return;
      }
      picked.push({ shot, index: i });
    }
    if (!picked.length) {
      setPreprocessState(nodeId, { status: "error", message: "请先添加任务" });
      return;
    }

    setPreprocessState(nodeId, {
      status: "running",
      total: picked.length,
      sent: 0,
      message: "",
    });

    try {
      // 1) 先保证每个分镜都有一个节点：存在就复用，不存在就新建。
      // 分镜素材写进节点的上游素材，节点自己跑工作流、产物回填自身
      const nextShots = shots.map((shot) => ({ ...shot }));
      const entries = [];
      // 上一个已派发的分镜节点：勾了「继承」的分镜要排在它右侧偏下
      let prevTarget = null;
      for (const { shot, index } of picked) {
        if (!flow.findNode(nodeId)) return;
        const chainFrom = shot.wait ? prevTarget : null;
        const existed = !!(shot.nodeId && flow.findNode(shot.nodeId));
        const targetId = existed ? shot.nodeId : createShotNode(nodeId, shot, index, chainFrom);
        let target = flow.findNode(targetId);
        if (!target) throw new Error("分镜节点创建失败");
        // 已锁定且节点还在：保留上一次的产物，不清理也不重新提交
        const skip = !!shot.locked && existed;
        // 上一轮跑出纯文本的任务已经变成文本节点，重新派发前先还原成工作流节点
        if (!skip) target = restoreShotNode(target);
        if (skip) {
          target.data.taskLabel = `任务 ${index + 1}`;
        } else {
          // 重新派发前先清掉上一次产出的素材，避免新旧混在一起
          if ((target.data.media || []).length) {
            target.data.media = [];
            target.data.index = 0;
          }
          if (chainFrom) {
            const prevW = Math.max(NODE_WIDTH, Number(chainFrom.data?.w) || NODE_WIDTH);
            // 还没排到上一个分镜节点右侧（首次串接 / 旧版同列节点）时重新落位，
            // 已经串好的节点保留用户手动拖动的位置
            const placedRight = (Number(target.position?.x) || 0) >= chainFrom.position.x + prevW;
            if (!existed || !placedRight) {
              target.position = shotNodePosition(source, index, chainFrom);
              layoutRevision.value += 1;
            }
          }
          applyShotToNode(target, shot, nodeId, index);
          await applyShotPrompt(target, shot);
        }
        ensureShotEdge(nodeId, targetId);
        const at = nextShots.findIndex((item) => item.id === shot.id);
        if (at >= 0) nextShots[at].nodeId = targetId;
        entries.push({ id: targetId, wait: !!shot.wait, locked: skip });
        prevTarget = target;
      }
      // 写回分镜对应的节点 id，刷新画布后还能继续复用
      const alive = flow.findNode(nodeId);
      if (alive) alive.data.shots = nextShots;

      // 2) 等待开关落成节点之间的连线，然后把所有分镜节点一次性派发出去：
      // 勾了等待的节点自己会挂"等待中"，等上游跑完再提交；没勾的直接并行排队
      syncWaitEdges(nodeId, entries);
      if (isCancelled()) return;

      const active = entries.filter((entry) => !entry.locked);
      setPreprocessState(nodeId, { total: active.length, sent: 0 });

      let failedMessage = "";
      let sentCount = 0;
      // 提交顺序跟任务顺序一致：没勾「继承」的任务依次提交上一个的提交完成；
      // 勾了继承的任务本来就自己等上游，不占这条链，避免把后面的任务堵住。
      // 注意这里必须同步派发所有任务，继承任务要靠 shotRuns 判断上游是否在忙
      let submitGate = Promise.resolve();
      for (const entry of active) {
        if (isCancelled()) return;
        if (!flow.findNode(entry.id)) continue;
        sentCount += 1;
        setPreprocessState(nodeId, { sent: sentCount });
        const running = entry.wait
          ? dispatchShot(entry.id)
          : dispatchShot(entry.id, submitGate);
        if (!entry.wait) submitGate = running.catch(() => {});
        running.catch((error) => {
          if (isCancelled()) return;
          if (!failedMessage) {
            failedMessage = (error && error.message) || "运行失败";
            setPreprocessState(nodeId, { status: "error", message: failedMessage });
          }
        });
      }
      // 提交是异步的，等所有提交都落定再决定最终状态
      await Promise.allSettled([...shotRuns.values()]);
      if (isCancelled() || failedMessage) return;

      // 保持"派发中"直到所有下游节点跑完，避免重复点击并发提交
      await Promise.allSettled(active.map((entry) => waitShotSettled(entry.id)));
      if (isCancelled() || failedMessage) return;

      if (flow.findNode(nodeId)) {
        const skipped = entries.length - active.length;
        const message = !active.length
          ? "全部任务已完成并锁定"
          : skipped
            ? `已跳过 ${skipped} 个锁定任务`
            : "";
        setPreprocessState(nodeId, { status: "done", message });
        setTimeout(() => {
          if (preprocessStates[nodeId]?.status === "done") delete preprocessStates[nodeId];
        }, 2500);
      }
    } catch (error) {
      if (isCancelled()) return;
      setPreprocessState(nodeId, {
        status: "error",
        message: (error && error.message) || "运行失败",
      });
    }
  }

  // 屏幕坐标 -> 画布坐标（右键菜单位置换算）

  return { runPreprocess, cancelPreprocess, runShotNode, fetchWorkflowFields };
}
