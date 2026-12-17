import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["atlas", "atlas-sweep", "visit-navigation", "visit-rules", "visit-sim"]
      .map((name) => 'export * from "./' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  atlasExample,
  atlasPoint,
  navigatorFor,
  rollVisit,
  simulateVisit,
  sweepRun,
  defaultSweep,
  sweepGuardNumber,
  sweepSeeds,
  sweepDoors,
  sweepWeights,
  sweepPlans,
  sweepOutside,
} = await import("data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64"));

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + " != " + expected);
const scene = atlasExample(false);
const nav = navigatorFor(scene);
const pickups = (run) => run.events.filter((e) => e.kind === "pickup");
assert.equal(scene.data.visit.route, "south-search");
assert.equal(
  sweepSeeds.length * sweepWeights.length * sweepDoors.length * sweepPlans.length * sweepOutside.length,
  720,
);
for (const [door, start, metres, order] of [
  ["south", atlasPoint.S, 168.2825681874, [5, 4, 6, 7, 8, 3, 2, 1]],
  ["east", atlasPoint.E, 204.6038352277, [3, 8, 7, 6, 5, 4, 1, 2]],
]) {
  const route = scene.data.routes.find((r) => r.id === door + "-full");
  assert.deepEqual(route.points[0], start);
  assert.deepEqual(route.points.at(-1), atlasPoint.Q);
  route.points.slice(1).forEach((p, i) => assert.ok(nav.clear(route.points[i], p)));
  const config = { ...scene.data.visit, route: route.id, enemyCount: 0, lootCount: 8, atlasExit: "Q" };
  const all = simulateVisit(scene, route, config, rollVisit(scene, config, false));
  near(all.endM, metres);
  const ids = order.map((n) => "m" + n);
  assert.deepEqual(
    pickups(all).map((e) => e.id),
    ids,
  );
  for (const [i, seed] of sweepSeeds.entries()) {
    const { run } = sweepRun(
      {
        door,
        seed,
        plan: sweepPlans[i % 2],
        weight: sweepWeights[i % 3],
        outside: sweepOutside[i % 3],
      },
      i % 2 === 0,
    );
    assert.equal(run.roll.items.length, 4);
    const found = pickups(run);
    assert.deepEqual(
      found.map((e) => e.id),
      ids.filter((id) => run.roll.items.some((item) => item.id === id)),
    );
    assert.ok(found.at(-1).time < run.journey.desk);
    assert.equal(run.journey.station, run.duration);
    near(run.journey.weightAfter - run.journey.weightBefore, 10);
    const end = run.at(run.duration).player;
    near(end.x, atlasPoint.T.x);
    near(end.y, atlasPoint.T.y);
  }
}

// Reference replays from the T2 all-candidate study, including rewind after taking the case.
const { run, curve } = sweepRun(defaultSweep, false);
assert.deepEqual(
  run.roll.enemies.map((e) => sweepGuardNumber(e.actor.id)),
  [3, 4],
);
assert.deepEqual(
  pickups(run).map((e) => e.weight),
  [76, 82, 90, 100],
);
near(run.journey.desk, 49.9562689);
near(run.journey.take, 64.9562689);
near(run.duration, 69.9562689);
near(curve.peak, 99.7140662);
near(curve.calmSeconds, 45.1884858);
const frame = run.at(12);
assert.equal(frame.speed, 6);
const final = run.at(run.duration);
near(final.hp, 55.2);
near(final.speed, 3.6);
assert.equal(final.weight, 110);
assert.deepEqual(run.at(12), frame);
for (const outside of ["one", "off"]) {
  const { run: variant } = sweepRun({ ...defaultSweep, outside }, true);
  assert.equal(variant.roll.enemies.length, outside === "one" ? 1 : 2);
  near(variant.duration, 68.3562689);
  assert.equal(variant.events.filter((e) => e.kind === "fight").length, 1);
}
const east = sweepRun({ door: "east", seed: 55, weight: 0, plan: "A", outside: "on" }, true).run;
near(east.journey.desk, 43.3006392);
near(east.duration, 58.3006392);
console.log("T2 full sweep routes and replays passed");
