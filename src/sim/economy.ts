// ---------------------------------------------------------------------------
// Economia, construccion y reclutamiento (Fases 4 y 5).
//
// Un solo recurso: Suministros. Estan fisicamente en los almacenes: el
// total de suministros es la suma de lo guardado en cada almacen. Gastar
// quita del primer almacen con existencias; las donaciones entran en el
// primer almacen con hueco. Si un almacen se destruye, se pierde lo que
// guardaba. Las escuadras llevan encima hasta squadCarryMax suministros
// y se reabastecen cerca de un almacen.
//
// Todo es logica pura y sincrona sobre GameState, sin DOM: la UI solo
// llama a estas funciones y vuelve a pintar. Cada funcion devuelve un
// resultado { ok, error? } para explicar por que no se ha podido hacer.
// ---------------------------------------------------------------------------

import { BALANCE, type VehicleType } from '../data/balance';
import type { GameState, Vehicle } from './engine';
import { haversineM, polylineLengthM, type LngLat } from './geo';
import type { SoldierRole } from './engine';
import { nearestZoneId, raiseAlert } from './enemy';

export type EconomyResult = { ok: true; info?: string } | { ok: false; error: string };

function ok(info?: string): EconomyResult {
  return { ok: true, info };
}
function fail(error: string): EconomyResult {
  return { ok: false, error };
}

