// Test headless de la organizacion de la Fase 3 (sin DOM ni navegador).
// Se empaqueta con esbuild y se ejecuta con node:
//   ./node_modules/.bin/esbuild tests/simulate-phase3.ts --bundle \
//     --platform=node --format=esm --outfile=/tmp/gs-phase3-test.mjs
//   node /tmp/gs-phase3-test.mjs
import { BALANCE } from '../src/data/balance';
import {
  advance,
  createInitialState,
  effectiveSpeedKmh,
  etaGameSeconds,
  setRoute,
} from '../src/sim/engine';
import {
  assignVehicle,
  createSquadFromTemplate,
  findSoldier,
  mergeSquads,
  moveOrgNode,
  moveSoldier,
  renameSquad,
  setLeader,
  simulateCasualty,
  splitSquad,
  unassignVehicle,
} from '../src/sim/org';
import { fallbackLeg } from '../src/sim/routing';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// 1) Estado inicial: jerarquia, roles, rangos y vehiculos.
const state = createInitialState();
check('jerarquia inicial: mando > brigada > peloton > 2 escuadras', state.org.length === 5);
check(
  'arbol: Alfa y Bravo cuelgan del peloton',
  state.org.filter((n) => n.parentId === 'peloton-1' && n.kind === 'escuadra').length === 2,
);
const alfa = state.squads[0];
const bravo = state.squads[1];
check('Alfa tiene sargento, ametrallador y medico', alfa.soldiers.some((s) => s.rank === 'sargento') && alfa.soldiers.some((s) => s.role === 'ametrallador') && alfa.soldiers.some((s) => s.role === 'médico'));
check('Bravo tiene tirador selecto e ingeniero', bravo.soldiers.some((s) => s.role === 'tirador selecto') && bravo.soldiers.some((s) => s.role === 'ingeniero'));
check('lider de Alfa es el sargento', alfa.soldiers.find((s) => s.id === alfa.leaderId)?.rank === 'sargento');
check('2 vehiculos aparcados en Sentmenat (coche y furgoneta)', state.vehicles.length === 2 && state.vehicles.every((v) => v.squadId === null));
check('rango sargento da +10% de mando', BALANCE.ranks.sargento.bonusPct === 10);
check('blindado bloqueado en balance', BALANCE.vehicles.blindado.locked === true);

// 2) Renombrar.
check('renombrar escuadra', renameSquad(state, 'alfa', 'Escuadra Alfa Norte').ok && alfa.name === 'Escuadra Alfa Norte' && state.org.find((n) => n.id === 'alfa')?.name === 'Escuadra Alfa Norte');
check('renombrar vacio falla', !renameSquad(state, 'alfa', '   ').ok);

// 3) Dividir: 2 soldados de Alfa a una escuadra nueva.
const toSplit = alfa.soldiers.slice(0, 2).map((s) => s.id);
const splitRes = splitSquad(state, 'alfa', toSplit, 'Escuadra Alfa 2');
check('dividir Alfa 5 -> 3 + 2', splitRes.ok && state.squads.length === 3);
const alfa2 = state.squads.find((s) => s.name === 'Escuadra Alfa 2');
check('escuadra nueva con 2 soldados y mismo peloton', alfa2 !== undefined && alfa2.soldiers.length === 2 && alfa2.parentId === 'peloton-1');
check('Alfa original queda con 3', alfa.soldiers.length === 3);
check('dividir con 1 soldado falla (minimo 2)', !splitSquad(state, 'alfa', [alfa.soldiers[0].id], 'Mini').ok);

// 4) Fusionar: Alfa 2 vuelve dentro de Alfa (3 + 2 = 5).
check('fusionar Alfa 2 en Alfa', mergeSquads(state, 'alfa', alfa2!.id).ok && state.squads.length === 2 && alfa.soldiers.length === 5);
check('fusionar dos escuadras de 5 falla (maximo 8)', !mergeSquads(state, 'alfa', 'bravo').ok);

// 5) Reasignar un soldado de Bravo a Alfa: Alfa 5 -> 6, Bravo 5 -> 4.
const bravoSoldier = bravo.soldiers[0];
check('mover soldado Bravo -> Alfa', moveSoldier(state, bravoSoldier.id, 'alfa').ok && alfa.soldiers.length === 6 && bravo.soldiers.length === 4);
check('mover el mismo soldado otra vez a Alfa falla', !moveSoldier(state, bravoSoldier.id, 'alfa').ok);
// Moverlo de vuelta para dejar el estado limpio.
check('mover soldado de vuelta a Bravo', moveSoldier(state, bravoSoldier.id, 'bravo').ok);

// 6) Lider: poner de lider a un fusilero de Bravo.
const bravoFusilero = bravo.soldiers.find((s) => s.role === 'fusilero')!;
check('cambiar lider de Bravo', setLeader(state, 'bravo', bravoFusilero.id).ok && bravo.leaderId === bravoFusilero.id);

