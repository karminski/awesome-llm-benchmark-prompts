# Benchmark 用法

`bench/` 是一个 Node.js 命令行程序。它读取模型配置和 `instruction/` 里的 prompt，按批次调用各家 API，把原始输出、提取出的代码，以及 TTFT、prefill、decode 速度写到 `results/`。

需要 Node.js 22 或更高版本。

## 安装

在仓库根目录执行：

```powershell
cd bench
npm install
```

之后的命令都从仓库根目录执行。也可以先 `cd bench`，再把下面的 `node bench/src/cli.js` 换成 `node src/cli.js` 或 `npm run bench --`。

## 准备配置

配置分两层，同名键以模型文件为准：

| 文件 | 作用 |
|------|------|
| `bench/.env` | 公共默认值，例如 `PROMPTS`、`PROMPT_DIR`、`OUTPUT_DIR` |
| `bench/.env.<名字>` | 一个模型一份。复制 `bench/presets/` 里的模板后填写 `API_KEY` |

`bench/.env` 和 `bench/.env.*` 已被 git 忽略，`bench/.env.example` 和 `bench/presets/*.env.example` 会保留在仓库里。每个参数的说明见 [`.env.example`](.env.example)。

```powershell
copy bench\presets\qwen3.8-flash.env.example bench\.env.qwen3.8-flash
```

现成模板：

- `ling-3.1-flash.env.example`
- `mimo-v2.6-flash.env.example`
- `qwen3.8-flash.env.example`
- `deepseek-v4.1-flash.env.example`
- `step-3.7-flash.env.example`
- `glm-5.3-flash.env.example`
- `gemini-3.8-flash.env.example`
- `doubao-seed-2.1-lite.env.example`

不传 `--env` 时，程序会加载 `bench/` 下全部 `.env.*`（不含 `.example`）。

## 跑一次

```powershell
node bench/src/cli.js --parallel 6 --per-env-parallel 6 --runs 6 --stream \
--env bench/.env \
--prompt season2-elephant-v2.md \
--prompt season2-floppydisk.md \
--prompt season2-ray-tracing.md \
--prompt season2-volcano.md \
--prompt season3-transparent-cd-cases.md \
--prompt season3-coffee-cream.md \
--prompt season3-industrial-dual-shaft-shredder.md 
```

这条命令是 4 个 prompt、7 个模型、每个组合 6 次，共 168 次请求。`--parallel 7` 是每一批最多 7 个任务，`--per-env-parallel 1` 让同一个 env 在一批里只占 1 个名额，所以这 7 个并发正好是 7 个模型各跑 1 次。

正式开跑前可以先加 `--dry-run`。它不发请求，只打印模型、prompt、轮数、大约的输入 token、批次划分，以及将要写出的文件路径。缺 `API_KEY`、`BASE_URL` 或 `MODEL` 时会警告；真正运行时这些缺失会直接失败。

## 命令行参数

| 参数 | 默认 | 含义 |
|------|------|------|
| `--env <file>` | `bench/.env.*` | 模型配置，可重复。先在当前目录找，再在 `bench/` 找。写成 `qwen3.8-flash` 时会尝试 `bench/.env.qwen3.8-flash` |
| `--prompt <name>` | env 里的 `PROMPTS` | prompt 名称或路径，可重复。命令行优先于配置文件 |
| `--prompt-dir <dir>` | `instruction/` | prompt 目录。英文题在 `instruction-en/` |
| `--parallel <n>` | `1` | 同时最多跑几个任务。有任务结束就立刻补下一个，不等待同批其余任务 |
| `--per-env-parallel <n>` | 等于 `--parallel` | 同一个 env 同时最多几个任务，用来避开 429。env 里的 `MAX_PARALLEL` 优先于这个参数 |
| `--runs <n>` | `1` | 每个 prompt 在每个模型上重复几次，编号从 1 开始 |
| `--stream` | 关 | 在面板里显示模型正在吐出的内容。请求本身默认就是流式，用来测量速度 |
| `--plain` | 终端自动判断 | 只打按行日志，不用实时面板。输出被重定向时也会自动切到这个模式 |
| `--dry-run` | 关 | 只列出计划，不请求 |
| `--out <dir>` | `results/<时间戳>/` | 这一轮的输出目录 |
| `--help` | | 打印英文帮助 |

