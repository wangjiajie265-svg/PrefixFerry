#!/usr/bin/env node
// Usage: node tools/reorder.cjs input.jsonl fresh-output-folder 5 32 2048 tokens
const fs = require("node:fs");
const path = require("node:path");
const F = require("../web/core");
const [file, dir, d = "5", block = "32", capacity = "2048", objective = "tokens"] = process.argv.slice(2);
if (!file || !dir)
  throw Error("Expected input.jsonl output-directory [shift] [block] [capacity] [tokens|pairs]");
if (fs.statSync(file).size > 24000000) throw Error("Input exceeds 24 MB");
const opts = { d: Number(d), block: Number(block), capacity: Number(capacity), objective };
const { lines, plan, original, restore } = F.schedule(fs.readFileSync(file, "utf8"), opts);
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, "ordered.jsonl"), lines, { flag: "wx" });
fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ opts, restore, plan, original }, null, 2), {
  flag: "wx",
});
console.log(
  `${original.fresh} -> ${plan.fresh} uncached tokens. See plan.json for the zero-based inverse permutation.`,
);
