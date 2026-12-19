export function deepMerge(base, extra) {
  const out = { ...(base || {}) };
  for (const [key, value] of Object.entries(extra || {})) {
    const current = out[key];
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      current &&
      typeof current === "object" &&
      !Array.isArray(current)
    ) {
      out[key] = deepMerge(current, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function authHeaders(cfg) {
  if (!cfg.apiKey) return {};
  if (cfg.apiKeyHeader) return { [cfg.apiKeyHeader]: cfg.apiKey };
  return { Authorization: `Bearer ${cfg.apiKey}` };
}

export function applyUserAgent(headers, cfg) {
  const ua = (cfg?.userAgent || "").trim();
  if (!ua) return headers;
  if (Object.keys(headers).some((key) => key.toLowerCase() === "user-agent")) return headers;
  return { ...headers, "User-Agent": ua };
}

export function jsonHeaders(cfg, extra = {}) {
  return applyUserAgent({
    "Content-Type": "application/json",
    ...authHeaders(cfg),
    ...extra,
    ...(cfg.extraHeaders || {}),
  }, cfg);
}

export function chatCompletionsUrl(baseUrl) {
  return `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;
}

export function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
  }
  return "";
}

export function toWireMessage(message) {
  const out = { role: message.role, content: message.content ?? "" };
  for (const [key, value] of Object.entries(message)) {
    if (key === "role" || key === "content" || key === "parts" || key === "reasoning") continue;
    if (value != null && value !== "") out[key] = value;
  }
  return out;
}

export function samplingFields(cfg) {
  const body = {};
  if (cfg.temperature != null) body.temperature = cfg.temperature;
  if (cfg.topP != null) body.top_p = cfg.topP;
  if (cfg.maxTokens != null) body[cfg.maxTokensField || "max_tokens"] = cfg.maxTokens;
  return body;
}

export function buildChatBody(cfg, messages, stream, { reasoningEffort = false, thinking = false, qwen = false } = {}) {
  const body = {
    model: cfg.model,
    messages: messages.map(toWireMessage),
    stream: Boolean(stream),
    ...samplingFields(cfg),
  };
  if (stream) body.stream_options = { include_usage: true };
  if (reasoningEffort && cfg.reasoningEffort) body.reasoning_effort = cfg.reasoningEffort;
  if (thinking && cfg.thinking) body.thinking = { type: cfg.thinking };
  if (qwen && cfg.thinking) {
    body.enable_thinking = cfg.thinking !== "disabled";
    if (cfg.thinkingBudget != null) body.thinking_budget = cfg.thinkingBudget;
  } else if (qwen && cfg.thinkingBudget != null) {
    body.thinking_budget = cfg.thinkingBudget;
  }
  return deepMerge(body, cfg.extraBody);
}

export function buildChatRequest(cfg, messages, stream, options) {
  return {
    url: chatCompletionsUrl(cfg.baseUrl),
    headers: jsonHeaders(cfg),
    body: buildChatBody(cfg, messages, stream, options),
  };
}

export function parseChatResponse(json) {
  const choice = json?.choices?.[0] || {};
  const message = choice.message || {};
  return {
    reasoning: textOf(message.reasoning_content) || textOf(message.reasoning),
    content: textOf(message.content),
    finishReason: choice.finish_reason || null,
    usage: json?.usage || null,
    parts: null,
  };
}

export function parseChatStreamChunk(json) {
  if (!json || typeof json !== "object") return {};
  const choice = json.choices?.[0] || {};
  const delta = choice.delta || {};
  return {
    reasoning: textOf(delta.reasoning_content) || textOf(delta.reasoning),
    content: textOf(delta.content),
    finishReason: choice.finish_reason || null,
    usage: json.usage || null,
    parts: null,
  };
}

export function echoEnabled(cfg, defaultEcho) {
  if (cfg.reasoningEcho == null) return defaultEcho;
  return Boolean(cfg.reasoningEcho);
}

export function buildEchoMessage(turn, cfg, { defaultEcho, field = "reasoning_content" } = {}) {
  const message = { role: "assistant", content: turn.content ?? "" };
  const fieldName = cfg.reasoningEchoField || field;
  if (echoEnabled(cfg, defaultEcho) && turn.reasoning) message[fieldName] = turn.reasoning;
  if (turn.parts?.length) message.parts = turn.parts;
  return message;
}
