import { cutsFor, distance, heading, mix, radians, relative, viewFor, visible, type View } from "./geometry";
import type { Actor, Frame, Pt, Result, Route, Scene, Span } from "./types";
import type { Camera } from "../camera";
import { paintAnalysis } from "./draw";

export { drawRoutes } from "./draw";
export function drawAnalysis(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  scene: Scene,
  frame: Frame,
  width: number,
  height: number,
) {
  paintAnalysis(ctx, cam, scene, frame, width, height, heatAt);
}

export function atDistance(route: Route, metres: number, scale: number): Pt {
  const points = route.points;
  let remaining = Math.max(0, metres) / scale;
  for (let i = 1; i < points.length; ++i) {
    const a = points[i - 1],
      b = points[i],
      length = distance(a, b);
    if (!length) continue;
    if (remaining <= length) return mix(a, b, remaining / length);
    remaining -= length;
  }
  const p = points[points.length - 1];
  return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
}

interface Leg {
  start: number;
  duration: number;
  a: Pt;
  b: Pt;
  direction: number;
}
interface Patrol {
  legs: Leg[];
  period: number;
}
function preparePatrol(actor: Actor, route: Route, scale: number): Patrol | undefined {
  if (!(actor.speed > 0)) return;
  const legs: Leg[] = [];
  let period = 0;
  const pts = route.points;
  const addLeg = (a: Pt, b: Pt) => {
    const duration = (distance(a, b) * scale) / actor.speed;
    if (!duration) return;
    legs.push({ start: period, duration, a, b, direction: heading(a, b) });
    period += duration + actor.wait + actor.turn;
  };
  for (let j = 1; j < pts.length; j++) addLeg(pts[j - 1], pts[j]);
  // Explicitly closed paths loop, all other paths return the way they came.
  if (pts.length > 1 && distance(pts[0], pts[pts.length - 1])) {
    for (let j = pts.length - 1; j > 0; j--) addLeg(pts[j], pts[j - 1]);
  }
  return period ? { legs, period } : undefined;
}
function patrolAt(actor: Actor, { legs, period }: Patrol, time: number): Actor {
  const clock = Math.max(0, time) % period;
  let low = 0,
    high = legs.length;
  while (low + 1 < high) {
    const m = (low + high) >> 1;
    if (legs[m].start <= clock) low = m;
    else high = m;
  }
  const leg = legs[low],
    elapsed = clock - leg.start;
  const pt = mix(leg.a, leg.b, Math.min(1, elapsed / leg.duration));
  const delta = relative(legs[(low + 1) % legs.length].direction - leg.direction);
  const turn = actor.turn > 0 ? Math.max(0, (elapsed - leg.duration - actor.wait) / actor.turn) : 0;
  return { ...actor, ...pt, rot: (leg.direction + delta * turn + 360) % 360 };
}

type State = Span["state"];
function status(views: View[], p: Pt): State {
  let bits = 0;
  for (const view of views) {
    const dx = p.x - view.actor.x,
      dy = p.y - view.actor.y;
    if (!(bits & 2) && view.radius > 0 && dx * dx + dy * dy <= view.radius * view.radius) bits |= 2;
    if (!(bits & 1) && visible(view, p)) bits |= 1;
    if (bits === 3) break;
  }
  return bits as State;
}
function enemies(scene: Scene, actors: Actor[]) {
  return actors.filter((a) => a.kind === "enemy" && a.active).map((a) => viewFor(scene, a));
}
export function sense(scene: Scene, frame: Frame, point: Pt): State {
  return status(enemies(scene, frame.actors), point);
}

function analyzeRoute(route: Route, views: View[], scale: number): Result {
  let offset = 0;
  const spans: Span[] = [],
    totals = [0, 0, 0, 0];
  const pts = route.points;
  for (let j = 1; j < pts.length; ++j) {
    const a = pts[j - 1],
      b = pts[j],
      length = distance(a, b);
    if (!length) continue;
    // Intersect sight boundaries and hearing circles before sampling interval
    // interiors. This preserves short visible sections missed by fixed strides.
    const cuts = [0, length];
    for (const view of views) cutsFor(view, a, b, cuts);
    cuts.sort((x, y) => x - y);
    for (let k = 1; k < cuts.length; k++) {
      const l = cuts[k - 1],
        r = cuts[k];
      if (r <= l) continue;
      const state = status(views, mix(a, b, (l + r) / (2 * length)));
      const from = offset + l * scale,
        to = offset + r * scale;
      const last = spans[spans.length - 1];
      if (last && last.state === state) last.to = to;
      else spans.push({ from, to, state });
      totals[state] += to - from;
    }
    offset += length * scale;
  }
  return { id: route.id, length: offset, totals, spans };
}

interface Prepared {
  actors: Actor[];
  paths: Map<Actor, Patrol>;
  frame?: Frame;
  time?: number;
  heat?: View[][];
}
const prepared = new WeakMap<Scene, Prepared>();
function setup(scene: Scene): Prepared {
  const cached = prepared.get(scene);
  if (cached) return cached;
  const actors = scene.data.actors.filter((actor) => actor.active);
  const routes = new Map(scene.data.routes.map((route) => [route.id, route]));
  const paths = new Map<Actor, Patrol>();
  for (const a of actors) {
    if (!a.patrol || a.kind !== "enemy") continue;
    const route = routes.get(a.patrol);
    const path = route && preparePatrol(a, route, scene.scale);
    if (path) paths.set(a, path);
  }
  const entry = { actors, paths };
  prepared.set(scene, entry);
  return entry;
}
function positions(entry: Prepared, time: number) {
  return entry.actors.map((actor) => {
    const path = entry.paths.get(actor);
    return path ? patrolAt(actor, path, time) : actor;
  });
}

