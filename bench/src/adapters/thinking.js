import { buildChatRequest, buildEchoMessage, parseChatResponse, parseChatStreamChunk } from "./shared.js";

function createThinkingAdapter(name, { reasoningEffort = false } = {}) {
  return {
    name,
    systemMode: "message",
    defaultEcho: true,
    buildRequest(cfg, messages, stream) {
      return buildChatRequest(cfg, messages, stream, { thinking: true, reasoningEffort });
    },
    parseResponse: parseChatResponse,
    parseStreamChunk: parseChatStreamChunk,
    buildAssistantMessage(turn, cfg) {
      return buildEchoMessage(turn, cfg, { defaultEcho: true });
    },
  };
}

export const deepseek = createThinkingAdapter("DEEPSEEK");
export const glm = createThinkingAdapter("GLM");
export const doubao = createThinkingAdapter("DOUBAO", { reasoningEffort: true });
export const mimo = createThinkingAdapter("MIMO");
