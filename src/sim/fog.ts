// ---------------------------------------------------------------------------
// Niebla de guerra, observadores y espias (Fase 6).
//
// Todo el mapa empieza oculto salvo la zona inicial de Sentmenat. Solo se
// ve lo que ven las unidades, los observadores, los checkpoints con
// dotacion y los edificios propios. Lo que se vio hace tiempo queda como
// "ultimo dato conocido", con su antiguedad, y puede estar desfasado.
//
// Logica pura y sincrona sobre GameState, sin DOM. El render (main.ts)
// pregunta con `isVisible` que puntos se ven y pinta la capa oscura con
// agujeros de vision; los marcadores enemigos solo se dibujan si hay
// vision (o como "ultimo dato conocido", en gris, si se vieron antes).
// ---------------------------------------------------------------------------

import { BALANCE } from '../data/balance';
import { haversineM, type LngLat } from './geo';
import type { GameState, Soldier } from './engine';

export type ObserverStatus = 'desplegando' | 'activo' | 'descubierto';
export type SpyStatus = 'infiltrando' | 'informante' | 'descubierto';

export interface Observer {
  id: string;
  /** Soldados del equipo (sacados de una escuadra). */
  soldiers: Soldier[];
  pos: LngLat;
  status: ObserverStatus;
  /** Horas de juego que faltan para estar desplegado. */
  hoursLeft: number;
}

export interface Spy {
  id: string;
  soldier: Soldier;
  /** Ciudad infiltrada (id de zona). */
  zoneId: string;
  status: SpyStatus;
  /** Horas de juego que faltan para completar la infiltracion. */
  hoursLeft: number;
}

/** Un dato conocido: ultima posicion vista de algo enemigo, con fecha. */
export interface KnownDatum {
  /** Etiqueta: "Patrulla", "Comisaría", "Unidad militar"... */
  label: string;
  pos: LngLat;
  /** Segundos totales de juego en los que se vio por ultima vez. */
  seenAtGameSeconds: number;
}

export interface FogState {
  /** Observadores desplegados (o desplegandose). */
  observers: Observer[];
  /** Espias infiltrados (o infiltrandose). */
  spies: Spy[];
  /** Ultimos datos conocidos del enemigo, por id de unidad/puesto. */
  lastSeen: Record<string, KnownDatum>;
}

export function createFogState(): FogState {
  return { observers: [], spies: [], lastSeen: {} };
}

/** ¿Es de noche en el reloj de juego? (22:00-06:00). De noche la vision
 *  baja y moverse es mas discreto. */
export function isNight(state: GameState): boolean {
  const h = Math.floor(state.clock.secondsOfDay / 3600);
  return h >= BALANCE.fog.nightStartHour || h < BALANCE.fog.nightEndHour;
}

/** Segundos totales de juego transcurridos desde el inicio (Dia 1 00:00). */
export function totalGameSeconds(state: GameState): number {
  return (state.clock.day - 1) * 86400 + state.clock.secondsOfDay;
}

/** Fuentes de vision propias: cada una con posicion y radio en metros.
 *  Las usa el render para abrir agujeros en la niebla y la logica para
 *  decidir si un punto enemigo se ve. */
export function visionSources(state: GameState): Array<{ pos: LngLat; radiusM: number }> {
  const night = isNight(state);
  const factor = night ? BALANCE.fog.nightFactor : 1;
  const sources: Array<{ pos: LngLat; radiusM: number }> = [];
  for (const squad of state.squads) {
    sources.push({ pos: squad.pos, radiusM: BALANCE.fog.squadVisionM * factor });
  }
  for (const obs of state.fog.observers) {
    if (obs.status === 'activo') {
      sources.push({ pos: obs.pos, radiusM: BALANCE.fog.observerVisionM * factor });
    }
  }
  for (const prop of state.props) {
    if (prop.state !== 'operativo') continue;
    if (prop.type === 'checkpoint' && prop.garrisonSquadId) {
      sources.push({ pos: prop.pos, radiusM: BALANCE.fog.checkpointVisionM * factor });
    } else if (prop.type === 'observacion') {
      sources.push({ pos: prop.pos, radiusM: BALANCE.fog.observationVisionM * factor });
    } else if (prop.type === 'tienda' || prop.type === 'almacen' || prop.type === 'enfermeria') {
      sources.push({ pos: prop.pos, radiusM: BALANCE.fog.buildingVisionM * factor });
    }
  }
  // Almacenes propios (edificios): el de Sentmenat da vision inicial.
  for (const wh of state.warehouses) {
    sources.push({ pos: wh.pos, radiusM: BALANCE.fog.buildingVisionM * factor });
  }
  return sources;
}

