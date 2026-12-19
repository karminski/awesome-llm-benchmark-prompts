import { createLogUpdate } from "log-update";
import pc from "picocolors";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "--:--";
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value) => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(secs)}`;
  return `${pad(minutes)}:${pad(secs)}`;
}

export function formatTokens(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return Math.round(value).toLocaleString("en-US");
}

export function formatSeconds(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return value < 10 ? `${value.toFixed(2)}s` : `${value.toFixed(1)}s`;
}

export function formatTps(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return value >= 100 ? value.toFixed(0) : value.toFixed(1);
}

function pad(text, width, align) {
  const raw = String(text ?? "");
  const shown = raw.length > width ? `${raw.slice(0, Math.max(0, width - 1))}…` : raw;
  return align === "right" ? shown.padStart(width) : shown.padEnd(width);
}

function visibleColumns(width) {
  const columns = [
    { key: "st", title: "ST", width: 2 },
    { key: "prompt", title: "PROMPT", width: 22 },
    { key: "model", title: "MODEL", width: 18 },
    { key: "effort", title: "EFFORT", width: 8 },
    { key: "run", title: "RUN", width: 5 },
    { key: "phase", title: "PHASE", width: 18 },
    { key: "time", title: "TIME", width: 8 },
    { key: "in", title: "IN tok", width: 8, align: "right" },
    { key: "out", title: "OUT tok", width: 8, align: "right" },
    { key: "ttft", title: "TTFT", width: 7, align: "right" },
    { key: "prefill", title: "PREFILL t/s", width: 11, align: "right" },
    { key: "decode", title: "DECODE t/s", width: 11, align: "right" },
  ];
  const hidden = new Set();
  const gap = 2;
  const lineWidth = () => {
    const visible = columns.filter((column) => !hidden.has(column.key));
    return visible.reduce((sum, column) => sum + column.width, 0) + Math.max(0, visible.length - 1) * gap;
  };
  for (const key of ["prefill", "in", "effort", "ttft", "model"]) {
    if (lineWidth() <= width) break;
    hidden.add(key);
  }
  return columns.filter((column) => !hidden.has(column.key));
}

function bar(ratio, width) {
  const size = Math.max(10, width);
  const fill = Math.max(0, Math.min(size, Math.round((Number.isFinite(ratio) ? ratio : 0) * size)));
  return `[${"█".repeat(fill)}${"░".repeat(size - fill)}]`;
}

export function estimateEta(state) {
  const durations = state.finishedDurations || [];
  if (!durations.length || !state.parallel) return null;
  const average = durations.reduce((sum, value) => sum + value, 0) / durations.length;
  const remaining = Math.max(0, state.total - (state.done || 0));
  return (average * remaining) / state.parallel;
}

function statusGlyph(status, now) {
  if (status === "ok") return pc.green("✔");
  if (status === "failed") return pc.red("✖");
  if (status === "interrupted") return pc.yellow("!");
  return pc.cyan(FRAMES[Math.floor(now / 80) % FRAMES.length]);
}

function paintPhase(phase, status) {
  const text = phase || "";
  if (status === "failed") return pc.red(text);
  if (status === "ok") return pc.green(text);
  if (text.startsWith("retry")) return pc.yellow(text);
  if (text.startsWith("thinking")) return pc.yellow(text);
  if (text.startsWith("answering")) return pc.green(text);
  if (text.startsWith("prefill") || text.startsWith("connecting")) return pc.cyan(text);
  return text;
}

function rowCells(row, now) {
  const elapsed = row.status === "running" || row.durationS == null
    ? (row.startedAt ? (now - row.startedAt) / 1000 : null)
    : row.durationS;
  return {
    st: statusGlyph(row.status, now),
    prompt: row.prompt,
    model: row.model,
    effort: row.effort || "default",
    run: `${row.run}/${row.runs}`,
    phase: paintPhase(row.phase || row.status, row.status),
    time: formatDuration(elapsed),
    in: formatTokens(row.inputTokens),
    out: formatTokens(row.outputTokens),
    ttft: formatSeconds(row.ttftS),
    prefill: formatTps(row.prefillTps),
    decode: formatTps(row.decodeTps),
  };
}

function renderRow(row, columns, now) {
  const cells = rowCells(row, now);
  return columns.map((column) => {
    if (column.key === "st") return `${cells.st} `;
    if (column.key === "phase") {
      const plain = row.phase || row.status || "";
      const fitted = pad(plain, column.width);
      return paintPhase(fitted, row.status);
    }
    return pad(cells[column.key], column.width, column.align);
  }).join("  ");
}

export function renderDashboard(state) {
  const now = state.now || Date.now();
  const width = state.width || 100;
  const columns = visibleColumns(width);
  const elapsed = (now - state.startedAt) / 1000;
  const eta = estimateEta({ ...state, now });
  const totalRatio = state.total ? (state.done || 0) / state.total : 0;
  const running = state.running ?? (state.rows || []).filter((row) => row.status === "running").length;
  const queued = state.queued ?? 0;
  const slotRatio = state.parallel ? running / state.parallel : 0;
  const barWidth = Math.max(10, Math.min(28, width - 60));
  const header = [
    pc.bold("LLM Bench") +
      `  ${state.outLabel}   elapsed ${formatDuration(elapsed)}   ETA ${eta == null ? "--:--" : `~${formatDuration(eta)}`}`,
    `Total  ${bar(totalRatio, barWidth)}  ${state.done || 0}/${state.total}  ${pc.green(`ok ${state.ok || 0}`)}  ${pc.red(`fail ${state.fail || 0}`)}  ${Math.round(totalRatio * 100)}%`,
    `Slots  ${bar(slotRatio, barWidth)}  ${running}/${state.parallel || 0} running   ${queued} queued`,
    "",
    pc.dim(columns.map((column) => pad(column.title, column.width, column.align)).join("  ")),
  ];
  const body = [];
  for (const row of state.rows || []) {
    body.push(renderRow(row, columns, now));
    if (state.showStream && row.status === "running") {
      const room = Math.max(20, width - 6);
      if (row.tailReasoning) body.push(pc.dim(`    ${row.tailReasoning.replace(/\s+/g, " ").slice(-room)}`));
      if (row.tailContent) body.push(`    ${row.tailContent.replace(/\s+/g, " ").slice(-room)}`);
    }
  }
  return [...header, ...body].join("\n");
}

export function createDashboard(state) {
  const log = createLogUpdate(process.stdout);
  const paint = () => {
    state.now = Date.now();
    state.width = process.stdout.columns || 100;
    log(renderDashboard(state));
  };
  const timer = setInterval(paint, 100);
  paint();
  const onResize = () => paint();
  process.stdout.on?.("resize", onResize);
  let stopped = false;
  return {
    refresh: paint,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      process.stdout.off?.("resize", onResize);
      log.clear();
      log.done();
    },
  };
}

export function formatResultLine(row) {
  const mark = row.status === "ok" ? pc.green("ok") : row.status === "interrupted" ? pc.yellow("stop") : pc.red("fail");
  const bits = [
    mark,
    row.prompt,
    row.model,
    row.effort || "default",
    `run ${row.run}/${row.runs}`,
    formatDuration(row.durationS),
    `in ${formatTokens(row.inputTokens)}`,
    `out ${formatTokens(row.outputTokens)}`,
    `ttft ${formatSeconds(row.ttftS)}`,
    `prefill ${formatTps(row.prefillTps)}`,
    `decode ${formatTps(row.decodeTps)}`,
  ];
  if (row.codeFile) bits.push(`-> ${row.codeFile}`);
  if (row.error && row.status !== "ok") bits.push(row.error);
  return bits.join("  ");
}

export function createPlainLogger({ stream = false } = {}) {
  const buffers = new Map();
  return {
    startPool(parallel, tasks) {
      console.log(`pool: ${parallel} slots, ${tasks} tasks`);
    },
    chunk(row, kind, text) {
      if (!stream || !text) return;
      const key = row.id;
      const current = buffers.get(key) || { reasoning: "", content: "" };
      current[kind] = `${current[kind] || ""}${text}`;
      let rest = current[kind];
      let newline = rest.indexOf("\n");
      while (newline >= 0) {
        const line = rest.slice(0, newline);
        rest = rest.slice(newline + 1);
        const prefix = `[${row.prompt}|${row.model}|${row.effort || "default"}|#${row.run}]`;
        console.log(kind === "reasoning" ? `${pc.dim(prefix)} ${pc.dim(line)}` : `${pc.dim(prefix)} ${line}`);
        newline = rest.indexOf("\n");
      }
      current[kind] = rest;
      buffers.set(key, current);
    },
    finish(row) {
      const pending = buffers.get(row.id);
      if (pending) {
        for (const kind of ["reasoning", "content"]) {
          if (pending[kind]) this.chunk(row, kind, "\n");
        }
        buffers.delete(row.id);
      }
      console.log(formatResultLine(row));
    },
    stop() {},
  };
}

