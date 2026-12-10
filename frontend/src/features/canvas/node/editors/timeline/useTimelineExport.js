// 时间线导出：后端合成 MP4（2 视频轨 + 2 音频轨），这里负责提交任务、轮询进度，
// 完成后把产物作为媒体派生一个下游节点。
import { computed, ref, watch } from "vue";

export function useTimelineExport({ nodeId, graph, tl, totalDuration, trackOff, clipItem, clipName }) {
  // 导出任务按节点 id 记住：节点被画布裁掉（缩小 / 移出视野）再回来时继续轮询，
  // 不会因为组件卸载而丢掉正在跑的任务
  const exportSessions = new Map();

  const exportState = ref({ status: "idle", progress: 0, stage: "", message: "" });
  let exportJobId = "";
  let exportTimer = 0;

  const exportTitle = computed(() => {
    const state = exportState.value;
    if (state.status === "running") {
      return `${state.stage || "导出中"} ${Math.round(state.progress * 100)}% · 点击取消`;
    }
    if (state.status === "error") return state.message || "导出失败";
    if (state.status === "done") return "已导出并生成下游节点";
    return "导出 MP4";
  });

  function buildExportPayload() {
    const tracks = [];
    let missing = "";
    for (const track of tl.value.tracks) {
      // 禁用 / 静音的轨道不进合成，缺素材也不该拦住导出
      if (trackOff(track)) {
        tracks.push({ kind: track.kind, clips: [] });
        continue;
      }
      const clips = [];
      for (const clip of track.clips) {
        const item = clipItem(clip);
        if (!item) continue;
        if (!item.ref?.filename) {
          missing = missing || clipName(clip);
          continue;
        }
        clips.push({
          id: clip.id,
          kind: item.kind,
          name: item.name,
          start: clip.start,
          in: clip.in,
          out: clip.out,
          ref: {
            filename: item.ref.filename,
            subfolder: item.ref.subfolder || "",
            type: item.ref.type || "input",
          },
        });
      }
      tracks.push({ kind: track.kind, clips });
    }
    return {
      payload: {
        width: Number(tl.value.width) || 1280,
        height: Number(tl.value.height) || 720,
        fps: Number(tl.value.fps) || 30,
        tracks,
      },
      missing,
    };
  }

  function stopExportPoll() {
    if (exportTimer) clearTimeout(exportTimer);
    exportTimer = 0;
  }

  function toggleExport() {
    if (exportState.value.status === "running") cancelExport();
    else startExport();
  }

  async function startExport() {
    if (exportState.value.status === "running" || !totalDuration.value) return;
    const { payload, missing } = buildExportPayload();
    if (missing) {
      exportState.value = {
        status: "error",
        progress: 0,
        stage: "",
        message: `素材还没上传完成：${missing}`,
      };
      return;
    }
    if (!payload.tracks.some((track) => track.clips.length)) {
      exportState.value = { status: "error", progress: 0, stage: "", message: "时间线是空的" };
      return;
    }

    exportState.value = { status: "running", progress: 0, stage: "提交中", message: "" };
    try {
      const response = await fetch("/infinite_canvas/api/timeline/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok || !data.jobId) throw new Error(data?.error || "导出任务创建失败");
      exportJobId = data.jobId;
      pollExport();
    } catch (error) {
      exportState.value = {
        status: "error",
        progress: 0,
        stage: "",
        message: error?.message || "导出任务创建失败",
      };
    }
  }

  function pollExport() {
    stopExportPoll();
    exportTimer = setTimeout(async () => {
      if (!exportJobId) return;
      const jobId = exportJobId;
      try {
        const response = await fetch(`/infinite_canvas/api/timeline/export/${jobId}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "获取导出进度失败");

        if (data.status === "running") {
          exportState.value = {
            status: "running",
            progress: Number(data.progress) || 0,
            stage: data.stage || "导出中",
            message: "",
          };
          pollExport();
          return;
        }
        exportJobId = "";
        if (data.status === "done") {
          finishExport(data.result);
          return;
        }
        if (data.status === "cancelled") {
          exportState.value = { status: "idle", progress: 0, stage: "", message: "" };
          return;
        }
        exportState.value = {
          status: "error",
          progress: 0,
          stage: "",
          message: data.error || "导出失败",
        };
      } catch (error) {
        stopExportPoll();
        exportState.value = {
          status: "error",
          progress: 0,
          stage: "",
          message: error?.message || "获取导出进度失败",
        };
      }
    }, 400);
  }

  async function cancelExport() {
    stopExportPoll();
    const jobId = exportJobId;
    exportJobId = "";
    exportState.value = { status: "idle", progress: 0, stage: "", message: "" };
    if (!jobId) return;
    try {
      await fetch(`/infinite_canvas/api/timeline/export/${jobId}/cancel`, { method: "POST" });
    } catch {
      // 取消失败也不影响前端状态，任务最多在后台跑完
    }
  }

  // 导出完成：把 MP4 作为产物派生一个下游节点（时间线的素材池不往下传）
  function finishExport(result) {
    if (!result?.filename) {
      exportState.value = {
        status: "error",
        progress: 0,
        stage: "",
        message: "导出结果缺少文件名",
      };
      return;
    }
    const items =
      graph?.itemsFromRefs?.([
        {
          filename: result.filename,
          subfolder: result.subfolder || "",
          type: result.type || "output",
          name: result.name || result.filename,
          kind: "video",
        },
      ]) || [];
    graph?.captureUndo?.(true);
    graph?.spawnChildNode?.(nodeId, items, { inherit: false });
    exportState.value = { status: "done", progress: 1, stage: "完成", message: "" };
    window.setTimeout(() => {
      if (exportState.value.status === "done") {
        exportState.value = { status: "idle", progress: 0, stage: "", message: "" };
      }
    }, 3000);
  }

  // 记录每个节点的导出状态，供组件重新挂载后接着轮询
  watch(
    exportState,
    (state) => {
      exportSessions.set(nodeId, { jobId: exportJobId, state: { ...state } });
    },
    { deep: true }
  );

  // 挂载时接上之前没跑完的导出任务
  function resume() {
    const session = exportSessions.get(nodeId);
    if (session?.jobId && session.state?.status === "running") {
      exportJobId = session.jobId;
      exportState.value = { ...session.state };
      pollExport();
    }
  }

  return { exportState, exportTitle, toggleExport, stopExportPoll, resume };
}
