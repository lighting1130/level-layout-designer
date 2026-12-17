import { sweepGuardNumber } from "./atlas-sweep";
import { outline } from "../vectors";
import { atlasPoint } from "./atlas";
import type { Pt, Scene } from "./types";
import type { VisitRun } from "./visit-types";

type Pen = CanvasRenderingContext2D;
const ink = "#122f37",
  teal = "#00786e",
  blue = "#1c64a4",
  gold = "#a96900",
  paper = "#fffef7";
const tau = Math.PI * 2;

function line(ctx: Pen, pts: Pt[], color: string, width: number, dash: number[] = []) {
  if (pts.length < 2) return;
  ctx.beginPath();
  for (const { x, y } of pts) ctx.lineTo(x, y);
  ctx.setLineDash(dash);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.setLineDash([]);
}

function text(ctx: Pen, label: string, p: Pt, size: number, color = paper, max = 200) {
  ctx.fillStyle = color;
  ctx.font = "bold " + size + 'px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(label, p.x, p.y + 0.4, max);
}

function dot(ctx: Pen, center: Pt, r: number, color: string, edge = paper) {
  ctx.beginPath();
  ctx.arc(center.x, center.y, r, 0, tau);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1.7;
  ctx.stroke();
}

// Use the same vector outlines as the T2 movement and occlusion tests.
function floor(ctx: Pen, scene: Scene, en: boolean) {
  const m = 1 / scene.scale;
  ctx.fillStyle = "#f5f4eb";
  ctx.fillRect(0, 0, 40 * m, 32 * m);
  ctx.fillStyle = "#ebe4d3";
  ctx.fillRect(40 * m, 0, 5.6 * m, 38 * m);
  ctx.fillRect(0, 32 * m, 40 * m, 6 * m);
  ctx.fillStyle = "#9aaeb1";
  ctx.fillRect(45.6 * m, 0, 3.7 * m, 38 * m);
  line(
    ctx,
    [
      { x: 48.6 * m, y: 0 },
      { x: 48.6 * m, y: 38 * m },
    ],
    paper,
    4,
    [22, 20],
  );
  for (let x = 2; x < 40; x += 2)
    line(
      ctx,
      [
        { x: x * m, y: 0 },
        { x: x * m, y: 32 * m },
      ],
      "#d3ddd5",
      2,
    );
  for (let y = 2; y < 32; y += 2)
    line(
      ctx,
      [
        { x: 0, y: y * m },
        { x: 40 * m, y: y * m },
      ],
      "#d3ddd5",
      2,
    );

  for (const v of scene.vectors) {
    const { a, b, color } = v;
    const road = a.x > 45.6 * m;
    if ((color === "#2a3742" || color === "#414f55") && !road) continue;
    if (v.kind === "line") {
      line(ctx, [a, b], "#8aa4a5", v.width);
      continue;
    }
    ctx.beginPath();
    for (const p of outline(v).pts) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    const low = color === "#407578";
    ctx.fillStyle = low
      ? "#99afb0"
      : color === "#517857"
        ? "#a7bd89"
        : color === "#dfab49"
          ? "#f4c053"
          : color === "#414f55"
            ? paper
            : "#253f46";
    ctx.fill();
    if (low && b.x - a.x < 8 * m) {
      ctx.strokeStyle = "#6a898a";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (color === "#517857") {
      const vertical = b.y - a.y > b.x - a.x;
      for (let i = m * 0.65; i < Math.max(b.x - a.x, b.y - a.y) - m * 0.35; i += m) {
        ctx.beginPath();
        ctx.arc(vertical ? (a.x + b.x) / 2 : a.x + i, vertical ? a.y + i : (a.y + b.y) / 2, 11, 0, tau);
        ctx.fillStyle = "#8aab72";
        ctx.fill();
      }
    }
  }
  text(ctx, en ? "Carousel" : "行李转盘", { x: 20 * m, y: 13.4 * m }, 37, ink);
  text(ctx, en ? "Arrivals" : "到达屏", { x: 20 * m, y: 16 * m }, 29);
  text(ctx, "T2", { x: 46.94 * m, y: 24 * m }, 30, ink);
}

export function drawSweepMap(canvas: HTMLCanvasElement, scene: Scene, run: VisitRun, time: number, en: boolean): void {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx || !w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
  if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
  const m = Math.min(w / 51.4, h / 40.6),
    unit = scene.scale * m;
  const left = (w - 49.3 * m) / 2,
    top = (h - 38 * m) / 2;
  const pos = ({ x, y }: Pt) => ({ x: left + x * unit, y: top + y * unit });
  const frame = run.at(time),
    j = run.journey;
  const player = pos(frame.player);
  const r = Math.min(14, Math.max(8, m * 1.05));
  ctx.save();
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ctx.fillStyle = "#dfe7df";
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.save();
  ctx.translate(left, top);
  ctx.scale(unit, unit);
  floor(ctx, scene, en);
  ctx.restore();

  // Split at the travelled distance, not the nearest point on a retraced leg.
  const route = run.route.points;
  const width = Math.min(5, Math.max(2.5, m * 0.29));
  const walked: Pt[][] = [[], []];
  let distance = 0;
  for (let i = 1; i < route.length; i++) {
    const a = pos(route[i - 1]),
      b = pos(route[i]);
    const end = distance + Math.hypot(a.x - b.x, a.y - b.y) / m;
    const side = j && i >= j.ingress.points.length ? 1 : 0;
    if (distance < frame.metres) walked[side].push(a, end <= frame.metres ? b : player);
    if (end > frame.metres) {
      // Use the same dash origin in both directions on out-and-back aisles.
      const leg = a.x < b.x || (a.x === b.x && a.y < b.y) ? [a, b] : [b, a];
      line(ctx, leg, "#fff", width + 2.6);
      line(ctx, leg, side ? blue : teal, width, [width * 1.7, width * 1.6]);
    }
    distance = end;
  }
  walked.forEach((pts, i) => {
    line(ctx, pts, "#fff", width + 2.6);
    line(ctx, pts, i ? blue : teal, width);
  });
  const held = j?.take !== undefined && time >= j.take;
  const guardColor = (id: string) => (id.startsWith("o") ? "#ad2867" : "#be412b");
  for (const actor of frame.actors) {
    const plan = frame.navigation.find((n) => n.id === actor.id);
    if (plan) line(ctx, [pos(actor), ...plan.path.map(pos)], guardColor(actor.id), 2, [4, 4]);
    if (frame.fighting.includes(actor.id)) line(ctx, [pos(actor), player], "#cc4930", 3, [5, 4]);
  }

  // Crowded encounters keep their true location via a short leader.
  const occupied = [player];
  const marker = (p: Pt) => {
    let best = p,
      score = Infinity;
    for (const d of [0, 2.32, 3.35, 4.5]) {
      for (let i = 0; i < (d ? 12 : 1); i++) {
        const q = { x: p.x + r * d * Math.cos((i * tau) / 12), y: p.y + r * d * Math.sin((i * tau) / 12) };
        if (q.x < r + 2 || q.x > w - r - 2 || q.y < r + 2 || q.y > h - r - 2) continue;
        const clearance = Math.min(...occupied.map((v) => Math.hypot(v.x - q.x, v.y - q.y)));
        const cost = d + 12 * Math.max(0, 2.17 - clearance / r);
        if (cost < score) {
          best = q;
          score = cost;
        }
      }
      if (score === d) break;
    }
    occupied.push(best);
    if (score > 0) line(ctx, [p, best], ink, 1.3);
    return best;
  };
  for (const key of ["S", "E", "Q", "A", "B", "T"] as const) {
    const p = marker(pos(atlasPoint[key]));
    const label = !en && key === "S" ? "南" : !en && key === "E" ? "东" : key;
    ctx.beginPath();
    ctx.roundRect(p.x - r, p.y - r, 2 * r, 2 * r, r * 0.32);
    ctx.fillStyle = key === "T" ? blue : key === j?.actual ? teal : ink;
    ctx.fill();
    ctx.strokeStyle = paper;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    text(ctx, label, p, 1.1 * r);
  }
  for (const point of scene.data.visit.points) {
    if (point.kind !== "loot") continue;
    const p = marker(pos(point));
    const item = run.roll.items.find((v) => v.id === point.id);
    const taken = run.events.some((e) => e.kind === "pickup" && e.id === point.id && e.time <= time);
    if (!item) ctx.setLineDash([3, 2]);
    dot(ctx, p, r, taken ? "#148079" : item ? gold : "#fafaf4", item ? paper : "#6c827d");
    ctx.setLineDash([]);
    text(ctx, point.id.toUpperCase(), p, r * 0.96, item ? paper : "#526865", r * 1.66);
    if (taken) {
      const q = { x: p.x + r * 0.76, y: p.y - r * 0.76 };
      dot(ctx, q, r * 0.51, teal);
      text(ctx, "✓", q, r * 0.8);
    }
  }
  const defeated = run.events
    .filter((e) => e.kind === "defeat" && e.time <= time && time - e.time < 2)
    .map((e) => ({ id: e.id, ...e.target }));
  for (const actor of [...frame.actors, ...defeated]) {
    const p = marker(pos(actor));
    const id = actor.id,
      out = defeated.some((e) => e.id === id);
    const color = out ? "#68777a" : guardColor(id);
    const state = frame.fighting.includes(id)
      ? en
        ? "Fight"
        : "交战"
      : frame.supporting.includes(id)
        ? en
          ? "Aid"
          : "支援"
        : frame.sweeping.includes(id)
          ? en
            ? "Seek"
            : "搜索"
          : frame.chasing.includes(id)
            ? en
              ? "Chase"
              : "追击"
            : "";
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 1.4 * r);
    ctx.lineTo(p.x + r * 1.25, p.y + r);
    ctx.lineTo(p.x - r * 1.25, p.y + r);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = paper;
    ctx.stroke();
    text(ctx, String(sweepGuardNumber(id)), { x: p.x, y: p.y + 0.26 * r }, 1.05 * r);
    if (out) {
      const slash = [
        { x: p.x - r, y: p.y + r },
        { x: p.x + r * 0.8, y: p.y - r },
      ];
      line(ctx, slash, paper, 3);
      line(ctx, slash, ink, 1.6);
    } else if (state) {
      const half = (en ? 1.64 : 1.3) * r;
      const locations = [
        [0, -1.97],
        [0, 1.68],
        [3, 0],
        [-3, 0],
      ];
      const q = locations
        .map(([dx, dy]) => ({
          x: Math.max(half, Math.min(w - half, p.x + dx * r)),
          y: Math.max(r, Math.min(h - r, p.y + dy * r)),
        }))
        .find((q) => occupied.every((v) => Math.abs(q.x - v.x) >= half + r || Math.abs(q.y - v.y) >= 1.65 * r));
      if (!q) continue;
      ctx.beginPath();
      ctx.roundRect(q.x - half, q.y - r * 0.64, 2 * half, r * 1.28, r * 0.35);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.stroke();
      text(ctx, state, q, r * 0.95, paper, 2 * half - 3);
      occupied.push(q);
    }
  }

  const angle = (frame.rot * tau) / 360;
  ctx.beginPath();
  ctx.moveTo(player.x, player.y);
  ctx.arc(player.x, player.y, 1.75 * r, angle - 0.42, angle + 0.42);
  ctx.fillStyle = teal;
  ctx.fill();
  if (frame.hp <= 0) {
    dot(ctx, player, r, "#be412b");
    text(ctx, "×", player, r * 1.55);
  } else {
    dot(ctx, player, r, teal);
    dot(ctx, player, 0.27 * r, paper);
  }
  if (frame.searching) {
    ctx.beginPath();
    ctx.arc(player.x, player.y, r * 1.26, -tau / 4, tau * (frame.searchProgress - 0.25));
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#f9c237";
    ctx.stroke();
  }
  if (j?.start !== undefined && time >= j.start) {
    const a = pos(atlasPoint.A),
      b = pos(atlasPoint.B);
    const t = Math.min(1, Math.max(0, (time - j.start - 4) / 8));
    const x = a.x + (b.x - a.x) * t,
      y = a.y + ((b.x - a.x) * t * (1 - t)) / 3;
    const near = held || Math.hypot(x - player.x, y - player.y) < 1.4 * r;
    ctx.translate(near ? player.x + r : x, near ? player.y - r : y + 0.84 * r);
    ctx.scale(r / 11, r / 11);
    ctx.beginPath();
    ctx.roundRect(-3, -8, 6, 4, 1);
    ctx.roundRect(-8, -5, 16, 11, 2);
    ctx.fillStyle = "#ffcb35";
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.fillRect(-4, -4, 1.5, 9);
    ctx.fillRect(2.5, -4, 1.5, 9);
  }
  ctx.restore();
}
