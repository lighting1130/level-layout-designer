/**
 * Small vector adapter for the drawing primitives used by the editor and analysis tools.
 * A real 2D context holds styles, measures text and tracks transforms. No bitmap is captured.
 */
export function xml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const n = (value: number) => (Number.isFinite(value) ? +value.toFixed(4) : 0);

export function recordSvg(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const paper = document.createElement("canvas");
  paper.width = w;
  paper.height = h;
  const ctx = paper.getContext("2d")!;
  const pieces: string[] = [];
  let path = "";
  const pt = (x: number, y: number) => n(x) + " " + n(y);
  function style(stroke: boolean) {
    const m = ctx.getTransform();
    let attrs = m.isIdentity ? "" : ' transform="matrix(' + [m.a, m.b, m.c, m.d, m.e, m.f].map(n).join(" ") + ')"';
    if (ctx.globalAlpha !== 1) attrs += ' opacity="' + n(ctx.globalAlpha) + '"';
    if (!stroke) return attrs + ' fill="' + xml(String(ctx.fillStyle)) + '"';
    const dash = ctx.getLineDash();
    if (dash.length)
      attrs += ' stroke-dasharray="' + dash.map(n).join(" ") + '" stroke-dashoffset="' + n(ctx.lineDashOffset) + '"';
    return (
      attrs +
      ' fill="none" stroke="' +
      xml(String(ctx.strokeStyle)) +
      '" stroke-width="' +
      n(ctx.lineWidth) +
      '" stroke-linecap="' +
      ctx.lineCap +
      '" stroke-linejoin="' +
      ctx.lineJoin +
      '"'
    );
  }
  function text(val: string, x: number, y: number, stroke: boolean) {
    const anchor = ctx.textAlign === "center" ? "middle" : ["end", "right"].includes(ctx.textAlign) ? "end" : "start";
    const baseline =
      ctx.textBaseline === "middle"
        ? "central"
        : ["top", "hanging"].includes(ctx.textBaseline)
          ? "text-before-edge"
          : ctx.textBaseline === "bottom"
            ? "text-after-edge"
            : "alphabetic";
    pieces.push(
      '<text x="' +
        n(x) +
        '" y="' +
        n(y) +
        '" text-anchor="' +
        anchor +
        '" dominant-baseline="' +
        baseline +
        '" style="font:' +
        xml(ctx.font) +
        '"' +
        style(stroke) +
        ">" +
        xml(String(val)) +
        "</text>",
    );
  }
  function rect(x: number, y: number, rw: number, rh: number, stroke: boolean) {
    pieces.push(
      '<rect x="' +
        n(Math.min(x, x + rw)) +
        '" y="' +
        n(Math.min(y, y + rh)) +
        '" width="' +
        n(Math.abs(rw)) +
        '" height="' +
        n(Math.abs(rh)) +
        '"' +
        style(stroke) +
        "/>",
    );
  }
  function ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    angle: number,
    start: number,
    end: number,
    ccw = false,
  ) {
    const tau = 2 * Math.PI,
      dx = Math.cos(angle),
      dy = Math.sin(angle);
    let sweep = end - start;
    if (ccw) sweep = sweep <= -tau ? -tau : sweep > 0 ? ((sweep % tau) - tau) % tau : sweep;
    else sweep = sweep >= tau ? tau : sweep < 0 ? ((sweep % tau) + tau) % tau : sweep;
    const point = (t: number) =>
      pt(cx + rx * dx * Math.cos(t) - ry * dy * Math.sin(t), cy + rx * dy * Math.cos(t) + ry * dx * Math.sin(t));
    path += (path ? "L" : "M") + point(start);
    const steps = Math.ceil(Math.abs(sweep) / Math.PI);
    for (let i = 1; i <= steps; i++) {
      path +=
        "A" +
        pt(rx, ry) +
        " " +
        n((angle * 180) / Math.PI) +
        (ccw ? " 0 0 " : " 0 1 ") +
        point(start + (sweep * i) / steps);
    }
  }
  const commands = {
    beginPath() {
      path = "";
    },
    closePath() {
      if (path) path += "Z";
    },
    moveTo(x: number, y: number) {
      path += "M" + pt(x, y);
    },
    lineTo(x: number, y: number) {
      path += (path ? "L" : "M") + pt(x, y);
    },
    quadraticCurveTo(x1: number, y1: number, x: number, y: number) {
      path += "Q" + pt(x1, y1) + " " + pt(x, y);
    },
    bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
      path += "C" + pt(x1, y1) + " " + pt(x2, y2) + " " + pt(x, y);
    },
    ellipse,
    arc(x: number, y: number, r: number, start: number, end: number, ccw?: boolean) {
      ellipse(x, y, r, r, 0, start, end, ccw);
    },
    rect(x: number, y: number, rw: number, rh: number) {
      path += "M" + pt(x, y) + "h" + n(rw) + "v" + n(rh) + "h" + n(-rw) + "Z";
    },
    roundRect(x: number, y: number, rw: number, rh: number, radius: number | number[] = 0) {
      const r = Math.min(Math.abs(rw) / 2, Math.abs(rh) / 2, Array.isArray(radius) ? radius[0] : radius);
      const a = x + rw,
        b = y + rh;
      path +=
        "M" +
        pt(x + r, y) +
        "H" +
        n(a - r) +
        "Q" +
        pt(a, y) +
        " " +
        pt(a, y + r) +
        "V" +
        n(b - r) +
        "Q" +
        pt(a, b) +
        " " +
        pt(a - r, b) +
        "H" +
        n(x + r) +
        "Q" +
        pt(x, b) +
        " " +
        pt(x, b - r) +
        "V" +
        n(y + r) +
        "Q" +
        pt(x, y) +
        " " +
        pt(x + r, y) +
        "Z";
    },
    fill(rule?: string) {
      if (path)
        pieces.push(
          '<path d="' + path + '"' + style(false) + (rule === "evenodd" ? ' fill-rule="evenodd"' : "") + "/>",
        );
    },
    stroke() {
      if (path) pieces.push('<path d="' + path + '"' + style(true) + "/>");
    },
    fillRect(x: number, y: number, rw: number, rh: number) {
      rect(x, y, rw, rh, false);
    },
    strokeRect(x: number, y: number, rw: number, rh: number) {
      rect(x, y, rw, rh, true);
    },
    fillText(val: string, x: number, y: number) {
      text(val, x, y, false);
    },
    strokeText(val: string, x: number, y: number) {
      text(val, x, y, true);
    },
  };
  const adapter = new Proxy(ctx, {
    get(target, key) {
      if (Object.prototype.hasOwnProperty.call(commands, key)) return commands[key as keyof typeof commands];
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(target, key, value) {
      return Reflect.set(target, key, value, target);
    },
  });
  draw(adapter);
  return pieces.join("");
}
