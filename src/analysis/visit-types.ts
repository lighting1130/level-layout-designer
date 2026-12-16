import type { Actor, Pt, Route } from "./types";
export type Stage = "early" | "mid" | "late";
export type EnemyKind = "scavenger" | "scout" | "guard" | "elite";
export type LootKind = "supplies" | "medical" | "parts" | "valuable" | "key";
export interface VisitRule {
  enemy: number;
  elite: number;
  loot: number;
  rare: number;
}
export interface VisitPoint extends Pt {
  id: string;
  kind: "enemy" | "loot";
  type: EnemyKind | LootKind | "random";
}
export interface VisitConfig {
  seed: number;
  stage: Stage;
  route: string;
  area: string;
  rules: Record<Stage, VisitRule>;
  points: VisitPoint[];
  existing: boolean;
  search: number;
  radius: number;
}
export interface VisitEnemy {
  actor: Actor;
  kind: EnemyKind;
}
export interface VisitLoot extends Pt {
  id: string;
  kind: LootKind;
  name: string;
  rare: boolean;
}
export interface VisitRoll {
  enemies: VisitEnemy[];
  items: VisitLoot[];
}
export interface VisitEvent {
  kind: "spot" | "seen" | "heard" | "loot";
  time: number;
  point: Pt;
  target: Pt;
  id: string;
}
export interface VisitRun {
  route: Route;
  roll: VisitRoll;
  startM: number;
  endM: number;
  duration: number;
  events: VisitEvent[];
  tracks: Record<VisitEvent["kind"], { from: number; to: number }[]>;
  step: number;
  at: (time: number) => { player: Pt; rot: number; metres: number; actors: Actor[]; searching: boolean };
}
