// ---------------------------------------------------------------------------
// Motor de simulacion de la Fase 2: unidades y movimiento.
//
// La simulacion esta separada del render: avanza en pasos fijos de
// BALANCE.time.tickGameSeconds segundos de juego, da igual el multiplicador
// de tiempo o los fps. El render (three.js / MapLibre) solo lee el estado.
// En fases posteriores aqui viviran combate, economia y la IA enemiga.
// ---------------------------------------------------------------------------

import { BALANCE } from '../data/balance';
import { GameClock } from './time';
import {
  haversineM,
  pointAtDistance,
  type LngLat,
} from './geo';
import type { RouteLeg } from './routing';

export type SoldierRole = 'fusilero' | 'ametrallador' | 'tirador selecto' | 'médico' | 'conductor' | 'ingeniero' | 'observador' | 'espía' | 'logística' | 'radio/mando';

export interface Soldier {
  id: string;
  name: string;
  role: SoldierRole;
}

export type SquadState = 'idle' | 'moving';

export interface Squad {
  id: string;
  name: string;
  /** Color tactico de la escuadra (hex CSS). */
  color: string;
  soldiers: Soldier[];
  /** Posicion actual [lng, lat]. */
  pos: LngLat;
  /** Rumbo actual en radianes (0 = norte). */
  heading: number;
  state: SquadState;
  /** Ruta activa (cadena de tramos), o null si esta quieta. */
  route: RouteLeg[] | null;
  /** Indice del tramo actual dentro de route. */
  legIndex: number;
  /** Metros recorridos dentro del tramo actual. */
  legTravelledM: number;
}

export interface GameState {
  clock: GameClock;
  squads: Squad[];
}

function makeSoldiers(squadId: string, squadName: string, count: number): Soldier[] {
  const soldiers: Soldier[] = [];
  for (let i = 0; i < count; i++) {
    soldiers.push({
      id: `${squadId}-s${i + 1}`,
      name: `${squadName} ${i + 1}`,
      role: 'fusilero',
    });
  }
  return soldiers;
}

/** Estado inicial: dos escuadras de la guerrilla en Sentmenat. */
export function createInitialState(): GameState {
  return {
    clock: new GameClock(),
    squads: [
      {
        id: 'alfa',
        name: 'Escuadra Alfa',
        color: '#f59e0b',
        soldiers: makeSoldiers('alfa', 'Alfa', BALANCE.squads.size),
        pos: [2.137, 41.61],
        heading: 0,
        state: 'idle',
        route: null,
        legIndex: 0,
        legTravelledM: 0,
      },
      {
        id: 'bravo',
        name: 'Escuadra Bravo',
        color: '#2dd4bf',
        soldiers: makeSoldiers('bravo', 'Bravo', BALANCE.squads.size),
        pos: [2.1445, 41.6062],
        heading: 0,
        state: 'idle',
        route: null,
        legIndex: 0,
        legTravelledM: 0,
      },
    ],
  };
}

/** Ordena a una escuadra seguir una cadena de tramos. */
export function setRoute(squad: Squad, legs: RouteLeg[]): void {
  if (legs.length === 0) return;
  squad.route = legs;
  squad.legIndex = 0;
  squad.legTravelledM = 0;
  squad.state = 'moving';
}

/** Cancela la ruta activa: la escuadra se queda donde esta. */
export function cancelRoute(squad: Squad): void {
  squad.route = null;
  squad.legIndex = 0;
  squad.legTravelledM = 0;
  squad.state = 'idle';
}

/** Metros que le quedan por recorrer a una escuadra (0 si esta quieta). */
export function remainingDistanceM(squad: Squad): number {
  if (!squad.route) return 0;
  let remaining = 0;
  for (let i = squad.legIndex; i < squad.route.length; i++) {
    const leg = squad.route[i];
    remaining += i === squad.legIndex ? leg.distanceM - squad.legTravelledM : leg.distanceM;
  }
  return Math.max(0, remaining);
}

/** ETA en segundos de juego (0 si esta quieta). */
export function etaGameSeconds(squad: Squad): number {
  if (!squad.route) return 0;
  let eta = 0;
  for (let i = squad.legIndex; i < squad.route.length; i++) {
    const leg = squad.route[i];
    const remainingM =
      i === squad.legIndex ? leg.distanceM - squad.legTravelledM : leg.distanceM;
    // Velocidad segun el tipo de tramo (misma que uso routing.ts).
    const speedMs =
      leg.kind === 'carretera'
        ? (BALANCE.movement.walkRoadKmh * 1000) / 3600
        : (BALANCE.movement.walkOffRoadKmh * 1000) / 3600;
    eta += remainingM / speedMs;
  }
  return eta;
}

/** Avanza la simulacion `gameSeconds` segundos de juego, en pasos fijos. */
export function advance(state: GameState, gameSeconds: number): void {
  let remaining = gameSeconds;
  while (remaining > 0) {
    const step = Math.min(BALANCE.time.tickGameSeconds, remaining);
    stepSim(state, step);
    remaining -= step;
  }
}

function stepSim(state: GameState, stepGameSeconds: number): void {
  state.clock.advance(stepGameSeconds);
  for (const squad of state.squads) {
    if (squad.state !== 'moving' || !squad.route) continue;
    let stepLeft = stepGameSeconds;
    // Un paso puede cruzar el final de un tramo (o de varios): se reparte
    // el tiempo restante entre los tramos siguientes.
    while (stepLeft > 0 && squad.route) {
      const leg = squad.route[squad.legIndex];
      const speedMs =
        leg.kind === 'carretera'
          ? (BALANCE.movement.walkRoadKmh * 1000) / 3600
          : (BALANCE.movement.walkOffRoadKmh * 1000) / 3600;
      const remainingInLegM = leg.distanceM - squad.legTravelledM;
      const canWalkM = speedMs * stepLeft;
      // Tolerancia de 1e-9 m: sin ella, el residuo de coma flotante al
      // avanzar exactamente la duracion del tramo dejaria a la escuadra
      // "moviendose" para siempre a 2e-11 m del destino.
      if (canWalkM >= remainingInLegM - 1e-9) {
        // Llega al final del tramo: consume el tiempo que le cuesta.
        stepLeft = Math.max(0, stepLeft - remainingInLegM / speedMs);
        squad.pos = leg.points[leg.points.length - 1];
        squad.legIndex += 1;
        squad.legTravelledM = 0;
        if (squad.legIndex >= squad.route.length) {
          squad.route = null;
          squad.legIndex = 0;
          squad.state = 'idle';
          break;
        }
      } else {
        squad.legTravelledM += canWalkM;
        const p = pointAtDistance(leg.points, squad.legTravelledM);
        squad.pos = p.point;
        squad.heading = p.bearing;
        stepLeft = 0;
      }
    }
  }
}

/** Distancia en linea recta entre dos escuadras (o puntos), en metros. */
export function distanceBetween(a: LngLat, b: LngLat): number {
  return haversineM(a, b);
}
