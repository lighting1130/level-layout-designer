import { distance, floorCast, heading, mix, radians } from "./geometry";
import type { Actor, Pt, Scene } from "./types";
import type { VisitConfig, VisitNavigation } from "./visit-types";
import { navigatorFor } from "./visit-navigation";

type Change = "chase" | "lost" | "sweep" | "reacquire" | "escape";

const pointAt = (p: Pt, angle: number, radius: number) => ({
  x: p.x + Math.cos(angle * radians) * radius,
  y: p.y + Math.sin(angle * radians) * radius,
});

// Owns only a report and/or what one enemy sensed. While out of contact the
// caller supplies no player coordinates. Paths are replaced, never mutated, so a
// later turn cannot change a previous frame when scrubbing back.
export class Pursuit {
  private last: Pt;
  private path: Pt[] = [];
  private planned?: Pt;
  private replanAt = 0;
  private lostAt?: number;
  private sweepUntil?: number;
  private pauseUntil?: number;
  private bearing: number;
  private readonly nav;
  private fallback = false;
  private radius: number;
  private memory: number;
  private searchSeconds: number;
  private readonly scale: number;
  private investigating: boolean;

  constructor(
    private scene: Scene,
    config: VisitConfig,
    actor: Actor,
    initial: Pt,
    readonly sourceId?: string,
  ) {
    this.investigating = sourceId !== undefined;
    this.scale = scene.scale;
    this.nav = navigatorFor(scene);
    this.last = initial;
    this.memory = config.chaseSeconds ?? 3;
    this.searchSeconds = config.searchSeconds ?? 6;
    this.radius = (config.searchRadius ?? 4) / scene.scale;
    // Keep different enemies from all inspecting the same first point.
    let hash = config.seed ?? 0;
    for (const ch of actor.id) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
    this.bearing = (hash >>> 0) % 360;
  }

  get lost() {
    return this.lostAt !== undefined;
  }

  frame(id: string): VisitNavigation {
    return {
      id,
      last: this.last,
      path: this.path,
      phase: this.sweepUntil === undefined ? "chase" : "search",
      lost: this.lost,
      ...(this.investigating && { supportFrom: this.sourceId }),
    };
  }

  // Prefer a free direct segment. While a target moves behind cover, reuse
  // the planned corners and update the final segment if it is still clear.
  private plan(actor: Actor, time: number, force = false) {
    const target = this.last;
    if (this.nav.clear(actor, target)) {
      this.fallback = false;
      this.path = distance(actor, target) > 1e-8 ? [target] : [];
      this.planned = target;
      this.replanAt = time;
      return;
    }
    if (!force && this.planned) {
      const delta = distance(this.planned, target) * this.scale;
      if (delta < 1e-7) return;
      if (time < this.replanAt && delta < 1.5) {
        const bend = this.path[this.path.length - 2];
        if (bend && this.nav.clear(bend, target)) this.path = [...this.path.slice(0, -1), target];
        return;
      }
    }
    this.planned = target;
    this.replanAt = time + 0.35;
    const route = this.nav.path(actor, target);
    this.fallback = !route;
    if (route) {
      this.path = route;
      return;
    }

    // A target may lie on the wrong side of a sealed partition. Approach
    // only a point we can actually reach. Never clip through the partition.
    const d = distance(actor, target);
    this.path = [];
    if (!d) return;
    const limit = floorCast(this.scene, actor, { x: (target.x - actor.x) / d, y: (target.y - actor.y) / d });
    const step = Math.min(d, limit - 0.16 / this.scale);
    if (step > 0.01 / this.scale) {
      const point = mix(actor, target, step / d);
      if (this.nav.clear(actor, point)) this.path = [point];
    }
  }

