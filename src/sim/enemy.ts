// ---------------------------------------------------------------------------
// Enemigo: policia primero, alerta por zonas, reaccion y ejercito (Fase 7).
//
// Facciones configurables en balance: "Policía" al inicio; "Fuerzas del
// Estado" (ejercito) solo a partir del nivel de alerta 3. La IA es una
// maquina de estados por unidad: patrulla -> investiga -> asalta ->
// vuelve. Solo actua sobre lo que sabe: su "inteligencia" es la ultima
// posicion conocida de tus escuadras (con incertidumbre), nunca tu
// posicion real si no la ha visto nadie.
//
// Las rutas de reaccion se calculan con OSRM desde la UI (main.ts) cuando
// una unidad recibe un destino: el motor marca `routePending` y la UI le
// asigna los tramos; si OSRM falla, se usa el plan B local (linea recta).
// En los tests (sin DOM ni red) se usa directamente el plan B.
//
// Sin combate todavia (Fase 8): al llegar a un checkpoint sin dotacion lo
// retiran; con dotacion lo rodean/bloquean; al llegar a tu ultima posicion
// conocida, si no hay nadie, vuelven a patrullar.
// ---------------------------------------------------------------------------

import { BALANCE, type DifficultyId } from '../data/balance';
import { haversineM, pointAtDistance, type LngLat } from './geo';
import { fallbackLeg, type RouteLeg } from './routing';
import { isNight } from './fog';
import type { GameState } from './engine';

export type EnemyKind = 'policia' | 'militar';
export type EnemyStateName = 'patrulla' | 'investiga' | 'asalta' | 'vuelve' | 'bloquea';

export interface EnemyUnit {
  id: string;
  kind: EnemyKind;
  name: string;
  /** Soldados de la unidad enemiga (tamano del refuerzo). */
  size: number;
  pos: LngLat;
  heading: number;
  state: EnemyStateName;
  /** Polilinea que recorre en bucle mientras patrulla. */
  patrolPoints: LngLat[];
  /** Indice del siguiente punto de patrulla. */
  patrolIndex: number;
  /** Metros recorridos dentro del tramo de patrulla actual. */
  patrolTravelledM: number;
  /** Ruta activa hacia un objetivo (investigacion / asalto / vuelta). */
  route: RouteLeg[] | null;
  legIndex: number;
  legTravelledM: number;
  /** Objetivo actual (ultima posicion conocida del jugador o checkpoint). */
  target: LngLat | null;
  /** Id del checkpoint que esta asaltando/bloqueando, si lo hay. */
  targetPropId: string | null;
  /** true cuando la UI tiene que calcularle una ruta OSRM. */
  routePending: boolean;
  /** Horas de juego que lleva bloqueando un checkpoint. */
  blockadeHours: number;
  /** Horas de juego esperando en el objetivo de investigacion. */
  waitHours: number;
}

export interface AlertEvent {
  /** Segundos totales de juego. */
  at: number;
  zoneId: string | null;
  level: number;
  reason: string;
}

export interface EnemyIntel {
  /** Ultima posicion conocida de cada escuadra del jugador, por id. */
  squads: Record<string, { pos: LngLat; seenAtGameSeconds: number; confidence: number }>;
}

export interface EnemyState {
  /** Nivel de alerta por zona (valor 0-5, float interno; nivel = suelo). */
  alertByZone: Record<string, number>;
  /** Unidades enemigas en el mapa. */
  units: EnemyUnit[];
  /** Lo que el enemigo cree saber de ti. */
  intel: EnemyIntel;
  /** Historial de cambios de alerta (para el panel). */
  log: AlertEvent[];
  /** Dificultad elegida en Configuracion. */
  difficulty: DifficultyId;
  /** true cuando ya se desplego la primera unidad militar. */
  militaryDeployed: boolean;
  /** Semilla aleatoria de la partida (reproducibilidad, Fase 12). */
  seed: number;
}

export const ALERT_LABELS = [
  'Calma',
  'Vigilancia',
  'Alerta policial',
  'Respuesta reforzada',
  'Intervención militar',
  'Operación total',
] as const;

/** Nivel de alerta (0-5) de una zona. */
export function alertLevel(state: GameState, zoneId: string): number {
  const v = state.enemy.alertByZone[zoneId] ?? 0;
  return Math.min(5, Math.max(0, Math.floor(v)));
}

/** Nivel de alerta global: el maximo de las zonas. */
export function globalAlertLevel(state: GameState): number {
  let max = 0;
  for (const zone of state.zones) max = Math.max(max, alertLevel(state, zone.id));
  return max;
}

