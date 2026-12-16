import type { Camera } from "../camera";
import { drawIconAt, isBuiltinIcon } from "../icons";
import { visible as inSight } from "./geometry";
import { playerView } from "./visit-sim";
import { atDistance } from "./engine";
import { box, dist, qualityOf } from "./poi-math";
import type { Pt, Scene } from "./types";
import { enemyColor, enemyName, lootName, visitCandidates } from "./visit-rules";
import type { EnemyKind, LootKind, VisitConfig, VisitEvent, VisitRun } from "./visit-types";

type Context = CanvasRenderingContext2D;
type Rect = Pt & { w: number; h: number };
type Tag = Pt & { text: string; color: string; priority: number };
const mint = "#62efc9",
  ink = "#0c1823",
  blue = "#86d8ff",
  gold = "#ffcf6a";
const tau = Math.PI * 2;
const glyphs = {
  scavenger: "M-4 0L0 -4L4 0L0 4Z",
  scout: "M-4 3L0 -4L4 3L0 1Z",
  guard: "M-4 -3L0 -4L4 -3V0Q4 3 0 5Q-4 3 -4 0Z",
  elite: "M-5 -3L-2 0L0 -4L2 0L5 -3L4 3H-4Z",
  enemy: "M0 -4V1M0 4V4.1",
  loot: "M-5 -3H5V4H-5ZM-5 0H5M0 -1V1",
  supplies: "M-5 -3H5V4H-5ZM-5 0H5M0 -1V1",
  medical: "M-4 0H4M0 -4V4",
  parts: "M-4 -2L0 -5L4 -2V2L0 5L-4 2ZM0 0V0.1",
  valuable: "M0 -5L1.5 -1.5L5 0L1.5 1.5L0 5L-1.5 1.5L-5 0L-1.5 -1.5Z",
  key: "M0 -2A2.3 2.3 0 1 1 4.6 -2A2.3 2.3 0 1 1 0 -2M1 0L-4 5M-3 4L-4.5 2.5",
  taken: "M-4 0L-1 3L4 -3",
  player: "M-6 -5L8 0L-6 5L-3 0Z",
};
type Glyph = keyof typeof glyphs;
const paths = new Map<Glyph, Path2D>();
function glyph(key: Glyph) {
  if (!paths.has(key)) paths.set(key, new Path2D(glyphs[key]));
  return paths.get(key)!;
}

function ring(ctx: Context, p: Pt, r: number, color: string, end = 1) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, -tau / 4, (end - 0.25) * tau);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

// Keep the text in CSS pixels. Reserve the markers before placing any label.
function labels(ctx: Context, tags: Tag[], reserved: Rect[], width: number, height: number) {
  ctx.font = '600 11px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let count = 0;
  for (const t of tags.sort((a, b) => b.priority - a.priority)) {
    if (count >= Math.min(90, Math.max(8, (width * height) / 10000))) break;
    const w = Math.ceil(ctx.measureText(t.text).width) + 12,
      h = 19;
    const dx = 15 + w / 2,
      dy = 15 + h / 2;
    for (const [u, v] of [
      [0, -dy],
      [0, dy],
      [dx, 0],
      [-dx, 0],
      [dx, -dy],
      [-dx, -dy],
      [dx, dy],
      [-dx, dy],
    ]) {
      const x = Math.round(t.x + u - w / 2),
        y = Math.round(t.y + v - h / 2);
      if (x < 3 || y < 3 || x + w > width - 3 || y + h > height - 3) continue;
      if (reserved.some((b) => b.x < x + w + 2 && b.y < y + h + 2 && x < b.x + b.w + 2 && y < b.y + b.h + 2)) continue;
      reserved.push({ x, y, w, h });
      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, w, h, 5);
      ctx.fillStyle = t.priority >= 8 ? t.color : "rgba(11,24,35,0.93)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = t.priority >= 8 ? ink : "#3d5160";
      ctx.stroke();
      ctx.fillStyle = t.priority >= 8 ? ink : t.color;
      ctx.fillText(t.text, x + w / 2, y + h / 2 + 1);
      count++;
      break;
    }
  }
}