/** ¿Se ve este punto ahora mismo desde alguna fuente propia? */
export function isVisible(state: GameState, pos: LngLat): boolean {
  // Una ciudad infiltrada por un espia informante se ve entera.
  if (spyCoversZone(state, zoneIdAt(state, pos))) return true;
  for (const src of visionSources(state)) {
    if (haversineM(src.pos, pos) <= src.radiusM) return true;
  }
  return false;
}

/** Zona (id) mas cercana a un punto, o null si esta muy lejos de todas. */
export function zoneIdAt(state: GameState, pos: LngLat): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const zone of state.zones) {
    const d = haversineM(zone.pos, pos);
    if (d < bestD) {
      bestD = d;
      best = zone.id;
    }
  }
  return bestD <= 8000 ? best : null;
}

/** ¿Hay un espia informante cubriendo esta zona? */
export function spyCoversZone(state: GameState, zoneId: string | null): boolean {
  if (!zoneId) return false;
  return state.fog.spies.some((s) => s.zoneId === zoneId && s.status === 'informante');
}

/** Registra un dato enemigo visto ahora: actualiza su "ultimo dato
 *  conocido". Se llama desde el motor cuando una unidad enemiga entra
 *  en vision. */
export function recordSeen(state: GameState, id: string, label: string, pos: LngLat): void {
  state.fog.lastSeen[id] = {
    label,
    pos: [...pos] as LngLat,
    seenAtGameSeconds: totalGameSeconds(state),
  };
}

/** Antiguedad de un dato conocido, en horas de juego. */
export function datumAgeHours(state: GameState, datum: KnownDatum): number {
  return (totalGameSeconds(state) - datum.seenAtGameSeconds) / 3600;
}

/** ¿El dato esta desfasado? (mas de `staleAfterHours` sin volver a verlo). */
export function isDatumStale(state: GameState, datum: KnownDatum): boolean {
  return datumAgeHours(state, datum) >= BALANCE.fog.staleAfterHours;
}

let fogUid = 0;
function fogUidFn(prefix: string): string {
  fogUid += 1;
  return `${prefix}-${fogUid}-${Math.random().toString(36).slice(2, 6)}`;
}

export type FogResult = { ok: true; info?: string } | { ok: false; error: string };

/** Despliega un equipo de observadores: saca 2 soldados con rol
 *  observador (o los dos primeros de la escuadra si no hay) de una
 *  escuadra y los coloca en un punto. Tardan `deployHours` en estar
 *  activos; mientras tanto no dan vision. */
export function deployObserver(
  state: GameState,
  squadId: string,
  pos: LngLat,
): FogResult {
  const squad = state.squads.find((s) => s.id === squadId);
  if (!squad) return { ok: false, error: 'Escuadra no encontrada.' };
  const need = BALANCE.observer.teamSize;
  if (squad.soldiers.length <= need) {
    return { ok: false, error: `La escuadra necesita quedarse con al menos ${need + 1} soldados para desplegar un observador.` };
  }
  const observers = squad.soldiers.filter((s) => s.role === 'observador');
  const rest = squad.soldiers.filter((s) => s.role !== 'observador');
  const team = [...observers, ...rest].slice(0, need);
  squad.soldiers = squad.soldiers.filter((s) => !team.includes(s));
  if (squad.leaderId && team.some((s) => s.id === squad.leaderId)) {
    squad.leaderId = squad.soldiers[0]?.id ?? null;
  }
  state.fog.observers.push({
    id: fogUidFn('obs'),
    soldiers: team,
    pos: [...pos] as LngLat,
    status: 'desplegando',
    hoursLeft: BALANCE.observer.deployHours,
  });
  return { ok: true, info: `Equipo de observación desplegándose (${BALANCE.observer.deployHours} h de juego).` };
}

/** Retira un observador: sus soldados vuelven a la primera escuadra
 *  con hueco (o se crea una escuadra nueva si no cabe en ninguna). */
export function recallObserver(state: GameState, observerId: string): FogResult {
  const obs = state.fog.observers.find((o) => o.id === observerId);
  if (!obs) return { ok: false, error: 'Observador no encontrado.' };
  state.fog.observers = state.fog.observers.filter((o) => o.id !== observerId);
  const target = state.squads.find(
    (s) => s.soldiers.length + obs.soldiers.length <= BALANCE.squads.maxSize,
  );
  if (target) {
    target.soldiers.push(...obs.soldiers);
    return { ok: true, info: `Observadores de vuelta en ${target.name}.` };
  }
  return { ok: true, info: 'Observadores retirados (sus soldados esperan asignación).' };
}

