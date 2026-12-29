import test from 'node:test';
import assert from 'node:assert/strict';
import { fillRings, fillLine, stitchRings, clipLine, pickHeight, build, MAT } from './build.mjs';
import { sphere, cylinder, union, voxelize, LANDMARKS } from './landmarks.mjs';

const count = (rings, cols = 20, rows = 20) => {
  let n = 0;
  fillRings(rings, cols, rows, () => n++);
  return n;
};
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

test('квадрат 10 × 10 м при вокселе 2 м — 25 столбцов', () => {
  assert.equal(count([square(3, 3, 5)]), 25);
});

test('соседние контуры не делят и не теряют ячейки', () => {
  assert.equal(count([square(0, 0, 4)]) + count([square(4, 0, 4)]), count([[[0, 0], [8, 0], [8, 4], [0, 4]]]));
});

test('дыра в контуре не заполняется', () => {
  assert.equal(count([square(2, 2, 10), square(5, 5, 4)]), 100 - 16);
});

test('контур за краем сетки обрезается', () => {
  assert.equal(count([square(-5, -5, 10)], 20, 20), 25);
});

test('полоса вокруг отрезка имеет заданную ширину', () => {
  const rowsHit = new Set();
  fillLine([[2, 10], [18, 10]], 4, 20, 20, (i, j) => { if (i === 10) rowsHit.add(j); });
  assert.deepEqual([...rowsHit].sort((a, b) => a - b), [8, 9, 10, 11]);
});

test('отрезки мультиполигона склеиваются в кольцо', () => {
  const rings = stitchRings([[[0, 0], [4, 0]], [[4, 4], [4, 0]], [[4, 4], [0, 4], [0, 0]]]);
  assert.equal(rings.length, 1);
  assert.equal(count(rings), 16);
});

test('ломаная обрезается по краям сетки и рвётся на куски', () => {
  assert.deepEqual(clipLine([[-5, 5], [5, 5], [5, 25]], 10, 10), [[[0, 5], [5, 5], [5, 10]]]);
  assert.deepEqual(clipLine([[2, 2], [2, -4], [8, -4], [8, 2]], 10, 10), [[[2, 2], [2, 0]], [[8, 0], [8, 2]]]);
  assert.deepEqual(clipLine([[-5, -5], [-1, 20]], 10, 10), []);
});

test('правило высоты: каждая ветка', () => {
  const tags = { height: '40', 'building:levels': '5' };
  assert.deepEqual(pickHeight({ override: { height: 100 }, tags, gba: 12 }), { height: 100, rule: 'override' });
  assert.deepEqual(pickHeight({ override: { landmark: true }, tags, gba: 12 }), { height: 40, rule: 'osm-height' });
  assert.deepEqual(pickHeight({ tags: { 'building:levels': '5' }, gba: 12 }), { height: 15, rule: 'osm-levels' });
  assert.deepEqual(pickHeight({ tags: {}, gba: 12 }), { height: 12, rule: 'gba' });
  assert.deepEqual(pickHeight({ tags: {}, gba: 45 }), { height: 45, rule: 'gba-check' });
  assert.deepEqual(pickHeight({ tags: {} }), { height: 6, rule: 'default' });
  assert.deepEqual(pickHeight({ tags: { height: 'abc' }, gba: 0 }), { height: 6, rule: 'default' });
});

// Сетка 100 × 100 м без поворота; координаты зданий заданы в метрах от угла.
const cfg = { CENTER: { lat: 0, lon: 0 }, AXIS_DEG: 0, LENGTH_M: 100, WIDTH_M: 100, VOXEL_M: 2, LRT_STATION_M: 14, MONUMENT_M: 8 };
const way = (id, tags, [x, y, s]) => ({
  type: 'way', id, tags,
  geometry: [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]].map(([mx, my]) => ({
    lon: (mx - 50) / 111320, lat: (my - 50) / 111320,
  })),
});

test('здание с частями не рисуется дважды', () => {
  const { heights, report } = build(
    [way(1, { building: 'yes', 'building:levels': '10' }, [20, 20, 20]),
     way(2, { 'building:part': 'yes', height: '10' }, [20, 20, 20])],
    {}, {}, cfg,
  );
  assert.equal(Math.max(...heights), 5);
  assert.equal(report.skippedOutlines, 1);
});

