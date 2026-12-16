import { levelStep } from "../grid";
import { outline } from "../vectors";
import type { Actor, Pt, Scene } from "./types";

/** All positions and stroke widths in world units. Heights in metres. */
export interface Wall {
  points: Pt[];
  closed: boolean;
  radius: number;
  height: number;
  filled: boolean;
  name: string;
}
export const radians = Math.PI / 180;
export const relative = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
export const distance = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const mix = (a: Pt, b: Pt, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const heading = (a: Pt, b: Pt) => Math.atan2(b.y - a.y, b.x - a.x) / radians;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface Solid extends Box {
  wall: Wall;
  // Either a filled grid rectangle or a round-ended vector stroke.
  edge?: { a: Pt; b: Pt; ux: number; uy: number; length: number };
}
interface Branch extends Box {
  height: number;
  items?: Solid[];
  left?: Branch;
  right?: Branch;
}
interface Mesh {
  walls: Wall[];
  root?: Branch;
  filled: Wall[];
}
// Dragging an actor replaces the analysis data on every pointer move, while
// the editor keeps these immutable floor snapshots until returning to Draw.
type FloorSnapshot = Pick<Scene, "vectors" | "legend" | "wallHeight">;
const cache = new WeakMap<Scene["cells"], FloorSnapshot & { mesh: Mesh }>();

function corners(box: Box) {
  const { x0, y0, x1, y1 } = box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** Merge contiguous wall cells into runs to avoid casting against internal seams. */
function build(scene: Scene): Mesh {
  const materials = new Map<string, { height: number; name: string }>();
  for (const entry of scene.legend) {
    if (entry.role === "wall")
      materials.set(entry.color.toLowerCase(), {
        height: entry.height ?? scene.wallHeight,
        name: entry.name,
      });
  }
  const walls: Wall[] = [],
    solids: Solid[] = [],
    filled: Wall[] = [];
  const cells = scene.cells.filter((c) => materials.has(c.color.toLowerCase()));
  cells.sort((a, b) => a.k - b.k || a.j - b.j || a.i - b.i);
  const rows = new Map<string, Solid>();
  for (let index = 0; index < cells.length; ) {
    const c = cells[index++],
      step = levelStep(c.k);
    const color = c.color.toLowerCase(),
      material = materials.get(color)!;
    let end = c.i + 1;
    while (index < cells.length) {
      const next = cells[index];
      if (next.k !== c.k || next.j !== c.j || next.i !== end || next.color.toLowerCase() !== color) break;
      index++;
      end++;
    }
    const key = [c.k, c.i, end, color].join("/");
    const above = rows.get(key);
    if (above && above.y1 === c.j * step) {
      above.y1 = (c.j + 1) * step;
      above.wall.points = corners(above);
      continue;
    }
    const box = { x0: c.i * step, y0: c.j * step, x1: end * step, y1: (c.j + 1) * step };
    const wall = { points: corners(box), closed: true, radius: 0, ...material, filled: true };
    const solid = { ...box, wall };
    walls.push(wall);
    solids.push(solid);
    rows.set(key, solid);
  }
  for (const vector of scene.vectors) {
    const material = materials.get(vector.color.toLowerCase());
    if (!material) continue;
    const { pts, closed } = outline(vector);
    const radius = vector.width / 2;
    const wall = { points: pts, closed, radius, ...material, filled: closed && vector.fill };
    walls.push(wall);
    if (wall.filled) filled.push(wall);
    for (let i = 0; i < pts.length - (closed ? 0 : 1); ++i) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length],
        length = distance(a, b);
      const ux = length ? (b.x - a.x) / length : 1,
        uy = length ? (b.y - a.y) / length : 0;
      solids.push({
        x0: Math.min(a.x, b.x) - radius,
        y0: Math.min(a.y, b.y) - radius,
        x1: Math.max(a.x, b.x) + radius,
        y1: Math.max(a.y, b.y) + radius,
        wall,
        edge: { a, b, ux, uy, length },
      });
    }
  }
  return { walls, root: solids.length ? branch(solids) : undefined, filled };
}
function mesh(scene: Scene) {
  const { cells, vectors, legend, wallHeight } = scene;
  const existing = cache.get(cells);
  if (existing && existing.vectors === vectors && existing.legend === legend && existing.wallHeight === wallHeight)
    return existing.mesh;
  const data = build(scene);
  cache.set(cells, { vectors, legend, wallHeight, mesh: data });
  return data;
}
export function wallPolygons(scene: Scene): Wall[] {
  return mesh(scene).walls;
}

