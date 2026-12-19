function parseRetryAfter(header) {
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const when = Date.parse(header);
  if (Number.isFinite(when)) return Math.max(0, (when - Date.now()) / 1000);
  return 0;
}

function httpError(status, text, retryAfterHeader) {
  let message = text.slice(0, 400);
  try {
    const json = JSON.parse(text);
    message = json.error?.message || json.message || message;
  } catch {
    // keep the raw body
  }
  const error = new Error(`HTTP ${status}: ${String(message).replace(/\s+/g, " ").slice(0, 300)}`);
  error.status = status;
  error.retryable = status === 408 || status === 429 || status >= 500;
  error.retryAfter = parseRetryAfter(retryAfterHeader);
  return error;
}

function abortedError() {
  const error = new Error("aborted");
  error.name = "AbortError";
  error.retryable = false;
  return error;
}

function normalizeError(error, userSignal) {
  if (userSignal?.aborted || error?.name === "AbortError" && userSignal?.aborted) return abortedError();
  if (userSignal?.aborted) return abortedError();
  if (error?.retryable != null && error.name !== "AbortError" && error.name !== "TimeoutError") return error;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    const timeout = new Error(error.message || "request timed out");
    timeout.retryable = true;
    timeout.retryAfter = 0;
    return timeout;
  }
  const network = new Error(error?.message || "network error");
  network.retryable = true;
  network.retryAfter = 0;
  return network;
}

export function splitSse(buffer) {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const events = [];
  let rest = normalized;
  let index = rest.indexOf("\n\n");
  while (index >= 0) {
    const block = rest.slice(0, index);
    rest = rest.slice(index + 2);
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data) events.push(data);
    index = rest.indexOf("\n\n");
  }
  return { events, rest };
}

const proxyAgents = new Map();
let undiciPromise;

function loadUndici() {
  undiciPromise ??= import("undici");
  return undiciPromise;
}

async function fetchRequest(url, options, proxy) {
  if (!proxy) return fetch(url, options);
  const { fetch: undiciFetch, ProxyAgent } = await loadUndici();
  let agent = proxyAgents.get(proxy);
  if (!agent) {
    agent = new ProxyAgent(proxy);
    proxyAgents.set(proxy, agent);
  }
  return undiciFetch(url, { ...options, dispatcher: agent });
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitForRetry({ waitSec, attempt, maxRetries, error, signal, onRetry }) {
  if (!(waitSec > 0)) {
    await onRetry?.({ attempt, maxRetries, waitSec: 0, error: error.message, reset: true });
    return;
  }
  let left = waitSec;
  let announced = false;
  while (left > 0) {
    if (signal?.aborted) throw abortedError();
    await onRetry?.({
      attempt,
      maxRetries,
      waitSec: Math.ceil(left),
      error: error.message,
      reset: !announced,
    });
    announced = true;
    const step = Math.min(1, left);
    await sleep(step * 1000, signal);
    left -= step;
  }
}

async function readSse(response, adapter, startedAt, userSignal, onDelta) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reasoning = "";
  let content = "";
  const parts = [];
  let finishReason = null;
  let usage = null;
  let firstTokenAt = null;
  let lastTokenAt = null;

  const take = (data) => {
    if (data === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const delta = adapter.parseStreamChunk(json) || {};
    const at = Date.now();
    if (delta.reasoning) {
      reasoning += delta.reasoning;
      if (firstTokenAt == null) firstTokenAt = at;
      lastTokenAt = at;
    }
    if (delta.content) {
      content += delta.content;
      if (firstTokenAt == null) firstTokenAt = at;
      lastTokenAt = at;
    }
    if (delta.parts?.length) parts.push(...delta.parts);
    if (delta.finishReason) finishReason = delta.finishReason;
    if (delta.usage) usage = delta.usage;
    if (delta.reasoning || delta.content || delta.finishReason || delta.usage || delta.parts?.length) {
      onDelta?.({ ...delta, at, startedAt, streamed: true });
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const split = splitSse(buffer);
      buffer = split.rest;
      for (const data of split.events) take(data);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const split = splitSse(`${buffer}\n\n`);
      for (const data of split.events) take(data);
    }
  } catch (error) {
    throw normalizeError(error, userSignal);
  }

  return {
    reasoning,
    content,
    parts,
    finishReason,
    usage,
    startedAt,
    firstTokenAt,
    lastTokenAt,
    endedAt: Date.now(),
    streamed: true,
  };
}

async function chatOnce({ adapter, cfg, messages, signal, onStatus, onDelta }) {
  const stream = cfg.stream !== false;
  const request = adapter.buildRequest(cfg, messages, stream);
  const timeoutSignal = AbortSignal.timeout(cfg.timeoutMs || 600_000);
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const startedAt = Date.now();
  onStatus?.({ phase: "connecting", startedAt });
  let response;
  try {
    response = await fetchRequest(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: combined,
    }, cfg.proxy);
  } catch (error) {
    throw normalizeError(error, signal);
  }
  if (!response.ok) {
    const text = await response.text();
    throw httpError(response.status, text, response.headers.get("retry-after"));
  }
  onStatus?.({ phase: "prefill", startedAt });
  if (!stream) {
    let json;
    try {
      json = await response.json();
    } catch (error) {
      throw normalizeError(error, signal);
    }
    const parsed = adapter.parseResponse(json);
    const at = Date.now();
    onDelta?.({ ...parsed, at, startedAt, streamed: false });
    return {
      ...parsed,
      startedAt,
      firstTokenAt: null,
      lastTokenAt: null,
      endedAt: at,
      streamed: false,
    };
  }
  return readSse(response, adapter, startedAt, signal, onDelta);
}

/**
 * One chat completion, retrying retryable failures.
 * `onRetry({ reset: true })` fires once per retry, then again each second of the wait.
 */
export async function chat({ adapter, cfg, messages, signal, onStatus, onDelta, onRetry }) {
  const maxRetries = cfg.maxRetries ?? 0;
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (signal?.aborted) throw abortedError();
      return await chatOnce({ adapter, cfg, messages, signal, onStatus, onDelta });
    } catch (error) {
      if (signal?.aborted) throw abortedError();
      const normalized = error?.retryable != null && error.name !== "AbortError" && error.name !== "TimeoutError"
        ? error
        : normalizeError(error, signal);
      if (normalized.name === "AbortError") throw normalized;
      if (!normalized.retryable || attempt >= maxRetries) throw normalized;
      const waitSec = Math.max(Number(cfg.retryInterval) || 0, normalized.retryAfter || 0);
      await waitForRetry({
        waitSec,
        attempt: attempt + 1,
        maxRetries,
        error: normalized,
        signal,
        onRetry,
      });
    }
  }
}
