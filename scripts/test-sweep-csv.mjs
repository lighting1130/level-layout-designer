import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/analysis/atlas-sweep-csv.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { sweepCSV } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const stopped = new AbortController();
stopped.abort();
await assert.rejects(sweepCSV(true, stopped.signal, () => assert.fail("Already aborted")), { name: "AbortError" });

const cancel = new AbortController();
let partial = 0;
await assert.rejects(sweepCSV(true, cancel.signal, (done) => {
  partial = done;
  if (done) cancel.abort();
}), { name: "AbortError" });
assert.ok(partial > 0 && partial < 720);

const updates = [];
const csv = await sweepCSV(false, new AbortController().signal, (done, total) => {
  assert.equal(total, 720);
  assert.ok(!updates.length || done > updates.at(-1));
  updates.push(done);
});
assert.equal(updates[0], 0);
assert.equal(updates.at(-1), 720);
assert.ok(csv.startsWith('\ufeff"入口"'));
const [header, ...rows] = csv.slice(1).split("\r\n").map((s) => s.slice(1, -1).split('","'));
assert.equal(header.length, 24);
assert.equal(rows.length, 720);
assert.ok(rows.every((row) => row.length === header.length));
assert.equal(new Set(rows.map((row) => row.slice(0, 5).join(","))).size, rows.length);
assert.deepEqual(rows[0].slice(0, 5), ["东门", "0", "55", "联动", "A"]);
assert.deepEqual(rows.at(-1).slice(0, 5), ["南门", "80", "74", "无", "B"]);

// Reference run from the independently verified T2 export.
assert.deepEqual(rows.find((row) => row.slice(0, 5).join(",") === "南门,70,67,联动,B"), [
  "南门", "70", "67", "联动", "B", "B", "224.28", "#3", "#4",
  "M6 冷敷贴 → M7 冷敷贴 → M3 能量棒 → M1 机械怀表", "4", "1", "10.35", "2",
  "49.96", "100", "51.96", "64.96", "110", "67.18", "69.96", "55.20", "4.5", "45.19",
]);
console.log("T2 CSV passed: 720 unique runs, reference timing, progress and cancellation.");
