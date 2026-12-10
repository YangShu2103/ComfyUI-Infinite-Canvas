/**
 * 工具调用的展示文案：名字、参数摘要、轨迹里展开的返回内容、失败原因。
 *
 * 只吃字符串 / 对象，不碰组件状态。消息卡片、调用轨迹、写操作确认卡都用同一套说法，
 * 所以收到这里一份，别在组件里各写一套。
 */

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
  view_asset: "查看图片",
  list_prompts: "查看提示词库",
  generate: "生成内容",
  show_asset: "展示素材",
};

export function toolLabel(name) {
  return TOOL_LABELS[name] || name;
}

// 工具失败的原因：取第一条带 error 的失败记录，界面上留一行说明
export function traceError(msg) {
  const failed = (msg.toolTrace || []).find((t) => t.ok === false && t.error);
  return failed ? failed.error : "";
}

// 读类工具返回的内容 -> 展开时显示的几行文字。
// 后端传的是瘦身后的 JSON 串，解析失败（被截断）就原样显示，至少不丢信息。
// 按工具分别整理：用户点「查看工作流字段」想看的是字段名，不是 JSON 括号。
export function traceText(name, detail) {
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

// 工具参数的一句话描述（确认卡用）
export function toolArgsDesc(name, args) {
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
