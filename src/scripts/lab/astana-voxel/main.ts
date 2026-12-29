import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial,
  PerspectiveCamera, Scene, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildMesh, buildSpans, buildViaduct, type Mesh as MeshData, type Rgb } from './mesh';

const DATA = '/data/astana-voxel/';
// Порядок материалов — как в tools/astana-voxel/build.mjs.
const GROUND = 0, ROAD = 1, WATER = 2, GREEN = 3, LANDMARK = 5, PAVEMENT = 6, LANDMARK_LIGHT = 7;

const css = getComputedStyle(document.documentElement);
const token = (name: string) => new Color(css.getPropertyValue(name).trim());
const bg = token('--bg');
const ink = new Color('#1A1A1A');
const teal = token('--teal');
const mix = (a: Color, b: Color, t: number): Rgb => {
  const c = a.clone().lerp(b, t);
  return [c.r, c.g, c.b];
};

const flat: Record<number, Rgb> = {
  [GROUND]: mix(bg, ink, 0.13),
  [ROAD]: mix(bg, ink, 0.26),
  [PAVEMENT]: mix(bg, ink, 0.19),
  [WATER]: mix(bg, teal, 0.5),
  [GREEN]: mix(bg, teal, 0.26),
  [LANDMARK]: mix(bg, teal, 0.92),
  [LANDMARK_LIGHT]: mix(bg, teal, 0.58),
};
// Чем выше здание, тем темнее: силуэт высоток читается без теней.
const building = (height: number): Rgb => mix(bg, ink, 0.4 * Math.min(1, height / 160));

async function gunzip(res: Response): Promise<Uint8Array> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  // Сервер может отдать файл уже распакованным (Content-Encoding: gzip).
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function start(stage: HTMLElement) {
  const [meta, gridRes, shapesRes] = await Promise.all([
    fetch(DATA + 'meta.json').then((r) => r.json()),
    fetch(DATA + 'grid.bin.gz'),
    fetch(DATA + 'landmarks.bin.gz'),
  ]);
  if (!gridRes.ok) throw new Error(`grid.bin.gz: ${gridRes.status}`);
  if (!shapesRes.ok) throw new Error(`landmarks.bin.gz: ${shapesRes.status}`);
  const raw = await gunzip(gridRes);
  const cells = meta.cols * meta.rows;
  const mesh = buildMesh(
    { cols: meta.cols, rows: meta.rows, voxel: meta.voxel, heights: raw.subarray(0, cells), materials: raw.subarray(cells) },
    (material, height) => flat[material] ?? building(height),
  );

  const colorOf = (material: number, height: number) => flat[material] ?? building(height);
  const packed = await gunzip(shapesRes);
  const n: number = meta.spans;
  // Копия нужна ради выравнивания: Uint16Array не строится с нечётного смещения.
  const words = new Uint16Array(packed.slice(0, n * 4).buffer);
  const shapes = buildSpans({
    count: n, i: words.subarray(0, n), j: words.subarray(n),
    z0: packed.subarray(n * 4, n * 5), z1: packed.subarray(n * 5, n * 6), materials: packed.subarray(n * 6),
  }, meta, colorOf);

  const viaduct = buildViaduct(meta.lrt.lines, meta, meta.lrt.deckM, flat[LANDMARK]);
  const material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  const toObject = (data: MeshData) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(data.colors, 3));
    geometry.setIndex(new BufferAttribute(data.indices, 1));
    return new Mesh(geometry, material);
  };

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(bg);
  stage.append(renderer.domElement);

  const scene = new Scene();
  scene.add(toObject(mesh), toObject(viaduct), toObject(shapes));

  const camera = new PerspectiveCamera(32, 1, 10, 12000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 60);
  controls.enableDamping = true;
  // На тач-экране шаг по умолчанию слишком резкий.
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.6;
  controls.panSpeed = 0.7;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 150;
  controls.maxDistance = 6000;

  let dirty = true;
  let framed = false;
  controls.addEventListener('change', () => { dirty = true; });
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = stage;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!framed) {
      // Первый кадр: вся длина модели помещается по ширине, вид с юга.
      framed = true;
      const halfFov = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
      // На узком экране вся длина не влезает без потери деталей — показываем центр.
      const distance = Math.min(3000, (meta.cols * meta.voxel * 0.56) / Math.tan(halfFov));
      camera.position.set(-0.12 * distance, 0.62 * distance, 0.78 * distance);
    }
    dirty = true;
  }).observe(stage);

  renderer.setAnimationLoop(() => {
    controls.update();
    if (!dirty) return;
    dirty = false;
    renderer.render(scene, camera);
  });
  stage.dataset.state = 'ready';
  stage.dataset.triangles = String(mesh.indices.length / 3);
}

const stage = document.querySelector<HTMLElement>('[data-astana-stage]');
if (stage) {
  start(stage).catch((error) => {
    console.error(error);
    stage.dataset.state = 'error';
  });
}
