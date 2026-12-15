"use strict";
const $ = (id) => document.getElementById(id),
  F = Ferry;
const fmt = (n) => n.toLocaleString("en-US"),
  pct = (a, b) => ((100 * a) / b).toFixed(1) + "%";
const colors = ["#4269e4", "#d44e75", "#07856d", "#c4780e", "#7345d8", "#0e718d"];
let input,
  model,
  plans,
  obj = "tokens",
  plan,
  picked = 0,
  title = "",
  noticeTimer;
const sample =
  F.example()
    .map((r) => JSON.stringify(r))
    .join("\n") + "\n";
const opts = () => ({
  block: +$("size").value,
  d: +$("d").value,
  capacity: +$("cap").value,
  objective: obj,
});
const xml = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function message(t) {
  clearTimeout(noticeTimer);
  $("notice").textContent = t;
  noticeTimer = setTimeout(() => ($("notice").textContent = ""), 4500);
}
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([text], { type: name.endsWith("jsonl") ? "application/x-ndjson" : "application/json" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function loadQueue(text, isDemo = false) {
  const data = F.parse(text);
  input = data;
  title = (isDemo ? "内置示例" : "本地批次") + "　/　" + input.rows.length + " 条";
  picked = 0;
  $("scroll").scrollTop = 0;
  compute();
}
function compute() {
  model = F.analyze(input.rows, opts());
  plans = Array.from({ length: 6 }, (_, i) => model.plan(i));
  draw();
}
function present(i) {
  const row = input.rows[i],
    e = plan.entries[plan.order.indexOf(i)];
  const box = $("detail");
  box.textContent = "";
  const id = document.createElement("b");
  id.textContent = row.id;
  box.append(id);
  const before = e.prev < 0 ? "首条请求" : "上一条 " + input.rows[e.prev].id;
  box.append(
    `　${i + 1} → ${e.t + 1}　·　${before}　·　命中 ${fmt(e.hit)}　·　新算 ${fmt(e.fresh)}${row.fixed ? "　已锁定" : ""}`,
  );
  for (const el of $("flow").children) el.classList.toggle("selected", +el.dataset.row === i);
}
function diagram() {
  const compact = $("scroll").clientWidth < 550,
    n = input.rows.length;
  const w = compact ? 360 : 800,
    lh = compact ? 32 : 30,
    h = lh * n + 4;
  const box = compact ? 48 : 97,
    graph = compact ? 172 : 366,
    first = compact ? 22 : 30,
    end = graph - box - 6;
  const limit = Math.max(...model.lengths),
    width = compact ? 116 : 344;
  const groups = new Map();
  const color = input.rows.map((row, i) => {
    const value = row.stream || row.scope || i;
    if (!groups.has(value)) groups.set(value, groups.size);
    return colors[groups.get(value) % colors.length];
  });
  const lines = plan.entries.map(({ t, i, hit, fresh }) => {
    const x0 = first + box,
      x1 = end,
      y0 = (i + 0.5) * lh + 2,
      y1 = (t + 0.5) * lh + 2;
    const label = input.rows[i].id;
    const text = xml(label.slice(0, /[^ -~]/.test(label) ? (compact ? 3 : 6) : compact ? 5 : 10));
    const c = color[i];
    const bar = graph + 8;
    return `<g data-row="${i}" role="button" tabindex="0" aria-label="第 ${i + 1} 条到第 ${t + 1} 位">
 <path d="M${x0} ${y0} C${x0 + (x1 - x0) * 0.53} ${y0}, ${x1 - (x1 - x0) * 0.53} ${y1}, ${x1} ${y1}" fill="none" stroke="${c}" stroke-width="${compact ? 4 : 6}" opacity=".5"/>
 <g transform="translate(0 ${y0})"><text x="${first - 5}" text-anchor="end" class="num">${i + 1}</text><rect x="${first}" y="-11" width="${box}" height="22" rx="4" fill="${c}" opacity=".12"/><text x="${first + box / 2}" text-anchor="middle" fill="${c}">${text}</text></g>
 <g transform="translate(0 ${y1})"><rect x="${end}" y="-11" width="${box}" height="22" rx="4" fill="${c}"/><text x="${end + box / 2}" text-anchor="middle" fill="white">${text}</text>
 <rect x="${bar}" y="-7" width="${(width * (hit + fresh)) / limit}" height="14" fill="#d7ead9"/>
 <rect x="${bar + (width * hit) / limit}" y="-7" width="${(width * fresh) / limit}" height="14" fill="#1e2731"/>
 <text class="count" x="${w - 6}" text-anchor="end">${fmt(fresh)}</text>
 </g></g>`;
  });
  const svg = $("flow");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = lines.join("");
  for (const g of svg.children) {
    const i = +g.dataset.row;
    g.onmouseenter = g.onfocus = () => present(i);
    g.onclick = () => {
      picked = i;
      present(i);
    };
    g.onkeydown = (e) => {
      if (e.key === "Enter") {
        picked = i;
        present(i);
      }
    };
  }
  svg.onmouseleave = () => present(picked);
  present(picked);
}
function draw() {
  const d = +$("d").value;
  plan = plans[d];
  $("batch").textContent = title;
  $("tokens").setAttribute("aria-pressed", String(obj === "tokens"));
  $("work").setAttribute("aria-pressed", String(obj === "pairs"));
  $("was").textContent = fmt(model.original.fresh);
  $("fresh").textContent = fmt(plan.fresh);
  $("gain").textContent = pct(model.original.fresh - plan.fresh, model.original.fresh);
  $("rate").textContent = pct(plan.saved, plan.total);
  $("pairs").textContent = fmt(plan.work);
  $("val").textContent = `± ${d} 位`;
  $("frontier").innerHTML = plans
    .map(
      (p, i) =>
        `<button data-shift="${i}" aria-pressed="${i === d}"><span>${i ? "± " + i : "原序"}</span><div><i style="width:${pct(p.fresh, Math.max(...plans.map((q) => q.fresh)))}"></i></div><b>${fmt(p.fresh)}</b></button>`,
    )
    .join("");
  const min = plans.findIndex((p) => p.fresh === plan.fresh && p.work === plan.work);
  $("explain").textContent =
    min < d
      ? `位移上限降到 ${min} 位，两个计算指标仍相同。`
      : `${fmt(plan.visits)} 次候选转移，所有请求累计移动 ${plan.movement} 位。`;
  diagram();
}
$("frontier").onclick = (e) => {
  const b = e.target.closest("[data-shift]");
  if (b) {
    $("d").value = b.dataset.shift;
    draw();
  }
};
$("d").oninput = draw;
$("size").onchange = $("cap").onchange = compute;
$("tokens").onclick = () => {
  obj = "tokens";
  compute();
};
$("work").onclick = () => {
  obj = "pairs";
  compute();
};
$("intro").onclick = () => $("help").showModal();
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    if (f.size > 24e6) throw Error("文件超过 24 MB");
    loadQueue(await f.text());
  } catch (err) {
    message(err.message);
  }
};
$("save").onclick = () =>
  download("ordered.jsonl", plan.order.map((i) => input.lines[i]).join("\n") + "\n");
$("plan").onclick = () =>
  download(
    "plan.json",
    JSON.stringify(
      {
        opts: opts(),
        restore: input.rows.map((_, i) => plan.order.indexOf(i)),
        plan,
        original: model.original,
      },
      null,
      2,
    ),
  );
$("example").onclick = () => download("demo.jsonl", sample);
$("demo").onclick = () => {
  obj = "tokens";
  $("d").value = 5;
  $("cap").value = "2048";
  $("size").value = "32";
  loadQueue(sample, true);
};
window.addEventListener("resize", diagram);
$("demo").click();