function branch(items: Solid[]): Branch {
  const b: Branch = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, height: 0 };
  for (const it of items) {
    b.x0 = Math.min(b.x0, it.x0);
    b.x1 = Math.max(b.x1, it.x1);
    b.y0 = Math.min(b.y0, it.y0);
    b.y1 = Math.max(b.y1, it.y1);
    b.height = Math.max(b.height, it.wall.height);
  }
  if (items.length <= 8) {
    b.items = items;
    return b;
  }
  const horizontal = b.x1 - b.x0 >= b.y1 - b.y0;
  items.sort(horizontal ? (p, q) => p.x0 + p.x1 - q.x0 - q.x1 : (p, q) => p.y0 + p.y1 - q.y0 - q.y1);
  const mid = Math.floor(items.length / 2);
  b.left = branch(items.slice(0, mid));
  b.right = branch(items.slice(mid));
  return b;
}

function inside(p: Pt, polygon: Pt[]) {
  let contained = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) contained = !contained;
  }
  return contained;
}

// Ray direction is a unit vector. All intersection routines return world distance.
function slab(x: number, y: number, dx: number, dy: number, w: number, h: number) {
  let lo = 0,
    hi = Infinity;
  if (dx === 0) {
    if (x < 0 || x > w) return Infinity;
  } else {
    const a = -x / dx,
      b = (w - x) / dx;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.max(a, b);
  }
  if (dy === 0) {
    if (y < 0 || y > h) return Infinity;
  } else {
    const a = -y / dy,
      b = (h - y) / dy;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  // Snapped actors often sit exactly on a wall face. An outward ray
  // touching the wall only at its origin should not blind the entire actor.
  return hi > 0 && lo <= hi ? lo : Infinity;
}
function boxHit(b: Box, p: Pt, dx: number, dy: number) {
  return slab(p.x - b.x0, p.y - b.y0, dx, dy, b.x1 - b.x0, b.y1 - b.y0);
}
function disk(x: number, y: number, dx: number, dy: number, r: number) {
  const dot = x * dx + y * dy,
    cross = x * dy - y * dx;
  const disc = r * r - cross * cross;
  if (disc < 0) return Infinity;
  const span = Math.sqrt(disc);
  return dot >= span ? Infinity : Math.max(0, -dot - span);
}
function hit(item: Solid, p: Pt, dx: number, dy: number) {
  if (!item.edge) return boxHit(item, p, dx, dy);
  const { a, ux, uy, length } = item.edge,
    r = item.wall.radius;
  const x = (p.x - a.x) * ux + (p.y - a.y) * uy;
  const y = (p.y - a.y) * ux - (p.x - a.x) * uy;
  const u = dx * ux + dy * uy,
    v = dy * ux - dx * uy;
  return Math.min(slab(x, y + r, u, v, length, 2 * r), disk(x, y, u, v, r), disk(x - length, y, u, v, r));
}

function nearest(
  b: Branch,
  actor: Pt & { eye: number },
  dx: number,
  dy: number,
  limit: number,
  info?: { blocker?: string },
): number {
  if (b.height < actor.eye || boxHit(b, actor, dx, dy) >= limit) return limit;
  if (b.items) {
    for (const item of b.items) {
      if (item.wall.height < actor.eye) continue;
      const next = hit(item, actor, dx, dy);
      if (next < limit) {
        limit = next;
        if (info) info.blocker = item.wall.name;
      }
    }
    return limit;
  }
  limit = nearest(b.left!, actor, dx, dy, limit, info);
  return nearest(b.right!, actor, dx, dy, limit, info);
}

/** Movement clearance includes low cover. Returns distance in world units. */
export function floorCast(scene: Scene, at: Pt, dir: Pt) {
  const { root, filled } = mesh(scene);
  if (filled.some((w) => inside(at, w.points))) return 0;
  return root ? nearest(root, { x: at.x, y: at.y, eye: 0 }, dir.x, dir.y, Infinity) : Infinity;
}

export interface View {
  actor: Actor;
  range: number;
  radius: number;
  /** Relative angular events at corners and capsule tangencies. */
  angles: number[];
  obstacles: Solid[];
  cast(dx: number, dy: number, limit: number, info?: { blocker?: string }): number;
}

function makeView(scene: Scene, actor: Actor): View {
  const { root, filled } = mesh(scene);
  const range = actor.range / scene.scale,
    radius = (scene.radius * actor.hearing) / scene.scale;
  const embedded = filled.find((w) => w.height >= actor.eye && inside(actor, w.points));
  const cast = (dx: number, dy: number, limit: number, info?: { blocker?: string }) => {
    if (!embedded) return root ? nearest(root, actor, dx, dy, limit, info) : limit;
    if (info) info.blocker = embedded.name;
    return 0;
  };
  let angles: number[] = [],
    obstacles: Solid[] = [];
  function add(p: Pt, radius: number) {
    const center = heading(actor, p);
    const d = distance(actor, p);
    const tangent = radius && d > radius ? Math.asin(radius / d) / radians : 0;
    for (const angle of tangent ? [center - tangent, center + tangent] : [center]) {
      const rel = relative(angle - actor.rot);
      if (Math.abs(rel) < actor.fov / 2) angles.push(rel);
    }
  }
  function collect(b: Branch) {
    if (
      b.height < actor.eye ||
      b.x1 < actor.x - range ||
      b.y1 < actor.y - range ||
      b.x0 > actor.x + range ||
      b.y0 > actor.y + range ||
      obstacles.length > 2048
    )
      return;
    if (b.items) {
      for (const obj of b.items) {
        if (obj.wall.height < actor.eye) continue;
        const x = Math.max(0, obj.x0 - actor.x, actor.x - obj.x1),
          y = Math.max(0, obj.y0 - actor.y, actor.y - obj.y1);
        if (x * x + y * y > range * range) continue;
        obstacles.push(obj);
        if (obj.edge) {
          add(obj.edge.a, obj.wall.radius);
          add(obj.edge.b, obj.wall.radius);
        } else for (const p of obj.wall.points) add(p, 0);
      }
    } else {
      collect(b.left!);
      collect(b.right!);
    }
  }
  // Heat probes need a point query only, not a full visibility polygon.
  let built = false;
  function ensureOutline() {
    if (built) return;
    if (root && !embedded) collect(root);
    // Highly detailed imported images can have hundreds of thousands of edges.
    // A uniform fallback still uses the complete tree to test visibility.
    if (obstacles.length > 2048) {
      obstacles = [];
      angles = Array.from({ length: 720 }, (_, i) => actor.fov * (i / 720 - 0.5));
    } else {
      angles = [...new Set(angles)].sort((a, b) => a - b);
    }
    built = true;
  }
  return {
    actor,
    range,
    radius,
    cast,
    get angles() {
      ensureOutline();
      return angles;
    },
    get obstacles() {
      ensureOutline();
      return obstacles;
    },
  };
}
const viewCache = new WeakMap<Scene, WeakMap<Actor, View>>();
export function viewFor(scene: Scene, actor: Actor) {
  let map = viewCache.get(scene);
  if (!map) {
    map = new WeakMap();
    viewCache.set(scene, map);
  }
  let view = map.get(actor);
  if (!view) {
    view = makeView(scene, actor);
    map.set(actor, view);
  }
  return view;
}

export function visible(view: View, p: Pt) {
  const a = view.actor,
    dx = p.x - a.x,
    dy = p.y - a.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > view.range) return false;
  if (d === 0) return true;
  if (Math.abs(relative(Math.atan2(dy, dx) / radians - a.rot)) > a.fov / 2 + 1e-9) return false;
  return view.cast(dx / d, dy / d, d) >= d;
}