Prompt 名称可以是完整文件名、`prompt-` 前缀，或唯一后缀。例如 `elephant-v2` 会匹配 `instruction/prompt-complex-frontend-elephant-v2.md`。匹配到多个文件时会报错并列出候选。

任务按 prompt、第几次、模型的顺序排队，模型之间轮流。运行时维持 `--parallel` 个在途任务：某个任务一结束，就从队列里取下一个没有超出该模型并发上限的任务补上，不必等其他模型跑完。8 个模型、`--runs 6 --parallel 6 --per-env-parallel 1` 时，一开始是模型 0–5；模型 0 先结束的话，模型 6 马上开始，模型 1–5 继续跑。只有 2 个模型且每个模型上限是 1 时，同时只有 2 个任务，不会为了凑满 `--parallel` 而让同一个模型超限。

Ctrl+C 会先通知子进程收尾并把日志标成 `interrupted`，超过 3 秒还没退出就强制结束。已完成的结果仍会写入 `summary.json`。

## 终端里看到什么

在真实终端里会原地刷新一块面板，大约每秒 10 次：

- 输出目录、已用时间、预计剩余时间
- 总进度和当前批次进度，以及成功、失败数量
- 每个任务一行：prompt、模型、推理强度、第几次、阶段、耗时、输入 token、输出 token、TTFT、prefill 速度、decode 速度

阶段包括 `queued`、`connecting`、`prefill`（已发出请求，还没收到第一个 token）、`thinking`、`answering`、`retry n/最大次数 剩余秒`、`done`，失败时显示错误摘要。多轮 prompt 会附带 `t2/3` 这样的轮次。终端太窄时，会依次隐藏 prefill、输入 token、推理强度等列。

预计剩余时间用已完成任务的平均耗时估算。还没有任何任务完成时显示 `--:--`。

`--stream` 时，每个正在跑的任务下面会多两行最近输出：思考内容是暗色，正文是正常颜色。`--plain` 时则按行打印，前缀是 `[prompt|模型|推理强度|#次数]`。

全部结束后清掉面板，打印逐任务表，以及按「模型 + 推理强度」分组的成功率、平均 TTFT、平均 decode 速度和平均输出 token。

## 输出文件

默认目录是 `results/20261004-180600/` 这种时间戳目录。同一个模型配不同 `REASONING_EFFORT` 可以各写一个 env 一起跑，文件名不会撞。

```text
{prompt名}-{模型名}-{推理强度}-runs-{n}.log
{prompt名}-{模型名}-{推理强度}-runs-{n}.html
```

没设置 `REASONING_EFFORT` 时，中间一段是 `default`。例如：

```text
prompt-complex-frontend-elephant-v2-Qwen3.8-Flash-high-runs-1.log
prompt-complex-frontend-elephant-v2-GLM-5.3-Flash-default-runs-1.html
```

prompt 名取 markdown 文件名去掉 `.md`。文件名里不能用的字符会换成 `_`。

`.log` 开头是一段 YAML 元数据，后面才是逐轮原文。元数据里有状态、模型、实际使用的参数、耗时、重试次数、tiktoken 计数、TTFT、prefill、decode、接口返回的 usage、每轮指标，以及提取出的代码文件名。API key 不会写入。运行过程中内容先写到 `.log.part`，结束、失败或中断后再拼成最终 `.log`。

代码从最后一轮的正文里取。程序寻找最后一次出现的 ` ```html `、` ```python `、` ```javascript ` 等语言围栏，到紧接着的第一个单独成行的 ` ``` ` 为止。思考过程里更早的代码块会被跳过。正文里没有围栏时，先找正文里不带围栏的 HTML 文档：从第一个 `<!DOCTYPE html`（没有的话取行首的 `<html`）截到最后一个 `</html>`，缺少 `</html>` 时同样标为截断。这两种都找不到，才到思考加正文的全文里再找一次围栏。没有闭合围栏时仍会写出文件，并在元数据和 `summary.json` 里把 `code_truncated` 标为 true。扩展名对应关系：`html` → `.html`，`python` → `.py`，`javascript` → `.js`，`typescript` → `.ts`，另外还有 `jsx`、`tsx`、`css`。

