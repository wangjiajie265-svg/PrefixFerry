"use strict";
const Ferry = (() => {
  const series = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const triangle = (k) => (k * (k + 1)) / 2;
  function example() {
    return series(16, (i) => {
      const family = i % 4,
        pass = i >> 2;
      const shared = series(128, (k) => k + 1);
      const doc = series([1536, 1152, 1792, 1344][family], (k) => 300 + family * 2048 + k);
      const query = series(80 + ((i * 31) % 76), (k) => 9200 + i * 170 + k);
      return {
        id: "ABCD"[family] + (pass + 1),
        stream: "ABCD"[family],
        input_ids: [...shared, ...doc, ...query],
      };
    });
  }
  function validate(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 256) throw Error("需要 1 到 256 条请求");
    let size = 0;
    const seen = new Set();
    for (const r of rows) {
      if (!r || typeof r.id !== "string" || !r.id.length || r.id.length > 80 || seen.has(r.id))
        throw Error("每行都需要唯一的字符串 id");
      seen.add(r.id);
      if (
        !Array.isArray(r.input_ids) ||
        !r.input_ids.length ||
        r.input_ids.length > 65536 ||
        r.input_ids.some((i) => !Number.isSafeInteger(i) || i < 0 || i > 2147483647)
      )
        throw Error("input_ids 需要 1 至 65,536 个非负整数");
      size += r.input_ids.length;
      if (r.stream !== undefined && (typeof r.stream !== "string" || r.stream.length > 100))
        throw Error("stream 必须是字符串");
      if (r.fixed !== undefined && typeof r.fixed !== "boolean") throw Error("fixed 必须为布尔值");
      if (r.scope !== undefined && (typeof r.scope !== "string" || r.scope.length > 100))
        throw Error("scope 必须为字符串");
    }
    if (size > 1e6) throw Error("每批最多 100 万个 token");
    return rows;
  }
  function parse(text) {
    const lines = text
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim());
    const rows = lines.map((l, i) => {
      try {
        return JSON.parse(l);
      } catch {
        throw Error(`第 ${i + 1} 行不是完整 JSON`);
      }
    });
    validate(rows);
    return { lines, rows };
  }
  function common(a, b) {
    if (!a || a.scope !== b.scope) return 0;
    const x = a.input_ids,
      y = b.input_ids,
      n = Math.min(x.length, y.length - 1);
    let k = 0;
    while (k < n && x[k] === y[k]) k++;
    return k;
  }
  function analyze(rows, config = {}) {
    validate(rows);
    const n = rows.length;
    const { block = 32, capacity = 2048, objective = "tokens" } = config;
    if (
      !Number.isInteger(block) ||
      block < 1 ||
      !Number.isInteger(capacity) ||
      capacity < 0 ||
      !["tokens", "pairs"].includes(objective)
    )
      throw Error("缓存配置不正确");
    const previous = new Map(),
      depends = [];
    for (const [i, row] of rows.entries()) {
      depends.push(row.stream ? (previous.get(row.stream) ?? -1) : -1);
      if (row.stream) previous.set(row.stream, i);
    }
    const lengths = rows.map((r) => r.input_ids.length);
    const total = lengths.reduce((a, b) => a + b, 0),
      pairs = lengths.reduce((a, b) => a + triangle(b), 0);
    const pref = series(n, () => new Int32Array(n));
    for (let i = 0; i < n; i++)
      for (let j = Math.max(0, i - 11); j <= Math.min(n - 1, i + 11); j++)
        if (j !== i) {
          pref[i][j] = Math.floor(Math.min(capacity, common(rows[i], rows[j])) / block) * block;
        }
    function metrics(order) {
      const entries = order.map((i, t) => {
        const prev = t ? order[t - 1] : -1;
        const hit = prev < 0 ? 0 : pref[prev][i];
        return { i, prev, t, move: t - i, hit, fresh: lengths[i] - hit };
      });
      const saved = entries.reduce((s, x) => s + x.hit, 0),
        skipped = entries.reduce((s, x) => s + triangle(x.hit), 0);
      return {
        order,
        entries,
        total,
        pairs,
        saved,
        skipped,
        fresh: total - saved,
        work: pairs - skipped,
        movement: entries.reduce((s, x) => s + Math.abs(x.move), 0),
      };
    }
    // The window starts at t-d. Past the left edge everything is already processed.
    // Equal states have the same admissible suffixes and immediate cache costs.
    function plan(d) {
      if (!Number.isInteger(d) || d < 0 || d > 5) throw Error("最大位移为 0 至 5");
      const start = { last: -1, mask: (1 << d) - 1, x: 0, y: 0, m: 0, prev: null };
      let layer = new Map([[0, start]]),
        visits = 0;
      for (let t = 0; t < n; t++) {
        const next = new Map(),
          left = t - d;
        for (const s of layer.values()) {
          for (let j = Math.max(0, left); j <= Math.min(n - 1, t + d); j++) {
            const bit = 1 << (j - left);
            if (s.mask & bit || !(1 & (s.mask | bit))) continue;
            if (j !== t && (rows[j].fixed || rows[t].fixed)) continue;
            if (depends[j] >= Math.max(0, left) && !(s.mask & (1 << (depends[j] - left)))) continue;
            visits++;
            const mask = (s.mask | bit) >> 1,
              key = mask * 256 + j;
            const hit = s.last < 0 ? 0 : pref[s.last][j];
            const x = s.x + (objective === "tokens" ? hit : triangle(hit));
            const y = s.y + (objective === "tokens" ? triangle(hit) : hit);
            const m = s.m + Math.abs(j - t);
            const v = next.get(key);
            if (!v || x > v.x || (x === v.x && (y > v.y || (y === v.y && m < v.m))))
              next.set(key, { mask, last: j, x, y, m, prev: s });
          }
        }
        layer = next;
      }
      let best = null;
      for (const v of layer.values())
        if (!best || v.x > best.x || (v.x === best.x && (v.y > best.y || (v.y === best.y && v.m < best.m))))
          best = v;
      const order = [];
      for (let s = best; s.prev; s = s.prev) order.push(s.last);
      return { ...metrics(order.reverse()), visits, d };
    }
    return { plan, original: metrics(series(n, (i) => i)), lengths };
  }
  function schedule(text, opts) {
    const { lines, rows } = parse(text);
    const model = analyze(rows, opts),
      plan = model.plan(opts.d);
    return {
      plan,
      original: model.original,
      lines: plan.order.map((i) => lines[i]).join("\n") + "\n",
      restore: rows.map((_, i) => plan.order.indexOf(i)),
    };
  }
  return { example, parse, validate, analyze, schedule, common, triangle };
})();
if (typeof module !== "undefined") module.exports = Ferry;
