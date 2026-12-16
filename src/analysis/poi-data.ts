import type { Pt } from "../shapes";

export interface Region {
  id: string;
  name: string;
  a: Pt;
  b: Pt;
}

export interface TriggerLink {
  from: string;
  to: string;
  label: string;
}

/** Relative position along the polyline survives edits to the route. */
export interface PacingEvent {
  route: string;
  at: number;
  score: number;
  name: string;
}

export type Quality = "common" | "rare" | "epic" | "none";
export interface CrossSection {
  at: Pt;
  axis: Pt;
}

export interface PoiData {
  focus: string;
  route: string;
  regions: Region[];
  links: TriggerLink[];
  events: PacingEvent[];
  loot: Record<string, Quality>;
  sections: CrossSection[];
  diameter: number;
  showAreas: boolean;
  showLinks: boolean;
  showLoot: boolean;
  showSections: boolean;
  showEvents: boolean;
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 64) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const validId = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-zA-Z0-9_.:-]{1,96}$/.test(v) &&
  !Object.prototype.hasOwnProperty.call(Object.prototype, v);
const point = (v: unknown): Pt | null => {
  if (!record(v)) return null;
  const { x, y } = v;
  return typeof x === "number" && typeof y === "number" && Math.max(Math.abs(x), Math.abs(y)) < 1e13 ? { x, y } : null;
};

function items(v: unknown, max: number) {
  return Array.isArray(v) ? v.slice(0, max).filter(record) : [];
}

export const MAX_POIS = 500;
export const MAX_LINKS = 500;
export const MAX_EVENTS = 2000;
export const MAX_SECTIONS = 128;
export function sanitizePoi(raw: unknown): PoiData {
  const data = record(raw) ? raw : {};
  const regions: Region[] = [],
    links: TriggerLink[] = [],
    events: PacingEvent[] = [],
    sections: CrossSection[] = [];
  const loot: Record<string, Quality> = Object.create(null);
  for (const r of items(data.regions, MAX_POIS)) {
    const a = point(r.a),
      b = point(r.b);
    if (a && b && a.x !== b.x && a.y !== b.y && validId(r.id) && !regions.some((p) => p.id === r.id)) {
      regions.push({ id: r.id, name: text(r.name) || "POI", a, b });
    }
  }
  for (const e of items(data.links, MAX_LINKS)) {
    if (validId(e.from) && validId(e.to) && e.from !== e.to && !links.some((l) => l.from === e.from && l.to === e.to)) {
      links.push({ from: e.from, to: e.to, label: text(e.label) });
    }
  }
  for (const e of items(data.events, MAX_EVENTS)) {
    if (
      validId(e.route) &&
      typeof e.at === "number" &&
      Number.isFinite(e.at) &&
      typeof e.score === "number" &&
      Number.isFinite(e.score)
    ) {
      events.push({
        route: e.route,
        at: Math.max(0, Math.min(1, e.at)),
        score: Math.max(0, Math.min(100, Math.round(e.score))),
        name: text(e.name),
      });
    }
  }
  if (record(data.loot)) {
    for (const [id, q] of Object.entries(data.loot)) {
      if (validId(id) && (q === "common" || q === "rare" || q === "epic" || q === "none")) loot[id] = q;
    }
  }
  for (const s of items(data.sections, MAX_SECTIONS)) {
    const at = point(s.at),
      axis = point(s.axis);
    if (!at || !axis) continue;
    const length = Math.hypot(axis.x, axis.y);
    if (length > 0 && Number.isFinite(length)) {
      sections.push({ at, axis: { x: axis.x / length, y: axis.y / length } });
    }
  }
  const d = data.diameter;
  return {
    focus: validId(data.focus) ? data.focus : "",
    route: validId(data.route) ? data.route : "",
    regions,
    links,
    events,
    loot,
    sections,
    diameter: typeof d === "number" && Number.isFinite(d) && d > 0 ? Math.min(1e5, d) : 0.8,
    showAreas: data.showAreas !== false,
    showLinks: data.showLinks !== false,
    showLoot: data.showLoot !== false,
    showSections: data.showSections !== false,
    showEvents: data.showEvents !== false,
  };
}
