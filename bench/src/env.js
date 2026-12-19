import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const KEY_RE = /^[\s]*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function balanced(text) {
  const start = text.trim()[0];
  if (start !== "{" && start !== "[") return true;
  let depth = 0;
  let quote = null;
  let escape = false;
  for (const ch of text) {
    if (quote) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") depth -= 1;
  }
  return depth <= 0 && quote == null;
}

function endsWithUnescapedQuote(value, quote) {
  if (!value.endsWith(quote) || value.length < 2) return false;
  let slashes = 0;
  for (let i = value.length - 2; i >= 1 && value[i] === "\\"; i -= 1) slashes += 1;
  return slashes % 2 === 0;
}

function unquote(value) {
  const quote = value[0];
  let body = value.slice(1);
  if (endsWithUnescapedQuote(value, quote)) body = body.slice(0, -1);
  return body.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\"/g, '"').replace(/\\'/g, "'");
}

/**
 * Parse one dotenv file. Keys are uppercased. Values stay strings.
 * Supports comments, quoted values, and multi-line JSON objects/arrays.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvText(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  const out = {};
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine.trim() || rawLine.trimStart().startsWith("#")) continue;
    const match = KEY_RE.exec(rawLine);
    if (!match) continue;
    const key = match[1].toUpperCase();
    let value = match[2] ?? "";
    const trimmed = value.trim();
    if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
      const quote = trimmed[0];
      value = trimmed;
      while (!endsWithUnescapedQuote(value, quote) && i + 1 < lines.length) {
        i += 1;
        value += `\n${lines[i]}`;
      }
      out[key] = unquote(value.trim());
      continue;
    }
    if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && !balanced(trimmed)) {
      value = trimmed;
      while (i + 1 < lines.length && !balanced(value)) {
        i += 1;
        value += `\n${lines[i]}`;
      }
      out[key] = value.trim();
      continue;
    }
    const comment = value.match(/^(.*?)\s+#.*$/);
    out[key] = (comment ? comment[1] : value).trim();
  }
  return out;
}

function requiredInteger(value, key, { min = 0 } = {}) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(String(value).trim());
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`${key} must be an integer >= ${min}, got ${value}`);
  }
  return n;
}

function optionalNumber(value, key) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(String(value).trim());
  if (!Number.isFinite(n)) throw new Error(`${key} must be a number, got ${value}`);
  return n;
}

function parseBool(value, fallback) {
  if (value == null || String(value).trim() === "") return fallback;
  const s = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  throw new Error(`Expected a boolean, got ${value}`);
}

function parseThinking(value) {
  if (value == null || String(value).trim() === "") return null;
  const s = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on", "enabled"].includes(s)) return "enabled";
  if (["0", "false", "no", "off", "disabled"].includes(s)) return "disabled";
  if (s === "auto") return "auto";
  throw new Error(`ENABLE_THINKING must be enabled, disabled, or auto, got ${value}`);
}

function thinkingMode(value) {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return value ? "enabled" : "disabled";
  if (Array.isArray(value)) return null;
  if (typeof value === "object") {
    if (value.type == null || value.type === "") return null;
    return thinkingMode(value.type);
  }
  try {
    return parseThinking(value);
  } catch {
    const text = String(value).trim();
    return text || null;
  }
}

/**
 * Thinking mode written to the log. EXTRA_BODY is merged onto the request
 * after ENABLE_THINKING, so thinking.type / enable_thinking there wins.
 * @param {{ thinking?: string | null, extraBody?: Record<string, unknown> }} cfg
 * @returns {"enabled" | "disabled" | "auto" | string | null}
 */
export function loggedThinking(cfg) {
  const extra = cfg?.extraBody;
  if (extra && typeof extra === "object" && !Array.isArray(extra)) {
    const fromBody = extra.thinking != null
      ? thinkingMode(extra.thinking)
      : extra.enable_thinking != null
        ? thinkingMode(extra.enable_thinking)
        : null;
    if (fromBody) return fromBody;
  }
  return cfg?.thinking ?? null;
}

const PROXY_PROTOCOLS = new Set(["http:", "https:", "socks:", "socks5:"]);

/**
 * Optional proxy URL. Empty means a direct connection.
 * Accepts http, https, and socks5, for example socks5://127.0.0.1:10808.
 * @param {string | undefined} value
 * @returns {string}
 */
export function parseProxy(value) {
  if (value == null || String(value).trim() === "") return "";
  const text = String(value).trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`PROXY must be a URL such as socks5://127.0.0.1:10808, got ${value}`);
  }
  if (!PROXY_PROTOCOLS.has(url.protocol)) {
    throw new Error(`PROXY must use http, https, or socks5, got ${url.protocol.replace(/:$/, "")}`);
  }
  if (!url.hostname) throw new Error(`PROXY must include a host, got ${value}`);
  if (!url.port) throw new Error(`PROXY must include a port, got ${value}`);
  return text;
}

/** Proxy URL safe to print. Drops userinfo and a trailing slash on the origin. */
export function publicProxy(proxy) {
  if (!proxy) return null;
  const url = new URL(proxy);
  url.username = "";
  url.password = "";
  return url.toString().replace(/\/$/, "");
}