export function drawVisit(
  ctx: Context,
  cam: Camera,
  scene: Scene,
  config: VisitConfig,
  run: VisitRun | undefined,
  time: number,
  en: boolean,
  editing: boolean,
  focus: string,
  width: number,
  height: number,
  blind = false,
) {
  const screen = (p: Pt) => cam.worldToScreen(p.x, p.y);
  const visible = (p: Pt) => p.x >= -20 && p.y >= -20 && p.x < width + 20 && p.y < height + 20;
  const reserved: Rect[] = [{ x: 0, y: 0, w: 250, h: 56 }],
    tags: Tag[] = [];
  const tag = (p: Pt, text: string, color: string, priority: number, r = 11) => {
    if (!visible(p)) return;
    if (r) reserved.push({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 });
    if (text) tags.push({ ...p, text, color, priority });
  };
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  const poi = scene.data.poi;
  const area = poi.regions.find((a) => a.id === config.area);
  if (area) {
    const b = box(area),
      origin = screen(b),
      w = b.w * cam.zoom,
      h = b.h * cam.zoom;
    ctx.fillStyle = "rgba(98,239,201,0.045)";
    ctx.fillRect(origin.x, origin.y, w, h);
    ctx.strokeStyle = "#45beab";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(origin.x, origin.y, w, h);
    ctx.setLineDash([]);
    tag({ x: origin.x + w / 2, y: origin.y }, area.name, mint, 1, 0);
  }
  ctx.save();
  ctx.globalAlpha = 0.78;
  for (const ic of scene.icons) {
    if (!isBuiltinIcon(ic.kind) || ["enemy", "boss"].includes(ic.kind) || qualityOf(poi, ic) !== "none") continue;
    const p = screen(ic);
    if (!visible(p)) continue;
    const size = Math.max(10, Math.min(20, ic.size * cam.zoom));
    drawIconAt(ctx, ic.kind, p.x, p.y, size);
    tag(p, "", "", 0, size / 2);
  }
  ctx.restore();

  const state = run?.at(editing ? 0 : time);
  const player = state && screen(state.player);
  if (run && state) {
    const { route, startM, endM } = run;
    const at = (m: number) => screen(atDistance(route, m, scene.scale));
    const start = at(startM),
      end = at(endM);
    // Clip by cumulative distance so repeated passes through the same room stay distinct.
    const line = (to: number, color: string, thickness: number, dash: number[]) => {
      let m = 0;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      for (let i = 1; i < route.points.length; i++) {
        const p = route.points[i];
        m += scene.scale * dist(route.points[i - 1], p);
        if (m >= to) break;
        if (m > startM) {
          const q = screen(p);
          ctx.lineTo(q.x, q.y);
        }
      }
      const q = at(to);
      ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = thickness;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    line(endM, "rgba(7,22,33,0.87)", 6, []);
    line(endM, "#a9c8d8", 2.5, [6, 6]);
    if (state.metres > startM) line(state.metres, mint, 3.5, []);
    for (const p of [start, end]) {
      ring(ctx, p, 6, mint);
      ctx.fillStyle = ink;
      ctx.fill();
    }
    ctx.fillStyle = mint;
    ctx.fillRect(end.x - 2.5, end.y - 2.5, 5, 5);
    tag(start, en ? "Entry" : "进入", mint, 3);
    tag(end, (en ? "End" : "终点") + (blind || editing ? "" : "  " + run.duration.toFixed(2) + "s"), mint, 4);
  }

  const mark = (
    p: Pt,
    id: string,
    enemy: boolean,
    symbol: Glyph,
    color: string,
    title: string,
    active = false,
    rot?: number,
  ) => {
    if (!visible(p)) return;
    const highlighted = (focus && id === focus) || active;
    const r = enemy ? 9 : 8;
    if (highlighted) ring(ctx, p, 14, "#ffffff");
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.lineWidth = 2;
    ctx.fillStyle = ink;
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (enemy) ctx.arc(0, 0, r, 0, tau);
    else ctx.roundRect(-r, -r, 2 * r, 2 * r, 3);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.7;
    ctx.stroke(glyph(symbol));
    if (rot !== undefined) {
      ctx.rotate((rot * tau) / 360);
      ctx.beginPath();
      ctx.moveTo(10, -4);
      ctx.lineTo(16, 0);
      ctx.lineTo(10, 4);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
    tag(p, title, color, highlighted ? 10 : enemy ? 5 : symbol === "taken" ? 0 : 2);
  };

  if (editing) {
    const added = new Set(config.points.map((p) => p.id));
    for (const point of visitCandidates(scene, config)) {
      const enemy = point.kind === "enemy";
      const type = point.type;
      const title =
        type !== "random"
          ? enemy
            ? enemyName(type as EnemyKind, en)
            : lootName(type as LootKind, en)
          : enemy
            ? en
              ? "Random enemy"
              : "随机敌人"
            : en
              ? "Random loot"
              : "随机物资";
      const color = enemy ? (type === "random" ? "#ff9c8a" : enemyColor(type as EnemyKind)) : blue;
      const p = screen(point);
      if (added.has(point.id) && visible(p) && point.id !== focus) {
        ctx.setLineDash([2, 4]);
        ring(ctx, p, 13, color);
        ctx.setLineDash([]);
      }
      mark(p, point.id, enemy, type === "random" ? point.kind : type, color, title);
    }
  } else if (run && state && player) {
    const vision = blind ? playerView(scene, state.player, state.rot) : undefined;
    const seen = new Map<string, VisitEvent>(),
      searches = new Map<string, VisitEvent>();
    const verbs = en
      ? { spot: "Spotted", seen: "Seen", heard: "Heard" }
      : { spot: "发现", seen: "被看见", heard: "被听见" };
    for (const event of run.events) {
      if (event.time > time + 1e-6) break;
      if (event.kind === "loot") searches.set(event.id, event);
      else if (!blind || event.kind === "spot") seen.set(event.id, event);
    }

    const link = (to: Pt, color: string) => {
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = color;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    for (const item of run.roll.items) {
      const p = screen(item);
      const start = searches.get(item.id)?.time;
      if (blind && start === undefined) continue;
      const taken = start !== undefined && time >= start + config.search;
      const color = taken ? "#a6b6be" : item.rare || item.kind === "key" ? gold : blue;
      const searching = start !== undefined && !taken;
      if (searching) link(p, blue);
      const suffix = searching ? (en ? " · Searching" : " · 搜索中") : taken ? (en ? " · Taken" : " · 已搜") : "";
      mark(p, item.id, false, taken ? "taken" : item.kind, color, item.name + suffix, searching);
      if (searching && config.search > 0) ring(ctx, p, 14, blue, (time - start) / config.search);
    }
    const kinds = new Map(run.roll.enemies.map((e) => [e.actor.id, e.kind]));
    for (const actor of state.actors) {
      const kind = kinds.get(actor.id);
      if (!kind || (vision && !inSight(vision, actor))) continue;
      const event = seen.get(actor.id);
      const p = screen(actor),
        color = enemyColor(kind);
      let title = enemyName(kind, en),
        active = false;
      if (event && event.kind !== "loot" && time - event.time < 1.2) {
        active = true;
        link(p, event.kind === "heard" ? "#cfadff" : event.kind === "spot" ? mint : color);
        title += " · " + verbs[event.kind] + " " + event.time.toFixed(2) + "s";
      }
      mark(p, actor.id, true, kind, color, title, active, actor.rot);
    }
    ring(ctx, player, 11, mint);
    ctx.fillStyle = ink;
    ctx.fill();
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate((state.rot * tau) / 360);
    ctx.fillStyle = mint;
    ctx.fill(glyph("player"));
    ctx.restore();
    tag(player, time.toFixed(2) + "s", mint, 9, 12);
  }
  labels(ctx, tags, reserved, width, height);
  ctx.restore();
}
