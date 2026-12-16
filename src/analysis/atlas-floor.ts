import type { VectorShape } from "../vectors";

// T2 arrivals hall, measured from the north-west corner of the 40 × 32 m
// floor. The scene legend assigns height to each colour. Only the walls,
// columns, sorting shelves and arrivals display block eye-level sight.
export function atlasFloor(): VectorShape[] {
  const shapes: VectorShape[] = [];
  const wall = "#71839a", low = "#407578";
  const pt = (x: number, y: number) => ({ x: 32 * x, y: 32 * y });
  function block(x: number, y: number, w: number, h: number, color = low, sides?: number) {
    shapes.push({
      kind: sides ? "polygon" : "rect",
      a: pt(x, y), b: pt(x + w, y + h),
      color, width: 0.001, fill: true, bend: null, constrain: false,
      ...(sides ? { sides } : {}),
    });
  }
  block(0, 0, 40, 32, "#2a3742");

  // Match the atlas's square-ended wall strokes at 24.5 drawing units/m.
  function partition(x: number, y: number, X: number, Y: number, width = 8.5) {
    const r = width / 49;
    const left = Math.max(0, x - r), top = Math.max(0, y - r);
    block(left, top, Math.min(40, X + r) - left, Math.min(32, Y + r) - top, wall);
  }
  partition(0, 0, 40, 0, 11);
  partition(0, 0, 0, 32, 11);
  partition(0, 32, 6, 32, 11);
  partition(10, 32, 40, 32, 11);
  partition(40, 0, 40, 16, 11);
  partition(40, 20, 40, 32, 11);
  for (const [a, b] of [[0, 4], [8, 18], [22, 30], [35, 40]]) partition(a, 7.6, b, 7.6);
  for (const x of [11, 28.5]) partition(x, 0, x, 7.6);
  partition(0, 21, 5.7, 21);
  partition(5.7, 21, 5.7, 23);
  partition(5.7, 27, 5.7, 32);
  partition(30.45, 24.5, 30.45, 32);
  partition(30.45, 24.5, 32, 24.5);
  partition(36, 24.5, 40, 24.5);
  for (const x of [10.95, 16.55, 22.95, 28.9])
    for (const y of [24.15, 30.7]) block(x - 0.38, y - 0.38, 0.76, 0.76, wall);
  for (const [x, y] of [[12, 9.1], [28, 9.1], [36, 15.2], [36, 21], [5.3, 19.35]])
    block(x - 0.48, y - 0.48, 0.96, 0.96, wall);

  // Keep the original pickup coordinates on two shelves. A narrow recess
  // on the aisle side allows the ground-level interaction ray to reach them.
  function shelf(x: number, y: number, w: number, h: number, sx: number, sy: number, color: string) {
    block(x, y, w, sy - y - 0.1, color);
    block(x, sy - 0.1, sx - x - 0.32, y + h - sy + 0.1, color);
    block(sx + 0.32, sy - 0.1, x + w - sx - 0.32, y + h - sy + 0.1, color);
  }
  for (const x of [12.1, 23]) {
    for (const y of [1.1, 3.35, 5.55]) {
      if (x === 12.1 && y === 3.35) shelf(x, y, 4.5, 1.3, 14.3, 3.95, wall);
      else block(x, y, 4.5, 1.3, wall);
    }
  }
  for (const x of [29.6, 32, 34.4, 36.8]) block(x, 1, 1.85, 1.45);
  shelf(35.7, 5.55, 3.4, 1.25, 38.15, 6.1, low);

  // Service counter and the 20 × 9.85 m carousel. Two rounded caps
  // approximate the atlas's 4.84 m corners without 180-edge ellipses.
  block(0.8, 10, 5.8, 1.45);
  block(5.1, 11.45, 1.5, 3.35);
  block(14.84, 10.15, 10.32, 9.85);
  for (const x of [10, 20.32]) block(x, 10.15, 9.68, 9.85, low, 24);
  block(14.5, 15.28, 11, 1.49, wall);

  // A seat bank is a single connected obstacle, including its back rail.
  const bank = (n: number) => (22 * n + 5) / 26;
  const depth = 30 / 26;
  block(0.85 - 3 / 26, 17.5 - 2 / 26, bank(3), depth);
  block(1.6 - 2 / 26, 28.5 - bank(4) + 3 / 26, depth, bank(4));
  block(3 - 3 / 26, 29.8 - 2 / 26, bank(2), depth);
  for (const x of [11.25, 17.7, 24.15]) {
    block(x - 3 / 26, 26.25 - 2 / 26, bank(5), depth);
    block(x + 4.1 + 3 / 26 - bank(5), 28.55 - 28 / 26, bank(5), depth);
  }
  for (const y of [10.3, 12.9]) block(34.5 - 3 / 26, y - 2 / 26, bank(4), depth);
  for (const x of [31.7, 33.4, 35.1, 36.8]) block(x, 28.75, 1.25, 2.2);

  const disc = (x: number, y: number, r: number) => block(x - r, y - r, 2 * r, 2 * r, low, 8);
  block(0.75, 0.85, 1.3, 5.65);
  for (const [x, y] of [[4, 2], [8.6, 2], [6.25, 5.3]]) {
    disc(x, y, 16.95 / 24.5);
    for (const sign of [-1, 1]) disc(x + sign * 1.05, y, 7 / 24.5);
  }
  for (const [x, y] of [[9.9, 6.6], [1.3, 19.9], [4.7, 22.1], [11.4, 27.45], [28.7, 27.45], [38.8, 10.7], [38.8, 13.3]])
    disc(x, y, 15 / 24.5);
  return shapes;
}
