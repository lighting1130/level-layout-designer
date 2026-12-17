import type { Scene } from "./types";
import type { VisitConfig, VisitRun } from "./visit-types";
import { simulateVisit } from "./visit-sim";
import "./atlas-comparison.css";

const timeDelta = (dt: number) =>
  (Math.abs(dt) < 0.005 ? "±0.00" : (dt > 0 ? "+" : "−") + Math.abs(dt).toFixed(2)) + " s";

export function caseChange(journey: VisitRun["journey"], threshold: number) {
  const before = journey?.weightBefore, after = journey?.weightAfter;
  if (before === undefined || after === undefined) return;
  return { before, after, added: after - before, crossed: before < threshold && after >= threshold };
}

// The same roll supplies every counterfactual. Each trip starts from the door,
// so a late responder may be at a different position by the time Q is reached.
export function atlasComparison(host: HTMLElement, scene: Scene, run: VisitRun, config: VisitConfig, en: boolean) {
  const trip = run.journey;
  if (!trip) return;
  const tr = (cn: string, english: string) => en ? english : cn;
  const node = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const root = node(host, "section");
  root.className = "vr-atlas-compare";
  root.dataset.visit = "atlas-comparison";
  node(root, "strong", tr("同局对照 · 入口到接驳站", "Same draw · Entry to shuttle"));
  const linked = run.roll.enemies.length > 1 && config.combat && config.pursuit;
  const table = node(root, "table");
  const header = node(node(table, "thead"), "tr");
  for (const column of [tr("取箱", "Case"), tr("联动", "Help"), tr("全程", "Total"), "Q → T", "HP"])
    node(header, "th", column).scope = "col";
  const body = node(table, "tbody");
  const rows: { choice: "A" | "B"; support: boolean; row: HTMLTableRowElement; selected: boolean }[] = [];
  for (const choice of ["A", "B"] as const) {
    for (const support of linked ? [false, true] : [config.support]) {
      const row = node(body, "tr");
      const selected = choice === trip.choice && support === config.support;
      if (selected) row.className = "vr-current";
      node(row, "th", choice).scope = "row";
      node(row, "td", linked ? (support ? tr("开", "On") : tr("关", "Off")) : "—");
      for (let i = 0; i < 3; i++) node(row, "td", "…");
      rows.push({ choice, support, row, selected });
    }
  }
  const caption = node(root, "small", tr("单位为秒。Q → T 从抵达服务台起算，含启动和等箱。", "Seconds. Q → T includes activation and waiting."));
  const delta: string[] = [];
  const loadDelta: string[] = [];
  const totals = new Map<string, number>();
  let index = 0;
  function fill() {
    if (!host.isConnected || !root.isConnected || !trip) return;
    const { choice, support, row, selected } = rows[index++];
    const result = selected ? run : simulateVisit(scene, trip.ingress, { ...config, atlasExit: choice, support }, run.roll);
    const j = result?.journey;
    const station = j?.station;
    row.cells[0].textContent = j?.miss !== undefined ? "A→B" : choice;
    row.cells[2].textContent = station?.toFixed(2) ?? (result?.outcome === "down" ? tr("倒下", "Down") : "—");
    row.cells[3].textContent = j?.station !== undefined && j.desk !== undefined ? (j.station - j.desk).toFixed(2) : "—";
    row.cells[4].textContent = result ? result.at(result.duration).hp.toFixed(1) : "—";
    if (station !== undefined) {
      if (!support) totals.set(choice, station);
      else if (totals.has(choice)) {
        delta.push(choice + " " + timeDelta(station - totals.get(choice)!));
      }
    }
    if (support === config.support && config.dynamicLoad) {
      // Compare with a weightless case, preserving ordinary loot, guards and the support switch.
      // Speed and sound can only change if this pickup crosses the threshold.
      const baseline = caseChange(j, scene.data.profile.threshold)?.crossed
        ? simulateVisit(scene, trip.ingress, { ...config, atlasExit: choice, caseLoad: 0 }, run.roll)?.journey?.station
        : station;
      loadDelta.push(choice + " " + (station !== undefined && baseline !== undefined
        ? timeDelta(station - baseline) : "—"));
    }
    if (index < rows.length) window.setTimeout(fill, 0);
    else {
      if (delta.length) {
        const line = node(root, "div", tr("开启联动后　", "With support  ") + delta.join("  /  "));
        root.insertBefore(line, caption);
      }
      if (loadDelta.length) {
        const line = node(root, "div", tr("黄箱计重后　", "With case weight  ") + loadDelta.join("  /  "));
        line.dataset.visit = "atlas-load-delta";
        root.insertBefore(line, caption);
        caption.textContent += tr(" 黄箱按当前联动设置与 0 kg 对照。", " Case times compare against 0 kg at current support settings.");
      }
    }
  }
  window.setTimeout(fill, 0);
}
