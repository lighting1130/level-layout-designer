import { distance } from "./geometry";
import { categories, colors, uid } from "./model";
import type { Panel } from "./panels";
import { inside } from "./poi-math";
import type { Pt, Route, Scene } from "./types";
import { navigatorFor } from "./visit-navigation";
import { visitCandidates } from "./visit-rules";
import type { VisitConfig } from "./visit-types";

function targets(scene: Scene, c: VisitConfig) {
  const region = scene.data.poi.regions.find((r) => r.id === c.area);
  return visitCandidates(scene, c).filter((p) => p.kind === "loot" && (!c.area || (region && inside(region, p))));
}

// Keep the route independent of seed and stage. A single failed leg cancels
// the operation, so no partial sweep is recorded as a successful one.
export async function buildSweepRoute(
  scene: Scene,
  c: VisitConfig,
  source: Route,
  en: boolean,
  active: (remaining: number) => boolean = () => true,
): Promise<{ route: Route } | { error: string }> {
  const tr = (zh: string, eng: string) => (en ? eng : zh);
  const slots = targets(scene, c);
  if (!slots.length)
    return {
      error: tr("范围内没有物资候选点，请添加物资或切换区域。", "No loot candidates here. Add loot or change area."),
    };
  const nav = navigatorFor(scene);
  const start = source.points[0],
    end = source.points[source.points.length - 1];
  if (!nav.clear(start, start))
    return { error: tr("起点在障碍内，请移动起点。", "Move the route start outside obstacles.") };
  const points: Pt[] = [{ x: start.x, y: start.y }];
  // A candidate at the destination is covered by the final leg.
  const pending = slots.filter((p) => distance(p, end) > 0);
  let from = start;
  let lastYield = performance.now();
  while (pending.length) {
    pending.sort((a, b) => distance(from, a) - distance(from, b));
    let best = Infinity,
      index = -1;
    let path: Pt[] = [];
    for (let i = 0; i < pending.length; i++) {
      const target = pending[i];
      // A straight line is a lower bound for every remaining detour.
      if (distance(from, target) >= best) break;
      if (performance.now() - lastYield >= 12) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!active(pending.length)) return { error: "" };
        lastYield = performance.now();
      }
      const leg = nav.path(from, target);
      if (!leg) continue;
      const length = leg.reduce((sum, p, j) => sum + distance(j ? leg[j - 1] : from, p), 0);
      if (length < best) {
        best = length;
        path = leg;
        index = i;
      }
    }
    if (index === -1) {
      const n = slots.indexOf(pending[0]) + 1;
      return {
        error: tr(
          "找不到通往范围内第 " + n + " 个物资点的路径，请检查墙体和点位。",
          "No path to loot candidate " + n + " in this area. Check walls and placement.",
        ),
      };
    }
    points.push(...path);
    from = pending.splice(index, 1)[0];
  }
  const exit = nav.path(from, end);
  if (!exit)
    return {
      error: tr("找不到到达终点的路径，请检查通道和终点。", "No path to the end. Check openings and the endpoint."),
    };
  points.push(...exit);
  if (points.length < 2)
    return { error: tr("起终点与物资重合，请移动起点或终点。", "Move the start or end away from the loot.") };
  const region = scene.data.poi.regions.find((r) => r.id === c.area);
  // Leave room for a unique suffix within sanitizeAnalysis's name limit.
  const name = (tr("全搜", "Sweep") + " · " + (region?.name ?? tr("全图", "Map"))).slice(0, 56).trimEnd();
  const names = new Set(scene.data.routes.map((r) => r.name));
  let label = name;
  for (let n = 2; names.has(label); n++) label = name + " " + n;
  return {
    route: {
      id: uid(),
      name: label,
      category: "search",
      color: colors[categories.indexOf("search")],
      points,
      arrows: true,
      visible: true,
      dashed: false,
    },
  };
}

export function addSweepControl(
  root: HTMLElement,
  t: Panel,
  c: VisitConfig,
  route: Route,
  en: boolean,
  beforeCommit: () => void,
) {
  const tr = (zh: string, eng: string) => (en ? eng : zh);
  const row = document.createElement("div");
  row.className = "an-row";
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.visit = "generate-sweep";
  const count = targets(t.scene, c).length;
  const label = tr("生成全 POI 搜索动线", "Generate full POI sweep") + " · " + count;
  button.textContent = label;
  row.append(button);
  if (route.category === "search") {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = tr("编辑路线", "Edit route");
    edit.onclick = () => t.pick(route.id);
    row.append(edit);
  }
  const hint = document.createElement("p");
  hint.className = "an-help";
  hint.setAttribute("role", "status");
  hint.textContent = tr(
    "保留起终点，就近遍历所选区域的物资候选点。新增可编辑动线，按全程计时。",
    "Keep both endpoints and visit all loot candidates in scope, nearest first. Adds an editable, fully timed route.",
  );
  root.append(row, hint);
  let pending = false;
  button.onclick = async () => {
    if (pending) {
      pending = false;
      button.disabled = true;
      return;
    }
    pending = true;
    button.textContent = tr("正在寻路…", "Finding paths…");
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!button.isConnected) return;
    const result = await buildSweepRoute(t.scene, c, route, en, (remaining) => {
      button.textContent = tr("取消寻路", "Cancel") + " · " + (count - remaining) + "/" + count;
      return pending && button.isConnected;
    });
    pending = false;
    if (!button.isConnected) return;
    if ("error" in result) {
      hint.textContent = result.error || tr("已取消寻路。", "Cancelled.");
      button.disabled = false;
      button.textContent = label;
      return;
    }
    beforeCommit();
    t.commit((d) => {
      d.show.routes = true;
      d.routes.push(result.route);
      d.visit.route = result.route.id;
      d.visit.area = "";
    });
  };
}
