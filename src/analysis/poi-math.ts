import type { MapIcon } from "../icons";
import type { CrossSection, PacingEvent, PoiData, Quality, Region } from "./poi-data";
import { floorCast } from "./geometry";
import type { Pt, Result, Route, Scene } from "./types";

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Pt, b: Pt, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const centre = (r: Region) => lerp(r.a, r.b, 0.5);
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const diff = (a: Pt, b: Pt) => ({ x: a.x - b.x, y: a.y - b.y });
export function box(r: Pick<Region, "a" | "b">) {
  return {
    x: Math.min(r.a.x, r.b.x),
    y: Math.min(r.a.y, r.b.y),
    w: Math.abs(r.a.x - r.b.x),
    h: Math.abs(r.a.y - r.b.y),
  };
}

export function inside(r: Region, p: Pt, margin = 0) {
  const b = box(r);
  return p.x >= b.x - margin && p.x <= b.x + b.w + margin && p.y >= b.y - margin && p.y <= b.y + b.h + margin;
}

export function qualityOf(data: PoiData, ic: MapIcon): Quality {
  if (ic.id && Object.prototype.hasOwnProperty.call(data.loot, ic.id)) return data.loot[ic.id];
  return ["item", "chest", "heal", "key"].includes(ic.kind) ? "common" : "none";
}

export function areaStats(data: PoiData, icons: MapIcon[], scale: number, region?: Region) {
  let doors = 0;
  const loot = { common: 0, rare: 0, epic: 0 };
  for (const ic of icons) {
    if (region && !inside(region, ic)) continue;
    if (ic.kind === "door" || ic.kind === "locked") doors++;
    const q = qualityOf(data, ic);
    if (q !== "none") loot[q]++;
  }
  const b = region && box(region);
  const total = loot.common + loot.rare + loot.epic,
    area = b ? b.w * b.h * scale * scale : 0;
  return { doors, loot, total, area, density: area > 0 ? (total * 100) / area : null };
}

/** Closest point along a route, optionally restricted to the portion inside a POI.
 *  The tie-break for repeated visits is earliest chainage, in world units. */
export function closest(route: Route, p: Pt, limit?: Region) {
  let best: { along: number; d: number; normal: Pt } | undefined;
  let along = 0;
  const b = limit && box(limit);
  for (let j = 1; j < route.points.length; j++) {
    const a = route.points[j - 1],
      v = diff(route.points[j], a),
      length = Math.hypot(v.x, v.y);
    if (!length) continue;
    let lo = 0,
      hi = 1;
    if (b) {
      for (const k of ["x", "y"] as const) {
        const min = b[k],
          max = min + (k === "x" ? b.w : b.h);
        if (!v[k]) {
          if (a[k] < min || a[k] > max) hi = -1;
        } else {
          const u = (min - a[k]) / v[k],
            z = (max - a[k]) / v[k];
          lo = Math.max(lo, Math.min(u, z));
          hi = Math.min(hi, Math.max(u, z));
        }
      }
    }
    if (lo <= hi) {
      const t = Math.max(lo, Math.min(hi, dot(diff(p, a), v) / (length * length)));
      const d = dist(lerp(a, route.points[j], t), p);
      if (!best || d < best.d) best = { d, along: along + length * t, normal: { x: -v.y / length, y: v.x / length } };
    }
    along += length;
  }
  return best;
}

export function pointAt(route: Route, fraction: number): Pt | null {
  const p = route.points;
  let length = 0;
  for (let j = 1; j < p.length; j++) length += dist(p[j - 1], p[j]);
  let left = length * fraction;
  for (let j = 1; j < p.length; j++) {
    const d = dist(p[j - 1], p[j]);
    if (d > 0 && left <= d) return lerp(p[j - 1], p[j], left / d);
    left -= d;
  }
  return p[p.length - 1] ?? null;
}

