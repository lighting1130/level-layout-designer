import { actorsAt } from "./engine";
import { distance, floorCast, heading, mix, viewFor, visible, type View } from "./geometry";
import { box, inside } from "./poi-math";
import type { Region } from "./poi-data";
import type { Pt, Route, Scene } from "./types";
import type { VisitConfig, VisitEvent, VisitLoot, VisitRoll, VisitRun } from "./visit-types";

interface Leg {
  a: Pt;
  b: Pt;
  length: number;
}

/** Clip each leg against the closed POI rectangle. Keep the first continuous
 * stretch of positive length, even when both endpoints are outside. */
function firstPass(route: Route, scale: number, area?: Region) {
  const rect = area && box(area);
  const legs: Leg[] = [];
  let offset = 0,
    startM = 0,
    endM = 0;
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1],
      b = route.points[i];
    const length = distance(a, b) * scale;
    if (!length) continue;
    let lo = 0,
      hi = 1;
    if (rect) {
      for (const k of ["x", "y"] as const) {
        const min = rect[k],
          max = min + (k === "x" ? rect.w : rect.h);
        const delta = b[k] - a[k];
        if (delta === 0) {
          if (a[k] < min || a[k] > max) hi = -1;
        } else {
          const u = (min - a[k]) / delta,
            v = (max - a[k]) / delta;
          lo = Math.max(lo, Math.min(u, v));
          hi = Math.min(hi, Math.max(u, v));
        }
      }
    }
    if (legs.length && (lo > 0 || hi <= lo)) break;
    if (lo < hi) {
      if (!legs.length) startM = offset + lo * length;
      endM = offset + hi * length;
      legs.push({ a: mix(a, b, lo), b: mix(a, b, hi), length: (hi - lo) * length });
      if (hi < 1) break;
    }
    offset += length;
  }
  return { legs, startM, endM };
}

/** Intersect a leg with the pickup circle analytically, so even tiny search
 * radii and very fast passes work. If blocked, check again along the overlap. */
function reachable(scene: Scene, leg: Leg, item: VisitLoot, radius: number) {
  const { a, b } = leg,
    length = leg.length / scene.scale;
  const dx = (b.x - a.x) / length,
    dy = (b.y - a.y) / length;
  const x = item.x - a.x,
    y = item.y - a.y;
  const along = x * dx + y * dy,
    across = x * dy - y * dx;
  if (Math.abs(across) > radius || along < -radius || along > length + radius) return;
  const half = Math.sqrt(Math.max(0, radius * radius - across * across));
  const lo = Math.max(0, along - half),
    hi = Math.min(length, along + half);
  if (hi < lo) return;
  const samples = Math.min(32, Math.max(1, Math.ceil(((hi - lo) * scene.scale) / 0.1)));
  for (let i = 0; i <= samples; i++) {
    const fraction = (lo + (hi - lo) * (i / samples)) / length;
    const point = mix(a, b, fraction),
      d = distance(item, point);
    if (!d || floorCast(scene, point, { x: (item.x - point.x) / d, y: (item.y - point.y) / d }) >= d) return fraction;
  }
}

export function playerView(scene: Scene, player: Pt, rot: number): View {
  const { playerFov: fov, playerRange: range, eye } = scene.data.profile;
  return viewFor(scene, {
    id: "player",
    name: "",
    kind: "observer",
    fov,
    range,
    eye,
    x: player.x,
    y: player.y,
    rot,
    hearing: 0,
    active: true,
    group: "",
    patrol: "",
    speed: scene.speed,
    wait: 0,
    turn: 0,
  });
}

interface Phase {
  offset: number;
  start: number;
  end: number;
  a: Pt;
  b: Pt;
  rot: number;
  searching: boolean;
}

