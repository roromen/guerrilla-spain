// ---------------------------------------------------------------------------
// Organizacion (Fase 3): operaciones sobre la jerarquia.
//
// Toda la logica es pura y sincrona sobre GameState, sin DOM: crear,
// renombrar, dividir, fusionar, mover soldados, poner lideres, copiar
// plantillas, asignar vehiculos y simular bajas. La UI (main.ts) solo
// llama a estas funciones y vuelve a pintar. Cada funcion devuelve un
// resultado { ok, error? } para que la UI pueda explicar por que una
// accion no se ha podido hacer (por ejemplo, fusionar dos escuadras de
// 5 superaria el maximo de 8 soldados).
// ---------------------------------------------------------------------------

import { BALANCE, type SquadTemplateId, type VehicleType } from '../data/balance';
import {
  commandBonus,
  type GameState,
  type OrgKind,
  type Seat,
  type Soldier,
  type SoldierRole,
  type Squad,
  type Vehicle,
} from './engine';

export type OrgResult = { ok: true; info?: string } | { ok: false; error: string };

function ok(info?: string): OrgResult {
  return { ok: true, info };
}
function fail(error: string): OrgResult {
  return { ok: false, error };
}

let uidCounter = 0;
function uid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}-${uidCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

export function findSquad(state: GameState, squadId: string): Squad | undefined {
  return state.squads.find((s) => s.id === squadId);
}

export function findVehicle(state: GameState, vehicleId: string): Vehicle | undefined {
  return state.vehicles.find((v) => v.id === vehicleId);
}

/** Localiza un soldado y su escuadra. */
export function findSoldier(
  state: GameState,
  soldierId: string,
): { squad: Squad; soldier: Soldier } | undefined {
  for (const squad of state.squads) {
    const soldier = squad.soldiers.find((s) => s.id === soldierId);
    if (soldier) return { squad, soldier };
  }
  return undefined;
}

/** Nivel de la jerarquia: mando 0, brigada 1, peloton 2, escuadra 3. */
const KIND_LEVEL: Record<OrgKind, number> = {
  mando: 0,
  brigada: 1,
  peloton: 2,
  escuadra: 3,
};

/** Renombra una escuadra (sincroniza escuadra y nodo del arbol). */
export function renameSquad(state: GameState, squadId: string, newName: string): OrgResult {
  const name = newName.trim();
  if (!name) return fail('El nombre no puede estar vacío.');
  const squad = findSquad(state, squadId);
  if (!squad) return fail('Escuadra no encontrada.');
  squad.name = name;
  const node = state.org.find((n) => n.id === squadId);
  if (node) node.name = name;
  return ok();
}

/** Renombra un nodo de la jerarquia (mando, brigada o peloton). */
export function renameNode(state: GameState, nodeId: string, newName: string): OrgResult {
  const name = newName.trim();
  if (!name) return fail('El nombre no puede estar vacío.');
  const node = state.org.find((n) => n.id === nodeId);
  if (!node) return fail('Unidad no encontrada.');
  if (node.kind === 'escuadra') return renameSquad(state, nodeId, name);
  node.name = name;
  return ok();
}

/** Crea una escuadra nueva desde una plantilla, en un peloton. */
export function createSquadFromTemplate(
  state: GameState,
  templateId: SquadTemplateId,
  pelotonId: string,
  name: string,
): OrgResult {
  const template = BALANCE.squadTemplates[templateId];
  if (!template) return fail('Plantilla desconocida.');
  const peloton = state.org.find((n) => n.id === pelotonId && n.kind === 'peloton');
  if (!peloton) return fail('Hay que elegir un pelotón para la escuadra nueva.');
  const cleanName = name.trim();
  if (!cleanName) return fail('La escuadra necesita un nombre.');
  const id = uid('sq');
  const color =
    ['#f59e0b', '#2dd4bf', '#a78bfa', '#f472b6', '#84cc16', '#38bdf8'][
      state.squads.length % 6
    ];
  // Aparece junto a Sentmenat, un poco desplazada de las demas.
  const base = state.squads[0]?.pos ?? [2.137, 41.61];
  const offset = 0.001 * (state.squads.length + 1);
  const soldiers: Soldier[] = template.roles.map((role, i) => ({
    id: `${id}-s${i + 1}`,
    name: `${cleanName} ${i + 1}`,
    role: role as SoldierRole,
    rank: i === 0 ? 'cabo' : 'soldado',
  }));
  const squad: Squad = {
    id,
    name: cleanName,
    color,
    soldiers,
    leaderId: soldiers[0]?.id ?? null,
    vehicleId: null,
    supplies: BALANCE.economy.squadCarryMax,
    parentId: pelotonId,
    pos: [base[0] + offset, base[1] + offset * 0.5],
    heading: 0,
    state: 'idle',
    route: null,
    legIndex: 0,
    legTravelledM: 0,
  };
  state.squads.push(squad);
  state.org.push({ id, kind: 'escuadra', name: cleanName, parentId: pelotonId });
  return ok(`Escuadra ${cleanName} creada con la plantilla ${template.name}.`);
}

/** Divide una escuadra: los soldados elegidos forman una escuadra nueva.
 *  Las dos partes deben quedar entre minSize y maxSize soldados. */
export function splitSquad(
  state: GameState,
  squadId: string,
  soldierIds: string[],
  newName: string,
): OrgResult {
  const squad = findSquad(state, squadId);
  if (!squad) return fail('Escuadra no encontrada.');
  const cleanName = newName.trim();
  if (!cleanName) return fail('La escuadra nueva necesita un nombre.');
  const moving = squad.soldiers.filter((s) => soldierIds.includes(s.id));
  if (moving.length === 0) return fail('Elige al menos un soldado para la escuadra nueva.');
  const staying = squad.soldiers.filter((s) => !soldierIds.includes(s.id));
  if (staying.length < BALANCE.squads.minSize) {
    return fail(`En la escuadra original deben quedar al menos ${BALANCE.squads.minSize} soldados.`);
  }
  if (moving.length < BALANCE.squads.minSize) {
    return fail(`La escuadra nueva necesita al menos ${BALANCE.squads.minSize} soldados.`);
  }
  if (moving.length > BALANCE.squads.maxSize) {
    return fail(`Una escuadra no puede tener más de ${BALANCE.squads.maxSize} soldados.`);
  }
  const wasLeaderMoving = squad.leaderId !== null && soldierIds.includes(squad.leaderId);
  squad.soldiers = staying;
  if (wasLeaderMoving) squad.leaderId = promoteHighestRank(staying);
  // El vehiculo se queda con la escuadra original.
  const id = uid('sq');
  const color =
    ['#f59e0b', '#2dd4bf', '#a78bfa', '#f472b6', '#84cc16', '#38bdf8'][
      state.squads.length % 6
    ];
  const newSquad: Squad = {
    id,
    name: cleanName,
    color,
    soldiers: moving,
    leaderId: moving[0]?.id ?? null,
    vehicleId: null,
    supplies: BALANCE.economy.squadCarryMax,
    parentId: squad.parentId,
    pos: [squad.pos[0] + 0.001, squad.pos[1] + 0.0005],
    heading: squad.heading,
    state: 'idle',
    route: null,
    legIndex: 0,
    legTravelledM: 0,
  };
  state.squads.push(newSquad);
  state.org.push({ id, kind: 'escuadra', name: cleanName, parentId: squad.parentId });
  return ok(`Escuadra ${cleanName} creada con ${moving.length} soldados.`);
}

/** Fusiona la escuadra origen dentro de la destino. El total no puede
 *  pasar de maxSize. La origen desaparece (tambien su nodo del arbol). */
export function mergeSquads(
  state: GameState,
  targetId: string,
  sourceId: string,
): OrgResult {
  if (targetId === sourceId) return fail('Hay que elegir dos escuadras distintas.');
  const target = findSquad(state, targetId);
  const source = findSquad(state, sourceId);
  if (!target || !source) return fail('Escuadra no encontrada.');
  if (target.soldiers.length + source.soldiers.length > BALANCE.squads.maxSize) {
    return fail(
      `Fusionarlas sumaría ${target.soldiers.length + source.soldiers.length} soldados, más del máximo de ${BALANCE.squads.maxSize}.`,
    );
  }
  if (source.state === 'moving') {
    return fail('La escuadra origen está en movimiento: cancela su ruta antes de fusionarla.');
  }
  if (!target.leaderId && source.leaderId) target.leaderId = source.leaderId;
  target.soldiers.push(...source.soldiers);
  // El vehiculo de la origen se libera (queda aparcado).
  if (source.vehicleId) {
    const vehicle = findVehicle(state, source.vehicleId);
    if (vehicle) {
      vehicle.squadId = null;
      vehicle.seats = [];
    }
  }
  state.squads = state.squads.filter((s) => s.id !== sourceId);
  state.org = state.org.filter((n) => n.id !== sourceId);
  return ok(`${source.name} fusionada dentro de ${target.name}.`);
}

/** Mueve un soldado de su escuadra a otra. Si era el lider de la
 *  original, se promociona al soldado de mayor rango que queda. */
export function moveSoldier(
  state: GameState,
  soldierId: string,
  toSquadId: string,
): OrgResult {
  const found = findSoldier(state, soldierId);
  const target = findSquad(state, toSquadId);
  if (!found) return fail('Soldado no encontrado.');
  if (!target) return fail('Escuadra destino no encontrada.');
  if (found.squad.id === toSquadId) return fail('El soldado ya está en esa escuadra.');
  if (target.soldiers.length >= BALANCE.squads.maxSize) {
    return fail(`${target.name} ya tiene ${BALANCE.squads.maxSize} soldados (máximo).`);
  }
  const { squad, soldier } = found;
  squad.soldiers = squad.soldiers.filter((s) => s.id !== soldierId);
  if (squad.leaderId === soldierId) squad.leaderId = promoteHighestRank(squad.soldiers);
  // Si llevaba vehiculo y era el conductor, el asiento se reasigna.
  const vehicle = squad.vehicleId ? findVehicle(state, squad.vehicleId) : undefined;
  if (vehicle) {
    vehicle.seats = vehicle.seats.filter((s) => s.soldierId !== soldierId);
    reassignDriver(vehicle, squad);
  }
  target.soldiers.push(soldier);
  return ok(`${soldier.name} pasa a ${target.name}.`);
}

/** Pone a un soldado como lider de su escuadra. */
export function setLeader(state: GameState, squadId: string, soldierId: string): OrgResult {
  const squad = findSquad(state, squadId);
  if (!squad) return fail('Escuadra no encontrada.');
  if (!squad.soldiers.some((s) => s.id === soldierId)) {
    return fail('Ese soldado no pertenece a la escuadra.');
  }
  squad.leaderId = soldierId;
  return ok();
}

/** Cambia el rol o el rango de un soldado. */
export function setSoldierRole(
  state: GameState,
  soldierId: string,
  role: SoldierRole,
): OrgResult {
  const found = findSoldier(state, soldierId);
  if (!found) return fail('Soldado no encontrado.');
  found.soldier.role = role;
  return ok();
}

export function setSoldierRank(
  state: GameState,
  soldierId: string,
  rank: (typeof BALANCE.rankOrder)[number],
): OrgResult {
  const found = findSoldier(state, soldierId);
  if (!found) return fail('Soldado no encontrado.');
  found.soldier.rank = rank;
  return ok();
}

/** Mueve un nodo de la jerarquia a otro padre (escuadra a otro peloton,
 *  peloton a otra brigada, etc.). Se respeta el orden de niveles y no se
 *  permiten ciclos. */
export function moveOrgNode(
  state: GameState,
  nodeId: string,
  newParentId: string,
): OrgResult {
  const node = state.org.find((n) => n.id === nodeId);
  const parent = state.org.find((n) => n.id === newParentId);
  if (!node || !parent) return fail('Unidad no encontrada.');
  if (node.id === newParentId) return fail('Una unidad no puede depender de sí misma.');
  if (KIND_LEVEL[parent.kind] !== KIND_LEVEL[node.kind] - 1) {
    return fail('Esa unidad solo puede depender de un nivel inmediatamente superior.');
  }
  // Ciclos: el padre no puede ser descendiente del nodo.
  let cursor: string | null = parent.parentId;
  while (cursor) {
    if (cursor === node.id) return fail('No se puede crear un ciclo en la jerarquía.');
    cursor = state.org.find((n) => n.id === cursor)?.parentId ?? null;
  }
  node.parentId = newParentId;
  if (node.kind === 'escuadra') {
    const squad = findSquad(state, nodeId);
    if (squad) squad.parentId = newParentId;
  }
  return ok();
}

/** Asigna un vehiculo a una escuadra y reparte los asientos: el primer
 *  soldado con rol conductor (o el lider, o el primero de la lista) va
 *  al volante; el segundo, de copiloto; el resto, de pasajeros; en el
 *  blindado, el cuarto va a la torreta. */
export function assignVehicle(
  state: GameState,
  vehicleId: string,
  squadId: string,
): OrgResult {
  const vehicle = findVehicle(state, vehicleId);
  const squad = findSquad(state, squadId);
  if (!vehicle) return fail('Vehículo no encontrado.');
  if (!squad) return fail('Escuadra no encontrada.');
  const spec = BALANCE.vehicles[vehicle.type];
  if (spec.locked && !vehicle.unlocked) {
    return fail(
      `${spec.label} está bloqueado: ${(spec as { lockReason?: string }).lockReason ?? 'necesita suministros o capturas.'}`,
    );
  }
  if (vehicle.squadId && vehicle.squadId !== squadId) {
    return fail('Ese vehículo ya está asignado a otra escuadra.');
  }
  if (squad.soldiers.length > spec.capacity) {
    return fail(
      `${spec.label} solo tiene ${spec.capacity} plazas y la escuadra tiene ${squad.soldiers.length} soldados.`,
    );
  }
  if (squad.vehicleId && squad.vehicleId !== vehicleId) {
    return fail('La escuadra ya tiene un vehículo asignado.');
  }
  squad.vehicleId = vehicleId;
  vehicle.squadId = squadId;
  vehicle.seats = buildSeats(squad, vehicle.type);
  return ok(`${vehicle.name} asignado a ${squad.name}.`);
}

export function unassignVehicle(state: GameState, vehicleId: string): OrgResult {
  const vehicle = findVehicle(state, vehicleId);
  if (!vehicle) return fail('Vehículo no encontrado.');
  if (vehicle.squadId) {
    const squad = findSquad(state, vehicle.squadId);
    if (squad && squad.vehicleId === vehicleId) squad.vehicleId = null;
  }
  vehicle.squadId = null;
  vehicle.seats = [];
  return ok(`${vehicle.name} queda aparcado.`);
}

function buildSeats(squad: Squad, type: VehicleType): Array<{ soldierId: string; seat: Seat }> {
  const soldiers = [...squad.soldiers];
  const driverIdx = soldiers.findIndex((s) => s.role === 'conductor');
  const driver = driverIdx >= 0 ? soldiers.splice(driverIdx, 1)[0] : soldiers.shift();
  const seats: Array<{ soldierId: string; seat: Seat }> = [];
  if (driver) seats.push({ soldierId: driver.id, seat: 'conductor' });
  for (const soldier of soldiers) {
    const seat: Seat =
      seats.length === 1
        ? 'copiloto'
        : type === 'blindado' && seats.length === 3
          ? 'torreta'
          : 'pasajero';
    seats.push({ soldierId: soldier.id, seat });
  }
  return seats;
}

/** Si el conductor actual ya no esta en los asientos (baja, reasignacion),
 *  otro soldado de la escuadra toma el volante: primero uno con rol
 *  conductor que aun no vaya sentado; si todos van ya sentados, un
 *  pasajero o el copiloto pasa al volante. */
export function reassignDriver(vehicle: Vehicle, squad: Squad): void {
  const hasDriver = vehicle.seats.some((s) => s.seat === 'conductor');
  if (hasDriver) return;
  const seated = vehicle.seats.map((s) => s.soldierId);
  const candidate =
    squad.soldiers.find((s) => s.role === 'conductor' && !seated.includes(s.id)) ??
    squad.soldiers.find((s) => !seated.includes(s.id));
  if (candidate) {
    vehicle.seats.push({ soldierId: candidate.id, seat: 'conductor' });
    return;
  }
  const passenger = vehicle.seats.find((s) => s.seat !== 'conductor');
  if (passenger) passenger.seat = 'conductor';
}

/** Simula una baja: el soldado desaparece de su escuadra. Si era el
 *  lider, se promociona al de mayor rango que queda; si era el conductor,
 *  otro toma el volante. Si la escuadra se queda vacia, desaparece. */
export function simulateCasualty(
  state: GameState,
  soldierId: string,
): OrgResult {
  const found = findSoldier(state, soldierId);
  if (!found) return fail('Soldado no encontrado.');
  const { squad, soldier } = found;
  const wasLeader = squad.leaderId === soldierId;
  const vehicle = squad.vehicleId ? findVehicle(state, squad.vehicleId) : undefined;
  const wasDriver = vehicle?.seats.some(
    (s) => s.soldierId === soldierId && s.seat === 'conductor',
  );
  squad.soldiers = squad.soldiers.filter((s) => s.id !== soldierId);
  if (vehicle) {
    vehicle.seats = vehicle.seats.filter((s) => s.soldierId !== soldierId);
  }
  let info = `${soldier.name} causa baja.`;
  if (wasLeader) {
    squad.leaderId = promoteHighestRank(squad.soldiers);
    const newLeader = squad.soldiers.find((s) => s.id === squad.leaderId);
    if (newLeader) info += ` Nuevo líder: ${newLeader.name}.`;
  }
  if (wasDriver && vehicle) {
    reassignDriver(vehicle, squad);
    const newDriver = vehicle.seats.find((s) => s.seat === 'conductor');
    const driver = squad.soldiers.find((s) => s.id === newDriver?.soldierId);
    if (driver) info += ` ${driver.name} toma el volante.`;
  }
  if (squad.soldiers.length === 0) {
    if (vehicle) {
      vehicle.squadId = null;
      vehicle.seats = [];
    }
    state.squads = state.squads.filter((s) => s.id !== squad.id);
    state.org = state.org.filter((n) => n.id !== squad.id);
    info += ` ${squad.name} queda sin soldados y desaparece.`;
  }
  return ok(info);
}

/** Soldado de mayor rango de una lista (desempate: el primero). */
function promoteHighestRank(soldiers: Soldier[]): string | null {
  if (soldiers.length === 0) return null;
  let best = soldiers[0];
  for (const soldier of soldiers) {
    if (
      BALANCE.rankOrder.indexOf(soldier.rank) > BALANCE.rankOrder.indexOf(best.rank)
    ) {
      best = soldier;
    }
  }
  return best.id;
}

/** Bonus de mando de una escuadra (re-exportado para la UI). */
export { commandBonus };
