// ---------------------------------------------------------------------------
// Geometria sobre el mapa real: distancias y recorridos por polilineas.
// Todo en metros y en coordenadas [lng, lat]. Sin dependencias.
// ---------------------------------------------------------------------------

export type LngLat = [number, number];

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Distancia en metros entre dos puntos, formula de Haversine. */
export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Longitud total de una polilinea, en metros. */
export function polylineLengthM(points: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineM(points[i - 1], points[i]);
  return total;
}

/** Rumbo entre dos puntos, en radianes (0 = norte, crece hacia el este). */
export function bearingRad(a: LngLat, b: LngLat): number {
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.atan2(y, x);
}

export interface PointOnLine {
  point: LngLat;
  /** Rumbo del tramo en el que se encuentra el punto, en radianes. */
  bearing: number;
  /** true si el punto es el final de la polilinea. */
  atEnd: boolean;
}

/** Punto situado a `distanceM` metros desde el inicio de la polilinea. */
export function pointAtDistance(points: LngLat[], distanceM: number): PointOnLine {
  if (points.length === 0) throw new Error('Polilinea vacia');
  if (points.length === 1 || distanceM <= 0) {
    return { point: points[0], bearing: 0, atEnd: points.length === 1 };
  }
  let remaining = distanceM;
  for (let i = 1; i < points.length; i++) {
    const segLen = haversineM(points[i - 1], points[i]);
    if (segLen <= 0) continue;
    if (remaining <= segLen) {
      const t = remaining / segLen;
      const lng = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t;
      const lat = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t;
      return { point: [lng, lat], bearing: bearingRad(points[i - 1], points[i]), atEnd: false };
    }
    remaining -= segLen;
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return { point: last, bearing: bearingRad(prev, last), atEnd: true };
}
