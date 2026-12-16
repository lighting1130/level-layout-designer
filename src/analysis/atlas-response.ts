import type { VisitRun } from "./visit-types";

// The atlas uses 32 drawing units per metre, with the origin at the hall's
// north-west corner. Only count an inward crossing within a door opening.
function firstEntry(run: VisitRun, id: string) {
  const points = run.actorTrace(id);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    for (const [door, axis, across, edge, centre] of [
      ["S", "y", "x", 32, 8],
      ["E", "x", "y", 40, 18],
    ] as const) {
      if (a[axis] < edge * 32 || b[axis] >= edge * 32) continue;
      const t = (a[axis] - edge * 32) / (a[axis] - b[axis]);
      const at = a[across] + (b[across] - a[across]) * t;
      if (Math.abs(at - centre * 32) < 2 * 32) {
        return { door, time: a.time + t * (b.time - a.time) };
      }
    }
  }
}

export function atlasResponse(run: VisitRun) {
  const outside = run.roll.enemies.find((e) => e.actor.group === "outside")?.actor;
  if (!outside) return;
  const events = run.events.filter((e) => e.id === outside.id);
  const alert = events.find((e) => e.kind === "alert");
  const sent = events.find((e) => e.kind === "support");
  const fight = events.find((e) => e.kind === "fight");
  const contact = events.find((e) => e.kind === "heard" || e.kind === "seen");
  const entry = firstEntry(run, outside.id);
  return {
    id: outside.id, name: outside.name, alert: alert?.time, sent: sent?.time,
    entry, contact: contact?.time, fight: fight?.time,
    joined: !!sent && fight?.sourceId === sent.sourceId,
  };
}

export function atlasReport(run: VisitRun, en: boolean): string {
  const response = atlasResponse(run);
  if (!response) return "";
  const { name, alert, sent, entry, contact, fight, joined } = response;
  const tr = (cn: string, english: string) => (en ? english : cn);
  const parts = [name];
  const time = (t: number, label: string) => parts.push(label + " " + t.toFixed(2) + " s");
  if (alert !== undefined) time(alert, tr("接报", "Alert"));
  if (sent !== undefined) time(sent, tr("出发", "Sent"));
  else if (contact !== undefined) time(contact, tr("自行发现", "Own contact"));
  if (entry) time(entry.time, entry.door === "S" ? tr("进南门", "South entry") : tr("进东门", "East entry"));
  if (fight !== undefined) time(fight, joined ? tr("支援参战", "Joined") : tr("交战", "Fight"));
  if (sent === undefined && contact === undefined) {
    parts.push(alert === undefined ? tr("未接报", "No alert") : tr("尚未出发", "Pending"));
  } else if (!entry) parts.push(tr("未进楼", "Stayed outside"));
  else if (fight === undefined) parts.push(tr("未参战", "No fight"));
  return parts.join(" · ");
}
