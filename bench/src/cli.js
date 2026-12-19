#!/usr/bin/env node
import { fork } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { getAdapter } from "./adapters/index.js";
import { buildFileBase } from "./extract.js";
import { discoverEnvFiles, loadConfigs, missingCredentials, publicProxy, resolveEnvArg, splitPromptList } from "./env.js";
import { finalizeLog, isoWithOffset } from "./logmeta.js";
import { countText } from "./metrics.js";
import { resolvePrompt } from "./prompts.js";
import { buildQueue, claimSlots } from "./schedule.js";
import { createDashboard, createPlainLogger, groupResults, renderSummary } from "./tui.js";

const benchDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = path.resolve(benchDir, "..");
const workerPath = fileURLToPath(new URL("./worker.js", import.meta.url));

const HELP = `Usage: node src/cli.js [options]

Load one env file per model, run prompts from instruction/, and write logs plus extracted code.

  --env <file>              Model env file. Repeat for each model.
                            Looks in the working directory, then in bench/.
                            Default: every bench/.env.* except examples.
  --prompt <name>           Prompt name or path. Repeatable. Overrides PROMPTS.
                            elephant-v2, prompt-fluid.md, or a file path.
  --prompt-dir <dir>        Prompt directory. Default: instruction/
  --parallel <n>            Max tasks running at once. Default: 1
                            A free slot starts the next task that fits.
  --per-env-parallel <n>    Max tasks from one env file at once. Default: --parallel
                            An env file's MAX_PARALLEL overrides this.
  --runs <n>                How many times to run each prompt on each env. Default: 1
  --stream                  Print live model output. Requests are streamed either way,
                            so TTFT and decode speed can be measured.
  --plain                   Line log instead of the live dashboard.
                            Also used when stdout is not a terminal.
  --dry-run                 Print the schedule and output paths. No requests.
  --out <dir>               Output directory. Default: results/<timestamp>/
  --help

Shared defaults live in bench/.env. Per-model files live in bench/.env.<name>.
Copy a template from bench/presets/ and set API_KEY. See bench/.env.example.
`;

