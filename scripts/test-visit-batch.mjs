// Run with node scripts/test-visit-batch.mjs. The scheduler is local to this bundle.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents:
      'export * from "./visit-batch"; export * from "./sample"; export * from "./visit-rules"; export * from "./visit-sim";',
  },
  // Advance time beyond the chunk budget on every tick. This guarantees a
  // cancellable gap even on fast machines, without altering Node's timers.
  banner: {
    js: `
    export const pending = new Map();
    let batchId = 0, testClock = 0;
    const window = {
      setTimeout(fn) { pending.set(++batchId, fn); return batchId; },
      clearTimeout(key) { pending.delete(key); }
    };
    const performance = { now: () => testClock += 20 };
  `,
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const { compareVisits, example, nextSeed, pending, rollVisit, sampleSize, simulateVisit, stages, stats, summarize } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const max = 2147483647;
assert.equal(nextSeed(max, 0), max);
assert.equal(nextSeed(max), 1);
assert.equal(nextSeed(max - 2, 5), 3);
assert.equal(sampleSize, 20);
assert.deepEqual(stages, ["early", "mid", "late"]);

// Zero is an immediate encounter. Being detected alone does not count as
// spotting an enemy. Only searched drops contribute to the item summary.
const base = {
  roll: {
    enemies: [
      { actor: { id: "a" }, kind: "guard" },
      { actor: { id: "b" }, kind: "scout" },
    ],
    items: [
      { id: "one", rare: true },
      { id: "two", rare: false },
      { id: "outside", rare: true },
    ],
  },
  duration: 18,
  outcome: "complete",
  startM: 0,
  tracks: { spot: [], seen: [], heard: [], chase: [], sweep: [], fight: [], loot: [] },
  at: () => ({ hp: 100, weight: 5, metres: 27 }),
  events: [
    { kind: "heard", id: "a", time: 0 },
    { kind: "seen", id: "a", time: 0 },
  ],
};
const miss = summarize(base, "mid", 1, 75);
assert.equal(miss.time, undefined);
assert.equal(miss.type, undefined);
assert.equal(miss.heard, 0);
assert.equal(miss.seen, 0);
const immediate = summarize(
  {
    ...base,
    events: [
      ...base.events,
      { kind: "spot", id: "b", time: 0 },
      { kind: "spot", id: "a", time: 2 },
      { kind: "loot", id: "one", time: 4 },
      { kind: "pickup", id: "one", time: 5, weight: 5, delta: 0 },
      { kind: "loot", id: "two", time: 6 },
      { kind: "pickup", id: "two", time: 7, weight: 5, delta: 0 },
      { kind: "loot", id: "outside", time: 17 },
    ],
  },
  "mid",
  2,
  75,
);
const { curve, ...values } = immediate;
assert.ok(curve.points.length > 1 && curve.peak >= 0 && curve.peak <= 100);
assert.deepEqual(values, {
  stage: "mid",
  seed: 2,
  time: 0,
  type: "scout",
  seen: 0,
  heard: 0,
  items: 2,
  rare: 1,
  duration: 18,
  result: "complete",
  hp: 100,
  load: 5,
  defeated: 0,
  chases: 0,
  sweeps: 0,
  sweepSeconds: 0,
  reacquisitions: 0,
  alerts: 0,
  supports: 0,
  supportFights: 0,
  supportSeconds: 0,
  maxFighting: 0,
  fights: 0,
  metres: 27,
  fightSeconds: 0,
});
// Count each enemy's sweep, but do not double-count time in an overlapping sweep.
const searched = summarize(
  {
    ...base,
    tracks: {
      ...base.tracks,
      sweep: [
        { from: 1, to: 4.5 },
        { from: 10, to: 12 },
      ],
    },
    events: [
      { kind: "lost", id: "a", time: 0 },
      { kind: "sweep", id: "a", time: 1 },
      { kind: "sweep", id: "b", time: 1.5 },
      { kind: "reacquire", id: "a", time: 2 },
      { kind: "escape", id: "b", time: 4.5 },
      { kind: "sweep", id: "a", time: 10 },
      { kind: "escape", id: "a", time: 12 },
    ],
  },
  "mid",
  3,
  75,
);
assert.deepEqual([searched.sweeps, searched.sweepSeconds, searched.reacquisitions], [3, 5.5, 1]);
// Only two of three alerts lead to movement. One responder joins combat.
// The other disengages, then fights independently after the first pair leave.
const assistance = summarize(
  {
    ...base,
    tracks: {
      ...base.tracks,
      support: [{ from: 1, to: 3 }],
      fight: [{ from: 0, to: 4 }, { from: 8, to: 9 }],
    },
    events: [
      { kind: "fight", id: "a", time: 0 },
      { kind: "alert", id: "b", time: 0, sourceId: "a" },
      { kind: "alert", id: "c", time: 0, sourceId: "a" },
      { kind: "alert", id: "d", time: 0, sourceId: "a" },
      { kind: "support", id: "b", time: 1, sourceId: "a" },
      { kind: "support", id: "c", time: 1, sourceId: "a" },
      { kind: "fight", id: "b", time: 2, sourceId: "a" },
      { kind: "defeat", id: "a", time: 3 },
      { kind: "escape", id: "c", time: 3 },
      { kind: "defeat", id: "b", time: 4 },
      { kind: "fight", id: "c", time: 8 },
      { kind: "defeat", id: "c", time: 9 },
    ],
    at: (t) => ({
      ...base.at(t),
      fighting: [t < 3 && "a", t >= 2 && t < 4 && "b", t >= 8 && t < 9 && "c"].filter(Boolean),
    }),
  },
  "mid",
  4,
  75,
);
assert.equal(assistance.alerts, 3);
assert.equal(assistance.supports, 2);
assert.equal(assistance.supportFights, 1);
assert.equal(assistance.supportSeconds, 2);
assert.equal(assistance.maxFighting, 2);
assert.equal(assistance.fights, 3);
assert.equal(assistance.fightSeconds, 5);
assert.equal(stats([miss, assistance]).supports, 1);
assert.equal(stats([miss, assistance]).supportFights, 0.5);
const basics = (rows) => {
  const { median, missed, items, rare } = stats(rows);
  return { median, missed, items, rare };
};
assert.equal(stats([miss, { ...immediate, result: "down" }]).down, 1);
assert.deepEqual(basics([miss, miss]), { median: undefined, missed: 2, items: 0, rare: 0 });
assert.deepEqual(basics([miss, immediate]), { median: 0, missed: 1, items: 1, rare: 1 });
const late = { ...immediate, time: 11, rare: 2 };
assert.deepEqual(basics([late, miss, immediate, miss]), { median: 5.5, missed: 2, items: 1, rare: 2 });
assert.equal(stats([late, miss, immediate, { ...immediate, time: 3 }]).median, 3);

const scene = example(false);
const south = scene.data.routes.find((r) => r.id === "south"),
  east = scene.data.routes.find((r) => r.id === "east");
const config = scene.data.visit,
  original = structuredClone(config);
const total = sampleSize * stages.length;
function tick() {
  const [id, run] = pending.entries().next().value;
  pending.delete(id);
  run();
}
for (const started of [false, true]) {
  const updates = [];
  const cancel = compareVisits(scene, south, config, false, (done) => updates.push(done));
  assert.equal(updates.length, 0);
  if (started) {
    tick();
    assert.ok(updates[0] > 0 && updates[0] < total);
  }
  cancel();
  assert.equal(pending.size, 0);
}

function compare(route, c, en = false) {
  let previous = 0,
    rows;
  compareVisits(scene, route, c, en, (done, results) => {
    assert.ok(previous < done && done <= total);
    previous = done;
    if (done === total) rows = results;
    else assert.equal(results, undefined);
  });
  for (let i = 0; i < total && pending.size; i++) tick();
  assert.equal(pending.size, 0);
  assert.equal(rows.length, total);
  return rows;
}

// Each stage must use the same 20 seeds, including across the wrap boundary.
// Equal rules must also give identical outcomes for each paired seed.
const shared = {
  ...config,
  seed: max - 1,
  rules: Object.fromEntries(stages.map((stage) => [stage, config.rules.mid])),
};
const rows = compare(south, shared);
const seeds = [max - 1, max, ...Array.from({ length: sampleSize - 2 }, (_, i) => i + 1)];
const byStage = (stage) => rows.filter((r) => r.stage === stage).map(({ stage, ...sample }) => sample);
const baseline = byStage("early");
assert.deepEqual(
  baseline.map((r) => r.seed),
  seeds,
);
assert.deepEqual(byStage("mid"), baseline);
assert.deepEqual(byStage("late"), baseline);

// Exercise the airport demo end-to-end. Replaying a batch row with its own
// seed and stage must agree with the individual visit, including search time.
const demo = compare(south, config);
assert.deepEqual(compare(south, config, true), demo);
assert.ok(demo.every((r) => !r.alerts && !r.supports && !r.supportFights && !r.supportSeconds));
assert.ok(demo.every((r) => (r.fights ? r.maxFighting >= 1 && r.maxFighting <= r.fights : r.maxFighting === 0)));
for (const row of demo) {
  const c = { ...config, stage: row.stage, seed: row.seed };
  const run = simulateVisit(scene, south, c, rollVisit(scene, c, false));
  assert.deepEqual(summarize(run, c.stage, c.seed, scene.data.profile.threshold), row);
}
const selected = demo.find((r) => r.seed === config.seed && r.stage === config.stage);
assert.ok(selected.time > 0 && selected.time < selected.duration && selected.items > 0);
assert.ok(demo.some((r) => r.time === 0));
assert.ok(demo.some((r) => r.time === undefined));
const side = compare(east, config).find((r) => r.seed === config.seed && r.stage === config.stage);
assert.ok(side.time > 0 && side.items > 0 && side.duration > selected.duration);
assert.deepEqual(config, original);
console.log("POI batch comparison checks passed.");
