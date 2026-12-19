import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAdapter } from "./adapters/index.js";
import { chat } from "./client.js";
import { extractFinalCode } from "./extract.js";
import { loggedThinking, publicProxy } from "./env.js";
import { finalizeLog, isoWithOffset } from "./logmeta.js";
import { addUsage, countMessages, countText, liveDecodeTps, roundMetric, summarizeTurns, turnMetrics } from "./metrics.js";

function blankBuffer() {
  return {
    reasoning: "",
    content: "",
    wroteReasoning: false,
    wroteContent: false,
    startedAt: null,
    firstTokenAt: null,
  };
}

function phaseLabel(phase, turn, turns) {
  if (turns > 1) return `${phase} t${turn}/${turns}`;
  return phase;
}

function endStream(stream) {
  return new Promise((resolve, reject) => {
    stream.on("error", reject);
    stream.end(resolve);
  });
}

function publicTurn(turn) {
  return {
    turn: turn.turn,
    input_tokens: turn.inputTokens,
    output_tokens: turn.outputTokens,
    reasoning_tokens: turn.reasoningTokens,
    content_tokens: turn.contentTokens,
    ttft_s: turn.ttftS,
    prefill_tps: turn.prefillTps,
    decode_tps: turn.decodeTps,
    finish_reason: turn.finishReason,
  };
}

function publicMetrics(totals) {
  return {
    input_tokens: totals.inputTokens,
    output_tokens: totals.outputTokens,
    reasoning_tokens: totals.reasoningTokens,
    content_tokens: totals.contentTokens,
    ttft_s: totals.ttftS,
    prefill_tps: totals.prefillTps,
    decode_tps: totals.decodeTps,
  };
}

function buildMeta({ task, cfg, status, error, startedAt, finishedAt, retries, turns, totals, usage, code }) {
  return {
    status,
    prompt: task.prompt.name,
    promptFile: task.promptFile || task.prompt.file,
    turns: task.prompt.turns.length,
    modelName: cfg.modelName,
    model: cfg.model,
    apiStyle: cfg.apiStyle,
    envFile: task.envFile || cfg.envId,
    run: `${task.run}/${task.runs}`,
    params: {
      reasoning_effort: cfg.reasoningEffort || null,
      enable_thinking: loggedThinking(cfg),
      thinking_budget: cfg.thinkingBudget,
      temperature: cfg.temperature,
      top_p: cfg.topP,
      max_tokens: cfg.maxTokens,
      max_tokens_field: cfg.maxTokens == null ? null : cfg.maxTokensField,
      stream: cfg.stream !== false,
      tokenizer: cfg.tokenizer,
      system_prompt: cfg.systemPrompt || null,
      extra_body: cfg.extraBody || {},
      extra_header_names: Object.keys(cfg.extraHeaders || {}),
      user_agent: cfg.userAgent || null,
      proxy: publicProxy(cfg.proxy),
    },
    startedAt: isoWithOffset(startedAt),
    finishedAt: isoWithOffset(finishedAt),
    durationS: roundMetric((finishedAt.getTime() - startedAt.getTime()) / 1000),
    retries,
    metrics: publicMetrics(totals),
    apiUsage: usage,
    perTurn: turns.map(publicTurn),
    codeFile: code?.file ? path.basename(code.file) : null,
    codeLang: code?.lang || null,
    codeTruncated: code ? Boolean(code.truncated) : false,
    error,
  };
}

/**
 * Run one prompt against one model once. Writes the transcript and the code file.
 * @param {object} task
 * @param {{bindAbort?: Function, onMetrics?: Function, onChunk?: Function}} hooks
 */