  // Pick reachable locations around the last contact. Both the point and
  // the detour must stay in the search area, even beside a dividing wall.
  private inspect(actor: Actor, time: number) {
    const nav = this.nav;
    for (let i = 0; i < 12; i++) {
      const point = pointAt(this.last, this.bearing, this.radius * (i < 6 ? 0.78 : 0.4));
      this.bearing = (this.bearing + 137.5) % 360;
      if (distance(actor, point) < this.radius * 0.22) continue;
      const path = nav.path(actor, point);
      if (path?.length && path.every((p) => distance(this.last, p) <= this.radius)) {
        this.path = path;
        this.pauseUntil = undefined;
        return;
      }
    }
    // Very small rooms may have no reachable satellite point. Look around
    // in place and recheck occasionally, instead of retrying every frame.
    this.pauseUntil = time + 1.0;
  }

  update(actor: Actor, time: number, contact: Pt | undefined, emit: (kind: Change) => void): boolean {
    if (contact) {
      const replan = this.investigating || this.lost;
      if (this.investigating) emit("chase");
      else if (this.lost) emit("reacquire");
      this.investigating = false;
      this.lostAt = this.sweepUntil = this.pauseUntil = undefined;
      this.last = contact;
      this.plan(actor, time, replan);
      return true;
    }
    if (this.investigating) {
      // A report is a fixed destination, not prior contact. Reach it even
      // when sweeping is disabled, and do not invent a loss or reacquisition.
      if (!this.planned) this.plan(actor, time);
      if (this.sweepUntil === undefined && this.path.length) return true;
    } else if (this.lostAt === undefined) {
      this.lostAt = time;
      emit("lost");
      this.plan(actor, time, true);
    }
    if (this.sweepUntil === undefined) {
      if (this.lostAt !== undefined && time < this.lostAt + this.memory) return true;
      if (this.searchSeconds <= 0) {
        emit("escape");
        return false;
      }
      if (this.path.length) return true;
      // No access to the remembered area, for instance a sealed room.
      if (distance(actor, this.last) > this.radius) {
        emit("escape");
        return false;
      }
      emit("sweep");
      this.sweepUntil = time + this.searchSeconds;
      this.inspect(actor, time);
    } else if (time >= this.sweepUntil) {
      emit("escape");
      return false;
    } else if (!this.path.length) {
      this.pauseUntil ??= time + 0.55;
      if (time >= this.pauseUntil) this.inspect(actor, time);
    }
    return true;
  }

  private speed(actor: Actor) {
    return (actor.speed * (this.sweepUntil === undefined ? 1.4 : 0.8)) / this.scale;
  }
  boundary(actor: Actor, time: number) {
    let next = this.sweepUntil ?? Infinity;
    if (this.lostAt !== undefined && this.lostAt + this.memory > time) next = Math.min(next, this.lostAt + this.memory);
    if (this.pauseUntil !== undefined && this.pauseUntil > time) next = Math.min(next, this.pauseUntil);
    // Force a replay knot at each corner. Do not make the moving player's
    // standoff point a clock boundary: it can move again each tick.
    if (this.path.length > 1 || ((this.lost || this.investigating) && this.path.length)) {
      const delta = distance(actor, this.path[0]) / this.speed(actor);
      next = Math.min(next, time + Math.max(1e-7, delta));
    }
    return next;
  }

  advance(actor: Actor, seconds: number): Actor {
    const point = this.path[0];
    if (!point) {
      if (!this.lost && !this.investigating) return actor;
      return { ...actor, rot: (actor.rot + seconds * 135) % 360 };
    }
    const length = distance(actor, point);
    const standoff = this.path.length === 1 && !this.lost && !this.investigating && !this.fallback ? 0.75 / this.scale : 0;
    const travel = Math.min(this.speed(actor) * seconds, Math.max(0, length - standoff));
    const rot = length > 0 ? heading(actor, point) : actor.rot;
    if (length - travel < 1e-7 / this.scale) {
      this.path = this.path.slice(1);
      return { ...actor, x: point.x, y: point.y, rot };
    }
    if (!travel && actor.rot === rot) return actor;
    return { ...actor, ...mix(actor, point, travel / length), rot };
  }
}