同目录的 `summary.json` 汇总每个任务的状态、路径和指标，以及分组平均值。

## 速度怎么算

请求默认带 `stream: true`。`--stream` 只决定终端要不要显示正文。在 env 里写 `STREAM=false` 会改成一次返回整段 JSON，这时 TTFT 和 decode 记为空，面板上显示 `-`。

token 用 tiktoken 本地估算，默认编码 `o200k_base`，可用 `TOKENIZER=cl100k_base` 更换。非 OpenAI 模型只是近似值，用来横向比较。接口若返回 `usage`，会另外记在日志里。

- **TTFT**：发出请求到收到第一个增量的时间，思考和正文都算
- **prefill**：输入 token ÷ TTFT
- **decode**：输出 token ÷（最后一个 token 的时间 − 第一个 token 的时间）

多轮任务在面板上显示当前轮。汇总里 TTFT 和 prefill 取第一轮，decode 按输出 token 加权平均。

## 多轮 prompt

单独一行 `<!-- turn -->` 会把文件拆成多轮用户消息。没有这个标记就是单轮，现有题目不用改。

每一轮结束后，适配器决定要不要把思考内容放进下一轮请求。`REASONING_ECHO=true` 或 `false` 可以覆盖默认行为，`REASONING_ECHO_FIELD` 可以改字段名（默认 `reasoning_content`）。Qwen、DeepSeek、GLM、豆包、MiMo、Gemini 默认回传；OpenAI 风格默认不回传。

## API 风格

`API_STYLE` 不区分大小写，默认 `OPENAI`。各家差异用这个字段适配，其余未知参数放进 `EXTRA_BODY`（合并进 JSON 请求体）或 `EXTRA_HEADERS`。

| 值 | 适用 | 发出的推理参数 |
|----|------|----------------|
| `OPENAI` | Ling、Step，以及 OpenRouter 等兼容接口 | 设置了才发送 `reasoning_effort` |
| `QWEN` | DashScope 兼容模式 | `enable_thinking`、`thinking_budget`。开思考时保持 `STREAM=true` |
| `DEEPSEEK`、`GLM`、`MIMO` | 各自的 OpenAI 兼容接口 | `thinking.type` 为 `enabled`、`disabled` 或 `auto` |
| `DOUBAO` | 火山方舟 | 同上，另外发送 `reasoning_effort`。`MODEL` 通常是控制台里的接入点 ID |
| `GEMINI` | Google 原生接口 | `thinkingConfig.thinkingLevel` 来自 `REASONING_EFFORT`，`includeThoughts` 来自 `ENABLE_THINKING`。多轮会回传带 `thoughtSignature` 的 parts |

`ENABLE_THINKING` 取 `enabled`、`disabled` 或 `auto`。`MAX_TOKENS` 留空表示不发送、用服务端默认值。OpenAI 风格默认字段是 `max_tokens`，需要时改成 `MAX_TOKENS_FIELD=max_completion_tokens`。Gemini 会映射成 `maxOutputTokens`。

MiMo 的官方示例用 `api-key` 头而不是 `Authorization: Bearer`，模板里已设置 `API_KEY_HEADER=api-key`。

OpenRouter 不用单独的风格。`API_STYLE=OPENAI`，`BASE_URL=https://openrouter.ai/api/v1` 即可。它的推理参数是 `reasoning.effort` 而不是 `reasoning_effort`；若某个模型忽略了强度，用 `EXTRA_BODY` 写上 `{"reasoning":{"effort":"high"}}`。可选的 `HTTP-Referer`、`X-Title` 放在 `EXTRA_HEADERS`。

## 失败与重试

429、5xx、网络错误和超时会重试。`MAX_RETRIES` 默认 3，`0` 表示不重试。两次之间等待 `RETRY_INTERVAL` 秒（默认 10）；响应里若有 `Retry-After`，取它和这个间隔里较大的一个。只重发当前这一轮，已经完成的轮次不重跑。面板上显示倒计时，失败记录按时间顺序写进日志。`TIMEOUT_MS` 默认 600000（10 分钟）。

单个任务失败不影响同批的其他任务。

## 从结果生成报告

跑完后可以在 `bench/` 里执行：

```powershell
npm run report
```

它会扫描仓库里的 `results/`，把汇总写到 `docs/model-output-performance-report.md`。
