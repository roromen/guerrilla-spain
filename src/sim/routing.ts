// ---------------------------------------------------------------------------
// Rutas por carreteras reales (OSRM) con plan B local.
//
// Primera opcion: OSRM publico (router.project-osrm.org), perfil a pie,
// sin clave. Es un servicio gratuito de uso justo: puede limitar o fallar.
// Plan B: linea recta entre los puntos (campo a traves, mas lenta). El plan
// B se marca siempre como "aproximada" en la UI: nunca se hace pasar una
// linea recta por una ruta real por carretera.
// ---------------------------------------------------------------------------

import { BALANCE } from '../data/balance';
import { haversineM, polylineLengthM, type LngLat } from './geo';

export type RouteKind = 'carretera' | 'campo' | 'camino';
export type RouteSource = 'osrm' | 'aproximada' | 'propio';

export interface RouteLeg {
  /** Polilinea de la ruta, de origen a destino. */
  points: LngLat[];
  /** Longitud de la polilinea, en metros. */
  distanceM: number;
  /** Duracion en segundos de juego, segun la velocidad de marcha. */
  durationGameS: number;
  kind: RouteKind;
  source: RouteSource;
}

interface OsrmResponse {
  code: string;
  routes?: Array<{
    distance: number;
    geometry?: { coordinates: LngLat[] };
  }>;
}

function kmhToMs(kmh: number): number {
  return (kmh * 1000) / 3600;
}

export interface RouteSpeeds {
  roadKmh: number;
  offRoadKmh: number;
}

const DEFAULT_SPEEDS: RouteSpeeds = {
  roadKmh: BALANCE.movement.walkRoadKmh,
  offRoadKmh: BALANCE.movement.walkOffRoadKmh,
};

/** Ruta aproximada (plan B): linea recta, campo a traves, velocidad lenta. */
export function fallbackLeg(from: LngLat, to: LngLat, speeds: RouteSpeeds = DEFAULT_SPEEDS): RouteLeg {
  const points: LngLat[] = [from, to];
  const distanceM = haversineM(from, to);
  return {
    points,
    distanceM,
    durationGameS: distanceM / kmhToMs(speeds.offRoadKmh),
    kind: 'campo',
    source: 'aproximada',
  };
}

async function fetchOsrmLeg(from: LngLat, to: LngLat, speeds: RouteSpeeds): Promise<RouteLeg> {
  const url =
    `${BALANCE.routing.osrmBaseUrl}/${from[0]},${from[1]};${to[0]},${to[1]}` +
    '?overview=full&geometries=geojson';
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    BALANCE.routing.osrmTimeoutMs,
  );
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = (await res.json()) as OsrmResponse;
    const route = data.code === 'Ok' ? data.routes?.[0] : undefined;
    const coords = route?.geometry?.coordinates;
    if (!route || !coords || coords.length < 2) {
      throw new Error('OSRM sin ruta valida');
    }
    const distanceM = polylineLengthM(coords);
    return {
      points: coords,
      distanceM,
      durationGameS: distanceM / kmhToMs(speeds.roadKmh),
      kind: 'carretera',
      source: 'osrm',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/** Calcula la ruta completa desde `from`, pasando por `waypoints`, hasta
 *  `to`. Cada tramo se pide a OSRM; si un tramo falla, ese tramo usa el
 *  plan B (linea recta) y queda marcado como aproximado. */
export async function getRoute(
  from: LngLat,
  waypoints: LngLat[],
  to: LngLat,
  speeds: RouteSpeeds = DEFAULT_SPEEDS,
): Promise<RouteLeg[]> {
  const stops: LngLat[] = [from, ...waypoints, to];
  const legs: RouteLeg[] = [];
  for (let i = 1; i < stops.length; i++) {
    try {
      legs.push(await fetchOsrmLeg(stops[i - 1], stops[i], speeds));
    } catch (err) {
      console.warn(
        '[GUERRILLA SPAIN] OSRM fallo en un tramo, usando ruta aproximada:',
        err,
      );
      legs.push(fallbackLeg(stops[i - 1], stops[i], speeds));
    }
  }
  return legs;
}

/** Resumen de una cadena de tramos: distancia y duracion totales. */
export function routeSummary(legs: RouteLeg[]): {
  distanceM: number;
  durationGameS: number;
  source: RouteSource;
} {
  let distanceM = 0;
  let durationGameS = 0;
  for (const leg of legs) {
    distanceM += leg.distanceM;
    durationGameS += leg.durationGameS;
  }
  return {
    distanceM,
    durationGameS,
    source: legs.some((l) => l.source === 'aproximada')
      ? 'aproximada'
      : legs.some((l) => l.source === 'propio')
        ? 'propio'
        : 'osrm',
  };
}