export function alertLabel(level: number): string {
  return ALERT_LABELS[Math.min(5, Math.max(0, level))] ?? 'Calma';
}

/** Zona mas cercana a un punto. */
export function nearestZoneId(state: GameState, pos: LngLat): string {
  let best = state.zones[0].id;
  let bestD = Infinity;
  for (const zone of state.zones) {
    const d = haversineM(zone.pos, pos);
    if (d < bestD) {
      bestD = d;
      best = zone.id;
    }
  }
  return best;
}

/** Sube la alerta de una zona (y un 40 % a sus vecinas). Devuelve el
 *  nivel nuevo de la zona. */
export function raiseAlert(
  state: GameState,
  zoneId: string,
  amount: number,
  reason: string,
): number {
  const before = alertLevel(state, zoneId);
  const zone = state.zones.find((z) => z.id === zoneId);
  state.enemy.alertByZone[zoneId] = Math.min(
    5,
    (state.enemy.alertByZone[zoneId] ?? 0) + amount,
  );
  if (zone) {
    for (const nId of zone.neighbors) {
      state.enemy.alertByZone[nId] = Math.min(
        5,
        (state.enemy.alertByZone[nId] ?? 0) + amount * BALANCE.enemy.alertPropagation,
      );
    }
  }
  const after = alertLevel(state, zoneId);
  if (after !== before) {
    state.enemy.log.push({
      at: (state.clock.day - 1) * 86400 + state.clock.secondsOfDay,
      zoneId,
      level: after,
      reason,
    });
    state.events.push({
      kind: 'alert',
      text: `Alerta en ${zone?.name ?? zoneId}: nivel ${after} · ${alertLabel(after)} — ${reason}`,
    });
    // Al subir a nivel 3 o mas, entra el ejercito.
    if (after >= BALANCE.enemy.militaryUnlockLevel && !state.enemy.militaryDeployed) {
      deployMilitary(state, zoneId);
    }
  }
  return after;
}

/** Despliega una unidad militar desde la comisaria mas cercana a la zona. */
export function deployMilitary(state: GameState, zoneId: string): void {
  const zone = state.zones.find((z) => z.id === zoneId);
  if (!zone) return;
  const station = nearestStation(zone.pos);
  const unit: EnemyUnit = {
    id: `mil-${state.enemy.units.length + 1}`,
    kind: 'militar',
    name: `Unidad militar ${state.enemy.units.filter((u) => u.kind === 'militar').length + 1}`,
    size: BALANCE.enemy.militarySize,
    pos: [...station.pos] as LngLat,
    heading: 0,
    state: 'investiga',
    patrolPoints: [],
    patrolIndex: 0,
    patrolTravelledM: 0,
    route: null,
    legIndex: 0,
    legTravelledM: 0,
    target: [...zone.pos] as LngLat,
    targetPropId: null,
    routePending: true,
    blockadeHours: 0,
    waitHours: 0,
  };
  state.enemy.units.push(unit);
  state.enemy.militaryDeployed = true;
  state.events.push({
    kind: 'alert',
    text: `El ejército entra en ${zone.name}: una unidad militar se dirige a la zona.`,
  });
}

function nearestStation(pos: LngLat): { pos: LngLat } {
  let best: (typeof BALANCE.enemy.stations)[number] = BALANCE.enemy.stations[0];
  let bestD = Infinity;
  for (const st of BALANCE.enemy.stations) {
    const d = haversineM(st.pos as LngLat, pos);
    if (d < bestD) {
      bestD = d;
      best = st;
    }
  }
  return { pos: [...best.pos] as LngLat };
}

/** Crea las patrullas iniciales (3, una por ruta de balance). El numero
 *  se ajusta por dificultad (facil 0,7x, dificil 1,4x, redondeado). */
