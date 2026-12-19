import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const benchDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = path.resolve(benchDir, "..");
import { toConfig, parseEnvText } from "../src/env.js";
import { runTask } from "../src/worker.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("mock API runs", () => {
  let server;
  let base;
  let requests;
  let flakyHits;

  before(async () => {
    requests = [];
    flakyHits = 0;
    server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ url: req.url, body });
      if (body.model === "hang") return;

      if (body.model === "flaky") {
        flakyHits += 1;
        if (flakyHits === 1) {
          res.writeHead(429, { "retry-after": "0", "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "slow down" } }));
          return;
        }
      }

      if (String(req.url).includes("streamGenerateContent")) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const thought = {
          candidates: [{ content: { parts: [{ text: "thought", thought: true, thoughtSignature: "sig123" }] } }],
        };
        const answer = {
          candidates: [{
            content: { parts: [{ text: "```javascript\nconsole.log(1)\n```" }] },
            finishReason: "STOP",
          }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 4, thoughtsTokenCount: 1 },
        };
        res.write(`data: ${JSON.stringify(thought)}\n\n`);
        await delay(20);
        res.end(`data: ${JSON.stringify(answer)}\n\n`);
        return;
      }

      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
        await delay(30);
        send({ choices: [{ index: 0, delta: { reasoning_content: "plan ```html\nnope\n```" } }] });
        await delay(40);
        send({ choices: [{ index: 0, delta: { content: "Here\n```html\n<h1>Hi</h1>\n```\n" } }] });
        send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 8, completion_tokens: 6 } });
        res.end("data: [DONE]\n\n");
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "```python\nprint(1)\n```" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 4, completion_tokens: 3 },
      }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  function cfg(text) {
    return toConfig(parseEnvText(text), "bench/.env.test");
  }

  it("streams, records metadata, and extracts the last content fence", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "bench-out-"));
    const result = await runTask({
      cfg: cfg(`API_STYLE=OPENAI\nMODEL_NAME=Qwen3.8-Flash\nMODEL=qwen\nBASE_URL=${base}/v1\nAPI_KEY=sk\nREASONING_EFFORT=high\nMAX_TOKENS=128\nSTREAM=true\nMAX_RETRIES=0\nTIMEOUT_MS=5000`),
      prompt: { name: "elephant-v2", file: "instruction/elephant.md", turns: ["build it"] },
      promptFile: "instruction/elephant.md",
      envFile: "bench/.env.qwen",
      run: 1,
      runs: 6,
      outDir,
      baseName: "elephant-v2-Qwen3.8-Flash-high-runs-1",
      echo: "off",
    });
    assert.equal(result.status, "ok");
    assert.equal(result.codeLang, "html");
    const html = await readFile(result.codeFile, "utf8");
    assert.equal(html, "<h1>Hi</h1>");
    const log = await readFile(result.logFile, "utf8");
    assert.match(log, /model_name: Qwen3\.8-Flash/);
    assert.match(log, /reasoning_effort: high/);
    assert.match(log, /input_tokens: [1-9]/);
    assert.match(log, /output_tokens: [1-9]/);
    assert.match(log, /ttft_s: [0-9]/);
    assert.match(log, /prefill_tps: [0-9]/);
    assert.match(log, /decode_tps: [0-9]/);
    assert.match(log, /----- reasoning -----/);
    assert.match(log, /<h1>Hi<\/h1>/);
    assert.doesNotMatch(log, /API_KEY|sk-test|Bearer/);
  });

  it("leaves TTFT empty for a non-streaming response and writes python", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "bench-out-"));
    const result = await runTask({
      cfg: cfg(`MODEL_NAME=plain\nMODEL=plain\nBASE_URL=${base}/v1\nAPI_KEY=sk\nSTREAM=false\nMAX_RETRIES=0\nTIMEOUT_MS=5000`),
      prompt: { name: "script", file: "script.md", turns: ["write python"] },
      promptFile: "script.md",
      run: 1,
      runs: 1,
      outDir,
      baseName: "script-plain-default-runs-1",
      echo: "off",
    });
    assert.equal(result.status, "ok");
    assert.equal(result.metrics.ttft_s, null);
    assert.equal(result.metrics.decode_tps, null);
    assert.equal(await readFile(result.codeFile, "utf8"), "print(1)");
    const log = await readFile(result.logFile, "utf8");
    assert.match(log, /reasoning_effort: null/);
    assert.match(log, /ttft_s: null/);
  });

  it("retries a 429 and echoes reasoning on the next turn", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "bench-out-"));
    const before = requests.length;
    const result = await runTask({
      cfg: cfg(`API_STYLE=OPENAI\nMODEL_NAME=flaky\nMODEL=flaky\nBASE_URL=${base}/v1\nAPI_KEY=sk\nREASONING_ECHO=true\nSTREAM=true\nMAX_RETRIES=2\nRETRY_INTERVAL=0\nTIMEOUT_MS=5000`),
      prompt: { name: "chat", file: "chat.md", turns: ["one", "two"] },
      promptFile: "chat.md",
      run: 1,
      runs: 1,
      outDir,
      baseName: "chat-flaky-default-runs-1",
      echo: "off",
    });
    assert.equal(result.status, "ok");
    assert.equal(result.retries, 1);
    const seen = requests.slice(before);
    assert.equal(seen[0].body.model, "flaky");
    const echoed = seen.find((item) => item.body.messages?.some((message) => message.reasoning_content));
    assert.ok(echoed, "expected a later turn to echo reasoning_content");
    assert.match(echoed.body.messages.find((message) => message.role === "assistant").reasoning_content, /nope/);
    const log = await readFile(result.logFile, "utf8");
    assert.match(log, /retries: 1/);
    assert.match(log, /HTTP 429/);
  });

  it("echoes Gemini thought signatures across turns", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "bench-out-"));
    const before = requests.length;
    const result = await runTask({
      cfg: cfg(`API_STYLE=GEMINI\nMODEL_NAME=Gemini-3.8-Flash\nMODEL=gemini-3.8-flash\nBASE_URL=${base}/v1beta\nAPI_KEY=gk\nREASONING_EFFORT=high\nENABLE_THINKING=enabled\nSTREAM=true\nMAX_RETRIES=0\nTIMEOUT_MS=5000`),
      prompt: { name: "gem", file: "gem.md", turns: ["one", "two"] },
      promptFile: "gem.md",
      run: 1,
      runs: 1,
      outDir,
      baseName: "gem-Gemini-3.8-Flash-high-runs-1",
      echo: "off",
    });
    assert.equal(result.status, "ok");
    assert.equal(result.codeLang, "javascript");
    const seen = requests.slice(before);
    assert.equal(seen.length, 2);
    assert.match(seen[0].url, /streamGenerateContent/);
    assert.equal(seen[1].body.contents[1].parts[0].thoughtSignature, "sig123");
    assert.equal(seen[1].body.generationConfig.thinkingConfig.thinkingLevel, "high");
  });

  it("finalizes an interrupted log when the request is aborted", async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), "bench-out-"));
    let abort = () => {};
    const pending = runTask({
      cfg: cfg(`MODEL_NAME=hang\nMODEL=hang\nBASE_URL=${base}/v1\nAPI_KEY=sk\nSTREAM=true\nMAX_RETRIES=0\nTIMEOUT_MS=30000`),
      prompt: { name: "hang", file: "hang.md", turns: ["wait"] },
      promptFile: "hang.md",
      run: 1,
      runs: 1,
      outDir,
      baseName: "hang-hang-default-runs-1",
      echo: "off",
    }, { bindAbort(fn) { abort = fn; } });
    await delay(80);
    abort();
    const result = await pending;
    assert.equal(result.status, "interrupted");
    const log = await readFile(result.logFile, "utf8");
    assert.match(log, /status: interrupted/);
    const names = await readdir(outDir);
    assert.equal(names.some((name) => name.endsWith(".part")), false);
  });

  it("runs two models through forked workers", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "bench-cli-"));
    const prompt = path.join(dir, "prompt-mini.md");
    await writeFile(prompt, "make a page\n", "utf8");
    await writeFile(path.join(dir, ".env.a"), `API_STYLE=OPENAI\nMODEL_NAME=Model-a\nMODEL=qwen\nBASE_URL=${base}/v1\nAPI_KEY=sk\nREASONING_EFFORT=high\nMAX_RETRIES=0\nTIMEOUT_MS=5000\n`, "utf8");
    await writeFile(path.join(dir, ".env.b"), `API_STYLE=OPENAI\nMODEL_NAME=Model-b\nMODEL=qwen\nBASE_URL=${base}/v1\nAPI_KEY=sk\nMAX_RETRIES=0\nTIMEOUT_MS=5000\n`, "utf8");
    const out = path.join(dir, "out");
    const result = await runCli([
      "--env", path.join(dir, ".env.a"),
      "--env", path.join(dir, ".env.b"),
      "--prompt", prompt,
      "--parallel", "2",
      "--per-env-parallel", "1",
      "--runs", "2",
      "--out", out,
      "--plain",
      "--stream",
    ], benchDir);
    assert.equal(result.code, 0, `${result.stderr}\n${result.stdout}`);
    const summary = JSON.parse(await readFile(path.join(out, "summary.json"), "utf8"));
    assert.equal(summary.tasks.length, 4);
    assert.ok(summary.tasks.every((task) => task.status === "ok"));
    assert.equal(summary.groups.length, 2);
    const names = await readdir(out);
    assert.ok(names.includes("prompt-mini-Model-a-high-runs-1.log"));
    assert.ok(names.includes("prompt-mini-Model-a-high-runs-2.html"));
    assert.ok(names.includes("prompt-mini-Model-b-default-runs-1.log"));
    assert.ok(names.includes("prompt-mini-Model-b-default-runs-2.html"));
    assert.match(result.stdout, /\[prompt-mini\|Model-a\|high\|#1\]/);
    assert.match(result.stdout, /pool: 2 slots, 4 tasks/);
  });
});

