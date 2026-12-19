import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
import { describe, it } from "node:test";
import { getAdapter } from "../src/adapters/index.js";
import { loggedThinking, parseEnvText, publicProxy, toConfig } from "../src/env.js";
import { buildFileBase, extractBareHtml, extractCode, extractFinalCode } from "../src/extract.js";
import { renderLogMeta } from "../src/logmeta.js";
import { resolvePrompt, splitTurns } from "../src/prompts.js";
import { buildQueue, claimSlots } from "../src/schedule.js";
import { estimateEta, renderDashboard } from "../src/tui.js";

describe("env", () => {
  it("parses comments, quotes, and multi-line JSON", () => {
    const raw = parseEnvText(`
# comment
API_STYLE=openai
MODEL_NAME="Qwen 3"
EMPTY=
NOTE="say \\"hi\\""
MAX_TOKENS=128
EXTRA_BODY={
  "thinking": {"type": "enabled"}
}
BASE_URL=https://example.com/v1 # not part of the value
`);
    assert.equal(raw.API_STYLE, "openai");
    assert.equal(raw.MODEL_NAME, "Qwen 3");
    assert.equal(raw.EMPTY, "");
    assert.equal(raw.NOTE, 'say "hi"');
    assert.equal(JSON.parse(raw.EXTRA_BODY).thinking.type, "enabled");
    assert.equal(raw.BASE_URL, "https://example.com/v1");
    const cfg = toConfig(raw, "bench/.env.qwen");
    assert.equal(cfg.apiStyle, "OPENAI");
    assert.equal(cfg.maxTokens, 128);
    assert.equal(cfg.extraBody.thinking.type, "enabled");
    assert.equal(cfg.thinking, null);
    assert.equal(loggedThinking(cfg), "enabled");
    assert.equal(cfg.stream, true);
    assert.equal(cfg.maxRetries, 3);
    assert.equal(cfg.retryInterval, 10);
  });

  it("records EXTRA_BODY thinking.type as enable_thinking", () => {
    const fromType = toConfig(parseEnvText('EXTRA_BODY={"thinking":{"type":"enabled"},"top_k":20}'), "ling");
    assert.equal(loggedThinking(fromType), "enabled");
    const fromFlag = toConfig(parseEnvText('ENABLE_THINKING=disabled\nEXTRA_BODY={"enable_thinking":true}'), "qwen");
    assert.equal(loggedThinking(fromFlag), "enabled");
    const explicit = toConfig(parseEnvText("ENABLE_THINKING=auto\nEXTRA_BODY={\"top_k\":20}"), "keep");
    assert.equal(loggedThinking(explicit), "auto");
    const off = toConfig(parseEnvText('ENABLE_THINKING=enabled\nEXTRA_BODY={"thinking":{"type":"disabled"}}'), "off");
    assert.equal(loggedThinking(off), "disabled");
    const text = renderLogMeta({
      status: "ok",
      prompt: "x",
      promptFile: "instruction/x.md",
      turns: 1,
      modelName: "Ling",
      model: "ling",
      apiStyle: "OPENAI",
      envFile: "bench/.env.ling",
      run: "1/1",
      params: { enable_thinking: loggedThinking(fromType), extra_body: fromType.extraBody },
      startedAt: "2026-10-07T17:09:58+08:00",
      finishedAt: "2026-10-07T17:18:52+08:00",
      durationS: 1,
      retries: 0,
      metrics: {},
      apiUsage: null,
      perTurn: [],
      codeFile: null,
      codeLang: null,
      codeTruncated: false,
      error: null,
    });
    assert.match(text, /enable_thinking: enabled\n/);
    assert.doesNotMatch(text, /enable_thinking: true\n/);
  });

  it("leaves PROXY unset unless a socks5, socks, http, or https URL is configured", async () => {
    assert.equal(toConfig(parseEnvText("MODEL=m"), "e").proxy, "");
    assert.equal(publicProxy(""), null);
    const cfg = toConfig(parseEnvText("PROXY=socks5://127.0.0.1:10808"), "e");
    assert.equal(cfg.proxy, "socks5://127.0.0.1:10808");
    assert.equal(publicProxy("socks5://user:secret@127.0.0.1:10808"), "socks5://127.0.0.1:10808");
    assert.throws(() => toConfig(parseEnvText("PROXY=127.0.0.1:10808"), "e"), /PROXY/);
    assert.throws(() => toConfig(parseEnvText("PROXY=socks4://127.0.0.1:10808"), "e"), /socks5/);
    const { ProxyAgent } = await import("undici");
    const agent = new ProxyAgent(cfg.proxy);
    await agent.close();
  });

  it("accepts api_style in any case and maps thinking values", () => {
    const cfg = toConfig(parseEnvText("api_style=qwen\nenable_thinking=auto\nmax_retries=0\nretry_interval=1.5\nstream=false"), "x");
    assert.equal(cfg.apiStyle, "QWEN");
    assert.equal(cfg.thinking, "auto");
    assert.equal(cfg.maxRetries, 0);
    assert.equal(cfg.retryInterval, 1.5);
    assert.equal(cfg.stream, false);
  });
});