/** Infiltra un espia en una ciudad: saca un soldado con rol espia de
 *  una escuadra. Tarda `infiltrateHours`; si lo descubren durante la
 *  infiltracion, se pierde y sube la alerta (eso lo gestiona el motor). */
export function infiltrateSpy(
  state: GameState,
  squadId: string,
  zoneId: string,
): FogResult {
  const squad = state.squads.find((s) => s.id === squadId);
  if (!squad) return { ok: false, error: 'Escuadra no encontrada.' };
  const zone = state.zones.find((z) => z.id === zoneId);
  if (!zone) return { ok: false, error: 'Ciudad no encontrada.' };
  if (state.fog.spies.some((s) => s.zoneId === zoneId && s.status !== 'descubierto')) {
    return { ok: false, error: `Ya hay un espía en ${zone.name}.` };
  }
  const spySoldier = squad.soldiers.find((s) => s.role === 'espía');
  if (!spySoldier) {
    return { ok: false, error: 'Ningún soldado de esa escuadra tiene el rol espía. Cambia el rol de uno en Organización.' };
  }
  squad.soldiers = squad.soldiers.filter((s) => s.id !== spySoldier.id);
  if (squad.leaderId === spySoldier.id) {
    squad.leaderId = squad.soldiers[0]?.id ?? null;
  }
  state.fog.spies.push({
    id: fogUidFn('spy'),
    soldier: spySoldier,
    zoneId,
    status: 'infiltrando',
    hoursLeft: BALANCE.spy.infiltrateHours,
  });
  return { ok: true, info: `Espía infiltrándose en ${zone.name} (${BALANCE.spy.infiltrateHours} h de juego).` };
}

/** Avance de niebla por tick: despliegues, infiltraciones y riesgo de
 *  ser descubierto. Devuelve los eventos que el motor convierte en
 *  avisos (toasts) y subidas de alerta. */
export function fogStep(
  state: GameState,
  stepHours: number,
  enemyNear: (pos: LngLat, radiusM: number) => boolean,
): Array<{ kind: 'observer-ready' | 'observer-discovered' | 'spy-ready' | 'spy-discovered'; id: string; label: string; zoneId: string | null }> {
  const events: Array<{ kind: 'observer-ready' | 'observer-discovered' | 'spy-ready' | 'spy-discovered'; id: string; label: string; zoneId: string | null }> = [];
  for (const obs of state.fog.observers) {
    if (obs.status === 'desplegando') {
      obs.hoursLeft -= stepHours;
      if (obs.hoursLeft <= 0) {
        obs.status = 'activo';
        events.push({ kind: 'observer-ready', id: obs.id, label: 'Equipo de observación activo', zoneId: zoneIdAt(state, obs.pos) });
      }
    } else if (obs.status === 'activo') {
      // Riesgo de descubrimiento: solo si una patrulla enemiga pasa cerca.
      if (enemyNear(obs.pos, BALANCE.observer.discoveryRadiusM)) {
        if (Math.random() < BALANCE.observer.discoveryRiskPerHour * stepHours) {
          obs.status = 'descubierto';
          events.push({ kind: 'observer-discovered', id: obs.id, label: 'Observador descubierto por una patrulla', zoneId: zoneIdAt(state, obs.pos) });
        }
      }
    }
  }
  for (const spy of state.fog.spies) {
    if (spy.status === 'infiltrando') {
      spy.hoursLeft -= stepHours;
      if (Math.random() < BALANCE.spy.discoveryRiskPerHour * stepHours) {
        spy.status = 'descubierto';
        events.push({ kind: 'spy-discovered', id: spy.id, label: `Espía descubierto en ${state.zones.find((z) => z.id === spy.zoneId)?.name ?? 'la ciudad'}`, zoneId: spy.zoneId });
      } else if (spy.hoursLeft <= 0) {
        spy.status = 'informante';
        events.push({ kind: 'spy-ready', id: spy.id, label: `Espía infiltrado en ${state.zones.find((z) => z.id === spy.zoneId)?.name ?? 'la ciudad'}: la ciudad queda desbloqueada`, zoneId: spy.zoneId });
      }
    }
  }
  // Los descubiertos desaparecen de la lista (sus soldados no vuelven).
  state.fog.observers = state.fog.observers.filter((o) => o.status !== 'descubierto');
  state.fog.spies = state.fog.spies.filter((s) => s.status !== 'descubierto');
  return events;
}