function summaryColumns() {
  return [
    ["status", 6],
    ["prompt", 22],
    ["model", 18],
    ["effort", 8],
    ["run", 5],
    ["time", 8],
    ["in", 8],
    ["out", 8],
    ["ttft", 7],
    ["prefill", 8],
    ["decode", 8],
    ["code", 16],
  ];
}

export function renderSummary({ outDir, tasks, groups }) {
  const lines = ["", pc.bold("Results"), outDir, ""];
  const header = summaryColumns().map(([title, width]) => pad(title.toUpperCase(), width)).join("  ");
  lines.push(pc.dim(header));
  for (const task of tasks) {
    const metrics = task.metrics || {};
    const cells = [
      pad(task.status, 6),
      pad(task.prompt || "", 22),
      pad(task.modelName || task.model || "", 18),
      pad(task.effort || "default", 8),
      pad(`${task.run}/${task.runs}`, 5),
      pad(formatDuration(task.durationS), 8),
      pad(formatTokens(metrics.input_tokens), 8, "right"),
      pad(formatTokens(metrics.output_tokens), 8, "right"),
      pad(formatSeconds(metrics.ttft_s), 7, "right"),
      pad(formatTps(metrics.prefill_tps), 8, "right"),
      pad(formatTps(metrics.decode_tps), 8, "right"),
      pad(task.codeLang ? `${task.codeLang}${task.codeTruncated ? "*" : ""}` : "-", 16),
    ];
    const line = cells.join("  ");
    lines.push(task.status === "ok" ? line : task.status === "interrupted" ? pc.yellow(line) : pc.red(line));
    if (task.error && task.status !== "ok") lines.push(pc.dim(`  ${task.error}`));
  }
  lines.push("", pc.bold("By model"));
  lines.push(pc.dim(pad("MODEL", 22) + "  " + pad("EFFORT", 8) + "  " + pad("OK", 8) + "  " + pad("TTFT", 8) + "  " + pad("DECODE", 8) + "  " + pad("OUT tok", 10)));
  for (const group of groups) {
    lines.push([
      pad(group.model_name, 22),
      pad(group.reasoning_effort, 8),
      pad(`${group.ok}/${group.tasks}`, 8),
      pad(formatSeconds(group.avg_ttft_s), 8),
      pad(formatTps(group.avg_decode_tps), 8),
      pad(formatTokens(group.avg_output_tokens), 10),
    ].join("  "));
  }
  lines.push("");
  return lines.join("\n");
}

