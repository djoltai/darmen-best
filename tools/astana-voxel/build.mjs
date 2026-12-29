// Сборка воксельной сетки центра Астаны из OSM и GlobalBuildingAtlas.
// Запуск: node tools/astana-voxel/fetch.mjs && node tools/astana-voxel/build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as config from './config.mjs';
import { LANDMARKS, voxelize } from './landmarks.mjs';

export const MAT = { ground: 0, road: 1, water: 2, green: 3, building: 4, landmark: 5, pavement: 6, landmarkLight: 7 };
export const FLOOR_M = 3;
export const DEFAULT_M = 6;
export const GBA_TRUST_M = 30; // выше набор занижает высотки вдвое и сильнее

const ROAD_WIDTH = {
  motorway: 16, trunk: 16, primary: 14, secondary: 12, tertiary: 10,
  motorway_link: 8, trunk_link: 8, primary_link: 8, secondary_link: 7, tertiary_link: 7,
  residential: 7, unclassified: 7, living_street: 6, service: 4,
};
const PATH_WIDTH = { pedestrian: 6, footway: 3, path: 3, cycleway: 3, steps: 3 };

const num = (s) => {
  const v = parseFloat(s);
  return Number.isFinite(v) && v > 0 ? v : null;
};

/** Высота здания в метрах и правило, по которому она выбрана. */
export function pickHeight({ override, tags = {}, gba }) {
  if (override?.height) return { height: override.height, rule: 'override' };
  const tagged = num(tags.height);
  if (tagged) return { height: tagged, rule: 'osm-height' };
  const levels = num(tags['building:levels']);
  if (levels) return { height: levels * FLOOR_M, rule: 'osm-levels' };
  if (gba != null && gba > 0) {
    return gba < GBA_TRUST_M
      ? { height: gba, rule: 'gba' }
      : { height: gba, rule: 'gba-check' };
  }
  return { height: DEFAULT_M, rule: 'default' };
}

/** lon/lat → координаты в ячейках сетки, повёрнутой по оси бульвара. */
export function projector({ CENTER, AXIS_DEG, LENGTH_M, WIDTH_M, VOXEL_M }) {
  const kx = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
  const cos = Math.cos((AXIS_DEG * Math.PI) / 180);
  const sin = Math.sin((AXIS_DEG * Math.PI) / 180);
  return ({ lon, lat }) => {
    const x = (lon - CENTER.lon) * kx;
    const y = (lat - CENTER.lat) * 111320;
    return [(x * cos + y * sin + LENGTH_M / 2) / VOXEL_M, (-x * sin + y * cos + WIDTH_M / 2) / VOXEL_M];
  };
}

/** Закрашивает ячейки, чьи центры лежат внутри колец (правило чёт-нечет). */
export function fillRings(rings, cols, rows, paint) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) for (const [, y] of ring) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const j0 = Math.max(0, Math.ceil(minY - 0.5));
  const j1 = Math.min(rows - 1, Math.floor(maxY - 0.5));
  for (let j = j0; j <= j1; j++) {
    const y = j + 0.5;
    const xs = [];
    for (const ring of rings) {
      for (let k = 0; k < ring.length; k++) {
        const [x1, y1] = ring[k];
        const [x2, y2] = ring[(k + 1) % ring.length];
        if (y1 <= y !== y2 <= y) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(xs[k] - 0.5));
      const i1 = Math.min(cols - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      for (let i = i0; i <= i1; i++) paint(i, j);
    }
  }
}

/** Закрашивает ячейки в полосе шириной width вокруг ломаной. */
export function fillLine(line, width, cols, rows, paint) {
  const r = width / 2;
  for (let k = 0; k + 1 < line.length; k++) {
    const [x1, y1] = line[k];
    const [x2, y2] = line[k + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const i0 = Math.max(0, Math.floor(Math.min(x1, x2) - r));
    const i1 = Math.min(cols - 1, Math.ceil(Math.max(x1, x2) + r));
    const j0 = Math.max(0, Math.floor(Math.min(y1, y2) - r));
    const j1 = Math.min(rows - 1, Math.ceil(Math.max(y1, y2) + r));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = i + 0.5 - x1;
        const py = j + 0.5 - y1;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        if ((px - t * dx) ** 2 + (py - t * dy) ** 2 <= r * r) paint(i, j);
      }
    }
  }
}