let uidCounter = 1000;
function uid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}-${uidCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

export type PropType = keyof typeof BALANCE.props;
export type PropState = 'construyendo' | 'operativo' | 'dañado' | 'destruido';

export interface Prop {
  id: string;
  type: PropType;
  pos: LngLat;
  /** Giro en radianes (0 = norte). */
  rotation: number;
  /** Escala 0.5 - 2. */
  scale: number;
  state: PropState;
  /** 0-1 mientras se construye o se repara. */
  progress: number;
  hp: number;
  maxHp: number;
  /** Escuadra asignada como dotacion (solo importa en checkpoints). */
  garrisonSquadId: string | null;
}

export interface PlayerRoad {
  id: string;
  points: LngLat[];
  state: 'construyendo' | 'operativo' | 'destruido';
  progress: number;
  cost: number;
}

export interface Warehouse {
  id: string;
  name: string;
  pos: LngLat;
  capacity: number;
  stored: number;
}

export interface Zone {
  id: string;
  name: string;
  pos: LngLat;
  /** Apoyo popular 0-100 (0 hostil, 50 neutral, 100 favorable). */
  support: number;
  /** Zonas vecinas (para propagar la alerta). */
  neighbors: string[];
}

export interface RecruitJob {
  id: string;
  role: SoldierRole;
  squadId: string;
  /** Horas de juego que faltan. */
  hoursLeft: number;
  totalHours: number;
}

// --- Suministros ------------------------------------------------------------

/** Total de suministros: lo guardado en todos los almacenes. */
export function totalSupplies(state: GameState): number {
  return state.warehouses.reduce((sum, w) => sum + w.stored, 0);
}

/** Quita `amount` suministros del primer almacen con existencias. */
export function spendSupplies(state: GameState, amount: number): boolean {
  if (totalSupplies(state) < amount) return false;
  let left = amount;
  for (const w of state.warehouses) {
    if (left <= 0) break;
    const take = Math.min(w.stored, left);
    w.stored -= take;
    left -= take;
  }
  return true;
}

/** Anade suministros al primer almacen con hueco (el resto se pierde
 *  si no cabe: en esta fase no hay almacen infinito). */
export function addSupplies(state: GameState, amount: number): number {
  let left = amount;
  for (const w of state.warehouses) {
    if (left <= 0) break;
    const room = w.capacity - w.stored;
    const put = Math.min(room, left);
    w.stored += put;
    left -= put;
  }
  return amount - left;
}

// --- Construccion de props --------------------------------------------------

export function startProp(
  state: GameState,
  type: PropType,
  pos: LngLat,
  rotation: number,
  scale: number,
): EconomyResult {
  const spec = BALANCE.props[type];
  if (!spec) return fail('Prop desconocido.');
  if (totalSupplies(state) < spec.cost) {
    return fail(`Faltan suministros: ${spec.label} cuesta ${spec.cost}.`);
  }
  spendSupplies(state, spec.cost);
  const prop: Prop = {
    id: uid('prop'),
    type,
    pos,
    rotation,
    scale: Math.min(2, Math.max(0.5, scale)),
    state: 'construyendo',
    progress: 0,
    hp: spec.hp,
    maxHp: spec.hp,
    garrisonSquadId: null,
  };
  state.props.push(prop);
  return ok(`${spec.label} en construcción (${spec.buildHours} h de juego).`);
}

/** Asigna una escuadra como dotacion de un prop (checkpoint efectivo). */
export function assignGarrison(
  state: GameState,
  propId: string,
  squadId: string | null,
): EconomyResult {
  const prop = state.props.find((p) => p.id === propId);
  if (!prop) return fail('Prop no encontrado.');
  if (squadId && !state.squads.some((s) => s.id === squadId)) {
    return fail('Escuadra no encontrada.');
  }
  prop.garrisonSquadId = squadId;
  return ok(squadId ? 'Dotación asignada.' : 'Dotación retirada.');
}

export function repairProp(state: GameState, propId: string): EconomyResult {
  const prop = state.props.find((p) => p.id === propId);
  if (!prop) return fail('Prop no encontrado.');
  if (prop.state === 'destruido') return fail('Un prop destruido no se repara: hay que construir otro.');
  if (prop.state === 'operativo' && prop.hp >= prop.maxHp) return fail('Ya está en perfecto estado.');
  const cost = Math.ceil(BALANCE.props[prop.type].cost / 2);
  if (totalSupplies(state) < cost) return fail(`Reparar cuesta ${cost} suministros.`);
  spendSupplies(state, cost);
  prop.hp = prop.maxHp;
  prop.state = 'operativo';
  prop.progress = 1;
  return ok(`${BALANCE.props[prop.type].label} reparado.`);
}

export function damageProp(state: GameState, propId: string, damage: number): EconomyResult {
  const prop = state.props.find((p) => p.id === propId);
  if (!prop) return fail('Prop no encontrado.');
  prop.hp = Math.max(0, prop.hp - damage);
  if (prop.hp === 0) {
    prop.state = 'destruido';
    if (prop.type === 'almacen') {
      // El almacen destruido pierde lo guardado: es un almacen mas
      // dentro de GameState y se vacia al destruirse.
      const warehouse = state.warehouses.find((w) => w.id === `wh-${prop.id}`);
      if (warehouse) warehouse.stored = 0;
    }
    return ok(`${BALANCE.props[prop.type].label} destruido.`);
  }
  prop.state = 'dañado';
  return ok(`${BALANCE.props[prop.type].label} dañado (${prop.hp}/${prop.maxHp}).`);
}

/** Destruye un prop (y vacia su almacen si lo era). Para pruebas y,
 *  en fases posteriores, para el enemigo. */
export function destroyProp(state: GameState, propId: string): EconomyResult {
  const prop = state.props.find((p) => p.id === propId);
  if (!prop) return fail('Prop no encontrado.');
  return damageProp(state, propId, prop.hp);
}

// --- Caminos nuevos del jugador ---------------------------------------------
// Version simple: el jugador traza una polilinea entre puntos. El coste
// y el tiempo dependen de su longitud. OSRM no conoce estos caminos: son
// rutas locales del juego (ver routeViaPlayerRoad).

export function startRoad(state: GameState, points: LngLat[]): EconomyResult {
  if (points.length < 2) return fail('Un camino necesita al menos dos puntos.');
  const lengthM = polylineLengthM(points);
  if (lengthM < 10) return fail('El camino es demasiado corto.');
  const cost = Math.ceil((lengthM / 100) * BALANCE.roads.costPer100m);
  if (totalSupplies(state) < cost) {
    return fail(`Faltan suministros: este camino cuesta ${cost} (${Math.round(lengthM)} m).`);
  }
  spendSupplies(state, cost);
  state.roads.push({
    id: uid('road'),
    points: [...points],
    state: 'construyendo',
    progress: 0,
    cost,
  });
  const hours = (lengthM / 100) * BALANCE.roads.buildHoursPer100m;
  return ok(`Camino en construcción (${Math.round(lengthM)} m, ${hours.toFixed(1)} h de juego).`);
}

/** Distancia de un punto a una polilinea, en metros. */
export function distanceToPolyline(point: LngLat, points: LngLat[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    best = Math.min(best, distanceToSegment(point, points[i - 1], points[i]));
  }
  return best;
}

function distanceToSegment(p: LngLat, a: LngLat, b: LngLat): number {
  // Aproximacion plana en metros alrededor del punto medio.
  const midLat = (a[1] + b[1]) / 2;
  const kx = 111320 * Math.cos((midLat * Math.PI) / 180);
  const ky = 110540;
  const px = (p[0] - a[0]) * kx;
  const py = (p[1] - a[1]) * ky;
  const bx = (b[0] - a[0]) * kx;
  const by = (b[1] - a[1]) * ky;
  const len2 = bx * bx + by * by;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (px * bx + py * by) / len2));
  const dx = px - bx * t;
  const dy = py - by * t;
  return Math.hypot(dx, dy);
}

