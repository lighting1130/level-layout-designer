import {
  sweepDoors,
  sweepGuardNumber,
  sweepOutside,
  sweepPlans,
  sweepRun,
  sweepSeeds,
  sweepWeights,
  type SweepOptions,
} from "./atlas-sweep";

const header = {
  zh: [
    "入口", "入场负重%", "种子", "楼外巡查", "计划", "实际取箱", "全程m", "楼内起点", "楼外起点", "搜索顺序与物资",
    "拾取件数", "其中稀有", "首次交战秒", "交战次数", "到Q秒", "到Q负重%", "启动秒", "取箱秒", "取箱后负重%",
    "出楼秒", "到站秒", "到站生命", "黄箱kg", "低压秒",
  ],
  en: [
    "Entrance", "Initial load %", "Seed", "Outside patrol", "Plan", "Actual pickup", "Distance (m)",
    "Hall spawn", "Outside spawn", "Pickups in order", "Items", "Rare items", "First fight (s)", "Fights",
    "Desk (s)", "Desk load %", "Activated (s)", "Case taken (s)", "Load after case %", "Exit (s)",
    "Shuttle (s)", "Shuttle HP", "Case (kg)", "Low tension (s)",
  ],
};

function line(cells: (string | number | undefined)[]) {
  return cells.map((cell) => {
    const value = String(cell ?? "");
    const safe = /^\s*[=+\-@]/.test(value) ? "'" + value : value;
    return '"' + safe.replace(/"/g, '""') + '"';
  }).join(",");
}

// Use the same seven-decimal timestamps as the standalone T2 replay before
// formatting hundredths, including events on half-centisecond boundaries.
function decimal(n?: number) {
  return n === undefined ? "" : Number(n.toFixed(7)).toFixed(2);
}

function row(options: SweepOptions, en: boolean) {
  const { run, curve } = sweepRun(options, en);
  const j = run.journey!;
  const end = run.at(run.duration);
  const fights = run.events.filter((e) => e.kind === "fight");
  const pickups = run.events.filter((e) => e.kind === "pickup")
    .map((e) => run.roll.items.find((item) => item.id === e.id)!);
  const spawn = (group: string) => {
    const guard = run.roll.enemies.find(({ actor }) => actor.group === group);
    return guard ? "#" + sweepGuardNumber(guard.actor.id) : en ? "None" : "无";
  };
  const mode = en ? { on: "Linked", off: "Independent", one: "None" } : { on: "联动", off: "独立", one: "无" };
  const entrance = en ? { east: "East", south: "South" } : { east: "东门", south: "南门" };
  return line([
    entrance[options.door], options.weight, options.seed, mode[options.outside], options.plan,
    j.take === undefined ? "" : j.actual, decimal(end.metres - run.startM), spawn("hall"), spawn("outside"),
    pickups.map((item) => item.id.toUpperCase() + " " + item.name).join(" → "),
    pickups.length, pickups.filter((item) => item.rare).length, decimal(fights[0]?.time), fights.length,
    decimal(j.desk), j.desk === undefined ? "" : run.at(j.desk).weight, decimal(j.start),
    decimal(j.take), j.weightAfter, decimal(j.exit), decimal(j.station), decimal(end.hp),
    j.weightAfter === undefined || j.weightBefore === undefined ? "" : (j.weightAfter - j.weightBefore) * 45 / 100,
    decimal(curve.calmSeconds),
  ]);
}

// Keep rows in the original offline export's order, independent of UI state.
function* matrix(): Generator<SweepOptions> {
  for (const door of [...sweepDoors].reverse())
    for (const weight of sweepWeights)
      for (const seed of sweepSeeds)
        for (const plan of sweepPlans)
          for (const outside of sweepOutside)
            yield { door, weight, seed, plan, outside };
}

export async function sweepCSV(
  en: boolean,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<string> {
  const total = sweepDoors.length * sweepWeights.length * sweepSeeds.length * sweepPlans.length * sweepOutside.length;
  const lines = [line(en ? header.en : header.zh)];
  let done = 0;
  signal.throwIfAborted();
  progress(0, total);
  let start = performance.now();
  for (const options of matrix()) {
    signal.throwIfAborted();
    lines.push(row(options, en));
    done++;
    if (done < total && performance.now() - start >= 10) {
      progress(done, total);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
  }
  progress(done, total);
  signal.throwIfAborted();
  return "\ufeff" + lines.join("\r\n");
}
