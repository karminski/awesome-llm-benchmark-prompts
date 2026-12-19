import { buildChatRequest, buildEchoMessage, parseChatResponse, parseChatStreamChunk } from "./shared.js";

export const openai = {
  name: "OPENAI",
  systemMode: "message",
  defaultEcho: false,
  buildRequest(cfg, messages, stream) {
    return buildChatRequest(cfg, messages, stream, { reasoningEffort: true });
  },
  parseResponse: parseChatResponse,
  parseStreamChunk: parseChatStreamChunk,
  buildAssistantMessage(turn, cfg) {
    return buildEchoMessage(turn, cfg, { defaultEcho: false });
  },
};