/** Model a relative tension score, not sampled gameplay. Integrate overlaps
 *  instead of taking snapshots so that short exposed intervals also contribute. */
export function curve(result: Result, events: PacingEvent[]) {
  if (!(result.length > 0)) return [];
  const weights = [10, 75, 45, 95];
  const scores = Array.from({ length: 81 }, (_, i) => {
    const at = i / 80;
    const lo = Math.max(0, at - 0.035) * result.length;
    const hi = Math.min(1, at + 0.035) * result.length;
    let sum = 0;
    for (const s of result.spans) sum += Math.max(0, Math.min(hi, s.to) - Math.max(lo, s.from)) * weights[s.state];
    const base = sum / (hi - lo);
    let mark: PacingEvent | undefined,
      gap = 0.1;
    for (const e of events) {
      const delta = Math.abs(e.at - at);
      if (delta < gap) {
        gap = delta;
        mark = e;
      }
    }
    return { at, score: mark ? mark.score + (base - mark.score) * (gap / 0.1) : base };
  });
  return [...scores.filter((s) => !events.some((e) => Math.abs(e.at - s.at) < 1e-6)), ...events].sort(
    (a, b) => a.at - b.at,
  );
}

/** Opposite wall casts include low obstacles, unlike eye-height visibility. */
export function clearance({ at, axis }: CrossSection, scene: Scene) {
  const left = floorCast(scene, at, { x: -axis.x, y: -axis.y });
  const right = floorCast(scene, at, axis);
  if (!Number.isFinite(left + right)) return null;
  const point = (d: number) => ({ x: at.x + axis.x * d, y: at.y + axis.y * d });
  return { a: point(-left), b: point(right), width: (left + right) * scene.scale };
}

/** Probe door markers horizontally and vertically and keep the narrower
 *  enclosed opening. Manual probes handle diagonal walls and irregular layouts. */
export function doorChecks(scene: Scene, limit: number) {
  const sections: CrossSection[] = [];
  for (const ic of scene.icons) {
    if (ic.kind !== "door" && ic.kind !== "locked") continue;
    if (sections.length >= limit) break;
    const at = { x: ic.x, y: ic.y };
    let best = Infinity,
      axis: Pt | undefined;
    for (const d of [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ]) {
      const sample = clearance({ at, axis: d }, scene);
      if (sample && sample.width < best) {
        best = sample.width;
        axis = d;
      }
    }
    if (axis) sections.push({ at, axis });
  }
  return sections;
}

/** A bounded sample along the route. Report just the tightest cross-section
 *  of each continuous run of narrow probes, not hundreds of near-duplicates. */
export function bottlenecks(scene: Scene, route: Route, limit: number) {
  const pts = route.points;
  let length = 0;
  for (let i = 1; i < pts.length; ++i) length += dist(pts[i - 1], pts[i]);
  const diameter = scene.data.poi.diameter;
  const count = Math.max(1, Math.min(768, Math.ceil((length * scene.scale) / (diameter * 0.5))));
  const step = length / count;
  const sections: CrossSection[] = [];
  let hit: CrossSection | null = null,
    min = Infinity,
    sample = 0,
    pos = 0,
    valid = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i],
      len = dist(a, b);
    if (len === 0) continue;
    const axis = { x: (a.y - b.y) / len, y: (b.x - a.x) / len };
    while (sample < count && (sample + 0.5) * step < pos + len) {
      const at = lerp(a, b, ((sample++ + 0.5) * step - pos) / len);
      const value = clearance({ at, axis }, scene);
      if (value) valid++;
      if (value && value.width < diameter) {
        if (value.width < min) {
          hit = { at, axis };
          min = value.width;
        }
      } else if (hit) {
        if (sections.length < limit) sections.push(hit);
        hit = null;
        min = Infinity;
      }
    }
    pos += len;
  }
  if (hit && sections.length < limit) sections.push(hit);
  return { sections, count, valid, spacing: step * scene.scale };
}
