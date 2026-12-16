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
const { example, normalizeVisit, rollVisit, sanitizeAnalysis } = await import(
  "data:text/javascript;base64," + Buffer.from(mod.outputFiles[0].contents).toString("base64")
);

const defaults = normalizeVisit();
assert.deepEqual([defaults.selection, defaults.enemyCount, defaults.lootCount], ["chance", 1, 4]);
const invalid = normalizeVisit({ selection: "unknown", enemyCount: -1, lootCount: 800 });
assert.deepEqual([invalid.selection, invalid.enemyCount, invalid.lootCount], ["chance", 0, 500]);
assert.equal(normalizeVisit({ enemyCount: Infinity }).enemyCount, 1);
assert.equal(normalizeVisit({ lootCount: "8" }).lootCount, 4);
assert.equal(normalizeVisit({ enemyCount: 2.9 }).enemyCount, 3);

const scene = example(false);
const guard = scene.data.actors[0];
const guards = [0, 1, 2].map((i) => ({
  ...guard,
  id: "guard-" + i,
  name: "Patrol " + i,
  x: (2 + 5 * i) / scene.scale,
  y: (5 + 3 * i) / scene.scale,
  rot: 100 * i,
  iconId: undefined,
  group: "",
}));
scene.icons = [];
scene.data.actors = [...guards, { ...guards[0], id: "hidden", active: false }];
const points = Array.from({ length: 8 }, (_, i) => ({
  id: "item-" + i,
  x: i + 1,
  y: i + 2,
  type: "random",
  kind: "loot",
}));
const none = { enemy: 0, loot: 0, elite: 0, rare: 0 };
const all = { enemy: 100, loot: 100, elite: 100, rare: 100 };
const base = normalizeVisit({ selection: "quota", points, rules: { mid: none, late: all } });
assert.deepEqual(sanitizeAnalysis({ visit: base }).visit, base);
const roll = (cfg = {}, en = false) => rollVisit(scene, { ...base, ...cfg }, en);
const ids = (r) => r.enemies.map((e) => e.actor.id);
const lootIds = (r) => r.items.map((i) => i.id);
const before = JSON.stringify([base, scene]);
const chosen = new Set();

// Same candidates and original actor details at every stage, even when
// normal spawn and drop chances are zero. Only the contents change.
for (let seed = 1; seed <= 80; seed++) {
  const one = roll({ seed });
  const two = roll({ seed, enemyCount: 2 });
  const three = roll({ seed, enemyCount: 3, lootCount: 8 });
  assert.equal(one.enemies.length, 1);
  assert.equal(new Set(ids(two)).size, 2);
  assert.equal(new Set(lootIds(one)).size, 4);
  assert(ids(two).includes(ids(one)[0]));
  assert.deepEqual(ids(two), ids(three).filter((id) => ids(two).includes(id)));
  assert.deepEqual(three.enemies.map((e) => e.actor), guards);
  assert.deepEqual(lootIds(three), points.map((p) => p.id));
  assert.deepEqual(one.items, two.items);
  assert.deepEqual(one, roll({ seed }));
  assert.deepEqual(ids(one), ids(roll({ seed }, true)));
  assert(one.items.every((i) => !i.rare));
  const late = roll({ seed, stage: "late" });
  assert.deepEqual(ids(late), ids(one));
  assert.deepEqual(lootIds(late), lootIds(one));
  assert(late.items.every((i) => i.rare));
  const reversed = roll({ seed, points: [...points].reverse() });
  assert.deepEqual(new Set(reversed.items), new Set(one.items));
  chosen.add(ids(one)[0]);
}
assert.equal(chosen.size, 3);
assert.equal(JSON.stringify([base, scene]), before);
assert.deepEqual(roll({ enemyCount: 0, lootCount: 0 }), { enemies: [], items: [] });
assert.deepEqual(roll({ enemyCount: 500, lootCount: 500 }), roll({ enemyCount: 3, lootCount: 8 }));

// A full group must not consume the remaining budget. A free point can
// fill it. An inactive sibling can never be drawn, even with excess slots.
scene.data.groups.A = 1;
guards[0].group = guards[1].group = "A";
const extra = { kind: "enemy", type: "random", id: "optional", x: 5, y: 1 };
const mixed = { points: [...points, extra], enemyCount: 4 };
for (let seed = 1; seed <= 40; seed++) {
  const set = roll({ ...mixed, seed, stage: "late" });
  assert.equal(set.enemies.length, 3);
  assert.equal(set.enemies.filter((e) => e.actor.group === "A").length, 1);
  assert.equal(set.enemies.at(-1).kind, "elite");
  assert.equal(set.enemies.at(-1).actor.id, "optional");
  assert(ids(set).includes(guards[2].id));
  assert(!ids(set).includes("hidden"));
}
scene.data.groups.A = 0;
assert.deepEqual(ids(roll(mixed)), ["guard-2", "optional"]);
assert.deepEqual(ids(roll({ ...mixed, existing: false })), ["optional"]);
assert.notEqual(roll({ ...mixed, existing: false }).enemies[0].kind, "elite");

// Keys participate in the exact loot count. Switching back to chance mode
// restores guaranteed keys, probabilistic occupants and normal group caps.
const key = { ...points[0], type: "key" };
const keyed = { ...mixed, lootCount: 0, enemyCount: 0, points: [key, ...points.slice(1), extra] };
assert.deepEqual(roll(keyed), { enemies: [], items: [] });
const off = { ...keyed, selection: "chance" };
assert.equal(roll(off).enemies.length, 0);
assert.deepEqual(lootIds(roll(off)), [key.id]);
assert.equal(roll({ ...off, stage: "late" }).items.length, 8);
assert.deepEqual(ids(roll({ ...off, stage: "late" })), ["guard-2", "optional"]);
assert.deepEqual(roll(off), roll({ ...off, selection: undefined }));
console.log("Quota draws, group caps, stable candidates, stage effects and chance-mode compatibility passed.");