export function createEnemyState(difficulty: DifficultyId, seed: number): EnemyState {
  const factor = BALANCE.enemy.difficulty[difficulty].patrolFactor;
  const routes = [...BALANCE.enemy.patrolRoutes];
  // Dificil: una patrulla extra en Sabadell; facil: solo 2 patrullas.
  const count = Math.max(1, Math.round(routes.length * factor));
  const units: EnemyUnit[] = routes.slice(0, count).map((route, i) => ({
    id: `pat-${i + 1}`,
    kind: 'policia',
    name: route.name,
    size: BALANCE.enemy.reinforcementSize,
    pos: [...route.points[0]] as LngLat,
    heading: 0,
    state: 'patrulla',
    patrolPoints: route.points.map((p) => [...p] as LngLat),
    patrolIndex: 1,
    patrolTravelledM: 0,
    route: null,
    legIndex: 0,
    legTravelledM: 0,
    target: null,
    targetPropId: null,
    routePending: false,
    blockadeHours: 0,
    waitHours: 0,
  }));
  // Dificil pide 4 patrullas pero solo hay 3 rutas: la cuarta es un
  // refuerzo de la ruta de Sabadell, empezando en su segundo punto.
  if (count > routes.length) {
    const route = routes[0];
    units.push({
      id: `pat-${units.length + 1}`,
      kind: 'policia',
      name: `${route.name} (refuerzo)`,
      size: BALANCE.enemy.reinforcementSize,
      pos: [...route.points[1]] as LngLat,
      heading: 0,
      state: 'patrulla',
      patrolPoints: route.points.map((p) => [...p] as LngLat),
      patrolIndex: 2,
      patrolTravelledM: 0,
      route: null,
      legIndex: 0,
      legTravelledM: 0,
      target: null,
      targetPropId: null,
      routePending: false,
      blockadeHours: 0,
      waitHours: 0,
    });
  }
  return {
    alertByZone: Object.fromEntries(stateZonesIds().map((id) => [id, 0])),
    units,
    intel: { squads: {} },
    log: [],
    difficulty,
    militaryDeployed: false,
    seed,
  };
}

// Las zonas viven en balance; el estado inicial las copia. Se usa solo
// para inicializar la alerta a cero en todas.
function stateZonesIds(): string[] {
  return BALANCE.zones.map((z) => z.id);
}

/** Velocidad de reaccion de una unidad enemiga (km/h), por dificultad. */
export function enemySpeedKmh(state: GameState, kind: 'patrulla' | 'reaccion'): number {
  const factor = BALANCE.enemy.difficulty[state.enemy.difficulty].speedFactor;
  return kind === 'patrulla'
    ? BALANCE.enemy.patrolSpeedKmh
    : BALANCE.enemy.reactionSpeedKmh * factor;
}

/** ¿Una patrulla enemiga esta cerca de este punto? (para el riesgo de
 *  descubrimiento de los observadores). */
export function enemyNear(state: GameState, pos: LngLat, radiusM: number): boolean {
  return state.enemy.units.some((u) => haversineM(u.pos, pos) <= radiusM);
}

/** La unidad enemiga ve a una escuadra del jugador si esta dentro de su
 *  radio de vision (menor de noche). La niebla afecta tambien al enemigo:
 *  solo sabe lo que sus unidades ven. */
export function enemySeesSquad(state: GameState, unit: EnemyUnit, squadPos: LngLat): boolean {
  const radius = isNight(state) ? BALANCE.enemy.patrolVisionNightM : BALANCE.enemy.patrolVisionM;
  return haversineM(unit.pos, squadPos) <= radius;
}

/** Ordena a una unidad enemiga ir a un punto: marca routePending para
 *  que la UI le calcule la ruta por carretera (OSRM); el plan B local
 *  se usa en los tests y si OSRM falla. */
export function dispatchEnemy(unit: EnemyUnit, target: LngLat, next: EnemyStateName, propId: string | null = null): void {
  unit.target = [...target] as LngLat;
  unit.targetPropId = propId;
  unit.state = next;
  unit.route = null;
  unit.legIndex = 0;
  unit.legTravelledM = 0;
  unit.routePending = true;
  unit.waitHours = 0;
}

/** Asigna la ruta (ya calculada) a una unidad enemiga. */
export function setEnemyRoute(unit: EnemyUnit, legs: RouteLeg[]): void {
  unit.route = legs;
  unit.legIndex = 0;
  unit.legTravelledM = 0;
  unit.routePending = false;
}

/** Resuelve todas las rutas pendientes con el plan B local (linea
 *  recta). Lo usan los tests y la UI cuando OSRM no responde. */
export function resolveAllPendingRoutes(state: GameState): void {
  for (const unit of state.enemy.units) {
    if (unit.routePending && unit.target) fallbackEnemyRoute(unit);
  }
}

/** Ruta local de emergencia (plan B) para una unidad enemiga. */
export function fallbackEnemyRoute(unit: EnemyUnit): void {
  if (!unit.target) return;
  const speeds = { roadKmh: BALANCE.enemy.reactionSpeedKmh, offRoadKmh: BALANCE.enemy.reactionSpeedKmh };
  setEnemyRoute(unit, [fallbackLeg(unit.pos, unit.target, speeds)]);
}

