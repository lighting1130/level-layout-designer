import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const mod = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/analysis/", import.meta.url)),
    contents: ["model", "sample", "visit-rules"].map((name) => 'export * from "./' + name + '";').join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { example, normalizeVisit, rollVisit, sanitizeAnalysis, visitCandidates } = await import(
  "data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64")
);

const base = normalizeVisit();
assert.deepEqual(sanitizeAnalysis({}).visit, base);
assert.deepEqual([base.stage, base.existing, base.radius, base.search], ["mid", true, 2, 1.5]);
assert.deepEqual([base.combat, base.pursuit, base.dynamicLoad], [true, true, true]);
assert.deepEqual(base.loads, { supplies: 8, medical: 6, parts: 12, valuable: 10, key: 1 });
const custom = normalizeVisit({
  combat: false,
  pursuit: false,
  dynamicLoad: false,
  chaseSeconds: -1,
  fightSeconds: 100,
  loads: { supplies: 0, medical: NaN, parts: 200, valuable: 9.5, key: -2 },
});
assert.deepEqual(
  [custom.combat, custom.pursuit, custom.dynamicLoad, custom.chaseSeconds, custom.fightSeconds],
  [false, false, false, 0.1, 30],
);
assert.deepEqual(custom.loads, { supplies: 0, medical: 6, parts: 100, valuable: 9.5, key: 0 });
assert.deepEqual(sanitizeAnalysis({ visit: custom }).visit, custom);
assert.deepEqual([base.support, base.supportRadius, base.supportDelay], [false, 22, 0.8]);
const allied = normalizeVisit({ support: true, supportRadius: 12.5, supportDelay: 0 });
assert.deepEqual([allied.support, allied.supportRadius, allied.supportDelay], [true, 12.5, 0]);
assert.deepEqual(sanitizeAnalysis({ visit: allied }).visit, allied);
const badSignal = normalizeVisit({ support: "false", supportRadius: -1, supportDelay: 23 });
assert.deepEqual([badSignal.support, badSignal.supportRadius, badSignal.supportDelay], [false, 0, 10]);
assert.equal(normalizeVisit({ supportRadius: Infinity }).supportRadius, 22);
assert.equal(normalizeVisit({ supportRadius: 900 }).supportRadius, 100);
assert.equal(normalizeVisit({ supportDelay: -3 }).supportDelay, 0);
assert.equal(base.searchSeconds, 6);
assert.equal(base.searchRadius, 4);
const hunt = normalizeVisit({ searchSeconds: 55, searchRadius: -1 });
assert.equal(hunt.searchSeconds, 30);
assert.equal(hunt.searchRadius, 0.5);
assert.equal(normalizeVisit({ searchSeconds: 0 }).searchSeconds, 0);
assert.deepEqual(sanitizeAnalysis({ visit: hunt }).visit, hunt);
const scene = example(false);
const cfg = scene.data.visit;
const point = cfg.points[0];
const malformed = normalizeVisit({
  seed: -3,
  stage: "constructor",
  radius: NaN,
  search: -1,
  rules: { mid: { enemy: 130, elite: -9, rare: Infinity, loot: 0 } },
  points: [null, {}, { ...point, id: "__proto__" }, { ...point, x: Infinity }, { ...point, type: "medical" }, point],
});
assert.equal(malformed.seed, 1);
assert.equal(normalizeVisit({ seed: 1e14 }).seed, 2147483647);
assert.deepEqual(malformed.points, [{ ...point, type: "random" }]);
assert.deepEqual(malformed.rules.mid, { enemy: 100, elite: 0, rare: base.rules.mid.rare, loot: 0 });
assert.equal(malformed.stage, "mid");
assert.equal(malformed.search, 0);
assert.equal(malformed.radius, 2);
const selected = { ...cfg, area: "west", route: "south" };
assert.deepEqual(sanitizeAnalysis({ ...scene.data, visit: selected }).visit, selected);
assert.deepEqual(sanitizeAnalysis({ visit: selected }).visit, cfg);

