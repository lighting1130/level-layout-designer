import { inks, type Tools } from "./types";
import { areaStats, curve } from "./poi-math";
import { statuses, type MapSheet, type ExportOpts } from "./export-map";

const WIDTH = 2400,
  HEIGHT = 1697;
const rect = "0 0 841.89 595.28";

export async function svgImage(svg: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Keep the offline build self-contained. The PDF stream contains one high-resolution
// JPEG XObject per A4 sheet. The HTML viewer offers selectable text and vector printing.
function pdf(pages: Blob[]) {
  const data: BlobPart[] = [],
    offsets: number[] = [0];
  const encode = new TextEncoder();
  let count = 0;
  const put = (value: string | Blob) => {
    if (typeof value === "string") {
      const bytes = encode.encode(value);
      data.push(bytes);
      count += bytes.length;
    } else {
      data.push(value);
      count += value.size;
    }
  };
  function object(id: number, contents: string, stream?: Blob) {
    offsets[id] = count;
    put(id + " 0 obj\n" + contents + "\n");
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  }
  put("%PDF-1.4\n%âãÏÓ\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const refs = pages.map((_, i) => 4 + i * 2 + " 0 R");
  object(2, "<< /Type /Pages /Count " + pages.length + " /Kids [" + refs.join(" ") + "] >>");
  const paint = new Blob(["q\n841.89 0 0 595.28 0 0 cm\n/Sheet Do\nQ"]);
  object(3, "<< /Length " + paint.size + " >>", paint);
  pages.forEach((image, i) => {
    const num = 4 + 2 * i;
    object(
      num,
      "<< /Type /Page /Parent 2 0 R /MediaBox [" +
        rect +
        "] /Resources << /XObject << /Sheet " +
        (num + 1) +
        " 0 R >> >> /Contents 3 0 R >>",
    );
    object(
      num + 1,
      "<< /Type /XObject /Subtype /Image /Width " +
        WIDTH +
        " /Height " +
        HEIGHT +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
        image.size +
        " >>",
      image,
    );
  });
  const xref = count;
  put("xref\n0 " + offsets.length + "\n0000000000 65535 f\r\n");
  for (const off of offsets.slice(1)) put(String(off).padStart(10, "0") + " 00000 n\r\n");
  put("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
  return new Blob(data, { type: "application/pdf" });
}

export async function renderPdf(tools: Tools, map: MapSheet, opts: ExportOpts) {
  const { scene, frame, en } = tools;
  const tr = (cn: string, eng: string) => (en ? eng : cn);
  const names = statuses(en),
    teal = "#17635f",
    dark = "#182f37",
    muted = "#476675",
    grey = "#d9e3e4";
  const fmt = (v: number) => String(+v.toFixed(2)),
    m = (v: number) => fmt(v) + " m",
    s = (v: number) => fmt(v) + " s";
  const pages: Blob[] = [];
  const paper = document.createElement("canvas");
  paper.width = WIDTH;
  paper.height = HEIGHT;
  const c = paper.getContext("2d", { alpha: false })!;
  const font = (sz: number, bold: boolean) =>
    (bold ? "700 " : "500 ") + sz + 'px "Segoe UI","Microsoft YaHei",system-ui,sans-serif';
  function text(
    value: string,
    x: number,
    y: number,
    sz = 28,
    bold = false,
    color = dark,
    maxW = WIDTH - 156,
    align: CanvasTextAlign = "left",
  ) {
    c.font = font(sz, bold);
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillText(value, x, y, maxW);
  }
  function box(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function header(title: string) {
    box(0, 0, WIDTH, HEIGHT, "#f8faf7");
    text(map.label, 78, 57, 29, true, teal, 1540);
    text(title, 78, 126, 52, true, dark, 1120);
    text(map.caption, WIDTH - 78, 120, 29, true, teal, 1050, "right");
    box(78, 176, WIDTH - 156, 4, dark);
  }
  async function save() {
    box(78, HEIGHT - 96, WIDTH - 156, 2, "#abc2c0");
    text(
      tr(
        "按图中站位和匀速移动估算。重叠路段同时计入可见和可听距离。",
        "Estimates assume the captured positions and constant speed. Overlap counts towards both seen and heard distances.",
      ),
      78,
      HEIGHT - 53,
      24,
      false,
      muted,
      1960,
    );
    text(String(pages.length + 1).padStart(2, "0"), WIDTH - 80, HEIGHT - 55, 32, true, teal, 180, "right");
    pages.push(
      await new Promise<Blob>((resolve, reject) =>
        paper.toBlob((b) => (b ? resolve(b) : reject(Error("JPEG"))), "image/jpeg", 0.95),
      ),
    );
  }
  const picture = await svgImage(map.mapSvg);
  header(tr("关卡分析", "Level analysis"));
  const zoom = Math.min(2244 / map.w, 1220 / map.h);
  const mw = map.w * zoom,
    mh = map.h * zoom;
  box(78, 211, 2244, 1220, "#1e2127");
  c.drawImage(picture, (WIDTH - mw) / 2, 211 + (1220 - mh) / 2, mw, mh);
  const scaleW = map.scalePx * zoom;
  box(97, 1350, scaleW + 159, 60, "#112232");
  box(118, 1385, scaleW, 4, "white");
  for (const x of [118, 118 + scaleW - 4]) box(x, 1371, 4, 16, "white");
  text(map.scale + " m", 138 + scaleW, 1382, 24, true, "white", 99);
  let x = 79,
    y = 1487;
  for (const [color, name] of map.legend) {
    c.font = font(27, true);
    const w = Math.min(c.measureText(name).width, 408) + 109;
    if (x + w > WIDTH - 50) {
      x = 79;
      y += 56;
    }
    if (y > 1560) {
      await save();
      header(tr("图例", "Legend"));
      y = 247;
    }
    box(x, y - 11, 42, 22, color);
    text(name, x + 57, y, 27, true, dark, 408);
    x += w;
  }
  await save();
  const rows = map.visible.flatMap((route) => {
    const r = frame.results.find((res) => res.id === route.id);
    return r && r.length > 0 ? [{ route, r }] : [];
  });
  const profile = scene.data.profile;
  const poi = scene.data.poi;
  const regions = opts.poi && poi.showAreas ? poi.regions : [];
  if (!rows.length && !regions.length) return pdf(pages);

  const pageEnd = rows.length ? 1475 : 1576;
  const intervals = rows.reduce((sum, { r }) => sum + r.spans.length, 0);
  const used =
    rows.length * 166 + intervals * 61 + regions.length * 66 + (rows.length ? 148 : 0) + (regions.length ? 82 : 0);
  const compact = used > pageEnd - 203 && used <= (pageEnd - 203) * 1.23;
  const rowHeight = compact ? 144 : 166,
    spanHeight = compact ? 46 : 61,
    regionHeight = compact ? 54 : 66;
  const name = rows.length ? tr("动线与视听分段", "Routes and exposure") : tr("点位统计", "POI summary");
  function pageStart() {
    header(name);
    y = 203;
    if (!rows.length) return;
    names.forEach((label, i) => {
      box(81 + i * 399, 1512, 44, 20, inks[i]);
      text(label, 141 + i * 399, 1521, 26, true);
    });
    text(tr("虚线表示紧张度估算", "Dashed line · estimated tension"), 2310, 1521, 25, true, muted, 610, "right");
  }
  pageStart();
  // Keep the three tables on one sheet for small maps, repeat headers on overflow.
  async function table(labels: string[], cols: number[], left: number, minimum: number) {
    if (y + (y > 203 ? 20 : 0) + 60 + minimum > pageEnd) {
      await save();
      pageStart();
    }
    if (y > 203) y += 20;
    box(78, y, 2244, 60, grey);
    labels.forEach((label, i) =>
      text(
        label,
        cols[i],
        y + 30,
        27,
        true,
        teal,
        Math.min(357, i === 0 ? 480 : cols[i] - cols[i - 1] - 8),
        i < left ? "left" : "right",
      ),
    );
    y += 60;
  }
  if (rows.length) {
    const labels = [
      tr("动线", "Route"),
      tr("距离", "Length"),
      tr("当前用时", "Time"),
      tr("普通跑", "Run"),
      tr("负重跑", "Loaded run"),
      tr("看得见", "Seen"),
      tr("听得见", "Heard"),
      tr("重叠", "Both"),
    ];
    const start = [104, 670, 924, 1180, 1460, 1742, 2008, 2298];
    await table(labels, start, 1, rowHeight);
    for (const { route, r } of rows) {
      if (y + rowHeight > pageEnd) await table(labels, start, 1, rowHeight);
      box(98, y + 25, 22, 22, route.color);
      text(route.name, 137, y + 35, 31, true, dark, 353);
      const nums = [
        m(r.length),
        s(r.length / scene.speed),
        s(r.length / profile.run),
        s(r.length / profile.heavyRun),
        m(r.totals[1] + r.totals[3]),
        m(r.totals[2] + r.totals[3]),
        m(r.totals[3]),
      ];
      nums.forEach((num, i) => text(num, start[i + 1], y + 35, 29, i === 1, i === 1 ? teal : dark, 219, "right"));
      for (const a of r.spans)
        box(98 + (a.from / r.length) * 2200, y + 66, ((a.to - a.from) * 2200) / r.length, 23, inks[a.state]);
      c.save();
      c.strokeStyle = teal;
      c.lineWidth = 3;
      c.setLineDash([13, 6]);
      c.beginPath();
      const events = opts.poi ? poi.events.filter((e) => e.route === route.id) : [];
      for (const point of curve(r, events))
        c.lineTo(98 + point.at * 2200, y + rowHeight - 11 - (point.score * (rowHeight - 108)) / 100);
      c.stroke();
      c.restore();
      y += rowHeight;
      box(78, y - 2, 2244, 2, grey);
    }
    const col = [104, 601, 1272, 1618, 1962, 2298];
    const heading = () =>
      table(
        [
          tr("动线", "Route"),
          tr("感知", "State"),
          tr("起点", "Start"),
          tr("终点", "End"),
          tr("路程", "Length"),
          tr("用时", "Duration"),
        ],
        col,
        2,
        spanHeight * Math.min(intervals, 2),
      );
    if (intervals) await heading();
    for (const { route, r } of rows)
      for (const a of r.spans) {
        if (y + spanHeight > pageEnd) await heading();
        const mid = y + spanHeight / 2;
        text(route.name, 104, mid, 28, true, dark, 453);
        box(601, mid - 11, 38, 22, inks[a.state]);
        text(names[a.state], 658, mid, 28, true, dark, 348);
        [m(a.from), m(a.to), m(a.to - a.from), s((a.to - a.from) / scene.speed)].forEach((v, i) =>
          text(v, col[i + 2], mid, 28, false, dark, 278, "right"),
        );
        y += spanHeight;
        box(78, y, 2244, 2, grey);
      }
  }
  if (regions.length) {
    const col = [104, 925, 1220, 1540, 1860, 2298];
    const heading = () =>
      table(
        [
          "POI",
          tr("面积", "Area"),
          tr("门", "Doors"),
          tr("物资", "Loot"),
          tr("稀有及以上", "Rare or better"),
          tr("每 100 m² 物资", "Loot / 100 m²"),
        ],
        col,
        1,
        regionHeight * Math.min(2, regions.length),
      );
    await heading();
    for (const region of regions) {
      if (y + regionHeight > pageEnd) await heading();
      const a = areaStats(poi, scene.icons, scene.scale, region);
      const values = [
        region.name,
        fmt(a.area) + " m²",
        String(a.doors),
        String(a.total),
        String(a.loot.rare + a.loot.epic),
        a.density == null ? "—" : fmt(a.density),
      ];
      values.forEach((value, i) =>
        text(value, col[i], y + regionHeight / 2, 28, i === 0, dark, i === 0 ? 527 : 270, i === 0 ? "left" : "right"),
      );
      y += regionHeight;
      box(78, y, 2244, 2, grey);
    }
  }
  await save();
  return pdf(pages);
}
