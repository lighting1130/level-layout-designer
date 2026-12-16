import { actorsAt } from "./engine";
import { distance, heading, viewFor, visible, type View } from "./geometry";
import type { Actor, Pt, Scene } from "./types";
import type { EnemyKind, VisitConfig, VisitEvent, VisitRoll, VisitNavigation } from "./visit-types";
import { Pursuit } from "./visit-pursuit";
import { navigatorFor } from "./visit-navigation";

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
  pursuit?: Pursuit;
  fightEnd?: number;
  spotted: boolean;
  seen: boolean;
  heard: boolean;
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
    spotted: false,
    seen: false,
    heard: false,
  }));
  const nav = navigatorFor(scene);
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
      sweeping: string[] = [],
      navigation: VisitNavigation[] = [],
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
        sweeping,
        navigation,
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
        const contact = sight || audible;
        if (config.combat && sight && d <= 4.5 && nav.clear(actor, player)) {
          if (agent.pursuit?.lost) emit("reacquire", actor);
          agent.alerted = true;
          agent.pursuit = undefined;
          agent.fightEnd = time + encounters[agent.kind].duration * fightDuration;
          emit("fight", actor);
        } else if (config.pursuit) {
          if (contact && !agent.pursuit) {
            emit("chase", actor);
            agent.alerted = true;
            agent.pursuit = new Pursuit(scene, config, actor, player);
          }
          const pursuit = agent.pursuit;
          if (pursuit && !pursuit.update(actor, time, contact ? player : undefined, (kind) => emit(kind, actor)))
            agent.pursuit = undefined;
        }
      }
      if (agent.fightEnd !== undefined) {
        if (!fighting.length) rot = heading(player, actor);
        fighting.push(actor.id);
        drain += encounters[agent.kind].drain;
        boundary = Math.min(boundary, agent.fightEnd);
      } else if (agent.pursuit) {
        const plan = agent.pursuit.frame(actor.id);
        navigation.push(plan);
        (plan.phase === "search" ? sweeping : chasing).push(actor.id);
        boundary = Math.min(boundary, agent.pursuit.boundary(actor, time));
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
      const order = ["defeat", "spot", "seen", "heard", "chase", "lost", "sweep", "reacquire", "escape", "fight"];
      const added = events.splice(start);
      added.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
      for (const e of added) events.push(e);
    }
    return { actors, chasing, sweeping, navigation, fighting, drain, boundary, rot, heard, seen, spot };
  }
  const advance = (seconds: number) => {
    for (const agent of agents) if (agent.pursuit) agent.actor = agent.pursuit.advance(agent.actor, seconds);
  };
  return { sample, advance };
}
