// ---------------------------------------------------------------------------
// Motor de simulacion de la Fase 3: unidades, movimiento y organizacion.
//
// La simulacion esta separada del render: avanza en pasos fijos de
// BALANCE.time.tickGameSeconds segundos de juego, da igual el multiplicador
// de tiempo o los fps. El render (three.js / MapLibre) solo lee el estado.
// En fases posteriores aqui viviran combate, economia y la IA enemiga.
//
// Organizacion (Fase 3): jerarquia Soldado -> Escuadra -> Peloton ->
// Brigada -> Mando de zona, en `state.org` (nodos del arbol). Las
// escuadras siguen siendo las unidades que se mueven en el mapa; los
// nodos superiores son agrupaciones (sin posicion propia). Las operaciones
// de organizacion (crear, dividir, fusionar, reasignar, vehiculos) viven
// en `src/sim/org.ts` y operan sobre este mismo GameState.
// ---------------------------------------------------------------------------

import { BALANCE, type DifficultyId, type RankId, type VehicleType } from '../data/balance';
import { GameClock } from './time';
import {
  haversineM,
  pointAtDistance,
  type LngLat,
} from './geo';
import type { RouteLeg } from './routing';
import { defaultIdentity, type Identity } from './identity';
import { createFogState, fogStep, isVisible, recordSeen, type FogState } from './fog';
import {
  createEnemyState,
  enemyNear,
  enemyStep,
  raiseAlert,
  type EnemyState,
} from './enemy';
import {
  chargeUpkeep,
  economyStep,
  type PlayerRoad,
  type Prop,
  type RecruitJob,
  type Warehouse,
  type Zone,
} from './economy';

export type SoldierRole = (typeof BALANCE.roles)[number];
export type Rank = RankId;

export interface Soldier {
  id: string;
  name: string;
  role: SoldierRole;
  rank: Rank;
}

export type SquadState = 'idle' | 'moving';

