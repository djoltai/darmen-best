// Этап 2: формы ориентиров. Каждая форма — функция solid(x, y, z) в метрах
// от центра контура на земле; воксель твёрдый, если его центр внутри.
// Результат — вертикальные отрезки, а не одна высота на клетку: так
// получается свес, которого нет в карте высот.

export const sphere = (cx, cy, cz, r) => (x, y, z) =>
  (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 < r * r;

/** Тело вращения вокруг вертикали: радиус на высоте z даёт radiusAt. */
export const revolve = (z0, z1, radiusAt) => (x, y, z) =>
  z >= z0 && z < z1 && x * x + y * y < radiusAt(z) ** 2;

export const cylinder = (z0, z1, r) => revolve(z0, z1, () => r);

// Форма может вернуть вместо true номер материала; побеждает первая из совпавших.
export const union = (...solids) => (x, y, z) => {
  for (const s of solids) { const v = s(x, y, z); if (v) return v; }
  return false;
};
// Номера — как в MAT в build.mjs.
export const DARK = 5;
export const LIGHT = 7;
export const tint = (solid, material) => (x, y, z) => solid(x, y, z) && material;

/** Отрезки [i, j, z0, z1, материал) в вокселях для формы с центром в (ci, cj) клеток. */
export function voxelize({ solid, radius, height }, ci, cj, voxel, cols, rows) {
  const spans = [];
  const reach = Math.ceil(radius / voxel);
  const top = Math.ceil(height / voxel);
  for (let j = Math.max(0, Math.floor(cj) - reach); j < Math.min(rows, Math.ceil(cj) + reach); j++) {
    for (let i = Math.max(0, Math.floor(ci) - reach); i < Math.min(cols, Math.ceil(ci) + reach); i++) {
      const x = (i + 0.5 - ci) * voxel;
      const y = (j + 0.5 - cj) * voxel;
      let start = -1;
      let current = 0;
      for (let k = 0; k <= top; k++) {
        const v = k < top && solid(x, y, (k + 0.5) * voxel);
        const material = v === true ? DARK : v || 0;
        if (material === current) continue;
        if (current) spans.push([i, j, start, k, current]);
        start = k;
        current = material;
      }
    }
  }
  return spans;
}

const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

// Байтерек. Высота 105 м и шар 22 м — inform.kz, «Что мы знаем о монументе
// „Астана — Байтерек“»; ствол 17 м у земли — контур в OSM. Талия ствола и
// раскрытие «ветвей» под шаром — оценка по фотографиям. Ствол светлый, шар
// тёмный: в натуре это белая сталь и золотое стекло.
const BRANCHES = 12;
const crownRadius = (z) => 4.5 + 7.5 * ((z - 45) / 49) ** 1.7;
const branches = (x, y, z) => {
  if (z < 45 || z >= 94) return false;
  const r = Math.hypot(x, y);
  const outer = crownRadius(z);
  if (r >= outer) return false;
  // Сердцевина сплошная, дальше — отдельные рёбра.
  if (r < 4.5) return true;
  return r > outer - 3 && Math.cos(BRANCHES * Math.atan2(y, x)) > 0.3;
};
const baiterek = {
  id: 'baiterek',
  replaces: ['way/230401644', 'way/230401645'],
  radius: 13,
  height: 105,
  solid: union(
    sphere(0, 0, 94, 11),
    tint(revolve(0, 45, (z) => lerp(8.5, 4.5, z / 45)), LIGHT),
    tint(branches, LIGHT),
  ),
};

export const LANDMARKS = [baiterek];
