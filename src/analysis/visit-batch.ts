import type { Scene, Route } from "./types";
import type { EnemyKind, Stage, VisitConfig, VisitRun } from "./visit-types";
import { rollVisit } from "./visit-rules";
import { simulateVisit } from "./visit-sim";

export const stages: Stage[] = ["early", "mid", "late"];
export const nextSeed = (seed: number, step = 1) => ((seed - 1 + step) % 2147483647) + 1;
export const sampleSize = 20;
export interface VisitSample {
  stage: Stage;
  seed: number;
  time?: number;
  type?: EnemyKind;
  seen?: number;
  heard?: number;
  items: number;
  rare: number;
  duration: number;
}

export function summarize(run: VisitRun, stage: Stage, seed: number): VisitSample {
  const first = run.events.find((e) => e.kind === "spot");
  const found = new Set(run.events.filter((e) => e.kind === "loot").map((e) => e.id));
  return {
    stage,
    seed,
    time: first?.time,
    type: run.roll.enemies.find((e) => e.actor.id === first?.id)?.kind,
    seen: run.events.find((e) => e.kind === "seen")?.time,
    heard: run.events.find((e) => e.kind === "heard")?.time,
    items: found.size,
    rare: run.roll.items.filter((i) => found.has(i.id) && i.rare).length,
    duration: run.duration,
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
      rows.push(summarize(run, stage, seed));
    } while (rows.length < total && performance.now() - start < 12);
    if (rows.length < total) {
      job = window.setTimeout(chunk, 0);
      progress(rows.length);
    } else progress(total, rows);
  }
  let job = window.setTimeout(chunk, 0);
  return () => window.clearTimeout(job);
}
