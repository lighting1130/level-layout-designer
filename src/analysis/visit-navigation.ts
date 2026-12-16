import { distance, floorCast, wallPolygons, type Wall } from "./geometry";
import type { Pt, Scene } from "./types";

export interface Navigator {
  clear(from: Pt, to: Pt): boolean;
  /** World coordinates. Excludes the start; includes the exact reachable goal. */
  path(from: Pt, to: Pt): Pt[] | undefined;
}

const cache = new WeakMap<Wall[], { scale: number; nav: Navigator }>();

// The planner is shared by all agents, seeds and stages on this immutable floor.
// The mesh identity changes when the editor updates cells, vectors or materials.
export function navigatorFor(scene: Scene): Navigator {
  const walls = wallPolygons(scene);
  const existing = cache.get(walls);
  if (existing && existing.scale === scene.scale) return existing.nav;
  const nav = buildNavigator(scene, walls);
  cache.set(walls, { scale: scene.scale, nav });
  return nav;
}

function corners(wall: Wall, add: (p: Pt, dx: number, dy: number) => void) {
  const { points, closed } = wall;
  const n = points.length;
  // Offset along the intersection of adjacent edge normals. This also
  // works for oblique walls, unlike axis-aligned bounding-box waypoints.
  for (let i = 0; i < n; i++) {
    const p = points[i],
      a = points[(i + n - 1) % n],
      b = points[(i + 1) % n];
    const prev = i || closed ? distance(p, a) : 0;
    const next = i < n - 1 || closed ? distance(p, b) : 0;
    const ax = prev ? (p.x - a.x) / prev : 0,
      ay = prev ? (p.y - a.y) / prev : 0;
    const bx = next ? (b.x - p.x) / next : 0,
      by = next ? (b.y - p.y) / next : 0;
    const divisor = 1 + ax * bx + ay * by;
    for (const sign of [-1, 1]) {
      if (!prev && !next) {
        add(p, sign, 1);
        add(p, sign, -1);
      } else if (!prev || !next || divisor < 0.12) {
        // Two waypoints straddle a round line cap or a nearly folded tip.
        if (prev) add(p, ax + sign * ay, ay - sign * ax);
        if (next) add(p, -bx + sign * by, -by - sign * bx);
      } else if (Math.abs(ax * by - ay * bx) > 1e-8) {
        add(p, (sign * (ay + by)) / divisor, (-sign * (ax + bx)) / divisor);
      }
    }
  }
}

interface Node extends Pt {
  // Only expanded corners need links. Coordinates never move between runs.
  links?: Uint8Array;
}
const maxNodes = 448;

