import { encounterClock } from "./visit-encounters";
import { atlasMission, atDesk, type AtlasStop } from "./atlas-mission";
import { normalizeCaseLoad } from "./visit-rules";
import { motion } from "./model";
import { distance, floorCast, heading, mix, relative, viewFor, type View } from "./geometry";
import { box, inside } from "./poi-math";
import type { Region } from "./poi-data";
import type { Pt, Route, Scene } from "./types";
import type { VisitBand, VisitConfig, VisitEvent, VisitFrame, VisitLoot, VisitRoll, VisitRun } from "./visit-types";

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

interface Stop {
  point: Pt;
  metres: number;
  rot: number;
  item?: VisitLoot;
  task?: AtlasStop;
}

// Only geometry is precomputed. Delays and load changes can shift every
// subsequent search, patrol position and encounter.
function plan(scene: Scene, legs: Leg[], startM: number, items: VisitLoot[], radius: number) {
  const remaining = new Set(items);
  const stops: Stop[] = [];
  let offset = startM;
  for (const leg of legs) {
    const hits: { item: VisitLoot; fraction: number }[] = [];
    for (const item of remaining) {
      const fraction = reachable(scene, leg, item, radius / scene.scale);
      if (fraction !== undefined) {
        hits.push({ item, fraction });
        remaining.delete(item);
      }
    }
    const rot = heading(leg.a, leg.b);
    for (const { item, fraction } of hits.sort((a, b) => a.fraction - b.fraction)) {
      stops.push({ point: mix(leg.a, leg.b, fraction), metres: offset + fraction * leg.length, rot, item });
    }
    offset += leg.length;
    stops.push({ point: leg.b, metres: offset, rot });
  }
  return stops;
}

interface Sample extends VisitFrame {
  time: number;
}

// A replay never advances RNG or simulation state. Continuous quantities
// interpolate between knots. Discrete outcomes take effect at the knot.
function replay(samples: Sample[], time: number, searchSeconds: number): VisitFrame {
  let lo = 0,
    hi = samples.length;
  while (lo + 1 < hi) {
    const m = (lo + hi) >> 1;
    if (samples[m].time <= time) lo = m;
    else hi = m;
  }
  const a = samples[lo],
    b = samples[lo + 1];
  if (!b || time <= a.time) return a;
  const f = (time - a.time) / (b.time - a.time);
  const actors = a.actors.map((actor, i) => {
    const next = b.actors[i]?.id === actor.id ? b.actors[i] : b.actors.find((v) => v.id === actor.id);
    if (!next || actor === next) return actor;
    return { ...actor, ...mix(actor, next, f), rot: actor.rot + relative(next.rot - actor.rot) * f };
  });
  return {
    ...a,
    actors,
    player: mix(a.player, b.player, f),
    metres: a.metres + (b.metres - a.metres) * f,
    hp: a.hp + (b.hp - a.hp) * f,
    searchProgress: a.searching ? Math.min(1, a.searchProgress + (time - a.time) / searchSeconds) : a.searchProgress,
  };
}