/** Distances along a straight route leg where perception can change. */
export function cutsFor(view: View, start: Pt, end: Pt, cuts: number[]) {
  const { actor, radius, range } = view;
  const length = distance(start, end);
  if (length === 0) return;
  const dx = (end.x - start.x) / length,
    dy = (end.y - start.y) / length;
  const x = actor.x - start.x,
    y = actor.y - start.y;
  const along = x * dx + y * dy,
    across = x * dy - y * dx;
  const off = Math.max(0, -along, along - length);
  const square = across * across + off * off;
  const add = (t: number) => {
    if (t > 0 && t < length) cuts.push(t);
  };
  for (const r of [radius, range]) {
    if (square > r * r) continue;
    const half = Math.sqrt(Math.max(0, r * r - across * across));
    add(along - half);
    add(along + half);
  }
  if (square > range * range) return;
  const ray = (angle: number) => {
    const theta = (actor.rot + angle) * radians;
    const ux = Math.cos(theta),
      uy = Math.sin(theta);
    const cross = dx * uy - dy * ux;
    if (!cross) return;
    const r = across / cross;
    if (r >= 0 && r <= range) add((x * uy - y * ux) / cross);
  };
  ray(-actor.fov / 2);
  ray(actor.fov / 2);
  // A leg through the observer changes its bearing discontinuously.
  if (Math.abs(across) <= 1e-10 * length) add(along);
  for (const angle of view.angles) ray(angle);
  // A leg entering a solid changes visibility at the surface itself.
  for (const wall of view.obstacles) {
    if (boxHit(wall, start, dx, dy) > length) continue;
    add(hit(wall, start, dx, dy));
    add(length - hit(wall, end, -dx, -dy));
  }
}
