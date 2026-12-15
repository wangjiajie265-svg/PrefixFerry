"""GPU prefill replay using a small deterministic decoder with real per-layer K/V reuse."""
import argparse
import json
from pathlib import Path
from statistics import median
import subprocess
import time

import torch
import torch.nn.functional as F
from torch.nn.attention.bias import causal_lower_right

parser = argparse.ArgumentParser()
parser.add_argument("--rounds", type=int, default=6)
parser.add_argument("--context-multiplier", type=int, default=1, choices=range(1, 5))
parser.add_argument("--shift", type=int, default=5, choices=range(6))
args = parser.parse_args()
assert 2 <= args.rounds <= 40
assert torch.cuda.is_available(), "CUDA-enabled PyTorch required"
root = Path(__file__).resolve().parents[1]
code = f"""
const F=require('./web/core')
const rows=F.example()
for(const row of rows){{
 const query=row.input_ids.filter(i=>i>=9200)
 const body=row.input_ids.filter(i=>i>128&&i<9200)
 row.input_ids=[...row.input_ids.slice(0,128),...Array({args.context_multiplier}).fill(body).flat(),...query]
}}
const m=F.analyze(rows,{{capacity:2048*{args.context_multiplier}}})
console.log(JSON.stringify([rows,m.original,m.plan({args.shift})]))
"""
rows, fifo, plan = json.loads(subprocess.check_output(["node", "-e", code], cwd=root))

torch.manual_seed(142)
device = "cuda"
dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
heads, size, layers = 8, 64, 4
d = heads*size
length = max(len(r["input_ids"]) for r in rows)


def weights(a, b):
    return (torch.randn((a, b), device=device, dtype=torch.float32)*a**-.5).to(dtype)


stack = [(weights(d, d*3), weights(d, d), weights(d, d*3), weights(d*3, d)) for _ in range(layers)]
embedding = weights(13000, d) * 16
positions = weights(length, d)
readout = weights(d, 128)
inputs = [torch.tensor(r["input_ids"], device=device) for r in rows]
kv = torch.empty((layers, 2, 1, heads, length, size), device=device, dtype=dtype)
# Construct attention masks and Python slices outside timed runs.
def request(i, n):
    count = len(rows[i]["input_ids"])
    mask = causal_lower_right(count-n, count) if n else None
    return i, n, count, mask


def validate(schedule):
    previous = []
    ops = []
    for entry in schedule["entries"]:
        ids = rows[entry["i"]]["input_ids"]
        k = entry["hit"]
        assert k < len(ids) and k <= 2048*args.context_multiplier and k % 32 == 0
        assert previous[:k] == ids[:k]
        ops.append(request(entry["i"], k))
        previous = ids
    return ops


@torch.inference_mode()
def run(ops):
    answer = [None] * len(rows)
    for i, start, end, mask in ops:
        x = embedding[inputs[i][start:]] + positions[start:end]
        for j, (qkv, out, up, down) in enumerate(stack):
            v = (F.layer_norm(x, (d,)) @ qkv).view(-1, 3, heads, size).permute(1, 2, 0, 3)
            q = v[0:1]
            kv[j, :, 0, :, start:end] = v[1:]
            attention = F.scaled_dot_product_attention(
                q, kv[j, 0, :, :, :end], kv[j, 1, :, :, :end],
                attn_mask=mask, is_causal=mask is None)
            x = x + attention.transpose(1, 2).reshape(-1, d) @ out
            x = x + F.gelu(F.layer_norm(x, (d,)) @ up) @ down
        answer[i] = F.layer_norm(x[-1:], (d,)) @ readout
    return torch.cat(answer).float()


jobs = [validate(fifo), validate(plan)]
print(torch.__version__, torch.cuda.get_device_name(), dtype, flush=True)
reference = run([request(i, 0) for i in range(len(rows))])
for name, ops in zip(("FIFO", "Ferry"), jobs):
    output = run(ops)
    similarity = F.cosine_similarity(reference, output, dim=1).min().item()
    print(name, "min cosine similarity to cold prefill", round(similarity, 7), flush=True)
    assert similarity > .995
times = [[], []]
for trial in range(args.rounds):
    for choice in ((0, 1) if trial % 2 == 0 else (1, 0)):
        torch.cuda.synchronize()
        start = time.perf_counter()
        run(jobs[choice])
        torch.cuda.synchronize()
        times[choice].append(round(1000*(time.perf_counter()-start), 3))
for name, stats, time_ms in zip(("FIFO", "Ferry"), (fifo, plan), times):
    print(name, stats["fresh"], "new tokens,", stats["work"], "attention pairs,", time_ms,
          "ms median", round(median(time_ms), 3))
print("Median time ratio FIFO / Ferry", round(median(times[0])/median(times[1]), 3))
