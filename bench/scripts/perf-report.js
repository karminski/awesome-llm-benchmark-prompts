import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const resultsDir = path.join(repoRoot, "results");
const outPath = path.join(repoRoot, "docs", "model-output-performance-report.md");

const CATEGORY_ORDER = ["elephant-v2", "floppydisk", "ray-tracing", "volcano"];

// Public Ling-3.1-Flash is replaced by the internal build in results/20261008-070335.
const EXCLUDED_MODELS = new Set(["Ling-3.1-Flash"]);
const DISPLAY_NAME = {
  "Ling-3.1-flash-internal": "Ling-3.1-Flash（内测版）",
};

function parseScalar(text) {
  if (text === "null") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "{}") return {};
  if (text === "[]") return [];
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('"') || text.startsWith("'")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function indentOf(line) {
  return line.match(/^ */)[0].length;
}

function splitKey(body) {
  const idx = body.indexOf(":");
  if (idx < 0) throw new Error(`Missing key in "${body}"`);
  return { key: body.slice(0, idx), rest: body.slice(idx + 1).trim() };
}

// Parses the YAML subset written by bench/src/logmeta.js.
function parseMap(lines, index, indent) {
  const map = {};
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    const current = indentOf(line);
    if (current < indent) break;
    if (current !== indent) throw new Error(`Unexpected indent on "${line}"`);
    const body = line.slice(indent);
    if (body.startsWith("- ")) throw new Error(`List item where a map was expected: "${line}"`);
    const { key, rest } = splitKey(body);
    if (rest === "") {
      index += 1;
      while (index < lines.length && lines[index].trim() === "") index += 1;
      if (index >= lines.length || indentOf(lines[index]) <= indent) {
        map[key] = null;
        continue;
      }
      const nextIndent = indentOf(lines[index]);
      const parsed = lines[index].trimStart().startsWith("- ")
        ? parseList(lines, index, nextIndent)
        : parseMap(lines, index, nextIndent);
      map[key] = parsed.value;
      index = parsed.index;
    } else {
      map[key] = parseScalar(rest);
      index += 1;
    }
  }
  return { value: map, index };
}

function parseList(lines, index, indent) {
  const list = [];
  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    const current = indentOf(line);
    if (current < indent) break;
    if (current !== indent || !line.slice(indent).startsWith("- ")) break;
    const itemBody = line.slice(indent + 2);
    if (!itemBody.includes(":")) {
      list.push(parseScalar(itemBody));
      index += 1;
      continue;
    }
    const { key, rest } = splitKey(itemBody);
    const item = {};
    if (rest === "") {
      index += 1;
      while (index < lines.length && lines[index].trim() === "") index += 1;
      if (index < lines.length && indentOf(lines[index]) > indent) {
        const nextIndent = indentOf(lines[index]);
        const parsed = lines[index].trimStart().startsWith("- ")
          ? parseList(lines, index, nextIndent)
          : parseMap(lines, index, nextIndent);
        item[key] = parsed.value;
        index = parsed.index;
      } else {
        item[key] = null;
      }
    } else {
      item[key] = parseScalar(rest);
      index += 1;
    }
    const childIndent = indent + 2;
    while (index < lines.length) {
      const child = lines[index];
      if (child.trim() === "") {
        index += 1;
        continue;
      }
      if (indentOf(child) < childIndent) break;
      if (indentOf(child) !== childIndent || child.slice(childIndent).startsWith("- ")) break;
      const { key: childKey, rest: childRest } = splitKey(child.slice(childIndent));
      if (childRest === "") {
        index += 1;
        while (index < lines.length && lines[index].trim() === "") index += 1;
        if (index >= lines.length || indentOf(lines[index]) <= childIndent) {
          item[childKey] = null;
          continue;
        }
        const nextIndent = indentOf(lines[index]);
        const parsed = lines[index].trimStart().startsWith("- ")
          ? parseList(lines, index, nextIndent)
          : parseMap(lines, index, nextIndent);
        item[childKey] = parsed.value;
        index = parsed.index;
      } else {
        item[childKey] = parseScalar(childRest);
        index += 1;
      }
    }
    list.push(item);
  }
  return { value: list, index };
}

function parseHeader(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") throw new Error("Log does not start with front matter");
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---") {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("Unterminated front matter");
  return parseMap(lines.slice(1, end), 0, 0).value;
}

async function collectLogs(dir) {
  const found = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await collectLogs(full)));
    else if (entry.isFile() && entry.name.endsWith(".log")) found.push(full);
  }
  return found;
}