export interface Squad {
  id: string;
  name: string;
  /** Color tactico de la escuadra (hex CSS). */
  color: string;
  soldiers: Soldier[];
  /** Soldado que manda la escuadra (bonus de mando por su rango). */
  leaderId: string | null;
  /** Vehiculo asignado a la escuadra, o null si va a pie. */
  vehicleId: string | null;
  /** Nodo de peloton al que pertenece (jerarquia de organizacion). */
  parentId: string | null;
  /** Suministros que lleva encima la escuadra (max. squadCarryMax). */
  supplies: number;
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

/** Nodo de la jerarquia de organizacion (todo menos el soldado, que vive
 *  dentro de su escuadra). Los nodos de tipo 'escuadra' son un espejo de
 *  `state.squads`: mismo id y mismo nombre. */
export type OrgKind = 'mando' | 'brigada' | 'peloton' | 'escuadra';

export interface OrgNode {
  id: string;
  kind: OrgKind;
  name: string;
  parentId: string | null;
}

/** Asiento de un soldado dentro de un vehiculo asignado a su escuadra. */
export type Seat = 'conductor' | 'copiloto' | 'pasajero' | 'torreta';

export interface Vehicle {
  id: string;
  type: VehicleType;
  name: string;
  /** Escuadra a la que esta asignado, o null si esta aparcado. */
  squadId: string | null;
  /** Asientos: un asiento por soldado que cabe en el vehiculo. */
  seats: Array<{ soldierId: string; seat: Seat }>;
  /** Posicion de aparcamiento cuando no esta asignado. */
  depot: LngLat;
  /** true si el vehiculo se compro con suministros (desbloquea el
   *  blindado aunque su tipo siga bloqueado en general). */
  unlocked?: boolean;
}

export interface GameState {
  clock: GameClock;
  squads: Squad[];
  org: OrgNode[];
  vehicles: Vehicle[];
  // --- Identidad y economia (Fases 4 y 5) ---------------------------------
  identity: Identity;
  warehouses: Warehouse[];
  props: Prop[];
  roads: PlayerRoad[];
  zones: Zone[];
  recruitQueue: RecruitJob[];
  /** true si no quedan suministros o no se pudo pagar el mantenimiento:
   *  la moral y la eficacia caen (el combate lo usara en la Fase 8). */
  moraleLow: boolean;
  // --- Niebla de guerra y enemigo (Fases 6 y 7) ---------------------------
  fog: FogState;
  enemy: EnemyState;
  /** Avisos pendientes para la UI (toasts): los consume main.ts. */
  events: Array<{ kind: 'info' | 'alert' | 'enemy' | 'recruit' | 'build'; text: string }>;
}

function makeSoldier(
  squadId: string,
  squadName: string,
  index: number,
  role: SoldierRole,
  rank: Rank,
): Soldier {
  return {
    id: `${squadId}-s${index + 1}`,
    name: `${squadName} ${index + 1}`,
    role,
    rank,
  };
}

const SQUAD_COLORS = ['#f59e0b', '#2dd4bf', '#a78bfa', '#f472b6', '#84cc16'];

/** Estado inicial: dos escuadras de la guerrilla en Sentmenat, dentro de
 *  un peloton, una brigada y un mando de zona; 1 coche y 1 furgoneta
 *  aparcados en Sentmenat, sin asignar. */
export function createInitialState(difficulty: DifficultyId = 'normal'): GameState {
  const alfaSoldiers: Array<{ role: SoldierRole; rank: Rank }> = [
    { role: 'fusilero', rank: 'sargento' },
    { role: 'fusilero', rank: 'cabo' },
    { role: 'fusilero', rank: 'soldado' },
    { role: 'ametrallador', rank: 'soldado' },
    { role: 'médico', rank: 'soldado' },
  ];
  const bravoSoldiers: Array<{ role: SoldierRole; rank: Rank }> = [
    { role: 'fusilero', rank: 'cabo' },
    { role: 'fusilero', rank: 'soldado' },
    { role: 'fusilero', rank: 'soldado' },
    { role: 'tirador selecto', rank: 'soldado' },
    { role: 'ingeniero', rank: 'soldado' },
  ];
  const squads: Squad[] = [
    {
      id: 'alfa',
      name: 'Escuadra Alfa',
      color: SQUAD_COLORS[0],
      soldiers: alfaSoldiers.map((s, i) => makeSoldier('alfa', 'Alfa', i, s.role, s.rank)),
      leaderId: 'alfa-s1',
      vehicleId: null,
      parentId: 'peloton-1',
      supplies: BALANCE.economy.squadCarryMax,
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
      color: SQUAD_COLORS[1],
      soldiers: bravoSoldiers.map((s, i) => makeSoldier('bravo', 'Bravo', i, s.role, s.rank)),
      leaderId: 'bravo-s1',
      vehicleId: null,
      parentId: 'peloton-1',
      supplies: BALANCE.economy.squadCarryMax,
      pos: [2.1445, 41.6062],
      heading: 0,
      state: 'idle',
      route: null,
      legIndex: 0,
      legTravelledM: 0,
    },
  ];
  return {
    clock: new GameClock(),
    squads,
    org: [
      { id: 'mando-1', kind: 'mando', name: 'Mando de Zona — Sentmenat', parentId: null },
      { id: 'brigada-1', kind: 'brigada', name: 'Brigada del Vallès', parentId: 'mando-1' },
      { id: 'peloton-1', kind: 'peloton', name: '1.ª Sección', parentId: 'brigada-1' },
      { id: 'alfa', kind: 'escuadra', name: 'Escuadra Alfa', parentId: 'peloton-1' },
      { id: 'bravo', kind: 'escuadra', name: 'Escuadra Bravo', parentId: 'peloton-1' },
    ],
    vehicles: [
      {
        id: 'veh-coche-1',
        type: 'coche',
        name: 'Coche 1',
        squadId: null,
        seats: [],
        depot: [2.138, 41.609],
      },
      {
        id: 'veh-furgo-1',
        type: 'furgoneta',
        name: 'Furgoneta 1',
        squadId: null,
        seats: [],
        depot: [2.139, 41.6085],
      },
    ],
    // Fases 4 y 5: identidad provisional (editable en el panel), un
    // almacen inicial en Sentmenat con los suministros de inicio, las
    // zonas con su apoyo popular y nada construido todavia.
    identity: defaultIdentity(),
    warehouses: [
      {
        id: 'wh-sentmenat',
        name: 'Almacén de Sentmenat',
        pos: [2.136, 41.6095],
        capacity: BALANCE.economy.warehouseCapacity,
        stored: BALANCE.economy.startingSupplies,
      },
    ],
    props: [],
    roads: [],
    zones: BALANCE.zones.map((z) => ({
      ...z,
      pos: [...z.pos] as LngLat,
      // `neighbors` viene como tupla readonly en balance: copiar a array
      // mutable, que es lo que espera la interfaz Zone.
      neighbors: [...z.neighbors],
    })),
    recruitQueue: [],
    moraleLow: false,
    // Fases 6 y 7: niebla de guerra y enemigo (3 patrullas de policia,
    // alerta 0 en todas las zonas, dificultad elegida en Configuracion).
    fog: createFogState(),
    enemy: createEnemyState(difficulty, Math.floor(Math.random() * 1_000_000)),
    events: [],
  };
}

/** Vehiculo asignado a una escuadra (o undefined si va a pie). */
export function squadVehicle(state: GameState, squad: Squad): Vehicle | undefined {
  return squad.vehicleId
    ? state.vehicles.find((v) => v.id === squad.vehicleId)
    : undefined;
}

/** Velocidad efectiva de una escuadra en km/h de juego, segun tenga
 *  vehiculo asignado o vaya a pie, y segun el tipo de tramo. */
export function effectiveSpeedKmh(
  state: GameState,
  squad: Squad,
  kind: 'carretera' | 'campo' | 'camino',
): number {
  const vehicle = squadVehicle(state, squad);
  if (kind === 'camino') {
    return vehicle ? BALANCE.roads.vehicleKmh : BALANCE.roads.walkKmh;
  }
  if (vehicle) {
    const spec = BALANCE.vehicles[vehicle.type];
    return kind === 'carretera' ? spec.roadKmh : spec.offRoadKmh;
  }
  return kind === 'carretera'
    ? BALANCE.movement.walkRoadKmh
    : BALANCE.movement.walkOffRoadKmh;
}

/** Bonus de mando de una escuadra, en %: lo da el rango de su lider. */
export function commandBonus(squad: Squad): number {
  const leader = squad.soldiers.find((s) => s.id === squad.leaderId);
  if (!leader) return 0;
  return BALANCE.ranks[leader.rank].bonusPct;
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

/** ETA en segundos de juego (0 si esta quieta). Necesita el estado para
 *  saber si la escuadra lleva vehiculo (su velocidad cambia el ETA). */
export function etaGameSeconds(state: GameState, squad: Squad): number {
  if (!squad.route) return 0;
  let eta = 0;
  for (let i = squad.legIndex; i < squad.route.length; i++) {
    const leg = squad.route[i];
    const remainingM =
      i === squad.legIndex ? leg.distanceM - squad.legTravelledM : leg.distanceM;
    const speedMs = (effectiveSpeedKmh(state, squad, leg.kind) * 1000) / 3600;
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
  const dayBefore = state.clock.day;
  state.clock.advance(stepGameSeconds);
  // Economia (Fases 4 y 5): construccion, reclutas, donaciones y apoyo.
  economyStep(state, stepGameSeconds / 3600);
  // Niebla de guerra (Fase 6): despliegues, infiltraciones y descubrimientos.
  const fogEvents = fogStep(
    state,
    stepGameSeconds / 3600,
    (pos, radiusM) => enemyNear(state, pos, radiusM),
  );
  for (const ev of fogEvents) {
    if (ev.kind === 'observer-ready' || ev.kind === 'spy-ready') {
      state.events.push({ kind: 'info', text: ev.label });
    } else if (ev.kind === 'observer-discovered') {
      state.events.push({ kind: 'enemy', text: `⚠ ${ev.label}: la alerta sube.` });
      raiseAlert(state, ev.zoneId ?? 'sentmenat', BALANCE.spy.observerAlertOnDiscovery, 'observador descubierto');
    } else if (ev.kind === 'spy-discovered') {
      state.events.push({ kind: 'enemy', text: `⚠ ${ev.label}: la alerta sube.` });
      raiseAlert(state, ev.zoneId ?? 'sentmenat', BALANCE.spy.alertOnDiscovery, 'espía descubierto');
    }
  }
  // Enemigo (Fase 7): patrullas, deteccion, reaccion y bajada de alerta.
  enemyStep(state, stepGameSeconds / 3600);
  // Ultimos datos conocidos: lo que tus unidades ven del enemigo queda
  // registrado con su fecha (si lo vuelves a ver, se actualiza).
  for (const unit of state.enemy.units) {
    if (isVisible(state, unit.pos)) {
      recordSeen(
        state,
        unit.id,
        unit.kind === 'militar' ? 'Unidad militar' : 'Patrulla de policía',
        unit.pos,
      );
    }
  }
  // Mantenimiento diario: se cobra al cambiar de dia de juego.
  if (state.clock.day !== dayBefore) chargeUpkeep(state);
  for (const squad of state.squads) {
    if (squad.state !== 'moving' || !squad.route) continue;
    let stepLeft = stepGameSeconds;
    // Un paso puede cruzar el final de un tramo (o de varios): se reparte
    // el tiempo restante entre los tramos siguientes.
    while (stepLeft > 0 && squad.route) {
      const leg = squad.route[squad.legIndex];
      const speedMs = (effectiveSpeedKmh(state, squad, leg.kind) * 1000) / 3600;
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