test('подиум под башней не получает высоту башни из набора', () => {
  const { heights, cols, report } = build(
    [way(1, { building: 'yes' }, [20, 20, 40]),
     way(2, { 'building:part': 'yes', height: '100' }, [20, 20, 10])],
    { osm1KAZ: { height: 80 } }, {}, cfg,
  );
  assert.equal(heights[12 * cols + 12], 50);
  assert.equal(heights[25 * cols + 25], 3);
  assert.equal(report.check.length, 1);
});

test('высота из набора берётся по id, знаковое здание получает свой материал', () => {
  const { heights, materials, cols, report } = build(
    [way(7, { building: 'yes' }, [10, 10, 10]), way(8, { building: 'yes' }, [60, 60, 10])],
    { osm7KAZ: { height: 12 }, osm8KAZ: { height: 44 } },
    { 'way/8': { height: 200, highlight: true } },
    cfg,
  );
  assert.equal(heights[7 * cols + 7], 6);
  assert.equal(materials[7 * cols + 7], MAT.building);
  assert.equal(heights[32 * cols + 32], 100);
  assert.equal(materials[32 * cols + 32], MAT.landmark);
  assert.deepEqual(report.rules, { gba: 1, override: 1 });
});

test('здание перекрывает дорогу, дорога — зелень', () => {
  const road = { type: 'way', id: 3, tags: { highway: 'residential' }, geometry: [[0, 50], [100, 50]].map(([mx, my]) => ({ lon: (mx - 50) / 111320, lat: (my - 50) / 111320 })) };
  const { materials, cols } = build(
    [way(4, { leisure: 'park' }, [0, 0, 100]), road, way(5, { building: 'yes' }, [40, 44, 12])],
    {}, {}, cfg,
  );
  assert.equal(materials[5 * cols + 5], MAT.green);
  assert.equal(materials[25 * cols + 5], MAT.road);
  assert.equal(materials[25 * cols + 23], MAT.building);
});

test('линия LRT уходит в отдельный слой, станция встаёт знаковым зданием', () => {
  const rail = { type: 'way', id: 9, tags: { railway: 'light_rail', bridge: 'yes' }, geometry: [[-20, 50], [50, 50]].map(([mx, my]) => ({ lon: (mx - 50) / 111320, lat: (my - 50) / 111320 })) };
  const { heights, materials, cols, lrt, report } = build(
    [rail, way(10, { railway: 'station' }, [40, 40, 10])], {}, {}, cfg,
  );
  assert.deepEqual(lrt, [[[0, 25], [25, 25]]]);
  assert.equal(heights[5 * cols + 5], 0);
  assert.equal(heights[22 * cols + 22], 7);
  assert.equal(materials[22 * cols + 22], MAT.landmark);
  assert.deepEqual(report.rules, { 'lrt-station': 1 });
});

test('часть без высоты наследует высоту скрытого контура', () => {
  const { heights, cols, report } = build(
    [way(1, { building: 'yes', 'building:levels': '10' }, [20, 20, 20]),
     way(2, { 'building:part': 'yes' }, [20, 20, 20])],
    {}, {}, cfg,
  );
  assert.equal(heights[15 * cols + 15], 15);
  assert.deepEqual(report.rules, { parent: 1 });
});

test('высота из набора подтягивается и для отношений', () => {
  const rel = { type: 'relation', id: 77, tags: { building: 'yes', type: 'multipolygon' }, members: [{ type: 'way', role: 'outer', geometry: way(0, {}, [10, 10, 10]).geometry }] };
  const { heights, cols } = build([rel], { osm77KAZ: { height: 20 } }, {}, cfg);
  assert.equal(heights[7 * cols + 7], 10);
});

test('памятник-точка встаёт столбиком 4 × 4 м', () => {
  const node = { type: 'node', id: 5, tags: { historic: 'memorial' }, lon: 0, lat: 0 };
  const { heights, materials, report } = build([node], {}, {}, cfg);
  assert.equal(heights.filter((h) => h === 4).length, 4);
  assert.equal(materials.filter((m) => m === MAT.landmark).length, 4);
  assert.deepEqual(report.rules, { monument: 1 });
});

test('части наследуют знаковый статус скрытого контура', () => {
  const { materials, cols } = build(
    [way(1, { building: 'yes' }, [20, 20, 20]),
     way(2, { 'building:part': 'yes', 'building:levels': '5' }, [20, 20, 20])],
    {}, { 'way/1': { highlight: true } }, cfg,
  );
  assert.equal(materials[15 * cols + 15], MAT.landmark);
});