function parseJsonObject(value, key) {
  if (value == null || String(value).trim() === "") return {};
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`${key} is not valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${key} must be a JSON object`);
  }
  return parsed;
}

/**
 * Turn a flat env map into a typed model config.
 * @param {Record<string, string>} raw
 * @param {string} envFile
 */
export function toConfig(raw, envFile) {
  const where = envFile ? ` (${path.basename(envFile)})` : "";
  const wrap = (fn) => {
    try {
      return fn();
    } catch (error) {
      throw new Error(`${error.message}${where}`);
    }
  };
  return wrap(() => {
    const model = (raw.MODEL || "").trim();
    const modelName = (raw.MODEL_NAME || model || "model").trim();
    const echoRaw = raw.REASONING_ECHO;
    return {
      apiStyle: (raw.API_STYLE || "OPENAI").trim().toUpperCase() || "OPENAI",
      modelName,
      model,
      baseUrl: (raw.BASE_URL || "").trim().replace(/\/+$/, ""),
      apiKey: raw.API_KEY || "",
      apiKeyHeader: (raw.API_KEY_HEADER || "").trim(),
      userAgent: (raw.USER_AGENT || "").trim(),
      reasoningEffort: (raw.REASONING_EFFORT || "").trim(),
      thinking: parseThinking(raw.ENABLE_THINKING),
      thinkingBudget: requiredInteger(raw.THINKING_BUDGET, "THINKING_BUDGET", { min: 1 }),
      reasoningEcho: echoRaw == null || String(echoRaw).trim() === "" ? null : parseBool(echoRaw, null),
      reasoningEchoField: (raw.REASONING_ECHO_FIELD || "").trim(),
      temperature: optionalNumber(raw.TEMPERATURE, "TEMPERATURE"),
      topP: optionalNumber(raw.TOP_P, "TOP_P"),
      maxTokens: requiredInteger(raw.MAX_TOKENS, "MAX_TOKENS", { min: 1 }),
      maxTokensField: (raw.MAX_TOKENS_FIELD || "max_tokens").trim() || "max_tokens",
      systemPrompt: raw.SYSTEM_PROMPT || "",
      extraBody: parseJsonObject(raw.EXTRA_BODY, "EXTRA_BODY"),
      extraHeaders: parseJsonObject(raw.EXTRA_HEADERS, "EXTRA_HEADERS"),
      stream: parseBool(raw.STREAM, true),
      tokenizer: (raw.TOKENIZER || "o200k_base").trim() || "o200k_base",
      proxy: parseProxy(raw.PROXY),
      timeoutMs: requiredInteger(raw.TIMEOUT_MS, "TIMEOUT_MS", { min: 1 }) ?? 600_000,
      maxRetries: requiredInteger(raw.MAX_RETRIES, "MAX_RETRIES", { min: 0 }) ?? 3,
      retryInterval: optionalNumber(raw.RETRY_INTERVAL, "RETRY_INTERVAL") ?? 10,
      maxParallel: requiredInteger(raw.MAX_PARALLEL, "MAX_PARALLEL", { min: 1 }),
      prompts: raw.PROMPTS || "",
      promptDir: (raw.PROMPT_DIR || "").trim(),
      outputDir: (raw.OUTPUT_DIR || "").trim(),
      envFile,
      envId: envFile ? path.basename(envFile) : "env",
    };
  });
}

export function splitPromptList(value) {
  return String(value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export async function readEnvFile(file) {
  return parseEnvText(await readFile(file, "utf8"));
}

export async function discoverEnvFiles(benchDir) {
  const names = await readdir(benchDir);
  return names
    .filter((name) => name.startsWith(".env.") && !name.endsWith(".example"))
    .sort()
    .map((name) => path.join(benchDir, name));
}

export async function resolveEnvArg(spec, benchDir) {
  const candidates = [];
  if (path.isAbsolute(spec)) candidates.push(spec);
  else {
    candidates.push(path.resolve(process.cwd(), spec));
    candidates.push(path.resolve(benchDir, spec));
    if (!path.basename(spec).startsWith(".env")) {
      candidates.push(path.resolve(benchDir, `.env.${spec}`));
    }
  }
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // try the next candidate
    }
  }
  throw new Error(`Env file not found: ${spec} (looked in the working directory and ${benchDir})`);
}

/**
 * Load bench/.env as the base layer, then overlay each model file.
 * @param {string} benchDir
 * @param {string[]} envFiles
 */
export async function loadConfigs(benchDir, envFiles) {
  const basePath = path.join(benchDir, ".env");
  let baseRaw = {};
  try {
    const info = await stat(basePath);
    if (info.isFile()) baseRaw = await readEnvFile(basePath);
  } catch {
    baseRaw = {};
  }
  const base = toConfig(baseRaw, basePath);
  const configs = [];
  for (const file of envFiles) {
    const overlay = await readEnvFile(file);
    configs.push(toConfig({ ...baseRaw, ...overlay }, file));
  }
  return { base, configs };
}

export function missingCredentials(cfg) {
  const missing = [];
  if (!cfg.baseUrl) missing.push("BASE_URL");
  if (!cfg.apiKey) missing.push("API_KEY");
  if (!cfg.model) missing.push("MODEL");
  return missing;
}
