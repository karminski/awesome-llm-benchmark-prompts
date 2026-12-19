# 模型输出性能报告

生成时间：2026-10-13T11:35:27+08:00

数据来自 `results/**/*.log` 的 front matter。统计口径：

- 共扫描 277 个 log，其中公开版 Ling-3.1-Flash 的 37 个不计入。报告里的 Ling-3.1-Flash 一行改用 `results/20261008-070335` 的 Ling-3.1-flash-internal，并标注为内测版。
- 只把 `status: ok` 的 run 计入平均值。失败、超时和中断只出现在状态表里。
- Token 优先用厂商 `api_usage`：thinking 取 `completion_tokens_details.reasoning_tokens`，输出取 `completion_tokens - reasoning_tokens`，输入取 `prompt_tokens`。同一个 run 不混用两种来源。
- 厂商没有同时给出 `completion_tokens` 和 `reasoning_tokens` 时，整个 run 回退到本地 tokenizer 统计（`metrics.input_tokens` / `reasoning_tokens` / `content_tokens`）。内测版 Ling 的 `api_usage` 没有 `reasoning_tokens`，因此全部走本地统计；个别没有 `api_usage` 的 run 同样回退。
- TTFT、Prefill、Decode 只能来自本地计时（`metrics.ttft_s` / `prefill_tps` / `decode_tps`）。Prefill 是本地 input token 数除以 TTFT，和厂商 prompt token 不是同一把尺子。某一项为 null 的 run 不参与该项平均。
- 平均值是 run 之间的算术平均，不是按 token 加权。总 token = 输入 + thinking + 输出。
- `prompt-complex-frontend-*` 和 `season2-*` 合并为同一道题。除标注为内测版的 Ling 外，模型名后面的括号是 `reasoning_effort`。
- Step-3.7-Flash 的厂商 `reasoning_tokens` 在全部 ok run 里都是 0，thinking 因此记为 0，completion 全部算作输出 token。

## Run 状态

| 模型 | ok | timeout | interrupted | 其他报错 | 合计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| deepseek-v4.1-flash (high) | 24 | 0 | 0 | 1 | 25 |
| doubao-seed-2-1-lite-260915 (medium) | 24 | 0 | 0 | 1 | 25 |
| GLM-5.3-Flash (high) | 24 | 15 | 7 | 1 | 47 |
| Ling-3.1-Flash（内测版） | 24 | 0 | 0 | 0 | 24 |
| MiMo-V2.6-Flash (high) | 26 | 22 | 0 | 5 | 53 |
| Qwen3.8-Flash (high) | 22 | 14 | 4 | 1 | 41 |
| Step-3.7-Flash (high) | 24 | 0 | 0 | 1 | 25 |
| 合计 | 168 | 51 | 11 | 10 | 240 |

## 模型总览

跨全部类别的 ok run 平均。

| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| deepseek-v4.1-flash (high) | 24 | 3,273 | 46,257 | 9,600 | 59,129 | 0.59 | 6,813.3 | 259.1 | 24 api |
| doubao-seed-2-1-lite-260915 (medium) | 24 | 3,354 | 5,549 | 7,165 | 16,068 | 1.28 | 3,243.2 | 41.4 | 24 api |
| GLM-5.3-Flash (high) | 24 | 3,111 | 55,544 | 8,187 | 66,842 | 0.75 | 4,820.4 | 73.7 | 23 api / 1 local |
| Ling-3.1-Flash（内测版） | 24 | 3,766 | 41,430 | 11,724 | 56,919 | 8.05 | 2,577.5 | 222.3 | 24 local |
| MiMo-V2.6-Flash (high) | 26 | 3,467 | 75,973 | 4,943 | 84,383 | 2.69 | 2,156.2 | 71.4 | 25 api / 1 local |
| Qwen3.8-Flash (high) | 22 | 3,201 | 26,693 | 17,827 | 47,722 | 1.23 | 4,740.7 | 64.7 | 22 api |
| Step-3.7-Flash (high) | 24 | 3,255 | 0 | 37,427 | 40,682 | 0.65 | 5,720.7 | 175.6 | 24 api |

## 按类别

### elephant-v2

| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| deepseek-v4.1-flash (high) | 6 | 1,370 | 38,459 | 9,092 | 48,920 | 0.65 | 2,819.0 | 260.0 | 6 api |
| doubao-seed-2-1-lite-260915 (medium) | 6 | 1,463 | 4,661 | 4,538 | 10,662 | 1.15 | 1,784.0 | 35.7 | 6 api |
| GLM-5.3-Flash (high) | 8 | 1,411 | 43,017 | 11,255 | 55,683 | 0.71 | 2,999.9 | 85.9 | 8 api |
| Ling-3.1-Flash（内测版） | 6 | 1,782 | 22,370 | 7,657 | 31,808 | 11.54 | 469.7 | 232.4 | 6 local |
| MiMo-V2.6-Flash (high) | 6 | 1,511 | 77,680 | 2,955 | 82,145 | 2.14 | 1,072.6 | 76.5 | 6 api |
| Qwen3.8-Flash (high) | 7 | 1,406 | 28,090 | 18,145 | 47,641 | 2.03 | 1,516.6 | 69.1 | 7 api |
| Step-3.7-Flash (high) | 6 | 1,352 | 0 | 33,772 | 35,124 | 0.53 | 3,403.9 | 172.7 | 6 api |

### floppydisk

| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| deepseek-v4.1-flash (high) | 6 | 4,683 | 44,124 | 10,643 | 59,450 | 0.54 | 10,418.7 | 266.7 | 6 api |
| doubao-seed-2-1-lite-260915 (medium) | 6 | 4,821 | 6,216 | 7,565 | 18,602 | 1.56 | 4,290.1 | 41.2 | 6 api |
| GLM-5.3-Flash (high) | 3 | 4,738 | 59,414 | 3,103 | 67,255 | 0.69 | 7,513.5 | 53.2 | 3 api |
| Ling-3.1-Flash（内测版） | 6 | 5,197 | 44,531 | 8,416 | 58,144 | 12.85 | 3,005.8 | 217.9 | 6 local |
| MiMo-V2.6-Flash (high) | 7 | 5,008 | 73,633 | 3,137 | 81,779 | 3.37 | 2,469.2 | 63.3 | 6 api / 1 local |
| Qwen3.8-Flash (high) | 8 | 4,760 | 23,302 | 11,028 | 39,090 | 1.04 | 7,037.0 | 62.7 | 8 api |
| Step-3.7-Flash (high) | 6 | 4,665 | 0 | 31,118 | 35,783 | 0.72 | 7,544.8 | 177.6 | 6 api |

### ray-tracing

| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| deepseek-v4.1-flash (high) | 6 | 1,085 | 42,787 | 13,623 | 57,495 | 0.54 | 2,688.0 | 262.7 | 6 api |
| doubao-seed-2-1-lite-260915 (medium) | 6 | 1,129 | 4,347 | 8,349 | 13,826 | 1.04 | 1,382.4 | 49.2 | 6 api |
| GLM-5.3-Flash (high) | 6 | 1,099 | 58,512 | 5,630 | 65,241 | 0.58 | 2,222.9 | 84.2 | 5 api / 1 local |
| Ling-3.1-Flash（内测版） | 6 | 1,266 | 37,311 | 12,504 | 51,081 | 1.30 | 1,057.0 | 230.9 | 6 local |
| MiMo-V2.6-Flash (high) | 7 | 1,129 | 71,181 | 6,840 | 79,150 | 2.60 | 757.4 | 77.7 | 7 api |
| Qwen3.8-Flash (high) | 4 | 1,125 | 26,476 | 23,389 | 50,990 | 0.43 | 3,271.6 | 64.5 | 4 api |
| Step-3.7-Flash (high) | 6 | 1,067 | 0 | 44,795 | 45,862 | 0.60 | 2,136.7 | 178.8 | 6 api |

### volcano

| 模型 | n | 输入 token | thinking token | 输出 token | 总 token | TTFT (s) | Prefill (tok/s) | Decode (tok/s) | token 来源 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| deepseek-v4.1-flash (high) | 6 | 5,953 | 59,658 | 5,041 | 70,652 | 0.63 | 11,327.3 | 247.1 | 6 api |
| doubao-seed-2-1-lite-260915 (medium) | 6 | 6,001 | 6,974 | 8,210 | 21,185 | 1.36 | 5,516.5 | 39.2 | 6 api |
| GLM-5.3-Flash (high) | 7 | 6,080 | 65,657 | 9,054 | 80,790 | 0.98 | 7,973.3 | 59.5 | 7 api |
| Ling-3.1-Flash（内测版） | 6 | 6,819 | 61,506 | 18,319 | 86,644 | 6.51 | 5,777.6 | 207.9 | 6 local |
| MiMo-V2.6-Flash (high) | 6 | 6,352 | 82,586 | 6,826 | 95,764 | 2.54 | 4,506.6 | 68.3 | 6 api |
| Qwen3.8-Flash (high) | 3 | 6,002 | 32,768 | 27,802 | 66,572 | 0.94 | 8,098.7 | 59.7 | 3 api |
| Step-3.7-Flash (high) | 6 | 5,935 | 0 | 40,025 | 45,960 | 0.73 | 9,797.5 | 173.4 | 6 api |
