import { actorsAt } from "./engine";
import { distance, floorCast, heading, viewFor, visible, type View } from "./geometry";
import type { Actor, Pt, Scene } from "./types";
import type { EnemyKind, VisitConfig, VisitEvent, VisitRoll } from "./visit-types";

const encounters: Record<EnemyKind, { duration: number; drain: number }> = {
  scavenger: { duration: 0.75, drain: 8 },
  scout: { duration: 0.9, drain: 11 },
  guard: { duration: 1, drain: 14 },
  elite: { duration: 1.5, drain: 24 },
};

interface Agent {
  kind: EnemyKind;
  actor: Actor;
  pathIndex: number;
  alerted: boolean;
  target?: Pt;
  lastContact: number;
  fightEnd?: number;
  spotted: boolean;
  seen: boolean;
  heard: boolean;
}

// A chase follows only the latest sensed position. A cast includes low
// counters as well as tall walls. On hitting a face, slide along a clear
// axis towards the target. Never interpolate through a blocked corner.
function follow(scene: Scene, actor: Actor, target: Pt, seconds: number): Actor {
  const length = distance(actor, target);
  if (!length) return actor;
  const rot = heading(actor, target);
  const x = (target.x - actor.x) / length,
    y = (target.y - actor.y) / length;
  const desired = Math.min((seconds * actor.speed * 1.4) / scene.scale, length - 0.75 / scene.scale);
  let vx = 0,
    vy = 0;
  if (desired > 0) {
    const travel = (dx: number, dy: number, limit: number) =>
      Math.max(0, Math.min(limit, floorCast(scene, actor, { x: dx, y: dy }) - 0.05 / scene.scale));
    const forward = travel(x, y, desired);
    vx = x * forward;
    vy = y * forward;
    if (forward < desired && x && y) {
      const alongX = travel(Math.sign(x), 0, Math.abs(x) * desired);
      const alongY = travel(0, Math.sign(y), Math.abs(y) * desired);
      if (alongX * Math.abs(x) > forward || alongY * Math.abs(y) > forward) {
        if (alongX * Math.abs(x) > alongY * Math.abs(y)) {
          vx = alongX * Math.sign(x);
          vy = 0;
        } else {
          vx = 0;
          vy = alongY * Math.sign(y);
        }
      }
    }
  }
  if (!vx && !vy && rot === actor.rot) return actor;
  return { ...actor, x: actor.x + vx, y: actor.y + vy, rot };
}

export function encounterClock(scene: Scene, config: VisitConfig, roll: VisitRoll, events: VisitEvent[]) {
  // A patrol owns the pose until its first alert. Disengaged agents stay
  // where they lost contact, avoiding a jump back to a moving patrol.
  const enemies = roll.enemies.filter((e) => e.actor.active);
  const simulation = { ...scene, data: { ...scene.data, actors: enemies.map((e) => e.actor) } };
  const agents: Agent[] = enemies.map(({ kind, actor }, pathIndex) => ({
    kind,
    actor,
    pathIndex,
    alerted: false,
    lastContact: 0,
    spotted: false,
    seen: false,
    heard: false,
  }));
  const memory = config.chaseSeconds ?? 3;
  const fightDuration = Math.max(0.05, config.fightSeconds ?? 1.6);
  function sample(
    time: number,
    player: Pt,
    direction: number,
    hp: number,
    radius: number,
    finished: boolean,
    makeView: (rot: number) => View,
  ) {
    const actors: Actor[] = [],
      chasing: string[] = [],
      fighting: string[] = [];
    let drain = 0,
      boundary = Infinity,
      rot = direction;
    let heard = false,
      seen = false,
      spot = false;
    const start = events.length;
    const emit = (kind: VisitEvent["kind"], actor: Actor) => {
      const { x, y, id } = actor;
      events.push({ kind, time, id, point: player, target: { x, y }, hp });
    };
    const patrols = actorsAt(simulation, time);
    // If both clocks expire together, player defeat has priority.
    if (hp <= 0) {
      const source = agents.find((a) => a.fightEnd !== undefined)!;
      emit("down", source.actor);
      return {
        actors: agents.map((a) => (a.alerted ? a.actor : patrols[a.pathIndex])),
        chasing,
        fighting,
        drain,
        boundary,
        rot,
        heard,
        seen,
        spot,
      };
    }
    let retained = 0;
    for (const agent of agents) {
      if (agent.fightEnd !== undefined && time >= agent.fightEnd) {
        emit("defeat", agent.actor);
        continue;
      }
      agents[retained++] = agent;
      if (!agent.alerted) agent.actor = patrols[agent.pathIndex];
      const actor = agent.actor;
      actors.push(actor);
      const d = distance(actor, player) * scene.scale;
      const sight = d <= actor.range && visible(viewFor(simulation, actor), player);
      const audible = actor.hearing * radius > 0 && d <= actor.hearing * radius;
      seen ||= sight;
      heard ||= audible;
      if (!finished && agent.fightEnd === undefined) {
        if (config.combat && sight && d <= 4.5) {
          agent.alerted = true;
          agent.target = undefined;
          agent.fightEnd = time + encounters[agent.kind].duration * fightDuration;
          emit("fight", actor);
        } else if (config.pursuit && (sight || audible)) {
          if (!agent.target) emit("chase", actor);
          agent.alerted = true;
          agent.target = player;
          agent.lastContact = time;
        } else if (agent.target && time >= agent.lastContact + memory) {
          agent.target = undefined;
          emit("escape", actor);
        }
      }
      if (agent.fightEnd !== undefined) {
        if (!fighting.length) rot = heading(player, actor);
        fighting.push(actor.id);
        drain += encounters[agent.kind].drain;
        boundary = Math.min(boundary, agent.fightEnd);
      } else if (agent.target) {
        chasing.push(actor.id);
        if (!sight && !audible) boundary = Math.min(boundary, agent.lastContact + memory);
      }
      if (sight && !agent.seen) {
        agent.seen = true;
        emit("seen", actor);
      }
      if (audible && !agent.heard) {
        agent.heard = true;
        emit("heard", actor);
      }
    }
    agents.length = retained;
    let view: View | undefined;
    for (const agent of agents) {
      if (spot && agent.spotted) continue;
      if (distance(player, agent.actor) * scene.scale > scene.data.profile.playerRange) continue;
      view ??= makeView(rot);
      if (!visible(view, agent.actor)) continue;
      spot = true;
      if (!agent.spotted) {
        agent.spotted = true;
        emit("spot", agent.actor);
      }
    }
    if (events.length > start + 1) {
      const order = ["defeat", "spot", "seen", "heard", "chase", "escape", "fight"];
      const added = events.splice(start);
      added.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      for (const e of added) events.push(e);
    }
    return { actors, chasing, fighting, drain, boundary, rot, heard, seen, spot };
  }
  const advance = (seconds: number) => {
    for (const agent of agents) if (agent.target) agent.actor = follow(scene, agent.actor, agent.target, seconds);
  };
  return { sample, advance };
}
