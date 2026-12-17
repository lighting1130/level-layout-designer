import type { Camera } from "../camera";
import { drawIconAt, isBuiltinIcon } from "../icons";
import { visible as inSight } from "./geometry";
import { playerView } from "./visit-sim";
import { atDistance } from "./engine";
import { atlasPoint } from "./atlas";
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
  gold = "#ffcf6a",
  chase = "#ffb05c",
  sweep = "#c3a0ff",
  fight = "#ff7878";
export const supportColor = "#ff93d4";
export const outdoorColor = "#ffd098";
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
  out: "M-4 -4L4 4M-4 4L4 -4",
  contact: "M-6 0L0 -6L6 0L0 6Z",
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

// These are the remaining walkable segments from the simulation. Never
// infer a shortcut to the player, even when no path was found.
function planLine(ctx: Context, start: Pt, points: Pt[], searching: boolean, time: number, color: string) {
  if (!points.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  let previous = start,
    length = 0;
  for (const p of points) {
    ctx.lineTo(p.x, p.y);
    length += dist(previous, p);
    previous = p;
  }
  ctx.strokeStyle = "rgba(12,24,35,0.66)";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  // At very high zoom avoid subdividing long off-screen segments.
  if (length < 100000) ctx.setLineDash(searching ? [4, 5] : [7, 5]);
  ctx.lineDashOffset = -time * (searching ? 10 : 18);
  ctx.stroke();
  ctx.restore();
  if (searching) {
    ring(ctx, previous, 3.5, color);
    ctx.fillStyle = ink;
    ctx.fill();
  }
}

// Calls link the two positions at the instant of the alert. The moving
// response has a separate path that follows the actual walkable segments.
function callLine(ctx: Context, from: Pt, to: Pt, radius: number, showRadius: boolean) {
  ctx.save();
  if (showRadius && radius > 7 && radius < 10000) {
    ctx.globalAlpha = 0.53;
    ctx.setLineDash([4, 8]);
    ring(ctx, from, radius, supportColor);
    ctx.globalAlpha = 1;
  }
  if (dist(from, to) < 100000) {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.setLineDash([1, 6]);
    ctx.strokeStyle = "#ffc1e6";
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  ctx.restore();
}

// Keep the text in CSS pixels. Reserve the markers before placing any label.
function labels(ctx: Context, tags: Tag[], reserved: Rect[], width: number, height: number, minLabels = 8) {
  ctx.font = '600 11px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let count = 0;
  for (const t of tags.sort((a, b) => b.priority - a.priority)) {
    if (count >= Math.min(90, Math.max(minLabels, (width * height) / 10000))) break;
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
  numbers: ReadonlyMap<string, number> = new Map(),
  atlas = false,
) {
  const quota = config.selection === "quota";
  const numbered = (config.support || quota) && !blind;
  const screen = (p: Pt) => cam.worldToScreen(p.x, p.y);
  const visible = (p: Pt) => p.x >= -20 && p.y >= -20 && p.x < width + 20 && p.y < height + 20;
  const reserved: Rect[] = [{ x: 0, y: 0, w: 250, h: 56 }],
    tags: Tag[] = [];
  if (run && !editing) {
    const w = width < 570 ? 152 : 274;
    reserved.push({ x: width - w, y: 0, w, h: width < 570 ? 37 : 64 });
  }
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
    const line = (to: number, color: string, thickness: number, dash: number[], from = startM) => {
      if (to <= from) return;
      let m = 0;
      const head = from === startM ? start : at(from);
      ctx.beginPath();
      ctx.moveTo(head.x, head.y);
      for (let i = 1; i < route.points.length; i++) {
        const p = route.points[i];
        m += scene.scale * dist(route.points[i - 1], p);
        if (m >= to) break;
        if (m > from) {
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
    const j = run.journey;
    if (j && !editing) {
      const path = j.ingress.points;
      const desk = path.slice(1).reduce((m, point, i) => m + dist(path[i], point) * scene.scale, 0);
      const beforeDecision = blind && j.choice === "A" && time < (j.miss ?? j.take ?? Infinity);
      const choice = beforeDecision ? "A" : j.actual;
      const color = choice === "A" ? gold : blue;
      // Until the pickup window closes, a blind run shows the same path to A
      // whether or not an interruption will eventually force a diversion.
      const planned = beforeDecision ? desk + dist(atlasPoint.Q, atlasPoint.A) * scene.scale : endM;
      line(planned, "rgba(7,22,33,0.87)", 6, []);
      line(desk, "#a9c8d8", 2.5, [6, 6]);
      if (state.metres > startM) line(state.metres, mint, 3.5, []);
      line(planned, color, 2.4, [7, 5], Math.max(desk, state.metres));
      const marker = (key: keyof typeof atlasPoint, label: string, color: string, active = true) => {
        const p = screen(atlasPoint[key]);
        if (!visible(p)) return;
        ctx.save();
        ctx.fillStyle = ink;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(p.x - 8, p.y - 8, 16, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "bold 11px system-ui";
        ctx.fillStyle = color;
        ctx.fillText(key, p.x, p.y + 0.5);
        ctx.restore();
        const text = width < 570 ? key : key + " · " + label;
        tag(p, active ? text : "", color, 6);
      };
      marker("Q", en ? "Desk" : "服务台", mint);
      marker("A", en ? "West" : "西取", gold, choice === "A");
      marker("B", en ? "East" : "东取", blue, choice === "B");
      marker("S", en ? "South" : "南门", choice === "A" ? gold : mint, choice === "A" || dist(screen(atlasPoint.S), start) < 1);
      marker("E", en ? "East" : "东门", choice === "B" ? blue : mint, choice === "B" || dist(screen(atlasPoint.E), start) < 1);
      marker("T", en ? "Shuttle" : "接驳站", color);
    } else {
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
      const completed = run.outcome === "complete" && !blind && !editing;
      tag(end, (en ? "End" : "终点") + (completed ? "  " + run.duration.toFixed(2) + "s" : ""), mint, 4);
    }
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
    accent?: string,
  ) => {
    if (!visible(p)) return;
    const highlighted = (focus && id === focus) || active;
    const r = enemy ? 9 : 8;
    if (accent) {
      ctx.save();
      if (accent === chase || accent === sweep || accent === supportColor) {
        ctx.setLineDash(accent === sweep ? [2, 4] : [5, 4]);
        ctx.lineDashOffset = -time * 14;
      }
      ring(ctx, p, accent === fight ? 15 + Math.sin(time * tau * 2) : 14, accent);
      ctx.restore();
    } else if (highlighted) ring(ctx, p, 14, "#ffffff");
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
    tag(p, title, accent ?? color, highlighted ? 10 : enemy ? 5 : symbol === "taken" ? 0 : 2);
  };

  if (editing) {
    const added = new Set(config.points.map((p) => p.id));
    let enemySlot = 0, lootSlot = 0;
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
      const outside = atlas && point.actor?.group === "outside";
      const color = outside ? outdoorColor : enemy ? (type === "random" ? "#ff9c8a" : enemyColor(type as EnemyKind)) : blue;
      const p = screen(point);
      if (added.has(point.id) && visible(p) && point.id !== focus) {
        ctx.setLineDash([2, 4]);
        ring(ctx, p, 13, color);
        ctx.setLineDash([]);
      }
      let label = title;
      if (quota && enemy) {
        const zone = !atlas ? "" : outside ? (en ? "Out · " : "楼外 · ") : en ? "In · " : "楼内 · ";
        label = "#" + (++enemySlot);
        if (!atlas || width >= 570) label += " " + zone + (point.actor?.name || title);
      } else if (quota) {
        label = "M" + (++lootSlot) + (atlas ? "" : " " + title);
      }
      mark(p, point.id, enemy, type === "random" ? point.kind : type, color, label);
    }
  } else if (run && state && player) {
    const vision = blind ? playerView(scene, state.player, state.rot) : undefined;
    const searching = new Set<string>(),
      pickups = new Map<string, VisitEvent>(),
      recent = new Map<string, VisitEvent>(),
      plans = new Map((blind ? [] : state.navigation).map((n) => [n.id, n])),
      pending = new Set<string>(),
      joined = new Set<string>(),
      chasing = new Set(state.chasing),
      sweeping = new Set(state.sweeping),
      fighting = new Set(state.fighting);
    if (!blind) {
      if (config.support) {
        const senders = new Set<string>();
        for (const e of run.events) {
          if (e.time > time) break;
          if (e.kind === "fight" && e.sourceId) joined.add(e.id);
          if (e.kind !== "alert" || !e.sourceId || !e.origin) continue;
          const elapsed = time - e.time;
          if (elapsed < config.supportDelay && !plans.has(e.id) && !fighting.has(e.id)) pending.add(e.id);
          if (elapsed + 1e-6 >= Math.min(1.2, Math.max(config.supportDelay, 0.45))) continue;
          const radius = (config.supportRadius * cam.zoom) / scene.scale;
          callLine(ctx, screen(e.origin), screen(e.target), radius, !senders.has(e.sourceId));
          senders.add(e.sourceId);
        }
      }
      // A group may share a last contact. Draw the location only once.
      const centers = new Map<string, { p: Pt; search: boolean; support: boolean }>();
      for (const actor of state.actors) {
        const nav = plans.get(actor.id);
        if (!nav) continue;
        const search = nav.phase === "search";
        const support = nav.supportFrom !== undefined;
        const color = search ? sweep : support ? supportColor : chase;
        planLine(ctx, screen(actor), nav.path.map(screen), search, time, color);
        if (!nav.lost && !search && !support) continue;
        const p = screen(nav.last);
        const key = Math.round(p.x / 8) + "/" + Math.round(p.y / 8);
        if (search || !centers.has(key)) centers.set(key, { p, search, support });
      }
      const r = (config.searchRadius * cam.zoom) / scene.scale;
      for (const { p, search, support } of centers.values()) {
        const color = search ? sweep : support ? supportColor : chase;
        if (search && r > 7 && p.x + r >= 0 && p.y + r >= 0 && p.x - r <= width && p.y - r <= height) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, tau);
          ctx.strokeStyle = "rgba(195,160,255,0.76)";
          ctx.lineWidth = 1.4;
          if (r < 10000) ctx.setLineDash([5, 5]);
          ctx.stroke();
          ctx.restore();
        }
        if (!visible(p)) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.fillStyle = ink;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.fill(glyph("contact"));
        ctx.stroke(glyph("contact"));
        ctx.fillStyle = color;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
        const label = support ? (en ? "Call location" : "求援位置") : en ? "Last contact" : "最后感知点";
        tag(p, label, color, 6, 7);
      }
    }
    const verbs = en
      ? { spot: "Spotted", seen: "Seen", heard: "Heard", escape: "Gave up" }
      : { spot: "发现", seen: "被看见", heard: "被听见", escape: "停止追踪" };
    const kinds = new Map(run.roll.enemies.map((e) => [e.actor.id, e.kind]));
    const down = state.hp <= 0 && run.outcome === "down";
    for (const event of run.events) {
      if (event.time > time + 1e-6) break;
      if (event.kind === "loot") searching.add(event.id);
      else if (event.kind === "pickup") pickups.set(event.id, event);
      else if (time - event.time < 1.2 && (!blind || event.kind === "spot")) {
        if (event.kind === "defeat") {
          // A defeated actor is no longer present in the playback frame.
          const p = screen(event.target);
          const kind = kinds.get(event.id);
          if (kind && visible(p)) {
            const title = (numbered ? "#" + numbers.get(event.id) + " " : "") + enemyName(kind, en);
            mark(p, event.id, true, "out", "#bcd1db", title + (en ? " · Defeated" : " · 已击败"));
          }
        } else if (event.kind in verbs) recent.set(event.id, event);
      }
    }

    const link = (to: Pt, color: string) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = color === fight ? 2.6 : 1.6;
      ctx.strokeStyle = color;
      if (color !== fight) ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.restore();
    };
    for (const item of run.roll.items) {
      const p = screen(item);
      if (!visible(p)) continue;
      const pickup = pickups.get(item.id);
      const current = !pickup && state.searchId === item.id;
      if (blind && !current && !pickup && !searching.has(item.id)) continue;
      const color = pickup ? "#a6b6be" : item.rare || item.kind === "key" ? gold : blue;
      let title = item.name;
      if (current) {
        const paused = !state.searching;
        if (!paused) link(p, blue);
        title += paused ? (en ? " · Paused" : " · 暂停搜索") : en ? " · Searching" : " · 搜索中";
      } else if (pickup) {
        title += en ? " · Taken" : " · 已拾取";
        if (pickup.delta) title += " +" + Number(pickup.delta.toFixed(2)) + "%";
      }
      mark(
        p,
        item.id,
        false,
        pickup ? "taken" : item.kind,
        color,
        title,
        current || !!(pickup && time - pickup.time < 1),
      );
      if (current) ring(ctx, p, 14, state.searching ? blue : chase, state.searchProgress);
    }
    for (const actor of state.actors) {
      const kind = kinds.get(actor.id);
      if (!kind || (vision && !inSight(vision, actor))) continue;
      const event = recent.get(actor.id);
      const p = screen(actor),
        color = enemyColor(kind);
      const from = plans.get(actor.id)?.supportFrom;
      const accent = fighting.has(actor.id)
        ? fight
        : sweeping.has(actor.id)
          ? sweep
          : from !== undefined || pending.has(actor.id)
            ? supportColor
            : chasing.has(actor.id)
              ? chase
              : undefined;
      let title = quota && !blind && actor.name ? actor.name : enemyName(kind, en);
      const compact = width < 570 && numbered;
      if (numbered) title = "#" + numbers.get(actor.id) + (compact && accent ? "" : " " + title);
      if (accent === fight) {
        link(p, fight);
        if (joined.has(actor.id)) title += en ? " · Joined" : " · 支援参战";
        else title += en ? " · In combat" : " · 交战";
      } else if (accent === sweep) {
        title += en ? " · Searching" : " · 搜寻中";
      } else if (accent === supportColor) {
        if (from !== undefined) title += (compact ? " → #" : en ? " · Helping #" : " · 支援 #") + numbers.get(from);
        else title += en ? " · Alerted" : " · 收到求援";
      } else if (accent === chase) {
        title += plans.get(actor.id)?.lost
          ? en
            ? " · Investigating"
            : " · 前往最后感知点"
          : en
            ? " · Chasing"
            : " · 追击";
      } else if (
        event &&
        (event.kind === "spot" || event.kind === "seen" || event.kind === "heard" || event.kind === "escape")
      ) {
        if (event.kind !== "escape") link(p, event.kind === "heard" ? "#cfadff" : event.kind === "spot" ? mint : color);
        title += " · " + verbs[event.kind] + " " + event.time.toFixed(2) + "s";
      }
      mark(p, actor.id, true, kind, color, title, !!(accent || event), actor.rot, accent);
    }
    const playerColor = down ? fight : mint;
    ring(ctx, player, 11, playerColor);
    ctx.fillStyle = ink;
    ctx.fill();
    ctx.save();
    ctx.translate(player.x, player.y);
    if (down) {
      ctx.strokeStyle = playerColor;
      ctx.stroke(glyph("out"));
    } else {
      ctx.rotate((state.rot * tau) / 360);
      ctx.fillStyle = playerColor;
      ctx.fill(glyph("player"));
    }
    ctx.restore();
    const j = run.journey;
    const carrying = j?.take !== undefined && time >= j.take;
    if (j) {
      const hold = j.holds.find((h) => h.from <= time && time < h.to);
      if (hold) {
        const fraction = hold.kind === "wait"
          ? (time - j.start!) / 12
          : (time - hold.from) / (hold.kind === "desk" ? 2 : 1);
        ring(ctx, player, 15, gold, fraction);
      }
      if (j.start !== undefined && time >= j.start) {
        const a = screen(atlasPoint.A), b = screen(atlasPoint.B);
        // The conveyor moves along its lower arc from +4 s to +12 s.
        const t = Math.min(1, Math.max(0, (time - j.start - 4) / 8));
        const point = {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.x - a.x) * t * (1 - t) / 3,
        };
        const near = carrying || dist(point, player) < 15;
        const p = near ? { x: player.x + 12, y: player.y - 11 } : point;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ink;
        ctx.fillStyle = gold;
        ctx.beginPath();
        ctx.roundRect(-3, -8, 6, 4, 1);
        ctx.roundRect(-8, -5, 16, 11, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.fillRect(-4, -4, 1.5, 9);
        ctx.fillRect(2.5, -4, 1.5, 9);
        ctx.restore();
        tag(p, near ? "" : en ? "Case" : "黄箱", gold, 7, 8);
      }
    }
    const prefix = down ? (en ? "Down · " : "倒下 · ") : carrying ? (en ? "Case · " : "携箱 · ") : "";
    tag(player, prefix + time.toFixed(2) + "s", playerColor, down ? 12 : 9, 12);
  }
  // Keep all six patrol and eight loot IDs legible on small atlas screens.
  labels(ctx, tags, reserved, width, height, atlas && editing ? 16 : 8);
  ctx.restore();
}