function runCli(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["src/cli.js", ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("cli", () => {
  it("prints help", async () => {
    const result = await runCli(["--help"], benchDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /--per-env-parallel/);
  });

  it("dry-runs the eight-env schedule against a real prompt", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "bench-env-"));
    const envArgs = [];
    for (let index = 0; index < 8; index += 1) {
      const file = path.join(dir, `.env.e${index}`);
      await writeFile(file, `API_STYLE=OPENAI\nMODEL_NAME=M${index}\nMODEL=m${index}\nBASE_URL=http://127.0.0.1:9/v1\nAPI_KEY=sk\n`, "utf8");
      envArgs.push("--env", file);
    }
    const out = path.join(dir, "out");
    const result = await runCli([
      "--dry-run",
      ...envArgs,
      "--prompt", "elephant-v2",
      "--prompt-dir", path.join(repoRoot, "instruction"),
      "--parallel", "6",
      "--per-env-parallel", "1",
      "--runs", "6",
      "--out", out,
    ], benchDir);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /season2-elephant-v2/);
    assert.match(result.stdout, /input_tokens~/);
    assert.match(result.stdout, /tasks: 48\s+slots: 6/);
    const ids = result.stdout.split("\n").filter((line) => /run \d+\//.test(line)).map((line) => line.match(/\.env\.e\d/)[0]);
    assert.deepEqual(ids.slice(0, 8), [".env.e0", ".env.e1", ".env.e2", ".env.e3", ".env.e4", ".env.e5", ".env.e6", ".env.e7"]);
    assert.deepEqual(ids.slice(6, 12), [".env.e6", ".env.e7", ".env.e0", ".env.e1", ".env.e2", ".env.e3"]);
    assert.match(result.stdout, /default-runs-1\.log/);
    assert.match(result.stdout, /\.\{ext\}/);
  });
});
