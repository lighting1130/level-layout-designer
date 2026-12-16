import type { Camera } from "../camera";
import { distance, mix, radians, viewFor, type View } from "./geometry";
import { inks, type Actor, type Frame, type Pt, type Scene } from "./types";

type Context = CanvasRenderingContext2D;
type HeatProbe = (scene: Scene, point: Pt) => { seconds: number; peak: number };

const enemyInk = "#ef705d",
  observerInk = "#5fd5bc",
  soundInk = "#b58af0";
const ink = "#17222e";
const tau = Math.PI * 2;
function circle(ctx: Context, p: Pt, radius: number) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, tau);
  ctx.closePath();
}
function poly(ctx: Context, points: Pt[], closed = false) {
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!i) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  if (closed) ctx.closePath();
}

interface Silhouette {
  rim: Pt[];
  visible: Pt[];
  blocked: boolean;
}
const silhouettes = new WeakMap<View, Silhouette>();
function silhouette(view: View) {
  const saved = silhouettes.get(view);
  if (saved) return saved;
  const { actor, range } = view;
  const half = actor.fov / 2;
  const steps = Math.max(24, Math.ceil(actor.fov * 1.5));
  const rays = Array.from({ length: steps + 1 }, (_, i) => (actor.fov * i) / steps - half);
  // Cast immediately to either side of corners to capture sharp silhouettes.
  // Very detailed traced floors fall back to uniformly distributed rays.
  if (view.angles.length <= 700) {
    for (const angle of view.angles) rays.push(Math.max(-half, angle - 0.00001), Math.min(half, angle + 0.00001));
    rays.sort((a, b) => a - b);
  }
  const data: Silhouette = { rim: [], visible: [], blocked: false };
  for (const angle of rays) {
    const theta = (actor.rot + angle) * radians,
      x = Math.cos(theta),
      y = Math.sin(theta);
    const reach = view.cast(x, y, range);
    if (reach < range) data.blocked = true;
    data.rim.push({ x: actor.x + x * range, y: actor.y + y * range });
    data.visible.push({ x: actor.x + x * reach, y: actor.y + y * reach });
  }
  silhouettes.set(view, data);
  return data;
}
const screen = (cam: Camera, pt: Pt) => cam.worldToScreen(pt.x, pt.y);
function cone(ctx: Context, cam: Camera, view: View) {
  const player = view.actor.kind === "observer",
    center = screen(cam, view.actor);
  if (view.range * cam.zoom < 1) return;
  const shape = silhouette(view),
    points = shape.visible.map((p) => screen(cam, p));
  const full = view.actor.fov >= 360;
  if (player && shape.blocked) {
    const rim = shape.rim.map((p) => screen(cam, p));
    poly(ctx, [...rim, ...points.slice().reverse()], true);
    ctx.fillStyle = "rgba(135,161,197,0.27)";
    ctx.fill();
    poly(ctx, full ? rim : [center, ...rim, center]);
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = "#92a8c5";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  poly(ctx, full ? points : [center, ...points], true);
  ctx.fillStyle = player ? "rgba(54,209,174,0.24)" : "rgba(242,77,52,0.245)";
  ctx.strokeStyle = player ? observerInk : enemyInk;
  ctx.lineWidth = 1.7;
  ctx.fill();
  ctx.stroke();
}
function hearing(ctx: Context, cam: Camera, scene: Scene, actor: Actor) {
  const p = scene.data.profile;
  const factor = scene.data.weight >= p.threshold ? p.noiseFactor : 1;
  const center = screen(cam, actor);
  const heard = (metres: number, running: boolean) => {
    const radius = ((metres * factor * actor.hearing) / scene.scale) * cam.zoom;
    if (radius < 1) return;
    const current = running === (scene.data.gait === "run");
    circle(ctx, center, radius);
    if (current) {
      ctx.fillStyle = "rgba(165,108,238,0.07)";
      ctx.fill();
    }
    ctx.setLineDash(running ? [9, 6] : []);
    ctx.strokeStyle = current ? soundInk : "rgba(178,139,240,0.65)";
    ctx.lineWidth = current ? 2.5 : 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
  };
  heard(p.walkSound, false);
  heard(p.runSound, true);
}

function markActor(ctx: Context, cam: Camera, actor: Actor) {
  const p = screen(cam, actor);
  const player = actor.kind === "observer";
  const theta = actor.rot * radians,
    x = Math.cos(theta),
    y = Math.sin(theta);
  const arrow = (u: number, v: number) => ({ x: p.x + x * u - y * v, y: p.y + y * u + x * v });
  circle(ctx, p, 10);
  ctx.fillStyle = ink;
  ctx.strokeStyle = player ? observerInk : enemyInk;
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  poly(ctx, [arrow(-4, -5), arrow(8, 0), arrow(-4, 5), arrow(-1, 0)], true);
  ctx.fillStyle = player ? observerInk : enemyInk;
  ctx.fill();
  const name = actor.name.length > 19 ? actor.name.slice(0, 18) + "…" : actor.name;
  if (name) {
    ctx.font = "600 12px system-ui, 'Microsoft YaHei', sans-serif";
    const w = Math.ceil(ctx.measureText(name).width) + 10;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(21,30,43,0.91)";
    ctx.fillRect(p.x - w / 2, p.y + 15, w, 19);
    ctx.fillStyle = "#f4f7fa";
    ctx.fillText(name, p.x, p.y + 24.5);
  }
}

interface HeatCell {
  center: Pt;
  color: string;
}
const heatCache = new WeakMap<Scene, { key: string; size: number; cells: HeatCell[] }>();
function heat(ctx: Context, cam: Camera, scene: Scene, width: number, height: number, sample: HeatProbe) {
  const count = scene.data.actors.filter((a) => a.active && a.kind === "enemy").length;
  if (!count || !width || !height) return;
  const key = [cam.x, cam.y, cam.zoom, width, height].join("/");
  let saved = heatCache.get(scene);
  if (saved?.key !== key) {
    // Bound both the number of screen tiles and the number of view tests.
    const budget = Math.max(400, Math.min(5600, 20_000 / count));
    const size = Math.max(9, Math.sqrt((width * height) / budget));
    const cells: HeatCell[] = [];
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        const center = cam.screenToWorld(x + size / 2, y + size / 2);
        const { peak, seconds } = sample(scene, center);
        if (!peak) continue;
        const t = Math.min(1, seconds / scene.data.heatSeconds);
        const rgb = peak > 1 ? "180,70,232" : "250," + Math.round(187 - 120 * t) + ",45";
        cells.push({ center, color: "rgba(" + rgb + "," + (0.14 + 0.5 * t).toFixed(3) + ")" });
      }
    }
    saved = { key, cells, size };
    heatCache.set(scene, saved);
  }
  for (const tile of saved.cells) {
    const c = screen(cam, tile.center);
    ctx.fillStyle = tile.color;
    const size = saved.size,
      x = Math.round(c.x - size / 2),
      y = Math.round(c.y - size / 2);
    ctx.fillRect(x, y, Math.round(c.x + size / 2) - x, Math.round(c.y + size / 2) - y);
  }
}

