// Скачивает сырые данные в tools/astana-voxel/raw (в репозиторий не попадают).
import { writeFile, stat } from 'node:fs/promises';
import { CENTER, LENGTH_M, WIDTH_M, GBA_TILE } from './config.mjs';

const raw = new URL('./raw/', import.meta.url);
const half = Math.hypot(LENGTH_M, WIDTH_M) / 2 + 100;
const dLat = half / 111320;
const dLon = half / (111320 * Math.cos((CENTER.lat * Math.PI) / 180));
const bbox = [CENTER.lat - dLat, CENTER.lon - dLon, CENTER.lat + dLat, CENTER.lon + dLon]
  .map((v) => v.toFixed(5))
  .join(',');

const query = `[out:json][timeout:120];(
  way["building"](${bbox});relation["building"](${bbox});
  way["building:part"](${bbox});relation["building:part"](${bbox});
  way["highway"](${bbox});
  way["railway"~"^(light_rail|station)$"](${bbox});
  node["historic"~"^(memorial|monument)$"](${bbox});
  node["tourism"~"^(artwork|attraction)$"]["name"](${bbox});
  way["natural"~"^(water|wood|scrub)$"](${bbox});relation["natural"="water"](${bbox});
  way["waterway"="riverbank"](${bbox});
  way["leisure"~"^(park|garden)$"](${bbox});relation["leisure"="park"](${bbox});
  way["landuse"~"^(grass|forest|meadow)$"](${bbox});
);out geom;`;

const mirrors = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
let osm;
for (const url of mirrors) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': 'astana-voxel-build' },
    body: new URLSearchParams({ data: query }),
  }).catch(() => null);
  // Зеркала отдают ошибку и с кодом 200, поэтому проверяем сам ответ.
  const text = res?.ok ? await res.text() : '';
  if (text.startsWith('{') && JSON.parse(text).elements.length) {
    osm = text;
    break;
  }
  console.log(url, res?.status ?? 'нет ответа');
}
if (!osm) throw new Error('Overpass недоступен на всех зеркалах');
await writeFile(new URL('osm.json', raw), osm);
console.log('osm.json', bbox);

const gbaFile = new URL('gba.json', raw);
if (await stat(gbaFile).catch(() => null)) {
  console.log('gba.json уже есть');
} else {
  const gba = await fetch(
    `https://huggingface.co/datasets/zhu-xlab/GBA.LoD1/resolve/main/LoD1/asiawest/${GBA_TILE}.json`,
  );
  if (!gba.ok) throw new Error(`GBA: ${gba.status}`);
  await writeFile(gbaFile, Buffer.from(await gba.arrayBuffer()));
  console.log('gba.json');
}
