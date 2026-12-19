import { applyUserAgent, deepMerge, echoEnabled } from "./shared.js";

function modelPath(model) {
  const id = String(model || "").replace(/^\/+/, "");
  return id.startsWith("models/") ? id : `models/${id}`;
}

function synthesizeParts(message, echo) {
  const parts = [];
  if (echo && message.reasoning) parts.push({ text: message.reasoning, thought: true });
  parts.push({ text: message.content ?? "" });
  return parts;
}

export const gemini = {
  name: "GEMINI",
  systemMode: "instruction",
  defaultEcho: true,
  buildRequest(cfg, messages, stream) {
    const contents = [];
    const systemBits = [];
    if (cfg.systemPrompt) systemBits.push(cfg.systemPrompt);
    const echo = echoEnabled(cfg, true);
    for (const message of messages) {
      if (message.role === "system") {
        if (message.content) systemBits.push(message.content);
        continue;
      }
      if (message.role === "user") {
        contents.push({ role: "user", parts: [{ text: message.content ?? "" }] });
        continue;
      }
      const parts = echo && message.parts?.length ? message.parts : synthesizeParts(message, echo);
      contents.push({ role: "model", parts });
    }
    const generationConfig = {};
    if (cfg.temperature != null) generationConfig.temperature = cfg.temperature;
    if (cfg.topP != null) generationConfig.topP = cfg.topP;
    if (cfg.maxTokens != null) generationConfig.maxOutputTokens = cfg.maxTokens;
    const thinkingConfig = {};
    if (cfg.reasoningEffort) thinkingConfig.thinkingLevel = cfg.reasoningEffort.toLowerCase();
    if (cfg.thinking === "enabled") thinkingConfig.includeThoughts = true;
    else if (cfg.thinking === "disabled") thinkingConfig.includeThoughts = false;
    else if (cfg.reasoningEffort) thinkingConfig.includeThoughts = true;
    if (Object.keys(thinkingConfig).length) generationConfig.thinkingConfig = thinkingConfig;

    let body = { contents };
    if (systemBits.length) body.systemInstruction = { parts: [{ text: systemBits.join("\n") }] };
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;
    body = deepMerge(body, cfg.extraBody);

    const base = String(cfg.baseUrl).replace(/\/+$/, "");
    const method = stream ? "streamGenerateContent" : "generateContent";
    let url = `${base}/${modelPath(cfg.model)}:${method}`;
    if (stream) url += "?alt=sse";
    return {
      url,
      headers: applyUserAgent({
        "Content-Type": "application/json",
        "x-goog-api-key": cfg.apiKey,
        ...(cfg.extraHeaders || {}),
      }, cfg),
      body,
    };
  },
  parseResponse(json) {
    return parseGeminiChunk(json);
  },
  parseStreamChunk(json) {
    return parseGeminiChunk(json);
  },
  buildAssistantMessage(turn, cfg) {
    return {
      role: "assistant",
      content: turn.content ?? "",
      reasoning: turn.reasoning || "",
      parts: echoEnabled(cfg, true) ? turn.parts || null : null,
    };
  },
};

function parseGeminiChunk(json) {
  const candidate = json?.candidates?.[0] || {};
  const parts = candidate.content?.parts || [];
  let reasoning = "";
  let content = "";
  for (const part of parts) {
    if (part.thought) reasoning += part.text || "";
    else content += part.text || "";
  }
  const usageMeta = json?.usageMetadata;
  const usage = usageMeta
    ? {
        prompt_tokens: usageMeta.promptTokenCount ?? null,
        completion_tokens: usageMeta.candidatesTokenCount ?? null,
        reasoning_tokens: usageMeta.thoughtsTokenCount ?? null,
        total_tokens: usageMeta.totalTokenCount ?? null,
      }
    : null;
  return {
    reasoning,
    content,
    finishReason: candidate.finishReason || null,
    usage,
    parts,
  };
}
