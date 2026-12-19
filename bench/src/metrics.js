import { getEncoding } from "js-tiktoken";

const encoders = new Map();

function encoder(name) {
  const key = name || "o200k_base";
  if (!encoders.has(key)) {
    try {
      encoders.set(key, getEncoding(key));
    } catch {
      throw new Error(`Unknown TOKENIZER "${key}". Use o200k_base or cl100k_base.`);
    }
  }
  return encoders.get(key);
}

export function countText(text, tokenizer) {
  if (!text) return 0;
  return encoder(tokenizer).encode(String(text)).length;
}

function messageText(message) {
  if (Array.isArray(message.parts) && message.parts.length) {
    return message.parts.map((part) => part?.text || "").join("\n");
  }
  const bits = [message.content, message.reasoning];
  for (const [key, value] of Object.entries(message)) {
    if (key !== "content" && key !== "reasoning" && key !== "role" && typeof value === "string") bits.push(value);
  }
  return bits.filter(Boolean).join("\n");
}

/** Approximate chat-prompt tokens. Enough to compare runs, not a provider bill. */
export function countMessages(messages, tokenizer) {
  let total = 0;
  for (const message of messages || []) {
    total += 4;
    total += countText(messageText(message), tokenizer);
  }
  return total;
}

export function roundMetric(value) {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value * 1000) / 1000;
}

export function turnMetrics({ inputTokens, reasoning, content, startedAt, firstTokenAt, lastTokenAt, tokenizer }) {
  const reasoningTokens = countText(reasoning, tokenizer);
  const contentTokens = countText(content, tokenizer);
  const outputTokens = reasoningTokens + contentTokens;
  const ttftS = firstTokenAt != null && startedAt != null ? (firstTokenAt - startedAt) / 1000 : null;
  const prefillTps = ttftS != null && ttftS > 0 ? inputTokens / ttftS : null;
  const generatedS = firstTokenAt != null && lastTokenAt != null ? (lastTokenAt - firstTokenAt) / 1000 : null;
  const decodeTps = generatedS != null && generatedS > 0 ? outputTokens / generatedS : null;
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    contentTokens,
    ttftS: roundMetric(ttftS),
    prefillTps: roundMetric(prefillTps),
    decodeTps: roundMetric(decodeTps),
  };
}

export function liveDecodeTps(outputTokens, firstTokenAt, now = Date.now()) {
  if (firstTokenAt == null || !outputTokens) return null;
  const seconds = (now - firstTokenAt) / 1000;
  if (seconds <= 0.05) return null;
  return roundMetric(outputTokens / seconds);
}

export function summarizeTurns(turns) {
  const sum = (key) => turns.reduce((total, turn) => total + (turn[key] || 0), 0);
  let weight = 0;
  let weighted = 0;
  for (const turn of turns) {
    if (turn.decodeTps != null && turn.outputTokens > 0) {
      weighted += turn.decodeTps * turn.outputTokens;
      weight += turn.outputTokens;
    }
  }
  const first = turns[0];
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    reasoningTokens: sum("reasoningTokens"),
    contentTokens: sum("contentTokens"),
    ttftS: first?.ttftS ?? null,
    prefillTps: first?.prefillTps ?? null,
    decodeTps: weight ? roundMetric(weighted / weight) : null,
  };
}

export function addUsage(left, right) {
  if (!right) return left;
  const merged = { ...(left || {}) };
  for (const [key, value] of Object.entries(right)) {
    if (typeof value === "number" && Number.isFinite(value)) merged[key] = (merged[key] || 0) + value;
    else if (merged[key] == null) merged[key] = value;
  }
  return merged;
}
