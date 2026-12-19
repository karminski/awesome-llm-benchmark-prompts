import { buildChatRequest, buildEchoMessage, parseChatResponse, parseChatStreamChunk } from "./shared.js";

export const qwen = {
  name: "QWEN",
  systemMode: "message",
  defaultEcho: true,
  buildRequest(cfg, messages, stream) {
    return buildChatRequest(cfg, messages, stream, { qwen: true });
  },
  parseResponse: parseChatResponse,
  parseStreamChunk: parseChatStreamChunk,
  buildAssistantMessage(turn, cfg) {
    return buildEchoMessage(turn, cfg, { defaultEcho: true });
  },
};