/** Advance patrols without recomputing exposure for every route. */
export function actorsAt(scene: Scene, time: number) {
  const entry = setup(scene);
  return entry.paths.size ? positions(entry, time) : entry.actors;
}

/** Results describe the field at the specified instant. Totals are disjoint:
 * [neither, only seen, only heard, both], in metres. Layer toggles never alter
 * perception. Use sense() at the animated position for live playback. */
export function analyze(scene: Scene, time: number): Frame {
  const entry = setup(scene);
  if (entry.frame && (!entry.paths.size || entry.time === time)) return entry.frame;
  const actors = positions(entry, time),
    views = enemies(scene, actors);
  const results = scene.data.routes.map((route) => analyzeRoute(route, views, scene.scale));
  entry.time = time;
  return (entry.frame = { actors, results });
}

/** Midpoint integration while the player and all patrols move together.
 * Static frames use the exact polyline intervals; sampling never mutates playback.
 */
export function traversal(scene: Scene, route: Route) {
  const entry = setup(scene);
  const fixed = analyze(scene, 0).results.find((result) => result.id === route.id);
  if (!fixed) return;
  if (!entry.paths.size) return { result: fixed, samples: 0 };
  const duration = fixed.length / scene.speed;
  const samples = Math.min(600, Math.max(1, Math.ceil(duration * 20)));
  const totals = [0, 0, 0, 0],
    spans: Span[] = [];
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const point = atDistance(route, t * fixed.length, scene.scale);
    const views = enemies(scene, positions(entry, duration * t));
    const state = status(views, point);
    const from = (fixed.length * i) / samples,
      to = (fixed.length * (i + 1)) / samples;
    totals[state] += to - from;
    const last = spans[spans.length - 1];
    if (last?.state === state) last.to = to;
    else spans.push({ state, from, to });
  }
  return { result: { id: route.id, length: fixed.length, totals, spans }, samples };
}

type Probe = {
  distance: number;
  angle: number;
  state: "visible" | "blocked" | "far" | "outside";
  hit?: number;
  blocker?: string;
};
export function probe(scene: Scene, observer: Actor, point: Pt): Probe {
  const view = viewFor(scene, observer);
  const d = distance(observer, point),
    m = d * scene.scale;
  const angle = d ? relative(heading(observer, point) - observer.rot) : 0;
  const dx = (point.x - observer.x) / (d || 1),
    dy = (point.y - observer.y) / (d || 1);
  const info: { blocker?: string } = {};
  const hit = d && view.cast(dx, dy, d, info);
  const state =
    Math.abs(angle) > observer.fov / 2 + 1e-9 ? "outside" : d > view.range ? "far" : hit < d ? "blocked" : "visible";
  return { distance: m, angle, state, ...(hit < d ? { hit: hit * scene.scale, ...info } : {}) };
}

/** Sample at the requested radius. Corner rays capture small gaps, and a
 * binary search refines the edge where the sample circle itself crosses a wall. */
export function sightAngles(scene: Scene, observer: Actor, metres: number) {
  const view = viewFor(scene, observer);
  const half = observer.fov / 2,
    r = metres / scene.scale;
  const see = (angle: number) => {
    const d = (observer.rot + angle) * radians;
    return r <= view.range && view.cast(Math.cos(d), Math.sin(d), r) >= r;
  };
  const steps = Math.max(1, Math.ceil(observer.fov * 4));
  const cuts = Array.from({ length: steps + 1 }, (_, i) => -half + (observer.fov * i) / steps);
  cuts.push(...view.angles);
  cuts.sort((a, b) => a - b);
  const result: { from: number; to: number; visible: boolean }[] = [];
  let left = -half,
    last = left,
    open = see(left);
  for (let j = 1; j < cuts.length; ++j) {
    if (cuts[j] <= cuts[j - 1]) continue;
    const mid = (cuts[j - 1] + cuts[j]) / 2;
    const state = see(mid);
    if (state !== open) {
      let lo = last,
        hi = mid;
      for (let k = 0; k < 18; k++) {
        const m = (lo + hi) / 2;
        if (see(m) === state) hi = m;
        else lo = m;
      }
      const edge = (lo + hi) / 2;
      if (edge - left > 1e-5) result.push({ from: left, to: edge, visible: open });
      left = edge;
      open = state;
    }
    last = mid;
  }
  if (half > left) result.push({ from: left, to: half, visible: open });
  return result;
}

/** Fixed samples over the requested time window. A guard seeing and hearing
 * the same point counts once. Duration is the union, never over the window. */
export function heatAt(scene: Scene, point: Pt) {
  const entry = setup(scene);
  const seconds = scene.data.heatSeconds;
  if (!entry.heat) {
    const samples = entry.paths.size ? Math.max(2, Math.min(48, Math.ceil(seconds * 2))) : 1;
    entry.heat = Array.from({ length: samples }, (_, i) =>
      enemies(scene, positions(entry, ((i + 0.5) * seconds) / samples)),
    );
  }
  let covered = 0,
    peak = 0;
  for (const views of entry.heat) {
    let count = 0;
    for (const view of views) {
      const dx = point.x - view.actor.x,
        dy = point.y - view.actor.y;
      if ((view.radius > 0 && dx * dx + dy * dy <= view.radius * view.radius) || visible(view, point)) count++;
    }
    if (count) covered++;
    peak = Math.max(peak, count);
  }
  return { seconds: (seconds * covered) / entry.heat.length, peak, samples: entry.heat.length };
}
