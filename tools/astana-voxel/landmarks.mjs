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
  make: () => union(
    sphere(0, 0, 94, 11),
    tint(revolve(0, 45, (z) => lerp(8.5, 4.5, z / 45)), LIGHT),
    tint(branches, LIGHT),
  ),
};

const shift = (solid, [dx, dy]) => (x, y, z) => solid(x - dx, y - dy, z);

// Хан Шатыр. Высота 150 м и эллипс основания 200 × 195 м — Foster + Partners;
// в сетке контур OSM занимает 198 × 170 м, полуоси взяты по нему. Вершина
// шатра смещена туда, где в OSM стоит мачта. Высота основания, отметка, где
// ткань сходится к мачте, и провис ткани — оценка по фотографиям.
const TENT = { a: 99, b: 85, base: 10, top: 100, height: 150 };
const khanShatyr = {
  id: 'khan-shatyr',
  replaces: ['way/460703779', 'way/108292453', 'way/460703777', 'way/460703778',
    'way/507953465', 'way/507953468', 'way/507953472'],
  radius: 100,
  height: TENT.height,
  make: (where) => {
    const [ax, ay] = where('way/460703778');
    const tent = (x, y, z) => {
      if (z < TENT.base || z >= TENT.top) return false;
      const s = (z - TENT.base) / (TENT.top - TENT.base);
      // Ткань провисает: сечение сжимается быстрее, чем у прямого конуса.
      const k = 0.96 * (1 - s) ** 1.5;
      return ((x - s * ax) / (TENT.a * k)) ** 2 + ((y - s * ay) / (TENT.b * k)) ** 2 < 1;
    };
    const podium = (x, y, z) => z < TENT.base && (x / TENT.a) ** 2 + (y / TENT.b) ** 2 < 1;
    return union(
      shift(cylinder(TENT.top - 6, TENT.height, 2.2), [ax, ay]),
      tint(tent, LIGHT),
      tint(podium, LIGHT),
    );
  },
};

// Мечеть аль-Фараби (бывшая «Нур-Астана»). Купол 40 м и минареты 63 м —
// Википедия, Nur-Astana Mosque. Купол и минареты стоят там, где они в OSM,
// диаметр купола 19 м — по его контуру. Высота зала 21 м — 7 этажей из OSM. Барабан, балконы и шатры минаретов — оценка.
const MINARETS = ['way/502370335', 'way/502370336', 'way/502370337', 'way/502370338'];
const minaret = union(
  // Тоньше 1,5 м нельзя: шпиль может не попасть ни в один центр вокселя.
  cylinder(54, 63, 1.6),
  tint(cylinder(40, 43, 3.6), LIGHT),
  tint(revolve(0, 54, (z) => lerp(2.8, 2.1, z / 54)), LIGHT),
);
// Зал под куполом — квадрат, повёрнутый к сетке на 45°, с минаретами по углам;
// размер снят с контура OSM. Остальной контур (галерея двора) остаётся в сетке.
const hall = (x, y, z) => z < 21 && Math.abs(x) + Math.abs(y) < 27;
const mosque = {
  id: 'al-farabi-mosque',
  replaces: ['way/501402332', ...MINARETS],
  radius: 40,
  height: 63,
  make: (where) => union(
    shift(union(sphere(0, 0, 30, 10), tint(cylinder(0, 27, 9.5), LIGHT), tint(hall, LIGHT)), where('way/501402332')),
    ...MINARETS.map((id) => shift(minaret, where(id))),
  ),
};

// Ак Орда. Высота со шпилем 86 м — akorda.kz; барабан 33 м в поперечнике и
// купол с отметки 30 до 52 м — части здания в OSM. Корпус и крылья остаются
// призмами в сетке. Профиль шпиля — оценка. Колоннады нет: в 2 м на воксель
// колонны сливаются со стеной.
const akOrda = {
  id: 'ak-orda',
  replaces: ['relation/19117253', 'way/1385550966'],
  radius: 18,
  height: 86,
  make: () => union(
    revolve(52, 86, (z) => lerp(3, 1.6, (z - 52) / 20)),
    (x, y, z) => z >= 30 && (x * x + y * y) / 16.5 ** 2 + ((z - 30) / 22) ** 2 < 1,
    tint(cylinder(0, 34, 16.5), LIGHT),
  ),
};

