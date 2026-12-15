# PrefixFerry · 提示词缓存排程

[Download the offline planner](https://github.com/wangjiajie265-svg/PrefixFerry/releases/download/v0.1.0/PrefixFerry.html) · [Phone layout](docs/mobile.png)

A local LLM queue has four interleaved document reviews. Each document has multiple follow-up requests. How much input work can a single cache slot avoid when **no request moves more than five places**?

![Request ordering and reusable token counts](docs/preview.png)

## Try it

Open the HTML in a browser. Select ±2 to reduce the example's uncached input from 25,232 to 14,736 tokens. ±5 reaches 10,704. Select a ribbon to inspect the previous request, reused prefix and fresh suffix. The synthetic example is built from token IDs. No model or network connection is needed.

下载单文件即可使用。点右侧不同位移上限，观察请求顺序、缓存命中和新增计算量。原始输入的排程不一定最差，完全没有公共前缀时，工具会优先少移动。导入自己的 JSONL 后，先检查任务是否可以独立重排。数据留在当前浏览器中。

## Input and CLI

Generate token IDs with the same tokenizer, chat template and special tokens that your inference engine uses. Each UTF-8 line is one complete request. The planner preserves the original text of each nonblank row, including additional fields, and normalizes line endings to LF.

```jsonl
{"id":"review-1","stream":"review","input_ids":[1,2,3,5]}
{"id":"fixed","fixed":true,"input_ids":[1,4,6]}
{"id":"review-2","stream":"review","input_ids":[1,2,3,7]}
```

* `id` must be a unique string. Use a nonempty `stream` to keep related jobs in order. `fixed` pins a job to its exact position. Other jobs may move across a pinned job.
* `scope` is an optional cache compatibility label. Reuse only counts between consecutive jobs with identical scope. Use separate scopes for different adapters, model revisions or unrelated contexts. The default treats all missing scopes as equal. Actual KV isolation and compatibility must be enforced by your inference engine.
* Up to 256 requests, 65,536 IDs per request, one million IDs total, 24 MB. IDs are nonnegative integers no larger than 2³¹−1. An exported queue contains the original data. Keep it local if the prompts are sensitive.

```sh
node tools/reorder.cjs input.jsonl new-folder 5 32 2048 tokens
```

Node 22. The four optional arguments are maximum displacement (0–5), cache block length, prefix capacity in tokens and objective (`tokens` or `pairs`). Use a new folder. `ordered.jsonl` holds the requests. In `plan.json`, `restore[i]` gives the zero-based position to use in the new result array for original request i. The plan contains indices and counts, without prompt text or IDs.

## Exact scope of the result

Prefix-aware scheduling is established work, including [SGLang and RadixAttention](https://arxiv.org/abs/2312.07104). PrefixFerry models an offline serial queue with only the immediately preceding input's leading KV blocks retained. It adds strict per-request displacement, fixed positions and dependent streams.

Let k be the longest common prefix, capped by capacity and by the new input length minus one, then rounded down to a block boundary. The last input position is always evaluated. A hit saves k token evaluations and k(k+1)/2 causal attention pairs. The two objectives use each other as secondary criteria and minimize total absolute movement last.

At output position t, earlier indices than t−d must already be scheduled and later indices than t+d are unavailable. The dynamic program keeps the used subset in that window and the previous job. A transition must serve the outgoing leftmost position, obey pins and respect the immediate stream predecessor. Two histories at the same state have identical future choices and reuse costs, so retaining the better one is sufficient. The identity order is always feasible.

The bound controls queue positions. Wall time can vary. The model excludes decoding, hidden template changes, eviction policies other than the one specified, dynamic arrivals and parallel batches. A multi-prefix server may behave quite differently. The planner never executes imported prompts.

## Verification and GPU measurements

```sh
python build.py
node --test tests/core.test.js
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

The suite includes 84 small problems checked by exhaustive permutation search, a full 256-job queue, scope and pin checks, CLI round trips and offline browser tests at five widths.

Optional GPU replay with a CUDA-enabled PyTorch installation follows. The script builds a seeded four-layer decoder with 8 heads of size 64, no downloaded weights, per-layer KV storage and [lower-right causal attention](https://docs.pytorch.org/docs/stable/generated/torch.nn.attention.bias.causal_lower_right.html) for reused prefixes.

```sh
python tools/benchmark.py
python tools/benchmark.py --context-multiplier 3
```

Observed on an RTX 5090 Laptop GPU with PyTorch 2.7.1+cu128 and BF16. Each row uses six alternating rounds after warm-up, synchronized wall-clock timing and a cold reference for each request. The second case repeats the document body three times and increases the prefix capacity from 2,048 to 6,144.

| Synthetic case | FIFO fresh | Reordered fresh | FIFO median | Reordered median | Time ratio |
|---|---:|---:|---:|---:|---:|
| Default | 25,232 | 10,704 | 27.225 ms | 21.105 ms | 1.29× |
| Long body | 71,824 | 28,240 | 104.008 ms | 54.315 ms | 1.91× |

Minimum cosine similarity of final-position readouts to independent cold prefill exceeded 0.99999. Timings cover prefill, KV writes and readout. They exclude planning and tokenization. These experiments test a small synthetic decoder. Measure your own workloads before adopting a scheduling policy.

MIT license.