/** Draw each original leg, splitting at cumulative distances in metres. Never
 * offset paths to improve legibility; color and hit-testing share a centreline. */
export function drawRoutes(ctx: Context, cam: Camera, scene: Scene, frame: Frame) {
  ctx.save();
  const results = new Map(frame.results.map((row) => [row.id, row]));
  const anyGuard = frame.actors.some((a) => a.kind === "enemy" && a.active);
  ctx.lineJoin = "round";
  for (const route of scene.data.routes) {
    if (!route.visible || route.points.length < 2) continue;
    const spans =
      scene.data.show.colorize && anyGuard && route.category !== "patrol" ? results.get(route.id)?.spans : undefined;
    const points = route.points.map((p) => screen(cam, p));
    const width = route.category === "patrol" ? 3.5 : 6;
    const dash = route.dashed ? [12, 6] : [];
    ctx.lineCap = "round";
    ctx.setLineDash(dash);
    poly(ctx, points);
    ctx.strokeStyle = "rgba(17,31,41,0.88)";
    ctx.lineWidth = width + 3;
    ctx.stroke();
    ctx.lineWidth = width;
    if (!spans?.length) {
      ctx.strokeStyle = route.color;
      ctx.stroke();
    }
    // Continue the same stroke through bends within a span. A split at
    // every vertex would leave pinholes and reset the dashed-line phase.
    const part: Pt[] = [];
    let offset = 0,
      index = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const len = distance(route.points[i - 1], route.points[i]) * scene.scale;
      if (!len) continue;
      const end = offset + len;
      if (spans?.length) {
        ctx.lineCap = "butt";
        for (; index < spans.length; ++index) {
          const span = spans[index];
          const left = Math.max(span.from, offset),
            right = Math.min(span.to, end);
          if (right > left) {
            if (!part.length) part.push(mix(a, b, (left - offset) / len));
            part.push(mix(a, b, (right - offset) / len));
          }
          if (span.to > end) break;
          ctx.lineDashOffset = ((span.from * cam.zoom) / scene.scale) % 18;
          poly(ctx, part);
          ctx.strokeStyle = inks[span.state];
          ctx.stroke();
          part.length = 0;
        }
        ctx.lineDashOffset = 0;
      }
      offset = end;
    }
    ctx.setLineDash([]);
    if (route.arrows) {
      ctx.lineCap = "round";
      for (let i = 1; i < points.length; ++i) {
        const a = points[i - 1],
          b = points[i],
          px = distance(a, b);
        if (px < 9) continue;
        const ux = (b.x - a.x) / px,
          uy = (b.y - a.y) / px;
        const count = Math.max(1, Math.min(12, Math.floor(px / 95)));
        for (let n = 0; n < count; n++) {
          const p = mix(a, b, (n + 0.54) / count);
          poly(ctx, [
            { x: p.x - 3 * ux - 3 * uy, y: p.y - 3 * uy + 3 * ux },
            { x: p.x + 2.5 * ux, y: p.y + 2.5 * uy },
            { x: p.x - 3 * ux + 3 * uy, y: p.y - 3 * uy - 3 * ux },
          ]);
          ctx.strokeStyle = ink;
          ctx.lineWidth = 3.4;
          ctx.stroke();
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }
    }
  }
  ctx.restore();
}

export function paintAnalysis(
  ctx: Context,
  cam: Camera,
  scene: Scene,
  frame: Frame,
  width: number,
  height: number,
  sample: HeatProbe,
) {
  const { show } = scene.data;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash([]);
  if (show.heat) heat(ctx, cam, scene, width, height, sample);
  for (const actor of frame.actors) {
    if (!actor.active) continue;
    if (actor.kind === "enemy" && show.hearing) hearing(ctx, cam, scene, actor);
    if (actor.kind === "observer" ? show.observer : show.vision) cone(ctx, cam, viewFor(scene, actor));
  }
  if (show.routes) drawRoutes(ctx, cam, scene, frame);
  for (const actor of frame.actors) {
    if (actor.active && (actor.kind === "enemy" ? show.enemies : show.observer)) markActor(ctx, cam, actor);
  }
  ctx.restore();
}
