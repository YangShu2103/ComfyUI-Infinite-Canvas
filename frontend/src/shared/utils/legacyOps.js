/**
 * 旧版 canvas_ops 代码块 → 工具确认卡的兼容层。
 *
 * 老对话里模型把操作写成 ```canvas_ops JSON```，正文里带一段；现在的工具调用走
 * SSE 的 tool_call 事件。这里把老格式翻译成同一种 pendingOps 结构，
 * 让历史消息也能显示确认卡、也能执行。
 */
import { OPS_RE } from "./agentText.js";

// 旧版 canvas_ops 的操作名 → 工具名映射（历史消息兼容）
export const LEGACY_OP_TO_TOOL = {
  addNode: "add_node",
  setPrompt: "set_prompt",
  setParam: "set_param",
  runNode: "run_node",
  connect: "connect_nodes",
  deleteNode: "delete_node",
  attachMedia: "attach_media",
};

export function legacyOpArgs(op) {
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

/** 把消息正文里的 canvas_ops 块摘出来挂到 pendingOps 上，同时写好 displayText */
export function parseOps(msg) {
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