/** Mueve una unidad enemiga `stepSeconds` segundos de juego. */
function moveEnemyUnit(state: GameState, unit: EnemyUnit, stepSeconds: number): void {
  if (unit.state === 'patrulla') {
    moveAlongPatrol(state, unit, stepSeconds);
    return;
  }
  if (!unit.route) return;
  let stepLeft = stepSeconds;
  const speedMs = (enemySpeedKmh(state, 'reaccion') * 1000) / 3600;
  while (stepLeft > 0 && unit.route) {
    const leg = unit.route[unit.legIndex];
    const remainingInLegM = leg.distanceM - unit.legTravelledM;
    const canWalkM = speedMs * stepLeft;
    if (canWalkM >= remainingInLegM - 1e-9) {
      stepLeft = Math.max(0, stepLeft - remainingInLegM / speedMs);
      unit.pos = leg.points[leg.points.length - 1];
      unit.legIndex += 1;
      unit.legTravelledM = 0;
      if (unit.legIndex >= unit.route.length) {
        unit.route = null;
        unit.legIndex = 0;
        onEnemyArrived(state, unit);
        break;
      }
    } else {
      unit.legTravelledM += canWalkM;
      const p = pointAtDistance(leg.points, unit.legTravelledM);
      unit.pos = p.point;
      unit.heading = p.bearing;
      stepLeft = 0;
    }
  }
}

/** Recorrido de patrulla en bucle por su polilinea de puntos. */
function moveAlongPatrol(state: GameState, unit: EnemyUnit, stepSeconds: number): void {
  const pts = unit.patrolPoints;
  if (pts.length < 2) return;
  const speedMs = (enemySpeedKmh(state, 'patrulla') * 1000) / 3600;
  let stepLeft = stepSeconds;
  while (stepLeft > 0) {
    const from = pts[(unit.patrolIndex - 1 + pts.length) % pts.length];
    const to = pts[unit.patrolIndex % pts.length];
    const segLen = haversineM(from, to);
    const remainingInSegM = segLen - unit.patrolTravelledM;
    const canWalkM = speedMs * stepLeft;
    if (canWalkM >= remainingInSegM - 1e-9) {
      stepLeft = Math.max(0, stepLeft - remainingInSegM / speedMs);
      unit.pos = to;
      unit.patrolIndex = (unit.patrolIndex + 1) % pts.length;
      unit.patrolTravelledM = 0;
      unit.heading = 0;
    } else {
      unit.patrolTravelledM += canWalkM;
      const p = pointAtDistance([from, to], unit.patrolTravelledM);
      unit.pos = p.point;
      unit.heading = p.bearing;
      stepLeft = 0;
    }
  }
}

/** Que hace una unidad enemiga al llegar a su objetivo. */
function onEnemyArrived(state: GameState, unit: EnemyUnit): void {
  if (unit.state === 'investiga') {
    // Llega a la ultima posicion conocida: mira alrededor un rato; si
    // no hay nadie, vuelve a patrullar.
    unit.waitHours = 0;
    unit.state = 'vuelve';
    unit.routePending = true;
    unit.target = null;
    return;
  }
  if (unit.state === 'asalta' && unit.targetPropId) {
    const prop = state.props.find((p) => p.id === unit.targetPropId);
    if (!prop || prop.state === 'destruido') {
      unit.state = 'vuelve';
      unit.routePending = true;
      unit.target = null;
      unit.targetPropId = null;
      return;
    }
    if (!prop.garrisonSquadId) {
      // Sin dotacion, el enemigo retira el checkpoint tras 1 h.
      unit.state = 'bloquea';
      unit.blockadeHours = 0;
      return;
    }
    // Con dotacion, lo rodea y lo bloquea: sin combate todavia (Fase 8).
    unit.state = 'bloquea';
    unit.blockadeHours = 0;
    state.events.push({
      kind: 'enemy',
      text: `La policía rodea tu checkpoint en ${propLabel(prop.type)}: está bloqueado.`,
    });
    return;
  }
  if (unit.state === 'vuelve') {
    unit.state = 'patrulla';
    unit.patrolTravelledM = 0;
    return;
  }
}

function propLabel(type: string): string {
  return BALANCE.props[type as keyof typeof BALANCE.props]?.label ?? type;
}