// Астана Опера. Главный фасад южный — проверено по панораме; корпус остаётся
// призмами в сетке, 32 м по Википедии. Здесь портик перед фасадом: колонны,
// антаблемент, фронтон и квадрига. Все размеры портика — оценка по фотографиям.
const PORTICO = { half: 30, depth: 10, columns: 22, beam: 26, apex: 35, top: 40 };
const opera = {
  id: 'astana-opera',
  replaces: [],
  anchors: ['way/240909217'],
  radius: 100,
  height: PORTICO.top,
  make: (where) => {
    // Южный край главного объёма: его контур в OSM — 165 м вдоль оси.
    const front = where('way/240909217')[1] - 82.5;
    const inFront = (y) => y < front && y >= front - PORTICO.depth;
    const columns = (x, y, z) => z < PORTICO.columns && Math.abs(x) < PORTICO.half
      && y < front - PORTICO.depth + 2 && y >= front - PORTICO.depth && Math.floor((x + PORTICO.half) / 2) % 3 === 0;
    const beam = (x, y, z) => z >= PORTICO.columns && z < PORTICO.beam && Math.abs(x) < PORTICO.half + 2 && inFront(y);
    const pediment = (x, y, z) => z >= PORTICO.beam && inFront(y)
      && z < PORTICO.beam + (PORTICO.apex - PORTICO.beam) * (1 - Math.abs(x) / (PORTICO.half + 2));
    const quadriga = (x, y, z) => z >= PORTICO.apex - 3 && z < PORTICO.top && Math.abs(x) < 4
      && y < front - 2 && y >= front - 8;
    return union(quadriga, tint(columns, LIGHT), tint(beam, LIGHT), tint(pediment, LIGHT));
  },
};

// Abu Dhabi Plaza, главная башня. Высота 310,8 м — Skyscraper Center. План
// 37 × 54 м и плечи в 21 и 46 этажей по 3 м — части здания в OSM. Уступы
// венца выше 250 м — оценка по фотографиям. Остальные башни комплекса и
// подиум остаются в сетке: они в OSM уже разбиты на части.
const plazaTower = (x, y, z) => {
  if (Math.abs(x) >= 18.5 || y < -27 || y >= 27) return false;
  if (y < -13) return z < 63;
  if (y >= 15) return z < 138;
  if (z < 250) return true;
  if (z < 285) return Math.abs(x) < 14.5 && y >= -10 && y < 12;
  return z < 310.8 && Math.abs(x) < 10.5 && y >= -7 && y < 9;
};
const abuDhabiPlaza = {
  id: 'abu-dhabi-plaza',
  replaces: ['way/486561786', 'way/1373723368', 'way/1373723369', 'way/1373723370'],
  radius: 30,
  height: 310.8,
  make: () => union((x, y, z) => z >= 250 && plazaTower(x, y, z), tint(plazaTower, LIGHT)),
};

// «Северное сияние». Высоты 140, 125 и 110 м — Википедия, список высотных
// зданий Астаны; место каждой башни — её контур в OSM, план около 34 × 34 м.
// Волна фасада и скос крыши — оценка по фотографиям.
const wavy = (height, phase) => (x, y, z) => {
  const centre = 3.5 * Math.sin((z / 70) * 2 * Math.PI + phase);
  return Math.abs(y) < 16 && Math.abs(x - centre) < 14 && z < height - 10 * (0.5 - (x - centre) / 28);
};
const LIGHTS = [['way/230358851', 140, 0], ['way/230358853', 125, 2], ['way/230358852', 110, 4]];
const northernLights = {
  id: 'northern-lights',
  replaces: LIGHTS.map(([id]) => id),
  radius: 70,
  height: 140,
  make: (where) => tint(union(...LIGHTS.map(([id, height, phase]) => shift(wavy(height, phase), where(id)))), LIGHT),
};

export const LANDMARKS = [baiterek, khanShatyr, mosque, akOrda, opera, abuDhabiPlaza, northernLights];