export function simulateVisit(scene: Scene, route: Route, config: VisitConfig, roll: VisitRoll): VisitRun | undefined {
  const { scale, speed, data } = scene;
  const area = config.area ? data.poi.regions.find((r) => r.id === config.area) : undefined;
  if ((config.area && !area) || !(scale > 0 && speed > 0)) return;
  const { legs, startM, endM } = firstPass(route, scale, area);
  if (!legs.length) return;

  const events: VisitEvent[] = [],
    phases: Phase[] = [];
  const remaining = new Set(roll.items.filter((item) => !area || inside(area, item)));
  let duration = 0,
    offset = startM;
  // Static pickups determine the clock in advance. Playback and perception
  // then share one time base, including patrol motion during every search.
  for (const leg of legs) {
    const hits: { item: VisitLoot; fraction: number }[] = [];
    for (const item of remaining) {
      const fraction = reachable(scene, leg, item, config.radius / scale);
      if (fraction !== undefined) {
        hits.push({ item, fraction });
        remaining.delete(item);
      }
    }
    const rot = heading(leg.a, leg.b);
    let from = 0;
    const moveTo = (to: number) => {
      const a = mix(leg.a, leg.b, from),
        b = mix(leg.a, leg.b, to);
      const end = duration + ((to - from) * leg.length) / speed;
      if (end > duration) phases.push({ offset, start: duration, end, a, b, rot, searching: false });
      offset += (to - from) * leg.length;
      duration = end;
      from = to;
      return b;
    };
    for (const { item, fraction } of hits.sort((a, b) => a.fraction - b.fraction)) {
      const point = moveTo(fraction);
      events.push({ kind: "loot", time: duration, point, target: { x: item.x, y: item.y }, id: item.id });
      if (config.search > 0) {
        const end = duration + config.search;
        phases.push({ offset, start: duration, end, a: point, b: point, rot, searching: true });
        duration = end;
      }
    }
    moveTo(1);
  }
  if (!phases.length || !Number.isFinite(duration)) return;

  const simulation: Scene = { ...scene, data: { ...data, actors: roll.enemies.map((e) => e.actor) } };
  function frame(time: number) {
    time = Math.min(duration, Math.max(0, time));
    let lo = 0,
      hi = phases.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (phases[mid].start <= time) lo = mid;
      else hi = mid;
    }
    const { a, b, rot, start, end, searching, offset } = phases[lo];
    const player = mix(a, b, (time - start) / (end - start));
    const metres = time === duration ? endM : offset + (searching ? 0 : (time - start) * speed);
    return { player, rot, metres, actors: actorsAt(simulation, time), searching: searching && time < end };
  }
  const range = data.profile.playerRange;
  const spotted = new Set<string>(),
    seen = new Set<string>(),
    heard = new Set<string>();
  // Track the union of active intervals. Two enemies seeing the player at
  // the same time count as one span. Searches have exact phase boundaries.
  const tracks: VisitRun["tracks"] = { spot: [], seen: [], heard: [], loot: [] };
  function append(kind: VisitEvent["kind"], from: number, to: number) {
    const list = tracks[kind],
      last = list[list.length - 1];
    if (last && last.to === from) last.to = to;
    else if (to > from) list.push({ from, to });
  }
  for (const phase of phases) if (phase.searching) append("loot", phase.start, phase.end);
  function sample(time: number, until: number) {
    let sight = false,
      exposed = false,
      audible = false;
    const { player, rot, actors } = frame(time);
    let view: View | undefined;
    for (const enemy of actors) {
      const { id, x, y } = enemy;
      const d = distance(player, enemy) * scale;
      if ((!sight || !spotted.has(id)) && d <= range) {
        view ??= playerView(simulation, player, rot);
        if (visible(view, enemy)) {
          sight = true;
          if (!spotted.has(id)) {
            spotted.add(id);
            events.push({ time, point: player, target: { x, y }, id, kind: "spot" });
          }
        }
      }
      if ((!exposed || !seen.has(id)) && d <= enemy.range && visible(viewFor(simulation, enemy), player)) {
        exposed = true;
        if (!seen.has(id)) {
          seen.add(id);
          events.push({ time, point: player, target: { x, y }, id, kind: "seen" });
        }
      }
      const hearing = enemy.hearing * scene.radius;
      if (hearing > 0 && d <= hearing) {
        audible = true;
        if (!heard.has(id)) {
          heard.add(id);
          events.push({ time, point: player, target: { x, y }, id, kind: "heard" });
        }
      }
    }
    if (sight) append("spot", time, until);
    if (exposed) append("seen", time, until);
    if (audible) append("heard", time, until);
  }

  // Aim for 20 Hz. Bound both long routes and dense rolls. Include phase
  // transitions separately so turns and search starts are sampled immediately.
  const budget = Math.max(120, Math.min(3000, Math.floor(60000 / Math.max(1, roll.enemies.length))));
  const count = Math.min(budget, Math.ceil(duration * 20));
  const step = duration / count;
  if (roll.enemies.length) {
    const times = new Set([0, duration]);
    for (let i = 1; i < count; i++) times.add(step * i);
    if (phases.length <= budget) for (const phase of phases) times.add(phase.start);
    const ordered = [...times].sort((a, b) => a - b);
    ordered.forEach((t, i) => sample(t, ordered[i + 1] ?? duration));
    events.sort((a, b) => a.time - b.time);
  }
  return { route, roll, startM, endM, duration, events, tracks, step, at: frame };
}