describe("prompts", () => {
  it("splits turns on a marker line and keeps a single turn otherwise", () => {
    assert.deepEqual(splitTurns("one"), ["one"]);
    assert.deepEqual(splitTurns("one\n<!-- turn -->\n\ntwo"), ["one", "two"]);
  });

  it("resolves a unique suffix against the instruction directory", async () => {
    const prompt = await resolvePrompt("elephant-v2", path.join(repoRoot, "instruction"));
    assert.equal(prompt.name, "season2-elephant-v2");
    assert.equal(prompt.turns.length, 1);
  });
});

describe("extract", () => {
  it("keeps the last language fence and ignores an earlier one", () => {
    const text = "intro\n```html\nnope\n```\nlater\n```html title\n<h1>ok</h1>\n```\n";
    const found = extractCode(text);
    assert.equal(found.lang, "html");
    assert.equal(found.ext, "html");
    assert.equal(found.code, "<h1>ok</h1>");
    assert.equal(found.truncated, false);
  });

  it("marks a missing closer as truncated and prefers visible content", () => {
    const truncated = extractCode("```python\nprint(1)\n");
    assert.equal(truncated.truncated, true);
    assert.equal(truncated.ext, "py");
    const found = extractFinalCode([
      { reasoning: "```html\nnope\n```", content: "answer\n```javascript\nconsole.log(1)\n```" },
    ]);
    assert.equal(found.source, "content");
    assert.equal(found.ext, "js");
    assert.match(found.code, /console\.log\(1\)/);
  });

  it("falls back to the full transcript and names files with default effort", () => {
    const found = extractFinalCode([{ reasoning: "```css\nbody{}\n```", content: "no fence here" }]);
    assert.equal(found.source, "raw");
    assert.equal(found.ext, "css");
    assert.equal(buildFileBase("elephant-v2", "Qwen3.8-Flash", "high", 1), "elephant-v2-Qwen3.8-Flash-high-runs-1");
    assert.equal(buildFileBase("elephant-v2", "GLM-5.3-Flash", "", 2), "elephant-v2-GLM-5.3-Flash-default-runs-2");
  });

  it("recovers an unfenced HTML document before searching the thinking trace", () => {
    const content = "<!DOCTYPE html>\n<html>\n<body><script>const s = '</html>';</script></body>\n</html>\n";
    const found = extractFinalCode([
      { reasoning: "draft\n```html\n<!-- self-check -->\n```", content },
    ]);
    assert.equal(found.source, "bare");
    assert.equal(found.ext, "html");
    assert.equal(found.truncated, false);
    assert.match(found.code, /^<!DOCTYPE html>/);
    assert.match(found.code, /<\/body>\n<\/html>$/);
  });

  it("marks an unfenced HTML document without a closer as truncated", () => {
    const found = extractBareHtml("Here it is:\n<html lang=\"en\">\n<body>cut");
    assert.equal(found.truncated, true);
    assert.match(found.code, /^<html lang="en">/);
    assert.equal(extractBareHtml("talks about <html> inline only"), null);
  });
});

describe("schedule", () => {
  it("round-robins eight envs and keeps that order in the queue", () => {
    const envs = Array.from({ length: 8 }, (_, index) => ({
      envId: String(index),
      limit: 1,
      prompts: [{ name: "p", file: "p.md", turns: ["hi"] }],
    }));
    const queue = buildQueue(envs, 6);
    assert.equal(queue.length, 48);
    assert.deepEqual(queue.slice(0, 8).map((task) => task.envId), ["0", "1", "2", "3", "4", "5", "6", "7"]);
    assert.deepEqual(queue.slice(6, 12).map((task) => task.run), [1, 1, 2, 2, 2, 2]);
    const first = claimSlots(queue, { parallel: 6, active: 0, activeByEnv: new Map() });
    assert.deepEqual(first.started.map((task) => task.envId), ["0", "1", "2", "3", "4", "5"]);
    const second = claimSlots(first.pending, {
      parallel: 6,
      active: 5,
      activeByEnv: new Map([["1", 1], ["2", 1], ["3", 1], ["4", 1], ["5", 1]]),
    });
    assert.deepEqual(second.started.map((task) => task.envId), ["6"]);
    assert.equal(second.pending[0].envId, "7");
  });

  it("does not exceed the per-env cap to fill free slots", () => {
    const envs = [0, 1].map((id) => ({
      envId: String(id),
      limit: 1,
      prompts: [{ name: "p", file: "p.md", turns: ["hi"] }],
    }));
    const first = claimSlots(buildQueue(envs, 6), { parallel: 6, active: 0, activeByEnv: new Map() });
    assert.deepEqual(first.started.map((task) => task.envId), ["0", "1"]);
    assert.equal(first.pending.length, 10);
  });

  it("starts a later task while another env is still running", () => {
    const queue = ["a", "b", "a", "b"].map((envId) => ({ envId, limit: 1 }));
    const first = claimSlots(queue, { parallel: 2, active: 0, activeByEnv: new Map() });
    assert.deepEqual(first.started.map((task) => task.envId), ["a", "b"]);
    const next = claimSlots(first.pending, {
      parallel: 2,
      active: 1,
      activeByEnv: new Map([["b", 1]]),
    });
    assert.deepEqual(next.started.map((task) => task.envId), ["a"]);
    assert.deepEqual(next.pending.map((task) => task.envId), ["b"]);
  });
});