const roll = (config = cfg) => rollVisit(scene, config, false);
const before = JSON.stringify(scene);
const result = roll();
assert.deepEqual(result, roll());
assert.notDeepEqual(result, roll({ ...cfg, seed: cfg.seed + 1 }));
const shuffled = roll({ ...cfg, points: [...cfg.points].reverse() });
assert.deepEqual(new Set(shuffled.enemies), new Set(result.enemies));
assert.deepEqual(new Set(shuffled.items), new Set(result.items));
assert.equal(JSON.stringify(scene), before);
for (const stage of ["early", "mid", "late"]) {
  const zh = roll({ ...cfg, stage });
  const en = rollVisit(example(true), { ...cfg, stage }, true);
  assert.deepEqual(
    zh.enemies.map((e) => e.kind),
    en.enemies.map((e) => e.kind),
  );
  assert.deepEqual(
    zh.items.map((i) => i.kind),
    en.items.map((i) => i.kind),
  );
}

// A fixed type locks the class, not the slot's occurrence rate. Keys are guaranteed.
const all = { enemy: 100, elite: 100, loot: 100, rare: 100 };
const none = { enemy: 0, elite: 0, loot: 0, rare: 0 };
const preset = (row, extra) => ({ ...cfg, rules: { ...cfg.rules, mid: row }, ...extra });
const empty = roll(preset(none));
assert.deepEqual(empty.enemies, []);
assert.deepEqual(
  empty.items.map((i) => i.kind),
  ["key"],
);
assert.deepEqual(roll(preset(none, { existing: false })), { enemies: [], items: [] });
const full = roll(preset(all));
assert.equal(full.enemies.filter((e) => e.kind === "elite").length, 3);
assert.equal(full.enemies.find((e) => e.actor.id === "west-hall").kind, "guard");
assert.ok(full.items.every((i) => i.name && (i.kind === "key" ? !i.rare : i.rare)));
assert.ok(!full.enemies.some((e) => e.actor.id === "east-g" || e.actor.kind === "observer"));
assert.equal(visitCandidates(scene, cfg).length, cfg.points.length + 3);
assert.deepEqual(visitCandidates(scene, { ...cfg, existing: false }), cfg.points);
const original = roll(preset({ ...all, rare: 0 }, { points: [] }));
assert.ok(original.items.find((i) => i.id === "loot").rare);
scene.data.poi.loot.loot = "none";
assert.deepEqual(
  roll(preset(all, { points: [] })).items.map((i) => i.id),
  ["trigger"],
);

// Check monotonic occupancy and conditional class/quality frequencies across the same seeds.
const pair = [point, { ...point, id: "item", kind: "loot" }];
const counts = { enemy: 0, elite: 0, loot: 0, rare: 0 };
const runs = 2500;
const types = new Set();
for (let seed = 1; seed <= runs; seed++) {
  const [early, mid, late] = ["early", "mid", "late"].map((stage) =>
    roll({ ...cfg, stage, seed, points: pair, existing: false }),
  );
  for (const key of ["enemies", "items"]) {
    assert.ok(early[key].length <= mid[key].length && mid[key].length <= late[key].length);
  }
  counts.enemy += mid.enemies.length;
  counts.loot += mid.items.length;
  if (mid.enemies.length) types.add(mid.enemies[0].kind);
  if (mid.enemies[0]?.kind === "elite") counts.elite++;
  if (mid.items[0]?.rare) counts.rare++;
}
assert.equal(types.size, 4);
const observed = {
  enemy: counts.enemy / runs,
  elite: counts.elite / counts.enemy,
  loot: counts.loot / runs,
  rare: counts.rare / counts.loot,
};
for (const key in observed) assert.ok(Math.abs(100 * observed[key] - cfg.rules.mid[key]) < 4);

// Existing patrol bindings survive. Group quotas apply after the active filter.
const mapOnly = preset(all, { points: [] });
scene.data.actors[0].patrol = "loop";
assert.equal(roll(mapOnly).enemies[0].actor.patrol, "loop");
scene.data.actors[1].active = true;
assert.equal(roll(mapOnly).enemies.length, 1);
scene.data.groups.A = 0;
assert.equal(roll(mapOnly).enemies.length, 0);
const [{ actor }] = roll(
  preset(all, { existing: false, points: [{ ...point, ...scene.data.routes[2].points[0] }] }),
).enemies;
assert.equal(actor.patrol, "loop");
console.log("Visit config, deterministic rolls, progression, patrols, groups, map quality and keys passed.");