function normalizeCategory(prompt) {
  return String(prompt || "")
    .replace(/^prompt-complex-frontend-/, "")
    .replace(/^season\d+-/, "");
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function statusBucket(meta) {
  if (meta.status === "ok") return "ok";
  if (meta.status === "interrupted") return "interrupted";
  if (/timeout/i.test(String(meta.error ?? ""))) return "timeout";
  return "other";
}

function pickTokens(meta) {
  const usage = meta.api_usage;
  const reasoning = usage?.completion_tokens_details?.reasoning_tokens;
  if (
    usage &&
    typeof usage.prompt_tokens === "number" &&
    typeof usage.completion_tokens === "number" &&
    typeof reasoning === "number"
  ) {
    return {
      input: usage.prompt_tokens,
      thinking: reasoning,
      output: usage.completion_tokens - reasoning,
      source: "api",
    };
  }
  const metrics = meta.metrics || {};
  return {
    input: finite(metrics.input_tokens),
    thinking: finite(metrics.reasoning_tokens),
    output: finite(metrics.content_tokens),
    source: "local",
  };
}

function mean(values) {
  const nums = values.filter((value) => value != null && Number.isFinite(value));
  if (!nums.length) return null;
  return nums.reduce((total, value) => total + value, 0) / nums.length;
}

function emptyStats() {
  return {
    runs: [],
    efforts: new Set(),
    ok: 0,
    timeout: 0,
    interrupted: 0,
    other: 0,
  };
}

function modelLabel(model, efforts) {
  if (DISPLAY_NAME[model]) return DISPLAY_NAME[model];
  const effort = [...efforts].sort().join("/");
  return effort ? `${model} (${effort})` : model;
}

function summarize(runs) {
  const efforts = new Set(runs.map((run) => run.effort).filter(Boolean));
  const api = runs.filter((run) => run.source === "api").length;
  const local = runs.filter((run) => run.source === "local").length;
  const input = mean(runs.map((run) => run.input));
  const thinking = mean(runs.map((run) => run.thinking));
  const output = mean(runs.map((run) => run.output));
  const parts = [input, thinking, output];
  return {
    n: runs.length,
    efforts,
    input,
    thinking,
    output,
    total: parts.every((value) => value != null) ? input + thinking + output : null,
    ttft: mean(runs.map((run) => run.ttft)),
    prefill: mean(runs.map((run) => run.prefill)),
    decode: mean(runs.map((run) => run.decode)),
    api,
    local,
  };
}

function fmtInt(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  return Math.round(value).toLocaleString("en-US");
}

function fmtFixed(value, digits) {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function sourceLabel(stats) {
  const parts = [];
  if (stats.api) parts.push(`${stats.api} api`);
  if (stats.local) parts.push(`${stats.local} local`);
  return parts.join(" / ") || "—";
}

function metricRow(label, stats) {
  return `| ${label} | ${stats.n} | ${fmtInt(stats.input)} | ${fmtInt(stats.thinking)} | ${fmtInt(stats.output)} | ${fmtInt(stats.total)} | ${fmtFixed(stats.ttft, 2)} | ${fmtFixed(stats.prefill, 1)} | ${fmtFixed(stats.decode, 1)} | ${sourceLabel(stats)} |`;
}

const METRIC_HEADER = [
  "| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
];

function generatedAt() {
  const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai", hour12: false });
  return `${stamp.replace(" ", "T")}+08:00`;
}

function renderReport({ logs, excluded, byModel, byCategory }) {
  const models = [...byModel.keys()].sort((a, b) => a.localeCompare(b));
  const lines = [];
  lines.push("# 模型输出性能报告");
  lines.push("");
  lines.push(`生成时间：${generatedAt()}`);
  lines.push("");
  lines.push("数据来自 `results/**/*.log` 的 front matter。统计口径：");
  lines.push("");
  lines.push(`- 共扫描 ${logs.length} 个 log，其中公开版 Ling-3.1-Flash 的 ${excluded} 个不计入。报告里的 Ling-3.1-Flash 一行改用 \`results/20261008-070335\` 的 Ling-3.1-flash-internal，并标注为内测版。`);
  lines.push("- 只把 \`status: ok\` 的 run 计入平均值。失败、超时和中断只出现在状态表里。");
  lines.push("- Token 优先用厂商 `api_usage`：thinking 取 `completion_tokens_details.reasoning_tokens`，输出取 `completion_tokens - reasoning_tokens`，输入取 `prompt_tokens`。同一个 run 不混用两种来源。");
  lines.push("- 厂商没有同时给出 `completion_tokens` 和 `reasoning_tokens` 时，整个 run 回退到本地 tokenizer 统计（`metrics.input_tokens` / `reasoning_tokens` / `content_tokens`）。内测版 Ling 的 `api_usage` 没有 `reasoning_tokens`，因此全部走本地统计；个别没有 `api_usage` 的 run 同样回退。");
  lines.push("- TTFT、Prefill、Decode 只能来自本地计时（`metrics.ttft_s` / `prefill_tps` / `decode_tps`）。Prefill 是本地 input token 数除以 TTFT，和厂商 prompt token 不是同一把尺子。某一项为 null 的 run 不参与该项平均。");
  lines.push("- 平均值是 run 之间的算术平均，不是按 token 加权。总 token = 输入 + thinking + 输出。");
  lines.push("- `prompt-complex-frontend-*` 和 `season2-*` 合并为同一道题。除标注为内测版的 Ling 外，模型名后面的括号是 `reasoning_effort`。");
  lines.push("- Step-3.7-Flash 的厂商 `reasoning_tokens` 在全部 ok run 里都是 0，thinking 因此记为 0，completion 全部算作输出 token。");
  lines.push("");
  lines.push("## Run 状态");
  lines.push("");
  lines.push("| 模型 | ok | timeout | interrupted | 其他报错 | 合计 |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  const totals = { ok: 0, timeout: 0, interrupted: 0, other: 0 };
  for (const model of models) {
    const stats = byModel.get(model);
    const label = modelLabel(model, stats.efforts);
    const sum = stats.ok + stats.timeout + stats.interrupted + stats.other;
    lines.push(`| ${label} | ${stats.ok} | ${stats.timeout} | ${stats.interrupted} | ${stats.other} | ${sum} |`);
    totals.ok += stats.ok;
    totals.timeout += stats.timeout;
    totals.interrupted += stats.interrupted;
    totals.other += stats.other;
  }
  const grand = totals.ok + totals.timeout + totals.interrupted + totals.other;
  lines.push(`| 合计 | ${totals.ok} | ${totals.timeout} | ${totals.interrupted} | ${totals.other} | ${grand} |`);
  lines.push("");
  lines.push("## 模型总览");
  lines.push("");
  lines.push("跨全部类别的 ok run 平均。");
  lines.push("");
  lines.push(...METRIC_HEADER);
  for (const model of models) {
    const stats = byModel.get(model);
    if (!stats.ok) continue;
    lines.push(metricRow(modelLabel(model, stats.efforts), summarize(stats.runs)));
  }
  lines.push("");
  lines.push("## 按类别");
  lines.push("");
  for (const category of CATEGORY_ORDER) {
    const groups = byCategory.get(category);
    lines.push(`### ${category}`);
    lines.push("");
    if (!groups || groups.size === 0) {
      lines.push("没有 ok run。");
      lines.push("");
      continue;
    }
    lines.push(...METRIC_HEADER);
    const names = [...groups.keys()].sort((a, b) => a.localeCompare(b));
    for (const model of names) {
      const runs = groups.get(model);
      const efforts = new Set(runs.map((run) => run.effort).filter(Boolean));
      lines.push(metricRow(modelLabel(model, efforts), summarize(runs)));
    }
    lines.push("");
  }
  const known = new Set(CATEGORY_ORDER);
  const extra = [...byCategory.keys()].filter((category) => !known.has(category)).sort();
  for (const category of extra) {
    lines.push(`### ${category}`);
    lines.push("");
    lines.push("未在预设类别列表中，仍按原始题名汇总。");
    lines.push("");
    lines.push(...METRIC_HEADER);
    const groups = byCategory.get(category);
    for (const model of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
      const runs = groups.get(model);
      const efforts = new Set(runs.map((run) => run.effort).filter(Boolean));
      lines.push(metricRow(modelLabel(model, efforts), summarize(runs)));
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

async function main() {
  const files = await collectLogs(resultsDir);
  const byModel = new Map();
  const byCategory = new Map();
  let excluded = 0;
  for (const file of files) {
    let meta;
    try {
      meta = parseHeader(await readFile(file, "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
    const model = meta.model_name || "(unknown)";
    if (EXCLUDED_MODELS.has(model)) {
      excluded += 1;
      continue;
    }
    if (!byModel.has(model)) byModel.set(model, emptyStats());
    const bucket = byModel.get(model);
    const effort = meta.params?.reasoning_effort;
    if (effort) bucket.efforts.add(String(effort));
    const status = statusBucket(meta);
    bucket[status] += 1;
    if (status !== "ok") continue;
    const tokens = pickTokens(meta);
    const metrics = meta.metrics || {};
    const run = {
      model,
      effort: effort ? String(effort) : "",
      category: normalizeCategory(meta.prompt),
      ...tokens,
      ttft: finite(metrics.ttft_s),
      prefill: finite(metrics.prefill_tps),
      decode: finite(metrics.decode_tps),
    };
    bucket.runs.push(run);
    if (!byCategory.has(run.category)) byCategory.set(run.category, new Map());
    const group = byCategory.get(run.category);
    if (!group.has(model)) group.set(model, []);
    group.get(model).push(run);
  }
  const markdown = renderReport({ logs: files, excluded, byModel, byCategory });
  await writeFile(outPath, markdown);
  const ok = [...byModel.values()].reduce((total, stats) => total + stats.ok, 0);
  console.log(`Wrote ${path.relative(repoRoot, outPath)} from ${files.length} logs (${ok} ok).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