function positiveInt(value, name, fallback) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${name} must be a positive integer, got ${value}`);
  }
  return number;
}

export function parseCli(argv) {
  try {
    return parseArgs({
      args: argv,
      options: {
        env: { type: "string", multiple: true },
        prompt: { type: "string", multiple: true },
        parallel: { type: "string" },
        "per-env-parallel": { type: "string" },
        runs: { type: "string" },
        stream: { type: "boolean", default: false },
        plain: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        out: { type: "string" },
        "prompt-dir": { type: "string" },
        help: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (error) {
    const failure = new Error(error.message);
    failure.help = true;
    throw failure;
  }
}

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function displayPath(file, root = repoRoot) {
  if (!file) return "";
  const relative = path.relative(root, file);
  const shown = !relative || relative.startsWith("..") ? file : relative;
  return shown.split(path.sep).join("/");
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function buildPlan(options) {
  const envFiles = options.env?.length
    ? await Promise.all(options.env.map((spec) => resolveEnvArg(spec, benchDir)))
    : await discoverEnvFiles(benchDir);
  if (!envFiles.length) {
    throw new Error(
      "No model env files found in bench/. Copy a template from bench/presets/ to bench/.env.<name>, or pass --env.",
    );
  }
  const { base, configs } = await loadConfigs(benchDir, envFiles);
  for (const cfg of configs) getAdapter(cfg.apiStyle);

  const promptDir = options.promptDir
    ? path.resolve(process.cwd(), options.promptDir)
    : base.promptDir
      ? path.resolve(repoRoot, base.promptDir)
      : path.join(repoRoot, "instruction");
  const runs = options.runs;
  const parallel = options.parallel;
  const perEnvParallel = options.perEnvParallel ?? parallel;
  const cliPrompts = options.prompts?.length ? options.prompts : null;
  const cache = new Map();
  const resolveCached = async (spec) => {
    if (!cache.has(spec)) cache.set(spec, await resolvePrompt(spec, promptDir));
    return cache.get(spec);
  };

  const warnings = [];
  const scheduled = [];
  for (const cfg of configs) {
    const specs = cliPrompts ?? splitPromptList(cfg.prompts);
    if (!specs.length) {
      warnings.push(`${cfg.envId}: no prompts (set PROMPTS or pass --prompt); skipped`);
      continue;
    }
    const prompts = [];
    const seen = new Set();
    for (const spec of specs) {
      const prompt = await resolveCached(spec);
      if (seen.has(prompt.file)) continue;
      seen.add(prompt.file);
      prompts.push(prompt);
    }
    const missing = missingCredentials(cfg);
    if (missing.length) warnings.push(`${cfg.envId}: missing ${missing.join(", ")}`);
    scheduled.push({
      envId: cfg.envId,
      cfg,
      limit: cfg.maxParallel ?? perEnvParallel,
      prompts,
    });
  }
  if (!scheduled.length) {
    throw new Error("No prompts selected. Set PROMPTS in bench/.env or pass --prompt.");
  }

  const queue = buildQueue(
    scheduled.map((env) => ({ envId: env.envId, limit: env.limit, prompts: env.prompts })),
    runs,
  );
  const byEnv = new Map(scheduled.map((env) => [env.envId, env]));
  const tasks = queue.map((item, index) => {
    const env = byEnv.get(item.envId);
    return {
      id: String(index),
      order: index,
      envId: item.envId,
      cfg: env.cfg,
      prompt: item.prompt,
      run: item.run,
      runs,
      limit: item.limit,
      baseName: buildFileBase(item.prompt.name, env.cfg.modelName, env.cfg.reasoningEffort, item.run),
    };
  });
  const outDir = options.out
    ? path.resolve(process.cwd(), options.out)
    : base.outputDir
      ? path.resolve(repoRoot, base.outputDir)
      : path.join(repoRoot, "results", timestamp());

  return {
    promptDir,
    outDir,
    configs,
    scheduled,
    tasks,
    warnings,
    parallel,
    perEnvParallel,
    runs,
    tokenizer: configs[0]?.tokenizer || "o200k_base",
  };
}

export async function printDryRun(plan) {
  console.log(`prompt dir: ${displayPath(plan.promptDir)}`);
  console.log(`output:     ${displayPath(plan.outDir)}`);
  console.log(`parallel:   ${plan.parallel}    per-env: ${plan.perEnvParallel}    runs: ${plan.runs}`);
  console.log("");
  console.log("envs:");
  for (const env of plan.scheduled) {
    const cfg = env.cfg;
    const proxy = publicProxy(cfg.proxy);
    console.log(
      `  ${cfg.envId}  ${cfg.apiStyle}  ${cfg.modelName}  model=${cfg.model || "-"}  effort=${cfg.reasoningEffort || "default"}  limit=${env.limit}  prompts=${env.prompts.length}${proxy ? `  proxy=${proxy}` : ""}`,
    );
  }
  console.log("");
  console.log("prompts:");
  const seen = new Set();
  for (const task of plan.tasks) {
    if (seen.has(task.prompt.file)) continue;
    seen.add(task.prompt.file);
    const tokens = countText(task.prompt.turns.join("\n\n"), plan.tokenizer);
    console.log(
      `  ${task.prompt.name}  turns=${task.prompt.turns.length}  input_tokens~${tokens} (${plan.tokenizer}, user text)  ${displayPath(task.prompt.file)}`,
    );
  }
  console.log("");
  console.log(`tasks: ${plan.tasks.length}    slots: ${plan.parallel} (refilled as tasks finish)`);
  console.log("queue:");
  for (const task of plan.tasks) {
    const effort = task.cfg.reasoningEffort || "default";
    console.log(`  ${task.prompt.name}  ${task.cfg.modelName}  ${effort}  run ${task.run}/${task.runs}  ${task.cfg.envId}`);
    console.log(`    ${displayPath(path.join(plan.outDir, `${task.baseName}.log`))}`);
    console.log(`    ${displayPath(path.join(plan.outDir, `${task.baseName}.{ext}`))}`);
  }
  if (plan.warnings.length) {
    console.log("");
    console.log("warnings:");
    for (const warning of plan.warnings) console.log(`  ${warning}`);
  }
}

function workerPayload(task, plan, echo) {
  return {
    cfg: task.cfg,
    prompt: { name: task.prompt.name, file: task.prompt.file, turns: task.prompt.turns },
    promptFile: displayPath(task.prompt.file),
    envFile: displayPath(task.cfg.envFile),
    run: task.run,
    runs: task.runs,
    outDir: plan.outDir,
    baseName: task.baseName,
    echo,
  };
}

function identity(task, plan, result = {}) {
  return {
    order: task.order,
    status: result.status || "failed",
    error: result.error || null,
    logFile: result.logFile || path.join(plan.outDir, `${task.baseName}.log`),
    codeFile: result.codeFile || null,
    codeLang: result.codeLang || null,
    codeTruncated: Boolean(result.codeTruncated),
    durationS: result.durationS ?? null,
    retries: result.retries ?? 0,
    metrics: result.metrics || null,
    perTurn: result.perTurn || [],
    apiUsage: result.apiUsage || null,
    prompt: task.prompt.name,
    modelName: task.cfg.modelName,
    model: task.cfg.model,
    effort: task.cfg.reasoningEffort || "default",
    envFile: task.cfg.envId,
    run: task.run,
    runs: task.runs,
    baseName: task.baseName,
  };
}

function applyResult(row, result) {
  row.status = result.status;
  row.phase = result.status === "ok" ? "done" : (result.error || result.status || "failed").slice(0, 80);
  row.durationS = result.durationS;
  row.error = result.error;
  row.codeFile = result.codeFile ? path.basename(result.codeFile) : null;
  row.codeLang = result.codeLang;
  if (result.metrics) {
    row.inputTokens = result.metrics.input_tokens;
    row.outputTokens = result.metrics.output_tokens;
    row.ttftS = result.metrics.ttft_s;
    row.prefillTps = result.metrics.prefill_tps;
    row.decodeTps = result.metrics.decode_tps;
  }
  row.tailReasoning = "";
  row.tailContent = "";
}

async function salvageLog(task, plan, result) {
  if (result.status === "ok") return;
  const logPath = path.join(plan.outDir, `${task.baseName}.log`);
  const partPath = `${logPath}.part`;
  if (await exists(logPath) || !(await exists(partPath))) return;
  const now = isoWithOffset(new Date());
  await finalizeLog({
    logPath,
    partPath,
    meta: {
      status: result.status,
      prompt: task.prompt.name,
      promptFile: displayPath(task.prompt.file),
      turns: task.prompt.turns.length,
      modelName: task.cfg.modelName,
      model: task.cfg.model,
      apiStyle: task.cfg.apiStyle,
      envFile: displayPath(task.cfg.envFile),
      run: `${task.run}/${task.runs}`,
      params: { reasoning_effort: task.cfg.reasoningEffort || null },
      startedAt: now,
      finishedAt: now,
      durationS: result.durationS,
      retries: result.retries ?? 0,
      metrics: result.metrics || {},
      apiUsage: null,
      perTurn: [],
      codeFile: null,
      codeLang: null,
      codeTruncated: false,
      error: result.error || result.status,
    },
  });
}

export async function execute(plan, { plain, stream }) {
  await mkdir(plan.outDir, { recursive: true });
  const echo = stream ? (plain ? "plain" : "panel") : "off";
  const results = [];
  const children = new Set();
  let aborted = false;
  let killTimer = null;
  const startedAt = Date.now();
  const state = {
    outLabel: displayPath(plan.outDir),
    startedAt,
    now: startedAt,
    total: plan.tasks.length,
    parallel: plan.parallel,
    running: 0,
    queued: plan.tasks.length,
    done: 0,
    ok: 0,
    fail: 0,
    finishedDurations: [],
    rows: [],
    showStream: echo === "panel",
    width: process.stdout.columns || 100,
  };
  const ui = plain ? createPlainLogger({ stream: echo === "plain" }) : createDashboard(state);

  const stopChildren = () => {
    aborted = true;
    for (const child of children) {
      try {
        child.send({ type: "abort" });
      } catch {
        // The child is already gone.
      }
    }
    killTimer = setTimeout(() => {
      for (const child of children) child.kill();
    }, 3000);
    killTimer.unref?.();
  };

  const onSigint = () => {
    if (aborted) {
      ui.stop();
      for (const child of children) child.kill();
      process.exit(130);
    }
    stopChildren();
  };
  process.on("SIGINT", onSigint);

  const runChild = (task) => new Promise((resolve) => {
    const row = state.rows.find((item) => item.id === task.id);
    const child = fork(workerPath, [], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    children.add(child);
    let stderr = "";
    let settled = false;
    let completed = false;
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      results.push(result);
      applyResult(row, result);
      state.done += 1;
      if (result.status === "ok") state.ok += 1;
      else if (result.status === "failed") state.fail += 1;
      if (result.durationS != null) state.finishedDurations.push(result.durationS);
      if (plain) ui.finish(row);
      else ui.refresh?.();
      salvageLog(task, plan, result).catch(() => {});
    };
    const complete = () => {
      if (completed) return;
      completed = true;
      children.delete(child);
      resolve();
    };
    child.on("message", (message) => {
      if (message?.type === "ready") {
        row.startedAt = Date.now();
        row.phase = "connecting";
        child.send({ type: "start", task: workerPayload(task, plan, echo) });
        return;
      }
      if (message?.type === "metrics" && row.status === "running") {
        const snap = message.snapshot || {};
        row.phase = snap.phase ?? row.phase;
        row.inputTokens = snap.inputTokens;
        row.outputTokens = snap.outputTokens;
        row.ttftS = snap.ttftS;
        row.prefillTps = snap.prefillTps;
        row.decodeTps = snap.decodeTps;
        row.tailReasoning = snap.tailReasoning || "";
        row.tailContent = snap.tailContent || "";
      }
      if (message?.type === "chunk") ui.chunk?.(row, message.kind, message.text);
      if (message?.type === "result") finish(identity(task, plan, message.result));
    });
    child.on("error", (error) => {
      finish(identity(task, plan, { status: "failed", error: error.message }));
      complete();
    });
    child.on("exit", (code) => {
      if (!settled) {
        finish(identity(task, plan, {
          status: aborted ? "interrupted" : "failed",
          error: aborted ? "interrupted" : `worker exited ${code ?? ""}${stderr.trim() ? `: ${stderr.trim()}` : ""}`.trim(),
        }));
      }
      complete();
    });
  });

  const rowFor = (task) => ({
    id: task.id,
    status: "running",
    phase: "queued",
    prompt: task.prompt.name,
    model: task.cfg.modelName,
    effort: task.cfg.reasoningEffort || "default",
    run: task.run,
    runs: task.runs,
    startedAt: null,
    durationS: null,
    inputTokens: null,
    outputTokens: null,
    ttftS: null,
    prefillTps: null,
    decodeTps: null,
    tailReasoning: "",
    tailContent: "",
    error: null,
    codeFile: null,
  });

  let pending = plan.tasks;
  let active = 0;
  const activeByEnv = new Map();
  let poolSettled = false;
  let resolvePool = () => {};
  let rejectPool = () => {};
  const poolIdle = new Promise((resolve, reject) => {
    resolvePool = resolve;
    rejectPool = reject;
  });
  const failPool = (error) => {
    if (poolSettled) return;
    poolSettled = true;
    rejectPool(error);
  };
  const settlePool = () => {
    if (poolSettled) return;
    if (active === 0 && (aborted || pending.length === 0)) {
      poolSettled = true;
      resolvePool();
    }
  };
  const release = (task) => {
    active -= 1;
    const left = (activeByEnv.get(task.envId) || 1) - 1;
    if (left > 0) activeByEnv.set(task.envId, left);
    else activeByEnv.delete(task.envId);
    state.rows = state.rows.filter((row) => row.status === "running");
    state.running = active;
    state.queued = pending.length;
  };
  const pump = () => {
    if (!aborted) {
      const claimed = claimSlots(pending, { parallel: plan.parallel, active, activeByEnv });
      pending = claimed.pending;
      if (claimed.started.length === 0 && active === 0 && pending.length > 0) {
        throw new Error("Scheduler could not place the next task; check MAX_PARALLEL");
      }
      for (const task of claimed.started) {
        active += 1;
        activeByEnv.set(task.envId, (activeByEnv.get(task.envId) || 0) + 1);
        state.rows.push(rowFor(task));
        runChild(task).then(() => {
          release(task);
          try {
            pump();
          } catch (error) {
            aborted = true;
            stopChildren();
            failPool(error);
          }
        });
      }
    }
    state.running = active;
    state.queued = pending.length;
    if (!plain) ui.refresh?.();
    settlePool();
  };

  try {
    if (plain) ui.startPool(plan.parallel, plan.tasks.length);
    pump();
    await poolIdle;
  } finally {
    process.off("SIGINT", onSigint);
    if (killTimer) clearTimeout(killTimer);
    ui.stop();
  }

  const ordered = [...results].sort((a, b) => a.order - b.order);
  const groups = groupResults(ordered);
  const summary = {
    started_at: isoWithOffset(new Date(startedAt)),
    finished_at: isoWithOffset(new Date()),
    out_dir: plan.outDir,
    parallel: plan.parallel,
    per_env_parallel: plan.perEnvParallel,
    runs: plan.runs,
    tasks: ordered,
    groups,
  };
  await writeFile(path.join(plan.outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(renderSummary({ outDir: displayPath(plan.outDir), tasks: ordered, groups }));
  const failed = ordered.some((task) => task.status === "failed");
  const interrupted = aborted || ordered.some((task) => task.status === "interrupted");
  return { results: ordered, exitCode: failed ? 1 : interrupted ? 130 : 0 };
}

async function main() {
  const values = parseCli(process.argv.slice(2));
  if (values.help) {
    console.log(HELP);
    return;
  }
  const parallel = positiveInt(values.parallel, "--parallel", 1);
  const runs = positiveInt(values.runs, "--runs", 1);
  const perEnvParallel = values["per-env-parallel"] == null
    ? parallel
    : positiveInt(values["per-env-parallel"], "--per-env-parallel");
  const plan = await buildPlan({
    env: values.env,
    prompts: values.prompt,
    promptDir: values["prompt-dir"],
    out: values.out,
    parallel,
    perEnvParallel,
    runs,
  });
  if (values["dry-run"]) {
    await printDryRun(plan);
    return;
  }
  if (plan.warnings.length) {
    throw new Error(plan.warnings.join("\n"));
  }
  const plain = Boolean(values.plain) || !process.stdout.isTTY;
  const { exitCode } = await execute(plan, { plain, stream: Boolean(values.stream) });
  process.exitCode = exitCode;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  main().catch((error) => {
    if (error.help) console.error(error.message);
    else console.error(error.message || error);
    if (error.help) console.error(`\n${HELP}`);
    process.exitCode = 1;
  });
}
