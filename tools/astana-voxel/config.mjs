// Область: ось Хан Шатыр — Байтерек — Ак Орда, до берега Ишима. Сетка повёрнута по бульвару Нуржол,
// чтобы кварталы шли вдоль столбцов, а не лесенкой.
export const CENTER = { lat: 51.128858, lon: 71.426872 };
export const AXIS_DEG = -14.2; // направление оси u от востока, против часовой
export const LENGTH_M = 4000;
export const WIDTH_M = 1700;
export const VOXEL_M = 2;
// Эстакада LRT: высота настила и станции — оценка внутри опубликованного диапазона.
// Опоры — от 5 до 18 м (ru.wikipedia, «Астанинский лёгкий метрополитен»).
export const LRT_DECK_M = 9;
export const LRT_STATION_M = 15;
// Памятники в OSM — точки без размеров; ставим условный столбик-метку.
export const MONUMENT_M = 8;
export const GBA_TILE = 'e070_n55_e075_n50';