/** Avance enemigo por tick: patrullas, deteccion, reaccion a alertas y
 *  a checkpoints, bloqueo y retirada, y bajada lenta de la alerta.
 *  Devuelve true si algo cambio que la UI deba refrescar. */
export function enemyStep(state: GameState, stepHours: number): void {
  const stepSeconds = stepHours * 3600;
  // 1) Deteccion: cada patrulla que ve a una escuadra registra su
  //    posicion en la inteligencia enemiga y sube un poco la alerta.
  for (const unit of state.enemy.units) {
    if (unit.state !== 'patrulla') continue;
    for (const squad of state.squads) {
      if (enemySeesSquad(state, unit, squad.pos)) {
        const prev = state.enemy.intel.squads[squad.id];
        const now = (state.clock.day - 1) * 86400 + state.clock.secondsOfDay;
        state.enemy.intel.squads[squad.id] = {
          pos: [...squad.pos] as LngLat,
          seenAtGameSeconds: now,
          confidence: 0.9,
        };
        if (!prev) {
          state.events.push({
            kind: 'enemy',
            text: `¡${unit.name} ha visto a ${squad.name}! La policía sabe dónde estás.`,
          });
          raiseAlert(state, nearestZoneId(state, squad.pos), BALANCE.enemy.alertOn.contact, `contacto con ${squad.name}`);
          // La patrulla que te ve deja de patrullar e investiga tu posicion.
          dispatchEnemy(unit, squad.pos, 'investiga');
        }
      }
    }
  }
  // 2) Reaccion a checkpoints con dotacion cuando la alerta es >= 2:
  //    la patrulla mas cercana va a asaltarlo/bloquearlo.
  for (const prop of state.props) {
    if (prop.type !== 'checkpoint' || prop.state !== 'operativo' || !prop.garrisonSquadId) continue;
    const zoneId = nearestZoneId(state, prop.pos);
    if (alertLevel(state, zoneId) < 2) continue;
    const already = state.enemy.units.some(
      (u) => u.targetPropId === prop.id && (u.state === 'asalta' || u.state === 'bloquea'),
    );
    if (already) continue;
    const free = state.enemy.units
      .filter((u) => u.state === 'patrulla')
      .sort((a, b) => haversineM(a.pos, prop.pos) - haversineM(b.pos, prop.pos))[0];
    if (free) {
      dispatchEnemy(free, prop.pos, 'asalta', prop.id);
      state.events.push({
        kind: 'enemy',
        text: `${free.name} se dirige a tu checkpoint: intentan forzarlo.`,
      });
    }
  }
  // 3) Movimiento y llegadas. Si una unidad tiene la ruta pendiente,
  //    espera quieta: la UI le calcula la ruta por carretera (OSRM) y,
  //    si OSRM falla, el plan B local. En los tests (sin UI) se usa
  //    `resolveAllPendingRoutes` antes de avanzar.
  for (const unit of state.enemy.units) {
    if (unit.routePending) continue;
    moveEnemyUnit(state, unit, stepSeconds);
    if (unit.state === 'bloquea' && unit.targetPropId) {
      unit.blockadeHours += stepHours;
      const prop = state.props.find((p) => p.id === unit.targetPropId);
      if (!prop || prop.state === 'destruido') {
        unit.state = 'vuelve';
        unit.routePending = true;
        unit.target = null;
        unit.targetPropId = null;
        continue;
      }
      if (!prop.garrisonSquadId && unit.blockadeHours >= 1) {
        // Retiran el checkpoint sin dotacion.
        prop.state = 'destruido';
        prop.hp = 0;
        state.events.push({
          kind: 'enemy',
          text: `La policía ha retirado tu checkpoint sin dotación.`,
        });
        raiseAlert(state, nearestZoneId(state, prop.pos), BALANCE.enemy.alertOn.propDestroyedByEnemy, 'checkpoint retirado');
        unit.state = 'vuelve';
        unit.routePending = true;
        unit.target = null;
        unit.targetPropId = null;
      }
    }
    if (unit.state === 'vuelve' && !unit.route) {
      // Vuelve a su base: la comisaria mas cercana.
      const station = nearestStation(unit.pos);
      unit.target = station.pos;
      unit.routePending = true;
    }
  }
  // 4) La alerta baja despacio si no hay ruido: 0,05 por hora de juego.
  for (const zone of state.zones) {
    const v = state.enemy.alertByZone[zone.id] ?? 0;
    if (v > 0) {
      state.enemy.alertByZone[zone.id] = Math.max(0, v - BALANCE.enemy.alertDecayPerHour * stepHours);
    }
  }
}