describe("adapters", () => {
  const messages = [{ role: "user", content: "hi" }];

  it("sends reasoning_effort only for adapters that use it", () => {
    const cfg = toConfig(parseEnvText("MODEL=m\nBASE_URL=https://example.com/v1\nAPI_KEY=sk\nREASONING_EFFORT=high\nENABLE_THINKING=enabled\nMAX_TOKENS=32"), "e");
    const openai = getAdapter("OPENAI").buildRequest(cfg, messages, true);
    assert.equal(openai.body.reasoning_effort, "high");
    assert.equal(openai.body.thinking, undefined);
    assert.equal(openai.body.stream_options.include_usage, true);
    assert.equal(openai.url, "https://example.com/v1/chat/completions");

    const qwen = getAdapter("QWEN").buildRequest({ ...cfg, thinkingBudget: 100 }, messages, true);
    assert.equal(qwen.body.enable_thinking, true);
    assert.equal(qwen.body.thinking_budget, 100);
    assert.equal(qwen.body.reasoning_effort, undefined);

    const deepseek = getAdapter("DEEPSEEK").buildRequest(cfg, messages, false);
    assert.deepEqual(deepseek.body.thinking, { type: "enabled" });
    assert.equal(deepseek.body.reasoning_effort, undefined);
    assert.equal(deepseek.body.stream, false);

    const doubao = getAdapter("DOUBAO").buildRequest(cfg, messages, true);
    assert.equal(doubao.body.reasoning_effort, "high");
    assert.deepEqual(doubao.body.thinking, { type: "enabled" });

    const mimo = getAdapter("MIMO").buildRequest({ ...cfg, apiKeyHeader: "api-key", maxTokensField: "max_completion_tokens" }, messages, true);
    assert.equal(mimo.headers["api-key"], "sk");
    assert.equal(mimo.headers.Authorization, undefined);
    assert.equal(mimo.body.max_completion_tokens, 32);
  });

  it("sends USER_AGENT unless EXTRA_HEADERS already sets it", () => {
    const cfg = toConfig(parseEnvText("MODEL=m\nBASE_URL=https://example.com/v1\nAPI_KEY=sk\nUSER_AGENT=llm-bench/1.0"), "e");
    assert.equal(cfg.userAgent, "llm-bench/1.0");
    const openai = getAdapter("OPENAI").buildRequest(cfg, messages, true);
    assert.equal(openai.headers["User-Agent"], "llm-bench/1.0");
    const gemini = getAdapter("GEMINI").buildRequest(cfg, messages, false);
    assert.equal(gemini.headers["User-Agent"], "llm-bench/1.0");

    const overridden = getAdapter("OPENAI").buildRequest({
      ...cfg,
      extraHeaders: { "user-agent": "custom" },
    }, messages, true);
    assert.equal(overridden.headers["user-agent"], "custom");
    assert.equal(overridden.headers["User-Agent"], undefined);

    const absent = getAdapter("OPENAI").buildRequest({ ...cfg, userAgent: "" }, messages, true);
    assert.equal(absent.headers["User-Agent"], undefined);
  });

  it("builds a Gemini stream request and echoes thought signatures", () => {
    const cfg = toConfig(parseEnvText("API_STYLE=GEMINI\nMODEL=gemini-3.8-flash\nBASE_URL=https://example.com/v1beta\nAPI_KEY=gk\nREASONING_EFFORT=high\nENABLE_THINKING=enabled\nMAX_TOKENS=64\nSYSTEM_PROMPT=be brief"), "g");
    const adapter = getAdapter("GEMINI");
    const history = [
      { role: "user", content: "first" },
      adapter.buildAssistantMessage({
        content: "answer",
        reasoning: "thought",
        parts: [{ text: "thought", thought: true, thoughtSignature: "sig123" }, { text: "answer" }],
      }, cfg),
      { role: "user", content: "second" },
    ];
    const request = adapter.buildRequest(cfg, history, true);
    assert.match(request.url, /models\/gemini-3\.8-flash:streamGenerateContent\?alt=sse$/);
    assert.equal(request.headers["x-goog-api-key"], "gk");
    assert.equal(request.headers.Authorization, undefined);
    assert.equal(request.body.generationConfig.thinkingConfig.thinkingLevel, "high");
    assert.equal(request.body.generationConfig.thinkingConfig.includeThoughts, true);
    assert.equal(request.body.generationConfig.maxOutputTokens, 64);
    assert.equal(request.body.contents[1].role, "model");
    assert.equal(request.body.contents[1].parts[0].thoughtSignature, "sig123");
    const parsed = adapter.parseStreamChunk({
      candidates: [{ content: { parts: [{ text: "t", thought: true }, { text: "```javascript\n1\n```" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, thoughtsTokenCount: 1 },
    });
    assert.equal(parsed.reasoning, "t");
    assert.match(parsed.content, /javascript/);
    assert.equal(parsed.usage.prompt_tokens, 3);
  });
});

describe("log and dashboard", () => {
  it("writes the metadata header fields", () => {
    const text = renderLogMeta({
      status: "ok",
      prompt: "elephant-v2",
      promptFile: "instruction/x.md",
      turns: 1,
      modelName: "Qwen3.8-Flash",
      model: "qwen3.8-flash",
      apiStyle: "QWEN",
      envFile: "bench/.env.qwen",
      run: "1/6",
      params: { reasoning_effort: "high", enable_thinking: "enabled", extra_body: {} },
      startedAt: "2026-10-04T18:06:00+08:00",
      finishedAt: "2026-10-04T18:07:05+08:00",
      durationS: 65.2,
      retries: 0,
      metrics: { input_tokens: 10, output_tokens: 20, ttft_s: 0.71, prefill_tps: 14, decode_tps: 30 },
      apiUsage: { prompt_tokens: 9, completion_tokens: 21 },
      perTurn: [{ turn: 1, input_tokens: 10, output_tokens: 20, ttft_s: 0.71, prefill_tps: 14, decode_tps: 30, finish_reason: "stop" }],
      codeFile: "elephant-v2-Qwen3.8-Flash-high-runs-1.html",
      codeLang: "html",
      codeTruncated: false,
      error: null,
    });
    assert.match(text, /^---\nstatus: ok\n/);
    assert.match(text, /model_name: Qwen3\.8-Flash/);
    assert.match(text, /reasoning_effort: high/);
    assert.match(text, /ttft_s: 0.71/);
    assert.match(text, /prefill_tps: 14/);
    assert.match(text, /decode_tps: 30/);
    assert.match(text, /code_file: elephant-v2-Qwen3\.8-Flash-high-runs-1\.html/);
    assert.match(text, /\n---\n$/);
  });

  it("renders progress, ETA, and per-task speeds", () => {
    const now = 10_000;
    const view = renderDashboard({
      outLabel: "results/20261004-180600",
      startedAt: 0,
      now,
      total: 24,
      parallel: 6,
      running: 1,
      queued: 16,
      done: 7,
      ok: 6,
      fail: 1,
      finishedDurations: [60, 60, 60],
      width: 160,
      showStream: true,
      rows: [{
        status: "running",
        phase: "thinking",
        prompt: "elephant-v2",
        model: "Qwen3.8-Flash",
        effort: "high",
        run: 1,
        runs: 6,
        startedAt: 5_000,
        inputTokens: 2310,
        outputTokens: 100,
        ttftS: 1.5,
        prefillTps: 1540,
        decodeTps: 20,
        tailReasoning: "still thinking",
        tailContent: "",
      }],
    });
    assert.match(view, /LLM Bench/);
    assert.match(view, /ETA ~/);
    assert.match(view, /7\/24/);
    assert.match(view, /Qwen3\.8-Flash/);
    assert.match(view, /thinking/);
    assert.match(view, /still thinking/);
    assert.equal(estimateEta({ finishedDurations: [], total: 4, done: 0, parallel: 2 }), null);
    assert.match(view, /1\/6 running/);
  });
});

describe("prompt files", () => {
  it("loads a prompt written into a temp directory", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "bench-prompt-"));
    await writeFile(path.join(dir, "prompt-demo.md"), "alpha\n<!-- turn -->\nbeta\n", "utf8");
    const prompt = await resolvePrompt("demo", dir);
    assert.deepEqual(prompt.turns, ["alpha", "beta"]);
  });
});
