// Меш из сетки столбцов: верхние грани и стены там, где сосед ниже.
// Одинаковые соседние ячейки сливаются в полосы — иначе на 1,1 млн
// столбцов выходит несколько миллионов треугольников.

export type Rgb = [number, number, number];

export interface Grid {
  cols: number;
  rows: number;
  voxel: number;
  heights: Uint8Array;
  materials: Uint8Array;
}

export interface Mesh {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

// Запечённый свет: солнце с юго-запада, стены темнеют к земле.
const SHADE = { top: 1, uPlus: 0.7, uMinus: 0.86, vPlus: 0.62, vMinus: 0.78 };
const WALL_FOOT = 0.74;

export function buildMesh(grid: Grid, colorOf: (material: number, height: number) => Rgb): Mesh {
  const { cols, rows, voxel, heights, materials } = grid;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const x = (i: number) => (i - cols / 2) * voxel;
  const z = (j: number) => (rows / 2 - j) * voxel;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= cols || j >= rows ? 0 : heights[j * cols + i]);

  const quad = (corners: number[][], rgb: Rgb, shades: number[]) => {
    const base = pos.length / 3;
    corners.forEach((c, k) => {
      pos.push(c[0], c[1], c[2]);
      col.push(rgb[0] * shades[k], rgb[1] * shades[k], rgb[2] * shades[k]);
    });
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; ) {
      const c = j * cols + i;
      let end = i + 1;
      while (end < cols && heights[j * cols + end] === heights[c] && materials[j * cols + end] === materials[c]) end++;
      const y = heights[c] * voxel;
      const s = SHADE.top;
      quad([[x(i), y, z(j)], [x(end), y, z(j)], [x(end), y, z(j + 1)], [x(i), y, z(j + 1)]],
        colorOf(materials[c], y), [s, s, s, s]);
      i = end;
    }
  }

  // Стены вдоль строк (смотрят по ±v) и вдоль столбцов (по ±u).
  const walls = (alongRows: boolean, step: number, shade: number) => {
    const outer = alongRows ? rows : cols;
    const inner = alongRows ? cols : rows;
    for (let a = 0; a < outer; a++) {
      for (let b = 0; b < inner; ) {
        const [i, j] = alongRows ? [b, a] : [a, b];
        const h = at(i, j);
        const n = alongRows ? at(i, j + step) : at(i + step, j);
        if (h <= n) { b++; continue; }
        const m = materials[j * cols + i];
        let end = b + 1;
        for (; end < inner; end++) {
          const [i2, j2] = alongRows ? [end, a] : [a, end];
          const n2 = alongRows ? at(i2, j2 + step) : at(i2 + step, j2);
          if (at(i2, j2) !== h || n2 !== n || materials[j2 * cols + i2] !== m) break;
        }
        const top = h * voxel;
        const foot = n * voxel;
        const edge = step > 0 ? a + 1 : a;
        const corners = alongRows
          ? [[x(b), top, z(edge)], [x(end), top, z(edge)], [x(end), foot, z(edge)], [x(b), foot, z(edge)]]
          : [[x(edge), top, z(b)], [x(edge), top, z(end)], [x(edge), foot, z(end)], [x(edge), foot, z(b)]];
        // До земли стена темнеет заметно, уступ на крыше — нет.
        const footShade = shade * (n === 0 ? WALL_FOOT : 0.92);
        quad(corners, colorOf(m, top), [shade, shade, footShade, footShade]);
        b = end;
      }
    }
  };
  walls(true, 1, SHADE.vPlus);
  walls(true, -1, SHADE.vMinus);
  walls(false, 1, SHADE.uPlus);
  walls(false, -1, SHADE.uMinus);

  return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) };
}

export interface Spans {
  count: number;
  i: Uint16Array;
  j: Uint16Array;
  z0: Uint8Array;
  z1: Uint8Array;
  materials: Uint8Array;
}

