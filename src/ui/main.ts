import "./style.css";
import { Network, rng } from "../core/network";
import { Replica } from "../core/replica";
import type { Id } from "../core/types";

const NAMES = ["North", "East", "West"] as const;
const COLORS = { version: "#9aa0ad", ops: "#d6336c" };
const COLUMNS = ["task", "owner", "done"] as const;

const ROWS = [
  { key: "t1", task: "Check the pump", owner: "OWNER_NAME_A", done: false }, //demo value
  { key: "t2", task: "Order spare parts", owner: "OWNER_NAME_B", done: true }, //demo value
];
const NOTE = "Shift notes\nReport problems to xxx@fakeemail.com"; //demo value

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...kids: Node[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
}
const $ = <T extends Element>(q: string) => document.querySelector<T>(q)!;

const peers = new Map<string, Replica>(NAMES.map((n) => [n, new Replica(n)]));
const net = new Network(peers, { minDelay: 300, maxDelay: 900, loss: 0, duplicate: 0.05, corrupt: 0 }, rng(Date.now() | 0), 900);

const first = peers.get("North")!;
first.insertText(0, NOTE);
for (const { key, ...cells } of ROWS) for (const c of COLUMNS) first.setCell(key, c, cells[c]);
for (const p of peers.values()) p.receive(first.since({}));

/** Turns a textarea change into one deletion and one insertion, by code point. */
function applyEdit(p: Replica, next: string) {
  const a = [...p.text.toString()], b = [...next];
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (a.length - end > start) p.deleteText(start, a.length - end - start);
  if (b.length - end > start) p.insertText(start, b.slice(start, b.length - end).join(""));
}

const points = (s: string, units: number) => [...s.slice(0, units)].length;
const units = (s: string, pts: number) => [...s].slice(0, pts).join("").length;

const views = NAMES.map((name) => {
  const peer = peers.get(name)!;
  const area = el("textarea", { spellcheck: false, ariaLabel: `Shared note on ${name}` });
  const body = el("tbody"), info = el("p", { className: "info" });
  const add = el("button", { type: "button", textContent: "Add row" });
  add.onclick = () => { peer.setCell(crypto.randomUUID(), "task", ""); render(); };
  area.oninput = () => { applyEdit(peer, area.value); render(); };
  $("#replicas").append(el("section", {}, el("h2", { textContent: name }), area,
    el("table", {}, el("thead", {}, el("tr", {}, ...["Task", "Owner", "Done", ""].map((t) => el("th", { textContent: t })))), body), add, info));

  let shown = "";
  // Ids behind the text currently shown in the textarea.
  let anchors: Id[] = [];
  return () => {
    const text = peer.text.toString();
    if (area.value !== text) {
      // Anchor the caret to characters, so remote edits never push it around.
      const old = area.value, before = (u: number): Id | null => anchors[points(old, u) - 1] ?? null;
      const [s, e] = [before(area.selectionStart), before(area.selectionEnd)];
      area.value = text;
      if (document.activeElement === area) area.setSelectionRange(units(text, peer.text.indexAfter(s)), units(text, peer.text.indexAfter(e)));
    }
    anchors = peer.text.ids(0, Infinity);
    const table = JSON.stringify(peer.table);
    if (table !== shown && !body.contains(document.activeElement)) {
      shown = table;
      body.replaceChildren(...Object.entries(peer.table.toJSON()).map(([key, row]) => {
        const field = (col: "task" | "owner") => {
          const input = el("input", { value: String(row[col] ?? ""), ariaLabel: col });
          input.onchange = () => { peer.setCell(key, col, input.value); render(); };
          return el("td", {}, input);
        };
        const done = el("input", { type: "checkbox", checked: row["done"] === true, ariaLabel: "done" });
        done.onchange = () => { peer.setCell(key, "done", done.checked); done.blur(); render(); };
        const remove = el("button", { type: "button", textContent: "Remove", className: "quiet" });
        remove.onclick = () => { remove.blur(); peer.removeRow(key); render(); };
        return el("tr", {}, field("task"), field("owner"), el("td", {}, done), el("td", {}, remove));
      }));
    }
    info.textContent = `${peer.size} operations, ${peer.text.tombstones} deleted characters kept, ${peer.pending} waiting`;
  };
});

const links = [["North", "East"], ["East", "West"], ["North", "West"]] as const;
for (const [a, b] of links) {
  const box = el("input", { type: "checkbox", checked: true });
  box.onchange = () => net.setConnected(a, b, box.checked);
  $("#links").append(el("label", {}, box, document.createTextNode(` ${a} to ${b}`)));
}
const slider = (id: string, apply: (n: number) => string) => {
  const input = $<HTMLInputElement>(`#${id}`);
  const update = () => { $(`#${id}-out`).textContent = apply(Number(input.value)); };
  input.oninput = update;
  update();
};
slider("delay", (n) => { net.faults.minDelay = n * 0.5; net.faults.maxDelay = n * 1.5; return `${n} ms`; });
slider("loss", (n) => { net.faults.loss = n / 100; return `${n}%`; });
slider("corrupt", (n) => { net.faults.corrupt = n / 100; return `${n}%`; });

const map = $<HTMLCanvasElement>("#map");
function drawMap() {
  const { width, height } = map.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  if (map.width !== Math.round(width * dpr)) { map.width = Math.round(width * dpr); map.height = Math.round(height * dpr); }
  const c = map.getContext("2d")!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, width, height);
  const at: Record<string, [number, number]> = { North: [width / 2, 24], East: [width - 44, height - 30], West: [44, height - 30] };
  for (const [a, b] of links) {
    c.strokeStyle = net.isConnected(a, b) ? "#3b4252" : "#c9cdd6";
    c.setLineDash(net.isConnected(a, b) ? [] : [3, 6]);
    c.beginPath(); c.moveTo(...at[a]!); c.lineTo(...at[b]!); c.stroke();
  }
  c.setLineDash([]);
  for (const p of net.inFlight) {
    const f = Math.min(1, (net.now - p.sent) / (p.due - p.sent)), [x0, y0] = at[p.from]!, [x1, y1] = at[p.to]!;
    c.fillStyle = COLORS[p.type];
    c.beginPath(); c.arc(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, p.type === "ops" ? 6 : 3, 0, 7); c.fill();
  }
  c.font = "600 13px system-ui"; c.textAlign = "center"; c.textBaseline = "middle";
  for (const n of NAMES) {
    const [x, y] = at[n]!;
    c.fillStyle = "#1d2230"; c.beginPath(); c.roundRect(x - 34, y - 14, 68, 28, 4); c.fill();
    c.fillStyle = "#fff"; c.fillText(n, x, y);
  }
}

function render() {
  views.forEach((v) => v());
  const ok = net.converged, s = net.stats;
  $("#state").textContent = ok ? "All replicas agree" : "Replicas differ";
  $("#state").classList.toggle("differs", !ok);
  $("#stats").textContent = `${s.sent} messages, ${s.dropped} lost, ${s.rejected} rejected as corrupt, ${(s.bytes / 1024).toFixed(1)} KB sent`;
}

let previous = performance.now(), painted = 0;
requestAnimationFrame(function tick(now) {
  net.advance(Math.min(now - previous, 250));
  previous = now;
  drawMap();
  if (now - painted > 120) { painted = now; render(); }
  requestAnimationFrame(tick);
});
