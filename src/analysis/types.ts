import type { VisitConfig } from "./visit-types";
import type { Cell } from "../cells";
import type { MapIcon } from "../icons";
import type { LegendData } from "../project";
import type { ImageStore, RefImage } from "../refimages";
import type { VectorShape } from "../vectors";
import type { Note } from "../notes";
import type { PoiData } from "./poi-data";
export interface Pt {
  x: number;
  y: number;
}
export type Category = "main" | "side" | "search" | "exit" | "patrol";
export interface Route {
  id: string;
  name: string;
  category: Category;
  points: Pt[];
  color: string;
  dashed: boolean;
  arrows: boolean;
  visible: boolean;
}
export interface Actor extends Pt {
  id: string;
  iconId?: string;
  name: string;
  kind: "enemy" | "observer";
  rot: number;
  fov: number;
  range: number;
  eye: number;
  hearing: number;
  active: boolean;
  group: string;
  patrol: string;
  speed: number;
  wait: number;
  turn: number;
}
export interface Profile {
  name: string;
  walk: number;
  run: number;
  heavyWalk: number;
  heavyRun: number;
  walkSound: number;
  runSound: number;
  noiseFactor: number;
  threshold: number;
  eye: number;
  enemyRange: number;
  enemyFov: number;
  playerRange: number;
  playerFov: number;
}
export interface Layers {
  structure: boolean;
  cover: boolean;
  enemies: boolean;
  items: boolean;
  routes: boolean;
  observer: boolean;
  vision: boolean;
  hearing: boolean;
  colorize: boolean;
  heat: boolean;
  poi: boolean;
}
export interface Analysis {
  routes: Route[];
  actors: Actor[];
  profile: Profile;
  presets: Profile[];
  show: Layers;
  poi: PoiData;
  visit: VisitConfig;
  groups: Record<string, number>;
  weight: number;
  gait: "walk" | "run";
  heatSeconds: number;
}
export interface Scene {
  /** Optional order for filling fixed-count enemy groups in a built-in scene. */
  visitGroupOrder?: readonly string[];
  /** Only the built-in T2 scene supplies the quest and exterior route geometry. */
  atlasTerminal?: boolean;
  cells: Cell[];
  vectors: VectorShape[];
  icons: MapIcon[];
  legend: LegendData[];
  notes: Note[];
  images: RefImage[];
  scale: number;
  wallHeight: number;
  data: Analysis;
  speed: number;
  radius: number;
}
export interface Span {
  from: number;
  to: number;
  state: 0 | 1 | 2 | 3;
}
export interface Result {
  id: string;
  length: number;
  spans: Span[];
  totals: number[];
}
export interface Frame {
  actors: Actor[];
  results: Result[];
}
export interface Tools {
  scene: Scene;
  frame: Frame;
  selected: string;
  mode: string;
  en: boolean;
  title: string;
  level: number;
  images: ImageStore;
  setMode: (mode: string) => void;
  commit: (fn: (data: Analysis) => void) => void;
  refresh: () => void;
  message: (msg: string) => void;
}
export const inks = ["#75848e", "#248bff", "#b262f5", "#fa621c"];
