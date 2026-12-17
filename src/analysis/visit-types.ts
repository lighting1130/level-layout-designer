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
  /** T2 only. Omitted means stop at the end of the selected route. */
  atlasExit?: "Q" | "A" | "B";
  /** T2 case load in percentage points of capacity, separate from ordinary loot. */
  caseLoad?: number;
  seed: number;
  stage: Stage;
  route: string;
  area: string;
  rules: Record<Stage, VisitRule>;
  points: VisitPoint[];
  existing: boolean;
  search: number;
  radius: number;
  combat: boolean;
  pursuit: boolean;
  selection: "chance" | "quota";
  enemyCount: number;
  lootCount: number;
  support: boolean;
  supportRadius: number;
  supportDelay: number;
  dynamicLoad: boolean;
  chaseSeconds: number;
  searchSeconds: number;
  searchRadius: number;
  fightSeconds: number;
  loads: Record<LootKind, number>;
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
export type VisitBand = "spot" | "seen" | "heard" | "loot" | "chase" | "sweep" | "fight" | "support";
export interface VisitEvent {
  kind: VisitBand | "alert" | "pickup" | "lost" | "reacquire" | "escape" | "defeat" | "down";
  /** Ally whose encounter triggered this alert, response or subsequent fight. */
  sourceId?: string;
  origin?: Pt;
  weight?: number;
  delta?: number;
  hp?: number;
  time: number;
  point: Pt;
  target: Pt;
  id: string;
}
export interface VisitNavigation {
  id: string;
  last: Pt;
  path: Pt[];
  phase: "chase" | "search";
  lost: boolean;
  supportFrom?: string;
}
export interface VisitFrame {
  player: Pt;
  rot: number;
  metres: number;
  actors: Actor[];
  searching: boolean;
  searchId?: string;
  searchProgress: number;
  chasing: string[];
  supporting: string[];
  sweeping: string[];
  navigation: VisitNavigation[];
  fighting: string[];
  hp: number;
  weight: number;
  speed: number;
  radius: number;
}
/** Times are absolute seconds from entering the hall, even on a diversion. */
export interface AtlasJourney {
  choice: "A" | "B";
  actual: "A" | "B";
  ingress: Route;
  desk?: number;
  start?: number;
  take?: number;
  weightBefore?: number;
  weightAfter?: number;
  exit?: number;
  station?: number;
  miss?: number;
  wait: number;
  resets: number;
  holds: { kind: "desk" | "wait" | "case"; from: number; to: number }[];
}
export interface VisitRun {
  journey?: AtlasJourney;
  route: Route;
  roll: VisitRoll;
  startM: number;
  endM: number;
  duration: number;
  events: VisitEvent[];
  tracks: Record<VisitBand, { from: number; to: number }[]>;
  outcome: "complete" | "down";
  step: number;
  at: (time: number) => VisitFrame;
  /** Replay knots, including navigation corners, up to removal. */
  actorTrace: (id: string) => (Pt & { time: number })[];
}