export function simulateVisit(scene: Scene, route: Route, config: VisitConfig, roll: VisitRoll): VisitRun | undefined {
  const { scale, data } = scene;
  const area = config.area ? data.poi.regions.find((r) => r.id === config.area) : undefined;
  if ((config.area && !area) || !(scale > 0 && scene.speed > 0)) return;
  const itinerary = atlasMission(scene, route, config);
  const { legs, startM, endM: ingressM } = firstPass(itinerary?.journey.ingress ?? route, scale, area);
  if (!legs.length || !Number.isFinite(ingressM)) return;
  // A timed region may end the approach before the service desk.
  const mission = itinerary && atDesk(legs[legs.length - 1].b) ? itinerary : undefined;
  let endM = ingressM;

  const items = roll.items.filter((item) => !area || inside(area, item));
  const stops = plan(scene, legs, startM, items, config.radius);
  const ingressStops = stops.length;
  // Plan ordinary pickups only on the way in. Changing the exit replaces
  // just the suffix, preserving the running walk and the encounter clock.
  function extendRoute() {
    if (!mission) return;
    stops.length = ingressStops;
    stops[ingressStops - 1].task = "desk";
    stops.push(...mission.suffix(ingressM));
    endM = stops[stops.length - 1].metres;
  }
  extendRoute();
  const events: VisitEvent[] = [],
    samples: Sample[] = [];
  const enemies = encounterClock(scene, config, roll, events);
  const tracks: VisitRun["tracks"] = { spot: [], seen: [], heard: [], loot: [], chase: [], sweep: [], fight: [], support: [] };
  function append(kind: VisitBand, from: number, to: number) {
    const list = tracks[kind],
      last = list[list.length - 1];
    if (last?.to === from) last.to = to;
    else list.push({ from, to });
  }
  let time = 0,
    metres = startM,
    player = legs[0].a,
    index = 0,
    hp = 100;
  let weight = data.weight ?? 0,
    speed = scene.speed,
    radius = scene.radius;
  const searchSeconds = config.search ?? 0;
  let search: { item: VisitLoot; end: number } | undefined;
  let walk: { a: Pt; start: number; metres: number; end: number } | undefined;

  function addLoad(delta: number) {
    if (!config.dynamicLoad) return;
    const prev = weight;
    weight = Math.min(500, weight + delta);
    if (prev < data.profile.threshold && weight >= data.profile.threshold) {
      ({ speed, radius } = motion({ ...data, weight }));
    }
  }
  function collect(item: VisitLoot) {
    const prev = weight;
    addLoad(config.loads?.[item.kind] ?? 0);
    events.push({
      kind: "pickup",
      id: item.id,
      time,
      point: player,
      target: { x: item.x, y: item.y },
      delta: weight - prev,
      weight,
    });
  }
  function arrive() {
    if (search && time >= search.end) {
      collect(search.item);
      search = undefined;
    }
    while (!search && index < stops.length && metres >= stops[index].metres) {
      const { item, task } = stops[index++];
      if (task) mission?.arrive(task, time);
      if (!item) continue;
      events.push({ kind: "loot", time, id: item.id, point: player, target: { x: item.x, y: item.y } });
      if (searchSeconds > 0) search = { item, end: time + searchSeconds };
      else collect(item);
    }
  }

  // 20 Hz target. Bound storage for dense maps and long routes. A fight
  // always drains at least 8 HP/s, so at most 12.5 s can be spent fighting.
  const budget = Math.max(120, Math.min(3000, Math.floor(60000 / Math.max(1, roll.enemies.length))));
  const heavySpeed = data.gait === "run" ? data.profile.heavyRun : data.profile.heavyWalk;
  const minSpeed = config.dynamicLoad ? Math.min(speed, heavySpeed || speed) : speed;
  const upper = (endM - startM) / minSpeed + (ingressStops - legs.length) * searchSeconds +
    (config.combat ? 12.5 : 0) + (mission ? 15 : 0);
  const step = Math.max(0.05, upper / budget);
  let tick = 1;
  while (true) {
    if (hp > 0 && !walk) arrive();
    if (hp > 0 && mission) {
      const action = mission.update(time);
      if (action === "divert") extendRoute();
      if (action === "take") {
        // Apply the case once, before the first sound sample and step on the way out.
        mission.journey.weightBefore = weight;
        addLoad(normalizeCaseLoad(config.caseLoad));
        mission.journey.weightAfter = weight;
      }
    }
    const holding = mission?.holding;
    const finished = hp <= 0 || (!search && !holding && index >= stops.length);
    const direction = stops[search || holding ? index - 1 : index]?.rot ?? stops[stops.length - 1].rot;
    const state = enemies.sample(time, player, direction, hp, radius, finished, (rot) =>
      playerView(scene, player, rot),
    );
    const { actors, chasing, sweeping, supporting, navigation, fighting, rot, drain } = state;
    const searching = !!search && !drain && hp > 0;
    samples.push({
      time,
      player,
      rot,
      metres,
      actors,
      searching,
      searchId: search?.item.id,
      searchProgress: search ? Math.max(0, Math.min(1, 1 - (search.end - time) / searchSeconds)) : 0,
      chasing,
      sweeping,
      supporting,
      navigation,
      fighting,
      hp,
      weight,
      speed,
      radius,
    });
    if (finished) break;

    const next = stops[index];
    if (!drain && !search && !walk && !holding)
      walk = { a: player, start: time, metres, end: time + (next.metres - metres) / speed };
    const limit = drain ? time + hp / drain : search ? search.end : walk?.end ?? Infinity;
    const deadline = mission?.boundary(time, !!drain) ?? Infinity;
    while (tick * step <= time) tick++;
    const until = Math.min(limit, deadline, state.boundary, actors.length ? tick * step : Infinity);
    const dt = until - time;
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    if (state.spot) append("spot", time, until);
    if (state.seen) append("seen", time, until);
    if (state.heard) append("heard", time, until);
    if (chasing.length) append("chase", time, until);
    if (supporting.length) append("support", time, until);
    if (sweeping.length) append("sweep", time, until);
    if (drain) append("fight", time, until);
    if (searching) append("loot", time, until);

    mission?.advance(time, until);
    enemies.advance(dt);
    if (drain) {
      hp = until === limit || hp - dt * drain < 1e-9 ? 0 : hp - dt * drain;
      // Preserve partial search progress. Walking resumes with a fresh
      // segment anchored at exactly the position the player stopped.
      if (search) search.end += dt;
      walk = undefined;
    } else if (walk) {
      if (until === walk.end) {
        player = next.point;
        metres = next.metres;
        walk = undefined;
      } else {
        const elapsed = until - walk.start;
        player = mix(walk.a, next.point, elapsed / (walk.end - walk.start));
        metres = walk.metres + elapsed * speed;
      }
    }
    time = until;
  }
  const at = (t: number) => replay(samples, Math.max(0, Math.min(t, time)), searchSeconds);
  const actorTrace = (id: string) => {
    const knots: (Pt & { time: number })[] = [];
    for (const frame of samples) {
      const actor = frame.actors.find((a) => a.id === id);
      if (actor) knots.push({ x: actor.x, y: actor.y, time: frame.time });
    }
    return knots;
  };
  const journey = mission?.journey;
  const fullRoute = journey ? {
    ...journey.ingress,
    points: [...journey.ingress.points, ...stops.slice(ingressStops).map((s) => s.point)],
  } : route;
  return {
    ...(journey && { journey }), route: fullRoute, roll, startM, endM, duration: time,
    events, tracks, outcome: hp > 0 ? "complete" : "down", step, at, actorTrace,
  };
}
