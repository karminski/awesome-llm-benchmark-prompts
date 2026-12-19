import { readFile, unlink, writeFile } from "node:fs/promises";

function scalar(value) {
  if (value == null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "null";
    return String(Math.round(value * 1000) / 1000);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return value.length === 0 ? "[]" : null;
  if (typeof value === "object") return Object.keys(value).length === 0 ? "{}" : null;
  const text = String(value);
  if (
    text === "" ||
    /[:#\n\r{}[\],&*!|>'"%@`]|^\s|\s$|^[-?]/.test(text) ||
    /^(true|false|null|yes|no|on|off)$/i.test(text) ||
    /^-?\d+(\.\d+)?$/.test(text)
  ) {
    return JSON.stringify(text);
  }
  return text;
}

function line(key, value, indent = 0) {
  const pad = "  ".repeat(indent);
  const rendered = scalar(value);
  if (rendered != null) return `${pad}${key}: ${rendered}`;
  return null;
}

function block(key, value, indent = 0) {
  const simple = line(key, value, indent);
  if (simple) return [simple];
  const pad = "  ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}${key}: []`];
    const lines = [`${pad}${key}:`];
    for (const item of value) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const entries = Object.entries(item);
        entries.forEach(([childKey, childValue], index) => {
          const childLines = block(childKey, childValue, indent + 2);
          if (index === 0) {
            childLines[0] = `${"  ".repeat(indent + 1)}- ${childLines[0].trimStart()}`;
          }
          lines.push(...childLines);
        });
      } else {
        lines.push(`${"  ".repeat(indent + 1)}- ${scalar(item)}`);
      }
    }
    return lines;
  }
  const lines = [`${pad}${key}:`];
  for (const [childKey, childValue] of Object.entries(value)) {
    lines.push(...block(childKey, childValue, indent + 1));
  }
  return lines;
}

export function renderLogMeta(meta) {
  const fields = [
    ["status", meta.status],
    ["prompt", meta.prompt],
    ["prompt_file", meta.promptFile],
    ["turns", meta.turns],
    ["model_name", meta.modelName],
    ["model", meta.model],
    ["api_style", meta.apiStyle],
    ["env_file", meta.envFile],
    ["run", meta.run],
    ["params", meta.params],
    ["started_at", meta.startedAt],
    ["finished_at", meta.finishedAt],
    ["duration_s", meta.durationS],
    ["retries", meta.retries],
    ["metrics", meta.metrics],
    ["api_usage", meta.apiUsage],
    ["per_turn", meta.perTurn],
    ["code_file", meta.codeFile],
    ["code_lang", meta.codeLang],
    ["code_truncated", meta.codeTruncated],
    ["error", meta.error],
  ];
  const lines = ["---"];
  for (const [key, value] of fields) lines.push(...block(key, value, 0));
  lines.push("---", "");
  return lines.join("\n");
}

export async function finalizeLog({ logPath, partPath, meta }) {
  let body = "";
  try {
    body = await readFile(partPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (body && !body.startsWith("\n")) body = `\n${body}`;
  await writeFile(logPath, `${renderLogMeta(meta)}${body}`);
  try {
    await unlink(partPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function isoWithOffset(date) {
  const pad = (value) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const hours = pad(Math.floor(Math.abs(offset) / 60));
  const minutes = pad(Math.abs(offset) % 60);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${hours}:${minutes}`;
}