export function groupResults(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const effort = task.effort || "default";
    const name = task.modelName || task.model || "model";
    const key = `${name}\0${effort}`;
    if (!groups.has(key)) {
      groups.set(key, {
        model_name: name,
        reasoning_effort: effort,
        tasks: 0,
        ok: 0,
        failed: 0,
        interrupted: 0,
        ttft: [],
        decodeWeight: 0,
        decodeWeighted: 0,
        output: [],
      });
    }
    const group = groups.get(key);
    group.tasks += 1;
    if (task.status === "ok") group.ok += 1;
    else if (task.status === "interrupted") group.interrupted += 1;
    else group.failed += 1;
    if (task.status === "ok" && task.metrics) {
      if (task.metrics.ttft_s != null) group.ttft.push(task.metrics.ttft_s);
      if (task.metrics.decode_tps != null && task.metrics.output_tokens > 0) {
        group.decodeWeighted += task.metrics.decode_tps * task.metrics.output_tokens;
        group.decodeWeight += task.metrics.output_tokens;
      }
      if (task.metrics.output_tokens != null) group.output.push(task.metrics.output_tokens);
    }
  }
  return [...groups.values()].map((group) => ({
    model_name: group.model_name,
    reasoning_effort: group.reasoning_effort,
    tasks: group.tasks,
    ok: group.ok,
    failed: group.failed,
    interrupted: group.interrupted,
    success_rate: group.tasks ? group.ok / group.tasks : 0,
    avg_ttft_s: group.ttft.length ? group.ttft.reduce((sum, value) => sum + value, 0) / group.ttft.length : null,
    avg_decode_tps: group.decodeWeight ? group.decodeWeighted / group.decodeWeight : null,
    avg_output_tokens: group.output.length ? group.output.reduce((sum, value) => sum + value, 0) / group.output.length : null,
  }));
}
