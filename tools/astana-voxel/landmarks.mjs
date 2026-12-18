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

export const union = (...solids) => (x, y, z) => solids.some((s) => s(x, y, z));

/** Отрезки [i, j, z0, z1) в вокселях для формы с центром в (ci, cj) клеток. */
export function voxelize({ solid, radius, height }, ci, cj, voxel, cols, rows) {
  const spans = [];
  const reach = Math.ceil(radius / voxel);
  const top = Math.ceil(height / voxel);
  for (let j = Math.max(0, Math.floor(cj) - reach); j < Math.min(rows, Math.ceil(cj) + reach); j++) {
    for (let i = Math.max(0, Math.floor(ci) - reach); i < Math.min(cols, Math.ceil(ci) + reach); i++) {
      const x = (i + 0.5 - ci) * voxel;
      const y = (j + 0.5 - cj) * voxel;
      let start = -1;
      for (let k = 0; k <= top; k++) {
        const inside = k < top && solid(x, y, (k + 0.5) * voxel);
        if (inside && start < 0) start = k;
        if (!inside && start >= 0) { spans.push([i, j, start, k]); start = -1; }
      }
    }
  }
  return spans;
}

const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

// Байтерек. Высота 105 м и шар 22 м — inform.kz, «Что мы знаем о монументе
// „Астана — Байтерек“»; ствол 17 м у земли — контур в OSM. Талия ствола и
// раскрытие «ветвей» под шаром — оценка по фотографиям.
const baiterek = {
  id: 'baiterek',
  replaces: ['way/230401644', 'way/230401645'],
  radius: 13,
  height: 105,
  solid: union(
    revolve(0, 45, (z) => lerp(8.5, 4.5, z / 45)),
    // Чаша уже шара, иначе шар в ней тонет и силуэт превращается в булаву.
    revolve(45, 88, (z) => 4.5 + 4 * ((z - 45) / 43) ** 2),
    sphere(0, 0, 94, 11),
  ),
};

export const LANDMARKS = [baiterek];