test('знаковое без выделения красится как обычное здание', () => {
  const { materials, cols } = build(
    [way(1, { building: 'yes' }, [20, 20, 20])], {}, { 'way/1': { landmark: true } }, cfg,
  );
  assert.equal(materials[15 * cols + 15], MAT.building);
});

const volume = (spans) => spans.reduce((n, s) => n + s[3] - s[2], 0);
const shape = (solid, radius, height) => voxelize({ solid, radius, height }, 20, 20, 2, 40, 40);

test('цилиндр: объём и высота в вокселях', () => {
  const spans = shape(cylinder(0, 20, 10), 10, 20);
  assert.ok(Math.abs(volume(spans) * 8 - Math.PI * 100 * 20) / (Math.PI * 100 * 20) < 0.05);
  assert.ok(spans.every((s) => s[2] === 0 && s[3] === 10));
});

test('сфера над землёй симметрична и даёт свес', () => {
  const spans = shape(sphere(0, 0, 30, 10), 10, 40);
  assert.ok(spans.every((s) => s[2] > 0));
  const key = new Set(spans.map((s) => s.join()));
  for (const [i, j, z0, z1, m] of spans) assert.ok(key.has([39 - i, 39 - j, z0, z1, m].join()));
  assert.ok(Math.abs(volume(spans) * 8 - (4 / 3) * Math.PI * 1000) / ((4 / 3) * Math.PI * 1000) < 0.08);
});

test('отрезки одной клетки не пересекаются и не касаются', () => {
  const spans = shape(union(cylinder(0, 10, 4), sphere(0, 0, 30, 10)), 10, 40);
  const byCell = new Map();
  for (const [i, j, z0, z1] of spans) byCell.set(`${i},${j}`, [...(byCell.get(`${i},${j}`) ?? []), [z0, z1]]);
  assert.ok([...byCell.values()].some((list) => list.length === 2));
  for (const list of byCell.values()) {
    for (let k = 1; k < list.length; k++) assert.ok(list[k][0] > list[k - 1][1]);
  }
});

test('форма ориентира заменяет призму и держит высоту', () => {
  const lm = { ...LANDMARKS[0], replaces: ['way/1'] };
  const { heights, spans, cols } = build(
    [way(1, { building: 'yes', height: '105' }, [10, 10, 10])], {}, {}, { ...cfg, LENGTH_M: 80, WIDTH_M: 80 }, [lm],
  );
  assert.equal(heights[15 * cols + 15], 0);
  const top = Math.max(...spans.map((s) => s[3]));
  assert.ok(Math.abs(top * 2 - lm.height) <= 2);
  assert.ok(spans.some((s) => s[2] > 0));
  assert.ok(spans.every((s) => s[4] === MAT.landmark || s[4] === MAT.landmarkLight));
  assert.ok(spans.some((s) => s[4] === MAT.landmarkLight));
});

test('каждая форма держит заявленную высоту и не слипается по вертикали', () => {
  for (const lm of LANDMARKS) {
    const spans = voxelize({ ...lm, solid: lm.make(() => [0, 0]) }, 60, 60, 2, 120, 120);
    const top = Math.max(...spans.map((s) => s[3]));
    assert.ok(Math.abs(top * 2 - lm.height) <= 2, `${lm.id}: ${top * 2} м вместо ${lm.height}`);
    const last = new Map();
    for (const [i, j, z0, z1, m] of spans) {
      const prev = last.get(`${i},${j}`);
      assert.ok(!prev || z0 > prev[0] || (z0 === prev[0] && m !== prev[1]), lm.id);
      last.set(`${i},${j}`, [z1, m]);
    }
  }
});

test('светлое выделение в сетке — отдельный материал', () => {
  const { materials, cols } = build(
    [way(1, { building: 'yes' }, [20, 20, 20])], {}, { 'way/1': { highlight: 'light' } }, cfg,
  );
  assert.equal(materials[15 * cols + 15], MAT.landmarkLight);
});

test('стилобат под башней с формой не берёт высоту набора', () => {
  const lm = { ...LANDMARKS[0], replaces: ['way/2'] };
  const { heights, cols } = build(
    [way(1, { building: 'yes' }, [10, 10, 60]), way(2, { 'building:part': 'yes' }, [20, 20, 10])],
    { osm1KAZ: { height: 124 } }, {}, cfg, [lm],
  );
  assert.equal(heights[10 * cols + 10], 3);
});
