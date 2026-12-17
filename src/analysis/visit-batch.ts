import type { Scene, Route } from "./types";
import type { EnemyKind, Stage, VisitConfig, VisitRun } from "./visit-types";
import { atlasResponse } from "./atlas-response";
import { rollVisit } from "./visit-rules";
import { simulateVisit } from "./visit-sim";
import { visitCurve, type VisitCurve } from "./visit-curve";

export const stages: Stage[] = ["early", "mid", "late"];
export const nextSeed = (seed: number, step = 1) => ((seed - 1 + step) % 2147483647) + 1;
export const sampleSize = 20;
export interface VisitSample {
  journey?: VisitRun["journey"];
  outside?: ReturnType<typeof atlasResponse>;
  stage: Stage;
  seed: number;
  time?: number;
  type?: EnemyKind;
  seen?: number;
  heard?: number;
  items: number;
  rare: number;
  duration: number;
  result: VisitRun["outcome"];
  chases: number;
  sweeps: number;
  sweepSeconds: number;
  reacquisitions: number;
  alerts: number;
  supports: number;
  supportFights: number;
  supportSeconds: number;
  maxFighting: number;
  fights: number;
  fightSeconds: number;
  defeated: number;
  hp: number;
  load: number;
  metres: number;
  curve: VisitCurve;
}

export function summarize(run: VisitRun, stage: Stage, seed: number, threshold: number): VisitSample {
  const end = run.at(run.duration);
  const first = run.events.find((e) => e.kind === "spot");
  const found = new Set(run.events.filter((e) => e.kind === "pickup").map((e) => e.id));
  const fights = run.events.filter((e) => e.kind === "fight");
  // A fight can overlap several others, or start exactly as one ends.
  // Only entry frames can raise the concurrent count. Sample each once.
  let maxFighting = 0;
  for (const time of new Set(fights.map((e) => e.time))) {
    maxFighting = Math.max(maxFighting, run.at(time).fighting.length);
  }
  return {
    ...(run.journey && { journey: run.journey, outside: atlasResponse(run) }),
    stage,
    seed,
    time: first?.time,
    type: run.roll.enemies.find((e) => e.actor.id === first?.id)?.kind,
    seen: run.events.find((e) => e.kind === "seen")?.time,
    heard: run.events.find((e) => e.kind === "heard")?.time,
    items: found.size,
    rare: run.roll.items.filter((i) => found.has(i.id) && i.rare).length,
    duration: run.duration,
    result: run.outcome,
    chases: run.events.filter((e) => e.kind === "chase").length,
    sweeps: run.events.filter((e) => e.kind === "sweep").length,
    sweepSeconds: run.tracks.sweep.reduce((total, s) => total + s.to - s.from, 0),
    reacquisitions: run.events.filter((e) => e.kind === "reacquire").length,
    alerts: run.events.filter((e) => e.kind === "alert").length,
    supports: run.events.filter((e) => e.kind === "support").length,
    supportFights: fights.filter((e) => e.sourceId !== undefined).length,
    // simulateVisit coalesces intervals across all responders.
    supportSeconds: (run.tracks.support ?? []).reduce((sum, s) => sum + (s.to - s.from), 0),
    maxFighting,
    fights: fights.length,
    fightSeconds: run.tracks.fight.reduce((total, s) => total + s.to - s.from, 0),
    defeated: run.events.filter((e) => e.kind === "defeat").length,
    hp: end.hp,
    load: end.weight,
    metres: end.metres - run.startM,
    curve: visitCurve(run, threshold),
  };
}

export function stats(samples: VisitSample[]) {
  const times = samples.flatMap((x) => (x.time === undefined ? [] : [x.time])).sort((a, b) => a - b);
  const n = times.length;
  const median = n ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2 : undefined;
  return {
    median,
    missed: samples.length - n,
    items: samples.reduce((sum, v) => sum + v.items, 0) / samples.length,
    rare: samples.filter((v) => v.rare > 0).length,
    down: samples.filter((s) => s.result === "down").length,
    fights: samples.reduce((sum, s) => sum + s.fights, 0) / samples.length,
    supports: samples.reduce((sum, s) => sum + s.supports, 0) / samples.length,
    supportFights: samples.reduce((sum, s) => sum + s.supportFights, 0) / samples.length,
    peak: samples.reduce((sum, s) => sum + s.curve.peak, 0) / samples.length,
    calm: samples.reduce((sum, s) => sum + s.curve.calmSeconds, 0) / samples.length,
  };
}

// Use the same seed sequence across stages. Yield between small chunks so
// edits, navigation and playback can cancel a comparison without stale output.
export function compareVisits(
  scene: Scene,
  route: Route,
  config: VisitConfig,
  en: boolean,
  progress: (done: number, results?: VisitSample[]) => void,
) {
  const rows: VisitSample[] = [];
  const total = sampleSize * stages.length;
  function chunk() {
    const start = performance.now();
    do {
      const stage = stages[rows.length % stages.length];
      const seed = nextSeed(config.seed, Math.floor(rows.length / stages.length));
      const c = { ...config, seed, stage };
      const run = simulateVisit(scene, route, c, rollVisit(scene, c, en));
      if (!run) return;
      rows.push(summarize(run, stage, seed, scene.data.profile.threshold));
    } while (rows.length < total && performance.now() - start < 12);
    if (rows.length < total) {
      job = window.setTimeout(chunk, 0);
      progress(rows.length);
    } else progress(total, rows);
  }
  let job = window.setTimeout(chunk, 0);
  return () => window.clearTimeout(job);
}