/** Склеивает отрезки мультиполигона в замкнутые кольца. */
export function stitchRings(lines) {
  const key = ([x, y]) => `${x},${y}`;
  const rest = lines.filter((l) => l.length > 1).map((l) => [...l]);
  const rings = [];
  while (rest.length) {
    const ring = rest.pop();
    while (key(ring[0]) !== key(ring.at(-1))) {
      const end = key(ring.at(-1));
      const at = rest.findIndex((l) => key(l[0]) === end || key(l.at(-1)) === end);
      if (at < 0) break;
      const [next] = rest.splice(at, 1);
      if (key(next[0]) !== end) next.reverse();
      ring.push(...next.slice(1));
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}

/** Обрезает ломаную по границам сетки; возвращает куски, лежащие внутри. */
export function clipLine(line, cols, rows) {
  const out = [];
  let cur = null;
  for (let k = 0; k + 1 < line.length; k++) {
    const [x1, y1] = line[k];
    const dx = line[k + 1][0] - x1;
    const dy = line[k + 1][1] - y1;
    let t0 = 0;
    let t1 = 1;
    for (const [p, q] of [[-dx, x1], [dx, cols - x1], [-dy, y1], [dy, rows - y1]]) {
      if (p === 0 ? q < 0 : false) { t0 = 2; break; }
      if (p < 0) t0 = Math.max(t0, q / p);
      else if (p > 0) t1 = Math.min(t1, q / p);
    }
    if (t0 > t1) { cur = null; continue; }
    const a = [x1 + t0 * dx, y1 + t0 * dy];
    const b = [x1 + t1 * dx, y1 + t1 * dy];
    if (!cur || t0 > 0) out.push((cur = [a]));
    cur.push(b);
    if (t1 < 1) cur = null;
  }
  return out;
}

function ringsOf(el, project) {
  if (el.type === 'way') return [el.geometry.map(project)];
  const lines = (el.members ?? [])
    .filter((m) => m.type === 'way' && m.geometry && m.role !== 'part')
    .map((m) => m.geometry.map(project));
  return stitchRings(lines);
}

const isClosed = (el) =>
  el.type === 'way' && el.geometry.length > 3 &&
  el.geometry[0].lat === el.geometry.at(-1).lat && el.geometry[0].lon === el.geometry.at(-1).lon;

export function build(elements, gba, overrides, cfg, landmarks = []) {
  const cols = Math.round(cfg.LENGTH_M / cfg.VOXEL_M);
  const rows = Math.round(cfg.WIDTH_M / cfg.VOXEL_M);
  const project = projector(cfg);
  const heights = new Uint8Array(cols * rows);
  const materials = new Uint8Array(cols * rows);
  const setMat = (mat) => (i, j) => { materials[j * cols + i] = mat; };
  const tagsOf = (el) => el.tags ?? {};

  const green = [], water = [], paths = [], roads = [], plazas = [], outlines = [], parts = [], rails = [];
  const monuments = [];
  // Здания с ручной формой призмой не рисуем, только запоминаем контур.
  const shaped = new Map(landmarks.flatMap((lm) => lm.replaces.map((id) => [id, lm])));
  // Якорь остаётся призмой в сетке и только задаёт форме место.
  const anchored = new Map(landmarks.flatMap((lm) => (lm.anchors ?? []).map((id) => [id, lm])));
  const shapedEls = new Map();
  for (const el of elements) {
    const t = tagsOf(el);
    const key = `${el.type}/${el.id}`;
    const lm = shaped.get(key) ?? anchored.get(key);
    if (lm) shapedEls.set(lm, [...(shapedEls.get(lm) ?? []), el]);
    if (shaped.has(key)) continue;
    if (el.type === 'node') {
      if (t.historic || t.name) monuments.push(el);
      continue;
    }
    if (t['building:part'] && t['building:part'] !== 'no') parts.push(el);
    else if (t.building && t.building !== 'no') outlines.push(el);
    else if (t.railway === 'light_rail') rails.push(el);
    else if (t.railway === 'station') { if (isClosed(el)) outlines.push(el); }
    else if (t.highway) {
      if (t.tunnel || t.highway === 'construction' || t.highway === 'proposed') continue;
      if (isClosed(el) && (t.area === 'yes' || t.highway === 'pedestrian')) plazas.push(el);
      else if (ROAD_WIDTH[t.highway]) roads.push(el);
      else if (PATH_WIDTH[t.highway]) paths.push(el);
    } else if (t.natural === 'water' || t.waterway === 'riverbank') water.push(el);
    else if (t.natural || t.leisure || t.landuse) green.push(el);
  }

  for (const el of green) fillRings(ringsOf(el, project), cols, rows, setMat(MAT.green));
  for (const el of water) fillRings(ringsOf(el, project), cols, rows, setMat(MAT.water));
  for (const el of plazas) fillRings(ringsOf(el, project), cols, rows, setMat(MAT.pavement));
  for (const el of paths) {
    fillLine(el.geometry.map(project), PATH_WIDTH[el.tags.highway] / cfg.VOXEL_M, cols, rows, setMat(MAT.pavement));
  }
  for (const el of roads) {
    const lanes = num(el.tags.lanes);
    const width = lanes ? Math.max(lanes * 3.5, 4) : ROAD_WIDTH[el.tags.highway];
    fillLine(el.geometry.map(project), width / cfg.VOXEL_M, cols, rows, setMat(MAT.road));
  }

  const report = { rules: {}, check: [], skippedOutlines: 0, buildings: 0 };
  const cellsOf = (el) => {
    const cells = [];
    fillRings(ringsOf(el, project), cols, rows, (i, j) => cells.push(j * cols + i));
    return cells;
  };
  const partMask = new Uint8Array(cols * rows);
  const partCells = parts.map(cellsOf);
  for (const cells of partCells) for (const c of cells) partMask[c] = 1;
  // Части с ручной формой тоже закрывают контур: иначе стилобат под ними
  // возьмёт высоту башен из набора.
  for (const els of shapedEls.values()) for (const el of els) for (const c of cellsOf(el)) partMask[c] = 1;

  const draw = (el, cells, hasParts = false, inherited = false) => {
    if (!cells.length) return;
    const id = `${el.type}/${el.id}`;
    const override = overrides[id];
    // У контура с частями высота из набора усреднена с башнями и для
    // подиума не годится.
    const gbaRow = hasParts ? undefined : gba[`osm${el.id}KAZ`];
    const station = tagsOf(el).railway === 'station';
    const { height, rule } = station
      ? { height: cfg.LRT_STATION_M, rule: 'lrt-station' }
      : pickHeight({ override, tags: tagsOf(el), gba: gbaRow?.height });
    return paint(el, cells, { height, rule }, override?.highlight || station || inherited, hasParts);
  };
  const paint = (el, cells, { height, rule }, landmark, hasParts = false) => {
    const id = `${el.type}/${el.id}`;
    report.rules[rule] = (report.rules[rule] ?? 0) + 1;
    report.buildings++;
    if (rule === 'gba-check' || (rule === 'default' && hasParts)) {
      report.check.push({ id, name: tagsOf(el).name ?? '', rule, height: Math.round(height) });
    }
    const h = Math.max(1, Math.min(255, Math.round(height / cfg.VOXEL_M)));
    for (const c of cells) {
      if (h < heights[c]) continue;
      heights[c] = h;
      materials[c] = landmark === 'light' ? MAT.landmarkLight : landmark ? MAT.landmark : MAT.building;
    }
  };

  const parentHeight = new Float32Array(cols * rows);
  const parentLandmark = new Uint8Array(cols * rows);
  for (const el of outlines) {
    const cells = cellsOf(el);
    // Контур, закрытый частями, не рисуем: иначе здание встанет дважды —
    // общей коробкой и частями.
    const covered = cells.filter((c) => partMask[c]).length;
    if (cells.length && covered / cells.length > 0.5) {
      report.skippedOutlines++;
      // Высоту и статус скрытого контура запоминаем: их наследуют части.
      const hidden = overrides[`${el.type}/${el.id}`];
      if (hidden?.highlight) for (const c of cells) parentLandmark[c] = hidden.highlight === 'light' ? 2 : 1;
      const own = pickHeight({ override: hidden, tags: tagsOf(el), gba: gba[`osm${el.id}KAZ`]?.height });
      if (own.rule !== 'default') for (const c of cells) parentHeight[c] = Math.max(parentHeight[c], own.height);
      continue;
    }
    draw(el, cells, covered > 0);
  }
  parts.forEach((el, k) => {
    const cells = partCells[k];
    const id = `${el.type}/${el.id}`;
    const own = pickHeight({ override: overrides[id], tags: tagsOf(el) });
    const inherited = cells.reduce((m, c) => Math.max(m, parentHeight[c]), 0);
    const landmark = overrides[id]?.highlight || (cells.some((c) => parentLandmark[c] === 2) ? 'light' : cells.some((c) => parentLandmark[c]));
    if (own.rule === 'default' && inherited && cells.length) {
      paint(el, cells, { height: inherited, rule: 'parent' }, landmark);
    } else draw(el, cells, false, landmark);
  });

  for (const el of monuments) {
    const [x, y] = project(el);
    const cells = [];
    for (const [di, dj] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const i = Math.round(x) + di;
      const j = Math.round(y) + dj;
      if (i >= 0 && j >= 0 && i < cols && j < rows) cells.push(j * cols + i);
    }
    if (cells.length) paint(el, cells, { height: cfg.MONUMENT_M, rule: 'monument' }, true);
  }

  const spans = [];
  for (const [lm, els] of shapedEls) {
    // Центр контура в клетках: общий — начало координат формы, по частям —
    // где в ней стоят мачта, купол, минареты.
    const centre = (list) => {
      const pts = list.flatMap((el) => ringsOf(el, project).flat());
      const mid = (k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2;
      return [mid(0), mid(1)];
    };
    const [ci, cj] = centre(els);
    if (ci < 0 || cj < 0 || ci >= cols || cj >= rows) continue;
    const where = (id) => {
      const el = els.find((e) => `${e.type}/${e.id}` === id);
      const [i, j] = el ? centre([el]) : [ci, cj];
      return [(i - ci) * cfg.VOXEL_M, (j - cj) * cfg.VOXEL_M];
    };
    spans.push(...voxelize({ ...lm, solid: lm.make(where) }, ci, cj, cfg.VOXEL_M, cols, rows));
    report.rules.shape = (report.rules.shape ?? 0) + 1;
    report.buildings++;
  }

  const round = (v) => Math.round(v * 10) / 10;
  const lrt = rails.flatMap((el) => clipLine(el.geometry.map(project), cols, rows))
    .map((line) => line.map(([x, y]) => [round(x), round(y)]));

  return { cols, rows, heights, materials, report, lrt, spans };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = new URL('./', import.meta.url);
  const read = (name) => JSON.parse(readFileSync(new URL(name, here), 'utf8'));
  const { cols, rows, heights, materials, report, lrt, spans } = build(
    read('raw/osm.json').elements, read('raw/gba.json'), read('overrides.json'), config, LANDMARKS,
  );
  const out = new URL('../../public/data/astana-voxel/', here);
  mkdirSync(out, { recursive: true });
  const grid = gzipSync(Buffer.concat([heights, materials]), { level: 9 });
  writeFileSync(new URL('grid.bin.gz', out), grid);
  // Отрезки по полям: i и j по два байта, затем z0, z1 и материал.
  const u16 = (k) => Buffer.from(Uint16Array.from(spans, (s) => s[k]).buffer);
  const u8 = (k) => Buffer.from(Uint8Array.from(spans, (s) => s[k]));
  const shapes = gzipSync(Buffer.concat([u16(0), u16(1), u8(2), u8(3), u8(4)]), { level: 9 });
  writeFileSync(new URL('landmarks.bin.gz', out), shapes);
  const names = Object.keys(MAT);
  const cells = Object.fromEntries(names.map((n) => [n, 0]));
  for (const m of materials) cells[names[m]]++;
  writeFileSync(new URL('meta.json', out), JSON.stringify({
    cols, rows, voxel: config.VOXEL_M, center: config.CENTER, axisDeg: config.AXIS_DEG, materials: names,
    lrt: { deckM: config.LRT_DECK_M, lines: lrt }, spans: spans.length,
    attribution: '© OpenStreetMap contributors (ODbL); GlobalBuildingAtlas (CC BY-NC 4.0)',
  }) + '\n');
  writeFileSync(new URL('report.json', out), JSON.stringify({ ...report, cells }, null, 2) + '\n');
  console.log(`${cols}×${rows}, grid.bin.gz ${(grid.length / 1024).toFixed(0)} КБ, landmarks.bin.gz ${(shapes.length / 1024).toFixed(1)} КБ, отрезков ${spans.length}`);
  console.log(report.rules, 'контуров скрыто частями:', report.skippedOutlines, 'на проверку:', report.check.length, 'линий LRT:', lrt.length);
  console.log(cells);
}
