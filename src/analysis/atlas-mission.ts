import { atlasPoint } from "./atlas";
import { distance, heading } from "./geometry";
import type { Pt, Route, Scene } from "./types";
import type { AtlasJourney, VisitConfig } from "./visit-types";

export type AtlasStop = "desk" | "A" | "B" | "exit" | "station";
type Hold = AtlasJourney["holds"][number]["kind"];
const point = (x: number, y: number): Pt => ({ x: x * 32, y: y * 32 });
export const atDesk = (p: Pt) => distance(p, atlasPoint.Q) < 1e-8;
const waypoint = (point: Pt, task?: AtlasStop) => ({ point, task });
const pickupA = waypoint(atlasPoint.A, "A");
const station = waypoint(atlasPoint.T, "station");
const south = [
  pickupA, waypoint(atlasPoint.S, "exit"), waypoint(point(8, 36)), waypoint(point(44, 36)), station,
];
const east = [
  waypoint(point(8, 22)), waypoint(point(32, 22)), waypoint(atlasPoint.B, "B"),
  waypoint(atlasPoint.E, "exit"), waypoint(point(44, 18)), station,
];
const diversion = [pickupA, ...east];

// A replay may receive a previous run's full route. Remove only known T2
// suffixes so a user route that merely passes Q is never shortened.
function approach(route: Route) {
  const points = route.points;
  if (points.length > 1 && atDesk(points[points.length - 1])) return route;
  for (const tail of [south, east, diversion]) {
    const n = points.length - tail.length;
    if (n > 1 && atDesk(points[n - 1]) && tail.every((s, i) => distance(s.point, points[n + i]) < 1e-8))
      return { ...route, points: points.slice(0, n) };
  }
}

// Keep one clock throughout the visit. Only the suffix beyond the desk may
// change, and both paths share the same line through A when its window closes.
export function atlasMission(scene: Scene, route: Route, config: VisitConfig) {
  const choice = config.atlasExit;
  if (scene.atlasTerminal !== true || (choice !== "A" && choice !== "B")) return;
  const ingress = approach(route);
  if (!ingress) return;
  const journey: AtlasJourney = { choice, actual: choice, ingress, wait: 0, resets: 0, holds: [] };
  let at: "desk" | "A" | "B" | undefined;
  let pressedUntil: number | undefined;
  let active: Hold | undefined;

  function suffix(deskM: number) {
    const tail = journey.actual === "A" ? south : choice === "A" ? diversion : east;
    let previous = atlasPoint.Q, metres = deskM;
    return tail.map(({ point: next, task }) => {
      metres += distance(previous, next) * scene.scale;
      const rot = heading(previous, next);
      previous = next;
      return { point: { ...next }, rot, metres, task };
    });
  }

  function arrive(task: AtlasStop, time: number) {
    if (task === "exit" || task === "station") journey[task] = time;
    else if (task === "desk") {
      journey.desk = time;
      at = task;
    } else if (task === journey.actual) at = task;
  }

  // Resolve completed holds before expiring the window. A full second
  // ending exactly at +4 s succeeds. A fight cannot pause either deadline.
  function update(time: number): "take" | "divert" | undefined {
    if (pressedUntil !== undefined && time + 1e-9 >= pressedUntil) {
      const task = at;
      pressedUntil = undefined;
      at = undefined;
      if (task === "desk") journey.start = time;
      else {
        journey.take = time;
        return "take";
      }
    }
    if (journey.actual === "A" && journey.take === undefined && journey.start !== undefined && time >= journey.start + 4) {
      journey.miss = time;
      journey.actual = "B";
      pressedUntil = undefined;
      at = undefined;
      return "divert";
    }
  }

  function boundary(time: number, fighting: boolean) {
    active = undefined;
    let end = Infinity;
    if (journey.start !== undefined && journey.actual === "A" && journey.take === undefined) end = journey.start + 4;
    if (fighting) {
      if (pressedUntil !== undefined) journey.resets++;
      pressedUntil = undefined;
    } else if (at === "B" && journey.start !== undefined && time < journey.start + 12) {
      active = "wait";
      end = journey.start + 12;
    } else if (at) {
      active = at === "desk" ? "desk" : "case";
      pressedUntil ??= time + (at === "desk" ? 2 : 1);
      end = Math.min(end, pressedUntil);
    }
    return end;
  }

  function advance(from: number, to: number) {
    if (!active) return;
    if (active === "wait") journey.wait += to - from;
    const last = journey.holds[journey.holds.length - 1];
    if (last?.kind === active && last.to === from) last.to = to;
    else journey.holds.push({ kind: active, from, to });
  }

  return { journey, suffix, arrive, update, boundary, advance, get holding() { return !!at; } };
}
