import { atlasExample } from "./atlas";
import { motion } from "./model";
import type { Scene } from "./types";
import { visitCurve } from "./visit-curve";
import { DEFAULT_CASE_LOAD, rollVisit } from "./visit-rules";
import { simulateVisit } from "./visit-sim";
import type { VisitConfig } from "./visit-types";

export const sweepDoors = ["south", "east"] as const;
export const sweepWeights = [0, 70, 80] as const;
export const sweepPlans = ["A", "B"] as const;
export const sweepOutside = ["on", "off", "one"] as const;
export const sweepSeeds = Array.from({ length: 20 }, (_, i) => 55 + i);

export type SweepOptions = {
  door: (typeof sweepDoors)[number];
  weight: (typeof sweepWeights)[number];
  seed: number;
  plan: (typeof sweepPlans)[number];
  outside: (typeof sweepOutside)[number];
};
export const defaultSweep: SweepOptions = { door: "south", weight: 70, seed: 67, plan: "B", outside: "on" };

export function sweepGuardNumber(id: string) {
  return Number(id.slice(1)) + (id.startsWith("o") ? 3 : 0);
}

// Keep the static floor identity for the geometry and navigation caches.
// Runs never touch the editor's active scene or each other's visit settings.
const templates = new Map<boolean, Scene>();
export function sweepRun(options: SweepOptions, en: boolean) {
  let base = templates.get(en);
  if (!base) {
    base = atlasExample(en);
    templates.set(en, base);
  }
  const { door, weight, seed, plan, outside } = options;
  const config: VisitConfig = {
    ...base.data.visit,
    route: door + "-full",
    stage: "mid",
    seed,
    atlasExit: plan,
    caseLoad: DEFAULT_CASE_LOAD,
    enemyCount: outside === "one" ? 1 : 2,
    support: outside !== "off",
  };
  const routes = base.data.routes.map((r) => ({ ...r, visible: r.id === config.route }));
  const data = { ...base.data, weight, visit: config, routes };
  const scene = { ...base, data, ...motion(data) };
  const route = routes.find((r) => r.visible);
  const run = route && simulateVisit(scene, route, config, rollVisit(scene, config, en));
  if (!run?.journey) throw new Error("Missing T2 sweep route: " + config.route);
  const curve = visitCurve(run, data.profile.threshold);
  return { scene, run, curve, config };
}

export type SweepResult = ReturnType<typeof sweepRun>;
