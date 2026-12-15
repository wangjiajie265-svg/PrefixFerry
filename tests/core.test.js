const test = require("node:test"),
  assert = require("node:assert/strict");
const F = require("../web/core");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  cp = require("node:child_process");
function brute(rows, { block, capacity, d, objective }) {
  let best = null;
  function visit(prefix, remaining, hits, pairs, cost) {
    if (!remaining.length) {
      const x = objective === "tokens" ? [hits, pairs, cost] : [pairs, hits, cost];
      if (
        best === null ||
        x[0] > best[0] ||
        (x[0] === best[0] && (x[1] > best[1] || (x[1] === best[1] && x[2] < best[2])))
      )
        best = x;
      return;
    }
    for (const i of remaining) {
      const t = prefix.length,
        b = rows[i];
      if (
        Math.abs(i - t) > d ||
        (b.fixed && i !== t) ||
        remaining.some((k) => k < i && b.stream && b.stream === rows[k].stream)
      )
        continue;
      let a = rows[prefix.at(-1)],
        n = 0;
      if (a && a.scope === b.scope)
        while (n < capacity && n + 1 < b.input_ids.length && a.input_ids[n] === b.input_ids[n]) n++;
      n -= n % block;
      visit(
        [...prefix, i],
        remaining.filter((j) => j !== i),
        hits + n,
        pairs + (n * (n + 1)) / 2,
        cost + Math.abs(i - t),
      );
    }
  }
  visit(
    [],
    rows.map((_, i) => i),
    0,
    0,
    0,
  );
  return best;
}
let seed = 441;
const r = (n) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 9) % n;
test("compare both objectives and movement to exhaustive permutations", () => {
  for (let k = 0; k < 84; k++) {
    const rows = Array.from({ length: 5 + r(4) }, (_, i) => ({
      id: String(i),
      input_ids: [1, r(3), 0, r(2), 2, r(4), 1],
      fixed: r(8) === 0,
      stream: ["A", "B", "", ""][r(4)],
      scope: r(5) ? "a" : "b",
    }));
    const opts = { d: r(6), block: 1 + r(3), capacity: 2 + r(8), objective: k % 2 ? "tokens" : "pairs" };
    const p = F.analyze(rows, opts).plan(opts.d);
    assert.deepEqual(
      opts.objective === "tokens" ? [p.saved, p.skipped, p.movement] : [p.skipped, p.saved, p.movement],
      brute(rows, opts),
    );
  }
});
test("default demo and long-window bounds", () => {
  const model = F.analyze(F.example());
  assert.equal(model.original.fresh, 25232);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => model.plan(i).fresh),
    [25232, 25232, 14736, 13584, 13584, 10704],
  );
  const rows = Array.from({ length: 256 }, (_, i) => ({
    id: "id" + i,
    input_ids: [i % 2, i % 9, i],
    stream: String(i % 7),
  }));
  const a = F.analyze(rows, { block: 1 }).plan(5);
  assert.equal(new Set(a.order).size, 256);
  for (const e of a.entries) {
    assert.ok(Math.abs(e.move) <= 5);
    if (e.i >= 7) assert.ok(a.order.indexOf(e.i - 7) < e.t);
  }
});
test("no reuse across scopes and the final position is replayed", () => {
  const a = { id: "x", input_ids: [1, 2, 3, 4] };
  assert.equal(F.common(a, a), 3);
  assert.equal(F.common(a, { ...a, scope: "new" }), 0);
  assert.throws(() => F.validate([a, a]));
  assert.throws(() => F.parse("{}"));
  assert.throws(() => F.parse("invalid"));
  assert.throws(() => F.analyze([a], { capacity: -1 }));
});
test("CLI round trip leaves extra fields and original ordering recoverable", () => {
  const text = F.example()
    .map((x) => JSON.stringify({ ...x, note: "x" }))
    .join("\n")
    .replace("note", "extra");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ferry-"));
  const file = path.join(folder, "test.jsonl"),
    dir = path.join(folder, "out");
  fs.writeFileSync(file, text);
  const run = () => cp.spawnSync(process.execPath, ["tools/reorder.cjs", file, dir], { encoding: "utf8" });
  assert.equal(run().status, 0);
  const result = fs.readFileSync(path.join(dir, "ordered.jsonl"), "utf8").trim().split("\n");
  const { restore } = JSON.parse(fs.readFileSync(path.join(dir, "plan.json")));
  assert.equal(restore.map((i) => result[i]).join("\n"), text);
  assert.notEqual(run().status, 0);
  for (const name of ["ordered.jsonl", "plan.json"]) fs.unlinkSync(path.join(dir, name));
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
  fs.rmdirSync(folder);
});