/** Si origen y destino estan los dos "sobre" el mismo camino propio
 *  operativo, devuelve el tramo de camino entre ellos: la escuadra lo
 *  usa como ruta local (sin OSRM). Si no, null. */
export function routeViaPlayerRoad(
  state: GameState,
  from: LngLat,
  to: LngLat,
): { points: LngLat[]; distanceM: number } | null {
  for (const road of state.roads) {
    if (road.state !== 'operativo') continue;
    if (
      distanceToPolyline(from, road.points) <= BALANCE.roads.snapDistanceM &&
      distanceToPolyline(to, road.points) <= BALANCE.roads.snapDistanceM
    ) {
      // Tramo del camino entre los puntos mas cercanos a origen y destino.
      const iFrom = nearestVertexIndex(from, road.points);
      const iTo = nearestVertexIndex(to, road.points);
      const [start, end] = iFrom <= iTo ? [iFrom, iTo] : [iTo, iFrom];
      const points: LngLat[] = [from, ...road.points.slice(start, end + 1), to];
      return { points, distanceM: polylineLengthM(points) };
    }
  }
  return null;
}

function nearestVertexIndex(point: LngLat, points: LngLat[]): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = haversineM(point, points[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// --- Vehiculos: compra con suministros --------------------------------------
// Comprar un vehiculo lo anade aparcado en Sentmenat. El blindado ligero
// esta bloqueado en la tienda hasta poder pagarlo: comprarlo lo
// desbloquea (el vehiculo comprado lleva `unlocked: true` y se puede
// asignar aunque su tipo siga bloqueado en general).

export function buyVehicle(state: GameState, type: VehicleType): EconomyResult {
  const price = BALANCE.economy.vehiclePrices[type];
  if (price === undefined) return fail('Vehículo desconocido.');
  if (totalSupplies(state) < price) {
    return fail(`Faltan suministros: ${BALANCE.vehicles[type].label} cuesta ${price}.`);
  }
  spendSupplies(state, price);
  const base = state.squads[0]?.pos ?? [2.137, 41.61];
  const offset = 0.001 * (state.vehicles.length + 1);
  const vehicle: Vehicle = {
    id: uid('veh'),
    type,
    name: `${BALANCE.vehicles[type].label} ${state.vehicles.length + 1}`,
    squadId: null,
    seats: [],
    depot: [base[0] + offset, base[1] - offset * 0.5],
    unlocked: true,
  };
  state.vehicles.push(vehicle);
  return ok(`${vehicle.name} comprado por ${price} suministros. Está aparcado en Sentmenat.`);
}

// --- Reclutamiento ----------------------------------------------------------
// Reclutar exige una tienda/oficina de reclutamiento operativa: sin ella
// no hay de donde salgan los reclutas. El recluta tarda unas horas de
// juego y se incorpora a la escuadra elegida (si cabe).

export function recruitSoldier(
  state: GameState,
  role: SoldierRole,
  squadId: string,
): EconomyResult {
  const squad = state.squads.find((s) => s.id === squadId);
  if (!squad) return fail('Escuadra no encontrada.');
  if (!state.props.some((p) => p.type === 'tienda' && p.state === 'operativo')) {
    return fail('Necesitas una tienda/oficina de reclutamiento operativa para reclutar.');
  }
  if (squad.soldiers.length >= BALANCE.squads.maxSize) {
    return fail(`${squad.name} ya tiene ${BALANCE.squads.maxSize} soldados (máximo).`);
  }
  if (totalSupplies(state) < BALANCE.economy.recruitCost) {
    return fail(`Reclutar cuesta ${BALANCE.economy.recruitCost} suministros.`);
  }
  spendSupplies(state, BALANCE.economy.recruitCost);
  state.recruitQueue.push({
    id: uid('rec'),
    role,
    squadId,
    hoursLeft: BALANCE.economy.recruitHours,
    totalHours: BALANCE.economy.recruitHours,
  });
  return ok(`Recluta (${role}) en camino: estará listo en ${BALANCE.economy.recruitHours} h de juego.`);
}

/** Completa un recluta: lo incorpora a su escuadra si cabe. */
export function finishRecruit(state: GameState, jobId: string): EconomyResult {
  const job = state.recruitQueue.find((j) => j.id === jobId);
  if (!job) return fail('Recluta no encontrado.');
  const squad = state.squads.find((s) => s.id === job.squadId);
  if (!squad) {
    state.recruitQueue = state.recruitQueue.filter((j) => j.id !== jobId);
    return fail('La escuadra destino ya no existe.');
  }
  if (squad.soldiers.length >= BALANCE.squads.maxSize) {
    return fail(`${squad.name} está llena: el recluta espera.`);
  }
  const n = squad.soldiers.length + 1;
  squad.soldiers.push({
    id: `${squad.id}-s${n}-${Math.random().toString(36).slice(2, 5)}`,
    name: `${squad.name} ${n}`,
    role: job.role,
    rank: 'soldado',
  });
  state.recruitQueue = state.recruitQueue.filter((j) => j.id !== jobId);
  return ok(`Nuevo recluta (${job.role}) en ${squad.name}.`);
}

// --- Transporte y reabastecimiento ------------------------------------------

export function transferSupplies(
  state: GameState,
  fromWarehouseId: string,
  toWarehouseId: string,
  amount: number,
): EconomyResult {
  const from = state.warehouses.find((w) => w.id === fromWarehouseId);
  const to = state.warehouses.find((w) => w.id === toWarehouseId);
  if (!from || !to) return fail('Almacén no encontrado.');
  if (from.id === to.id) return fail('El origen y el destino son el mismo almacén.');
  if (amount <= 0) return fail('La cantidad tiene que ser mayor que cero.');
  if (from.stored < amount) return fail(`${from.name} solo guarda ${from.stored} suministros.`);
  if (to.stored + amount > to.capacity) {
    return fail(`${to.name} no tiene hueco para ${amount} (capacidad ${to.capacity}).`);
  }
  from.stored -= amount;
  to.stored += amount;
  return ok(`${amount} suministros de ${from.name} a ${to.name}.`);
}

/** Una escuadra se reabastece si hay un almacen a menos de 500 m. */
export function resupplySquad(state: GameState, squadId: string): EconomyResult {
  const squad = state.squads.find((s) => s.id === squadId);
  if (!squad) return fail('Escuadra no encontrada.');
  const warehouse = state.warehouses.find(
    (w) => haversineM(squad.pos, w.pos) <= 500,
  );
  if (!warehouse) return fail('No hay ningún almacén a menos de 500 m de la escuadra.');
  const need = BALANCE.economy.squadCarryMax - squad.supplies;
  if (need <= 0) return fail('La escuadra ya va cargada al máximo.');
  const take = Math.min(need, warehouse.stored);
  if (take <= 0) return fail('El almacén está vacío.');
  warehouse.stored -= take;
  squad.supplies += take;
  return ok(`${squad.name} reabastecida con ${take} suministros.`);
}

// --- Avance economico por tick ----------------------------------------------
// Se llama desde el motor en cada paso fijo, con el tiempo de juego del
// paso en horas. Construye props y caminos, completa reclutas, cobra
// donaciones segun el apoyo y sube el apoyo por la propaganda.

export function economyStep(state: GameState, stepHours: number): void {
  // Construccion de props: mas rapida si hay ingenieros en la guerrilla.
  const engineers = state.squads.reduce(
    (n, s) => n + s.soldiers.filter((soldier) => soldier.role === 'ingeniero').length,
    0,
  );
  const buildRate = 1 + 0.25 * Math.min(engineers, 4);
  for (const prop of state.props) {
    if (prop.state !== 'construyendo') continue;
    prop.progress += (stepHours / BALANCE.props[prop.type].buildHours) * buildRate;
    if (prop.progress >= 1) {
      prop.progress = 1;
      prop.state = 'operativo';
      state.events.push({
        kind: 'build',
        text: `${BALANCE.props[prop.type].label} terminado y operativo.`,
      });
      // La propaganda visible y los checkpoints suben la alerta: el
      // enemigo se fija en lo que construyes (Fase 7).
      const alertGain = BALANCE.enemy.alertOn[prop.type as keyof typeof BALANCE.enemy.alertOn];
      if (alertGain) {
        raiseAlert(
          state,
          nearestZoneId(state, prop.pos),
          alertGain,
          `${BALANCE.props[prop.type].label} construido`,
        );
      }
      // Un almacen nuevo es un almacen fisico mas, con su capacidad.
      if (prop.type === 'almacen') {
        state.warehouses.push({
          id: `wh-${prop.id}`,
          name: `Almacén ${state.warehouses.length + 1}`,
          pos: prop.pos,
          capacity: BALANCE.economy.warehouseCapacity,
          stored: 0,
        });
      }
    }
  }
  // Construccion de caminos.
  for (const road of state.roads) {
    if (road.state !== 'construyendo') continue;
    const lengthM = polylineLengthM(road.points);
    const hours = (lengthM / 100) * BALANCE.roads.buildHoursPer100m;
    road.progress += stepHours / hours;
    if (road.progress >= 1) {
      road.progress = 1;
      road.state = 'operativo';
      state.events.push({ kind: 'build', text: 'Camino propio terminado y operativo.' });
      raiseAlert(
        state,
        nearestZoneId(state, road.points[0]),
        BALANCE.enemy.alertOn.road,
        'camino nuevo construido',
      );
    }
  }
  // Reclutas.
  for (const job of [...state.recruitQueue]) {
    job.hoursLeft -= stepHours;
    // Tolerancia de 1e-9 h: sin ella, el residuo de coma flotante al
    // restar miles de pasos de 0,5 s dejaria al recluta "casi listo"
    // para siempre (mismo problema que el movimiento en engine.ts).
    if (job.hoursLeft <= 1e-9) {
      const res = finishRecruit(state, job.id);
      if (res.ok) state.events.push({ kind: 'recruit', text: res.info ?? 'Recluta listo.' });
    }
  }
  // Donaciones: apoyo de Sentmenat (zona inicial) por hora de juego.
  const home = state.zones.find((z) => z.id === 'sentmenat');
  if (home) {
    const perHour =
      BALANCE.economy.donationPerHourAt100Support * (home.support / 100);
    addSupplies(state, perHour * stepHours);
  }
  // Apoyo popular: carteles, tiendas y estandartes operativos suben el
  // apoyo de la zona mas cercana (Sentmenat en esta fase).
  for (const prop of state.props) {
    if (prop.state !== 'operativo') continue;
    const perDay = BALANCE.supportPerDay[prop.type as keyof typeof BALANCE.supportPerDay];
    if (perDay === undefined || !home) continue;
    home.support = Math.min(100, home.support + (perDay / 24) * stepHours);
  }
}

/** Mantenimiento diario: se cobra al cambiar de dia de juego. Si no hay
 *  suministros para pagarlo, la moral/eficacia cae (marca visible). */
export function chargeUpkeep(state: GameState): { paid: number; shortfall: boolean } {
  const soldiers = state.squads.reduce((n, s) => n + s.soldiers.length, 0);
  const cost =
    soldiers * BALANCE.economy.upkeepPerSoldierPerDay +
    state.vehicles.length * BALANCE.economy.upkeepPerVehiclePerDay +
    state.props.filter((p) => p.state === 'operativo').length *
      BALANCE.economy.upkeepPerPropPerDay;
  const paid = Math.min(cost, totalSupplies(state));
  if (paid > 0) spendSupplies(state, paid);
  const shortfall = paid < cost;
  state.moraleLow = totalSupplies(state) <= 0 || shortfall;
  return { paid, shortfall };
}