// 7) Plantilla: crear escuadra de apoyo.
const before = state.squads.length;
check(
  'crear escuadra desde plantilla apoyo',
  createSquadFromTemplate(state, 'apoyo', 'peloton-1', 'Escuadra Apoyo').ok && state.squads.length === before + 1,
);
const apoyo = state.squads.find((s) => s.name === 'Escuadra Apoyo')!;
check('plantilla apoyo tiene ametrallador y medico', apoyo.soldiers.some((s) => s.role === 'ametrallador') && apoyo.soldiers.some((s) => s.role === 'médico'));

// 8) Vehiculos: asignar el coche a Alfa (5 plazas, 5 soldados).
const coche = state.vehicles.find((v) => v.type === 'coche')!;
check('asignar coche a Alfa', assignVehicle(state, coche.id, 'alfa').ok && alfa.vehicleId === coche.id);
check('el conductor es el primer asiento', coche.seats[0]?.seat === 'conductor');
check('el coche tiene 5 asientos', coche.seats.length === 5);
check('con coche, Alfa va a 90 km/h por carretera', effectiveSpeedKmh(state, alfa, 'carretera') === 90);
check('con coche, Alfa va a 35 km/h campo a traves', effectiveSpeedKmh(state, alfa, 'campo') === 35);
// ETA con vehiculo: ruta de 900 m a 90 km/h = 36 s de juego.
const legVehiculo = fallbackLeg(alfa.pos, [2.15, 41.615]);
setRoute(alfa, [{ ...legVehiculo, kind: 'carretera', durationGameS: legVehiculo.distanceM / 25 }]);
check(
  'ETA con coche mucho menor que a pie',
  etaGameSeconds(state, alfa) < legVehiculo.distanceM / ((5 * 1000) / 3600),
  `ETA ${etaGameSeconds(state, alfa).toFixed(0)} s`,
);
advance(state, etaGameSeconds(state, alfa) + 1);
check('Alfa llega con el coche y queda idle', alfa.state === 'idle');
check('quitar el coche deja a Alfa a pie', unassignVehicle(state, coche.id).ok && alfa.vehicleId === null && coche.squadId === null);
// La moto solo tiene 2 plazas: no cabe una escuadra de 5.
state.vehicles.push({
  id: 'veh-moto-1',
  type: 'moto',
  name: 'Moto 1',
  squadId: null,
  seats: [],
  depot: [2.14, 41.609],
});
check('asignar moto a escuadra de 5 falla por capacidad', !assignVehicle(state, 'veh-moto-1', 'alfa').ok);
// Blindado bloqueado.
state.vehicles.push({
  id: 'veh-blindado-1',
  type: 'blindado',
  name: 'Blindado 1',
  squadId: null,
  seats: [],
  depot: [2.14, 41.609],
});
check('asignar blindado falla (bloqueado)', !assignVehicle(state, 'veh-blindado-1', 'alfa').ok);

// 9) Baja del conductor: otro toma el volante.
const state2 = createInitialState();
const a2 = state2.squads[0];
const coche2 = state2.vehicles.find((v) => v.type === 'coche')!;
assignVehicle(state2, coche2.id, 'alfa');
const driverId = coche2.seats.find((s) => s.seat === 'conductor')!.soldierId;
const driverName = findSoldier(state2, driverId)!.soldier.name;
check('baja del conductor', simulateCasualty(state2, driverId).ok);
check(
  'otro soldado toma el volante tras la baja',
  coche2.seats.some((s) => s.seat === 'conductor') && coche2.seats.find((s) => s.seat === 'conductor')!.soldierId !== driverId,
  `antes ${driverName}`,
);
// Baja del lider: se promociona al de mayor rango que queda.
const state3 = createInitialState();
const leaderId = state3.squads[0].leaderId!;
check('baja del lider de Alfa', simulateCasualty(state3, leaderId).ok);
check(
  'nuevo lider es el cabo que quedaba',
  state3.squads[0].leaderId !== null && state3.squads[0].soldiers.find((s) => s.id === state3.squads[0].leaderId)?.rank === 'cabo',
);
// Baja de todos los soldados de una escuadra: la escuadra desaparece.
const state4 = createInitialState();
for (const soldier of [...state4.squads[1].soldiers]) {
  simulateCasualty(state4, soldier.id);
}
check('escuadra sin soldados desaparece', state4.squads.length === 1 && !state4.org.some((n) => n.id === 'bravo'));

// 10) Mover nodo en la jerarquia.
const state5 = createInitialState();
state5.org.push({ id: 'brigada-2', kind: 'brigada', name: 'Brigada 2', parentId: 'mando-1' });
check('mover peloton a otra brigada', moveOrgNode(state5, 'peloton-1', 'brigada-2').ok && state5.org.find((n) => n.id === 'peloton-1')?.parentId === 'brigada-2');
check('mover escuadra directamente al mando falla (salto de nivel)', !moveOrgNode(state5, 'alfa', 'mando-1').ok);
check('mover nodo a si mismo falla', !moveOrgNode(state5, 'peloton-1', 'peloton-1').ok);

if (failures > 0) {
  console.log(`\n${failures} FALLO(S)`);
  process.exit(1);
}
console.log('\nTodos los checks de organizacion pasaron.');