/** Меш форм ориентиров: отрезки могут висеть над землёй, поэтому у них есть низ. */
export function buildSpans(spans: Spans, grid: Pick<Grid, 'cols' | 'rows' | 'voxel'>, colorOf: (material: number, height: number) => Rgb): Mesh {
  const { cols, rows, voxel } = grid;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const x = (i: number) => (i - cols / 2) * voxel;
  const z = (j: number) => (rows / 2 - j) * voxel;
  const quad = (corners: number[][], rgb: Rgb, shade: number) => {
    const base = pos.length / 3;
    for (const c of corners) {
      pos.push(c[0], c[1], c[2]);
      col.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const byCell = new Map<number, number[][]>();
  for (let k = 0; k < spans.count; k++) {
    const key = spans.j[k] * cols + spans.i[k];
    const list = byCell.get(key) ?? [];
    list.push([spans.z0[k], spans.z1[k]]);
    byCell.set(key, list);
  }
  // Части отрезка [a, b), не закрытые отрезками соседней клетки.
  const open = (a: number, b: number, neighbour: number[][] = []) => {
    const out: number[][] = [];
    let from = a;
    for (const [n0, n1] of neighbour) {
      if (n1 <= from || n0 >= b) continue;
      if (n0 > from) out.push([from, n0]);
      from = Math.max(from, n1);
    }
    if (from < b) out.push([from, b]);
    return out;
  };

  for (let k = 0; k < spans.count; k++) {
    const [i, j, a, b] = [spans.i[k], spans.j[k], spans.z0[k], spans.z1[k]];
    const rgb = colorOf(spans.materials[k], b * voxel);
    const [x0, x1, zN, zS] = [x(i), x(i + 1), z(j), z(j + 1)];
    quad([[x0, b * voxel, zN], [x1, b * voxel, zN], [x1, b * voxel, zS], [x0, b * voxel, zS]], rgb, SHADE.top);
    if (a > 0) quad([[x0, a * voxel, zN], [x1, a * voxel, zN], [x1, a * voxel, zS], [x0, a * voxel, zS]], rgb, 0.56);
    const sides: [number, number[][], number][] = [
      [j * cols + i + 1, [[x1, zN], [x1, zS]], SHADE.uPlus],
      [j * cols + i - 1, [[x0, zN], [x0, zS]], SHADE.uMinus],
      [(j + 1) * cols + i, [[x0, zS], [x1, zS]], SHADE.vPlus],
      [(j - 1) * cols + i, [[x0, zN], [x1, zN]], SHADE.vMinus],
    ];
    for (const [key, [p, q], shade] of sides) {
      for (const [lo, hi] of open(a, b, byCell.get(key))) {
        quad([[p[0], hi * voxel, p[1]], [q[0], hi * voxel, q[1]], [q[0], lo * voxel, q[1]], [p[0], lo * voxel, p[1]]], rgb, shade);
      }
    }
  }
  return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) };
}

const DECK_HALF_WIDTH = 2.2;
const DECK_THICKNESS = 1.6;
const PILLAR_STEP = 30;
const PILLAR_HALF = 1;

/** Эстакада по ломаным (в ячейках сетки): настил на высоте deck и опоры под ним. */
export function buildViaduct(lines: number[][][], grid: Pick<Grid, 'cols' | 'rows' | 'voxel'>, deck: number, rgb: Rgb): Mesh {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const quad = (corners: number[][], shade: number) => {
    const base = pos.length / 3;
    for (const c of corners) {
      pos.push(c[0], c[1], c[2]);
      col.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // Вертикальная стенка между двумя точками плана.
  const wall = (a: number[], b: number[], foot: number, top: number, shade: number) =>
    quad([[a[0], top, a[1]], [b[0], top, b[1]], [b[0], foot, b[1]], [a[0], foot, a[1]]], shade);
  const under = deck - DECK_THICKNESS;

  for (const line of lines) {
    const pts = line.map(([i, j]) => [(i - grid.cols / 2) * grid.voxel, (grid.rows / 2 - j) * grid.voxel]);
    let toPillar = PILLAR_STEP / 2;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [a, b] = [pts[k], pts[k + 1]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      const dir = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const n = [-dir[1] * DECK_HALF_WIDTH, dir[0] * DECK_HALF_WIDTH];
      const [al, ar, bl, br] = [
        [a[0] + n[0], a[1] + n[1]], [a[0] - n[0], a[1] - n[1]],
        [b[0] + n[0], b[1] + n[1]], [b[0] - n[0], b[1] - n[1]],
      ];
      quad([[al[0], deck, al[1]], [bl[0], deck, bl[1]], [br[0], deck, br[1]], [ar[0], deck, ar[1]]], 1);
      wall(al, bl, under, deck, 0.7);
      wall(ar, br, under, deck, 0.8);
      for (; toPillar < len; toPillar += PILLAR_STEP) {
        const c = [a[0] + dir[0] * toPillar, a[1] + dir[1] * toPillar];
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [c[0] + sx * PILLAR_HALF, c[1] + sz * PILLAR_HALF]);
        corners.forEach((p, m) => wall(p, corners[(m + 1) % 4], 0, under, m % 2 ? 0.66 : 0.8));
      }
      toPillar -= len;
    }
  }
  return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) };
}