function buildNavigator(scene: Scene, walls: Wall[]): Navigator {
  const margin = 0.15 / scene.scale;
  const free = (p: Pt) => floorCast(scene, p, { x: 1, y: 0 }) > 0 && floorCast(scene, p, { x: -1, y: 0 }) > 0;
  // Cast the full segment, including the far endpoint. Eye-height visibility
  // would let a pursuer walk through low counters. Testing only waypoints
  // would let it cut across thin walls and diagonal corners.
  const clear = (a: Pt, b: Pt) => {
    const d = distance(a, b);
    return d ? floorCast(scene, a, { x: (b.x - a.x) / d, y: (b.y - a.y) / d }) > d : free(a);
  };

  function makeNodes(obstacles: Wall[]) {
    const nodes: Node[] = [];
    const added = new Set<string>();
    for (const wall of obstacles) {
      if (nodes.length >= maxNodes) break;
      const start = nodes.length;
      corners(wall, (p, dx, dy) => {
        for (const pad of [margin, margin / 8, margin / 64]) {
          const offset = wall.radius + pad;
          const node = { x: p.x + dx * offset, y: p.y + dy * offset };
          const key = node.x + "," + node.y;
          if (added.has(key)) break;
          if (!free(node)) continue;
          // Ellipses and arcs have dense display tessellation. Cull a
          // redundant intermediate waypoint only after testing its chord.
          if (wall.points.length >= 24 && nodes.length >= start + 2) {
            const before = nodes[nodes.length - 2];
            if (distance(before, node) < margin * 8 && clear(before, node)) nodes.pop();
          }
          nodes.push(node);
          added.add(key);
          break;
        }
      });
    }
    return nodes;
  }

  let shared: Node[] | undefined;
  const detailed = walls.reduce((n, w) => n + w.points.length * (w.filled ? 1 : 2), 0) > maxNodes;
  const localGraphs = new Map<string, Node[]>();
  function candidates(a: Pt, b: Pt) {
    if (!detailed) return (shared ??= makeNodes(walls));
    // The same cell pair always uses the same obstacle order: neither RNG
    // nor which agent requested a path first can change the chosen detour.
    const tile = 6 / scene.scale;
    const snap = (p: Pt) => ({ x: Math.round(p.x / tile) * tile, y: Math.round(p.y / tile) * tile });
    a = snap(a);
    b = snap(b);
    const key = [a.x, a.y, b.x, b.y].join("/");
    const cached = localGraphs.get(key);
    if (cached) return cached;
    // Bound work on large imported floors. Keep the local obstacles' corners,
    // while still testing every edge against the complete collision mesh.
    const ordered = walls
      .map((wall) => {
        // Lower-bound travel to the wall box. A long partition still has
        // priority even when both of its ends lie far from the local chase.
        let x0 = Infinity,
          y0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity;
        for (const p of wall.points) {
          x0 = Math.min(x0, p.x);
          y0 = Math.min(y0, p.y);
          x1 = Math.max(x1, p.x);
          y1 = Math.max(y1, p.y);
        }
        const gap = (p: Pt) => Math.hypot(Math.max(x0 - p.x, p.x - x1, 0), Math.max(y0 - p.y, p.y - y1, 0));
        return { wall, score: gap(a) + gap(b) };
      })
      .sort((a, b) => a.score - b.score);
    const nodes = makeNodes(ordered.map((entry) => entry.wall));
    if (localGraphs.size >= 8) localGraphs.delete(localGraphs.keys().next().value!);
    localGraphs.set(key, nodes);
    return nodes;
  }

  function path(from: Pt, to: Pt): Pt[] | undefined {
    if (!free(from) || !free(to)) return;
    if (!distance(from, to)) return [];
    if (clear(from, to)) return [{ x: to.x, y: to.y }];
    const nodes = candidates(from, to),
      n = nodes.length;
    // A* on the visibility graph. Source and target are attached per query,
    // static edges are built lazily and reused as the player moves.
    const cost = new Float64Array(n).fill(Infinity);
    const estimate = new Float64Array(n);
    const closed = new Uint8Array(n);
    const parent = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      const p = nodes[i];
      if (clear(from, p)) cost[i] = distance(from, p);
      estimate[i] = distance(p, to);
    }
    for (;;) {
      let best = Infinity,
        k = -1;
      for (let i = 0; i < n; i++) {
        if (!closed[i] && cost[i] + estimate[i] < best) {
          best = cost[i] + estimate[i];
          k = i;
        }
      }
      if (k < 0) return;
      const current = nodes[k];
      if (clear(current, to)) {
        const result: Pt[] = [{ x: to.x, y: to.y }];
        for (let i = k; i >= 0; i = parent[i]) {
          const { x, y } = nodes[i];
          if (distance(from, nodes[i]) && distance(nodes[i], to)) result.push({ x, y });
        }
        return result.reverse();
      }
      closed[k] = 1;
      // 0 unknown, 1 blocked, 2 clear. Test only edges that improve a route.
      const links = (current.links ??= new Uint8Array(n));
      for (let j = 0; j < n; j++) {
        if (closed[j] || links[j] === 1 || cost[k] >= cost[j]) continue;
        const next = cost[k] + distance(current, nodes[j]);
        if (next >= cost[j]) continue;
        if (!links[j]) links[j] = clear(current, nodes[j]) ? 2 : 1;
        if (links[j] === 1) continue;
        cost[j] = next;
        parent[j] = k;
      }
    }
  }
  return { clear, path };
}