export async function runTask(task, hooks = {}) {
  const cfg = task.cfg;
  const adapter = getAdapter(cfg.apiStyle);
  const logPath = path.join(task.outDir, `${task.baseName}.log`);
  const partPath = `${logPath}.part`;
  const transcript = createWriteStream(partPath, { flags: "w" });
  transcript.on("error", () => {});
  const abortController = new AbortController();
  hooks.bindAbort?.(() => abortController.abort());

  const startedAt = new Date();
  const turns = [];
  let retries = 0;
  let usage = null;
  let status = "failed";
  let errorMessage = null;
  let code = null;
  const totalTurns = task.prompt.turns.length;
  const holder = { buf: blankBuffer() };
  const live = {
    phase: "connecting",
    turn: 0,
    turns: totalTurns,
    inputTokens: 0,
    outputTokens: 0,
    ttftS: null,
    prefillTps: null,
    decodeTps: null,
    tailReasoning: "",
    tailContent: "",
    dirty: false,
  };

  const snapshot = () => ({
    phase: live.phase,
    turn: live.turn,
    turns: live.turns,
    inputTokens: live.inputTokens,
    outputTokens: live.outputTokens,
    ttftS: live.ttftS,
    prefillTps: live.prefillTps,
    decodeTps: live.decodeTps,
    tailReasoning: task.echo === "panel" ? live.tailReasoning : "",
    tailContent: task.echo === "panel" ? live.tailContent : "",
    retries,
  });

  const refreshTokens = () => {
    if (!live.dirty) return;
    const reasoningTokens = countText(holder.buf.reasoning, cfg.tokenizer);
    const contentTokens = countText(holder.buf.content, cfg.tokenizer);
    const outputTokens = reasoningTokens + contentTokens;
    const ttftS = holder.buf.firstTokenAt != null && holder.buf.startedAt != null
      ? (holder.buf.firstTokenAt - holder.buf.startedAt) / 1000
      : null;
    live.outputTokens = outputTokens;
    live.ttftS = roundMetric(ttftS);
    live.prefillTps = ttftS != null && ttftS > 0 ? roundMetric(live.inputTokens / ttftS) : null;
    live.decodeTps = liveDecodeTps(outputTokens, holder.buf.firstTokenAt);
    live.tailReasoning = holder.buf.reasoning.slice(-180);
    live.tailContent = holder.buf.content.slice(-180);
    live.dirty = false;
  };

  const emit = () => {
    refreshTokens();
    hooks.onMetrics?.(snapshot());
  };
  const timer = setInterval(emit, 250);

  const writeDelta = (delta) => {
    const buf = holder.buf;
    if (delta.startedAt) buf.startedAt = delta.startedAt;
    if (delta.reasoning) {
      if (!buf.wroteReasoning) {
        transcript.write("\n----- reasoning -----\n");
        buf.wroteReasoning = true;
      }
      transcript.write(delta.reasoning);
      buf.reasoning += delta.reasoning;
      if (delta.streamed !== false && buf.firstTokenAt == null) buf.firstTokenAt = delta.at;
      live.phase = phaseLabel("thinking", live.turn, totalTurns);
      if (task.echo === "plain") hooks.onChunk?.("reasoning", delta.reasoning);
    }
    if (delta.content) {
      if (!buf.wroteContent) {
        transcript.write("\n----- content -----\n");
        buf.wroteContent = true;
      }
      transcript.write(delta.content);
      buf.content += delta.content;
      if (delta.streamed !== false && buf.firstTokenAt == null) buf.firstTokenAt = delta.at;
      live.phase = phaseLabel("answering", live.turn, totalTurns);
      if (task.echo === "plain") hooks.onChunk?.("content", delta.content);
    }
    live.dirty = true;
  };

  try {
    const messages = [];
    if (cfg.systemPrompt && adapter.systemMode !== "instruction") {
      messages.push({ role: "system", content: cfg.systemPrompt });
    }
    for (let index = 0; index < totalTurns; index += 1) {
      if (abortController.signal.aborted) {
        const aborted = new Error("aborted");
        aborted.name = "AbortError";
        throw aborted;
      }
      const userText = task.prompt.turns[index];
      messages.push({ role: "user", content: userText });
      live.turn = index + 1;
      live.inputTokens = countMessages(messages, cfg.tokenizer);
      live.outputTokens = 0;
      live.ttftS = null;
      live.prefillTps = null;
      live.decodeTps = null;
      holder.buf = blankBuffer();
      transcript.write(`\n===== turn ${index + 1}/${totalTurns} =====\n----- user -----\n${userText}\n`);
      live.phase = phaseLabel("connecting", live.turn, totalTurns);
      emit();

      const result = await chat({
        adapter,
        cfg,
        messages,
        signal: abortController.signal,
        onStatus(info) {
          if (info.startedAt) holder.buf.startedAt = info.startedAt;
          live.phase = phaseLabel(info.phase, live.turn, totalTurns);
          emit();
        },
        onDelta: writeDelta,
        onRetry(info) {
          if (info.reset) {
            retries += 1;
            transcript.write(`\n----- retry ${info.attempt}/${info.maxRetries}: ${info.error} -----\n`);
            holder.buf = blankBuffer();
            live.outputTokens = 0;
            live.ttftS = null;
            live.prefillTps = null;
            live.decodeTps = null;
            live.tailReasoning = "";
            live.tailContent = "";
            live.dirty = false;
          }
          live.phase = phaseLabel(`retry ${info.attempt}/${info.maxRetries} ${info.waitSec}s`, live.turn, totalTurns);
          emit();
        },
      });

      const metrics = turnMetrics({
        inputTokens: live.inputTokens,
        reasoning: result.reasoning,
        content: result.content,
        startedAt: result.startedAt,
        firstTokenAt: result.firstTokenAt,
        lastTokenAt: result.lastTokenAt,
        tokenizer: cfg.tokenizer,
      });
      const turn = {
        turn: index + 1,
        ...metrics,
        finishReason: result.finishReason,
        usage: result.usage,
        reasoning: result.reasoning,
        content: result.content,
        parts: result.parts,
      };
      turns.push(turn);
      usage = addUsage(usage, result.usage);
      transcript.write(`\n----- finish: ${result.finishReason || "unknown"} -----\n`);
      messages.push(adapter.buildAssistantMessage(turn, cfg));
      Object.assign(live, {
        phase: phaseLabel("done", live.turn, totalTurns),
        outputTokens: metrics.outputTokens,
        ttftS: metrics.ttftS,
        prefillTps: metrics.prefillTps,
        decodeTps: metrics.decodeTps,
      });
      emit();
    }

    const extracted = extractFinalCode(turns);
    if (extracted) {
      const codePath = path.join(task.outDir, `${task.baseName}.${extracted.ext}`);
      await writeFile(codePath, extracted.code);
      code = { ...extracted, file: codePath };
    }
    status = "ok";
    errorMessage = null;
    live.phase = "done";
  } catch (error) {
    if (error?.name === "AbortError" || abortController.signal.aborted) {
      status = "interrupted";
      errorMessage = "interrupted";
      live.phase = "interrupted";
    } else {
      status = "failed";
      errorMessage = error?.message || String(error);
      live.phase = errorMessage.slice(0, 80);
      transcript.write(`\n----- error -----\n${errorMessage}\n`);
    }
  } finally {
    clearInterval(timer);
    emit();
    await endStream(transcript).catch(() => {});
  }

  const finishedAt = new Date();
  const totals = summarizeTurns(turns);
  const meta = buildMeta({
    task,
    cfg,
    status,
    error: errorMessage,
    startedAt,
    finishedAt,
    retries,
    turns,
    totals,
    usage,
    code,
  });
  await finalizeLog({ logPath, partPath, meta });

  return {
    status,
    error: errorMessage,
    logFile: logPath,
    codeFile: code?.file || null,
    codeLang: code?.lang || null,
    codeTruncated: code ? Boolean(code.truncated) : false,
    startedAt: meta.startedAt,
    finishedAt: meta.finishedAt,
    durationS: meta.durationS,
    retries,
    metrics: meta.metrics,
    perTurn: meta.perTurn,
    apiUsage: usage,
    prompt: task.prompt.name,
    modelName: cfg.modelName,
    model: cfg.model,
    effort: cfg.reasoningEffort || "default",
    envFile: task.envFile || cfg.envId,
    run: task.run,
    runs: task.runs,
    baseName: task.baseName,
  };
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  let abort = () => {};
  process.on("message", (message) => {
    if (message?.type === "abort") abort();
    if (message?.type !== "start") return;
    runTask(message.task, {
      bindAbort(fn) {
        abort = fn;
      },
      onMetrics(snapshot) {
        process.send?.({ type: "metrics", snapshot });
      },
      onChunk(kind, text) {
        process.send?.({ type: "chunk", kind, text });
      },
    }).then((result) => {
      const code = result.status === "ok" ? 0 : result.status === "interrupted" ? 2 : 1;
      if (typeof process.send === "function") process.send({ type: "result", result }, () => process.exit(code));
      else process.exit(code);
    }).catch((error) => {
      const result = { status: "failed", error: error?.message || String(error) };
      if (typeof process.send === "function") process.send({ type: "result", result }, () => process.exit(1));
      else process.exit(1);
    });
  });
  process.send?.({ type: "ready" });
}
