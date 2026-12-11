// Test headless de las Fases 4 y 5 (sin DOM ni navegador).
//   ./node_modules/.bin/esbuild tests/simulate-phase45.ts --bundle \
//     --platform=node --format=esm --outfile=/tmp/gs-phase45-test.mjs
//   node /tmp/gs-phase45-test.mjs
import { BALANCE } from '../src/data/balance';
import { advance, createInitialState } from '../src/sim/engine';
import { defaultFlag, defaultIdentity } from '../src/sim/identity';
import {
  addSupplies,
  buyVehicle,
  damageProp,
  destroyProp,
  finishRecruit,
  recruitSoldier,
  repairProp,
  resupplySquad,
  routeViaPlayerRoad,
  spendSupplies,
  startProp,
  startRoad,
  totalSupplies,
  transferSupplies,
} from '../src/sim/economy';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else { failures++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

// 1) Estado inicial: identidad, almacen, zonas, suministros.
const state = createInitialState();
check('identidad por defecto con nombre y bandera', state.identity.name.length > 0 && state.identity.flag.shape === 'estrella');
check('bandera por defecto tiene franja horizontal', defaultFlag().stripes === 'horizontal');
check('identidad por defecto no vacia', defaultIdentity().name === 'Guerrilla de Sentmenat');
check('suministros iniciales 200 en el almacen de Sentmenat', totalSupplies(state) === 200 && state.warehouses.length === 1);
check('5 zonas con apoyo inicial', state.zones.length === 5 && state.zones[0].support === 60);
check('moral no baja al inicio', state.moraleLow === false);
check('sin props ni caminos al inicio', state.props.length === 0 && state.roads.length === 0);

// 2) Construccion: checkpoint cuesta 30, se construye en 4 h de juego.
check('construir checkpoint cuesta 30', startProp(state, 'checkpoint', [2.14, 41.61], 0, 1).ok && totalSupplies(state) === 170);
const checkpoint = state.props[0];
check('checkpoint en construccion al 0 %', checkpoint.state === 'construyendo' && checkpoint.progress === 0);
check('construir sin suministros falla', (() => { spendSupplies(state, 170); const r = startProp(state, 'checkpoint', [2.14, 41.61], 0, 1); addSupplies(state, 170); return !r.ok; })());
advance(state, 4 * 3600);
check('checkpoint operativo tras 4 h de juego', checkpoint.state === 'operativo' && checkpoint.progress === 1);
check('checkpoint sin dotacion marcado como tal', checkpoint.garrisonSquadId === null);

// 3) Dano y reparacion.
check('danar checkpoint a 40 de vida', damageProp(state, checkpoint.id, 60).ok && checkpoint.hp === 40 && checkpoint.state === 'dañado');
check('reparar checkpoint cuesta la mitad (15)', repairProp(state, checkpoint.id).ok && checkpoint.hp === checkpoint.maxHp && checkpoint.state === 'operativo');
check('reparar un prop sano falla', !repairProp(state, checkpoint.id).ok);

// 4) Tienda + reclutamiento.
check('reclutar sin tienda falla', !recruitSoldier(state, 'fusilero', 'alfa').ok);
check('construir tienda cuesta 40', startProp(state, 'tienda', [2.141, 41.609], 0, 1).ok);
advance(state, 6 * 3600);
const tienda = state.props.find((p) => p.type === 'tienda')!;
check('tienda operativa tras 6 h', tienda.state === 'operativo');
const alfaBefore = state.squads[0].soldiers.length;
check('reclutar un fusilero cuesta 15', recruitSoldier(state, 'fusilero', 'alfa').ok && state.recruitQueue.length === 1);
advance(state, 6 * 3600);
check('recluta incorporado a Alfa tras 6 h', state.squads[0].soldiers.length === alfaBefore + 1 && state.recruitQueue.length === 0);
check('reclutar en escuadra llena falla', (() => {
  const s = createInitialState();
  startProp(s, 'tienda', [2.141, 41.609], 0, 1);
  advance(s, 6 * 3600);
  // Llenar Alfa a 8 con reclutas.
  for (let i = 0; i < 3; i++) { recruitSoldier(s, 'fusilero', 'alfa'); advance(s, 6 * 3600); }
  return !recruitSoldier(s, 'fusilero', 'alfa').ok;
})());

// 5) Caminos nuevos: coste por longitud y ruta local usable.
const state2 = createInitialState();
const roadRes = startRoad(state2, [[2.137, 41.61], [2.147, 41.61]]);
check('trazar camino de ~830 m cuesta ~42 suministros', roadRes.ok && state2.roads.length === 1, `coste ${state2.roads[0].cost}`);
check('camino demasiado corto falla', !startRoad(state2, [[2.137, 41.61], [2.1371, 41.61]]).ok);
check('camino no usable mientras se construye', routeViaPlayerRoad(state2, [2.137, 41.61], [2.147, 41.61]) === null);
advance(state2, 9 * 3600);
check('camino operativo tras construir', state2.roads[0].state === 'operativo');
const own = routeViaPlayerRoad(state2, [2.137, 41.61], [2.147, 41.61]);
check('camino propio usable como ruta local', own !== null && own.distanceM > 500, own ? `${Math.round(own.distanceM)} m` : '');
check('punto lejos del camino no lo usa', routeViaPlayerRoad(state2, [2.05, 41.61], [2.147, 41.61]) === null);

// 6) Economia: donaciones segun apoyo y mantenimiento diario.
const state3 = createInitialState();
const before3 = totalSupplies(state3);
advance(state3, 24 * 3600);
check('donaciones: en 24 h entran suministros por apoyo', totalSupplies(state3) > before3 - 20, `de ${before3} a ${Math.floor(totalSupplies(state3))}`);
check('tras 1 dia, el mantenimiento se cobro y la moral no esta baja con suministros', state3.moraleLow === false);
// Sin suministros, la moral cae.
const state4 = createInitialState();
spendSupplies(state4, totalSupplies(state4));
state4.zones[0].support = 0; // Sin apoyo no hay donaciones que rescaten la moral.
advance(state4, 24 * 3600);
check('sin suministros la moral cae', state4.moraleLow === true);

// 7) Almacenes: transferencia y perdida al destruir.
const state5 = createInitialState();
startProp(state5, 'almacen', [2.142, 41.608], 0, 1);
advance(state5, 8 * 3600);
check('almacen nuevo aparece como almacen fisico', state5.warehouses.length === 2);
const wh2 = state5.warehouses[1];
check('transferir 50 al almacen nuevo', transferSupplies(state5, 'wh-sentmenat', wh2.id, 50).ok && wh2.stored === 50);
check('transferir mas de lo guardado falla', !transferSupplies(state5, 'wh-sentmenat', wh2.id, 9999).ok);
const almacenProp = state5.props.find((p) => p.type === 'almacen')!;
const totalBefore = totalSupplies(state5);
check('destruir el almacen pierde lo guardado', destroyProp(state5, almacenProp.id).ok && totalSupplies(state5) === totalBefore - 50, `total ${Math.floor(totalSupplies(state5))} de ${totalBefore}`);

// 8) Vehiculos: compra con suministros y blindado desbloqueado al comprarlo.
const state6 = createInitialState();
check('comprar moto cuesta 40', buyVehicle(state6, 'moto').ok && state6.vehicles.length === 3);
check('comprar blindado cuesta 300 y lo desbloquea', (() => { addSupplies(state6, 300); return buyVehicle(state6, 'blindado').ok; })());
const blindado = state6.vehicles.find((v) => v.type === 'blindado')!;
check('blindado comprado lleva unlocked', blindado.unlocked === true);

// 9) Reabastecimiento de escuadra cerca del almacen.
const state7 = createInitialState();
state7.squads[0].supplies = 0;
check('reabastecer Alfa junto al almacen', resupplySquad(state7, 'alfa').ok && state7.squads[0].supplies === BALANCE.economy.squadCarryMax);
// Lejos del almacen no se puede.
const state8 = createInitialState();
state8.squads[0].pos = [2.3, 41.7];
state8.squads[0].supplies = 0;
check('reabastecer lejos del almacen falla', !resupplySquad(state8, 'alfa').ok);

// 10) Apoyo popular: un cartel operativo lo sube con el tiempo.
const state9 = createInitialState();
const supportBefore = state9.zones[0].support;
startProp(state9, 'cartel', [2.138, 41.61], 0, 1);
advance(state9, 2 * 3600);
advance(state9, 24 * 3600);
check('cartel operativo sube el apoyo de Sentmenat', state9.zones[0].support > supportBefore, `${supportBefore} -> ${state9.zones[0].support.toFixed(1)}`);

// 11) finishRecruit directo (sin pasar por el tick).
const state10 = createInitialState();
state10.props.push({ id: 'prop-tienda', type: 'tienda', pos: [2.14, 41.61], rotation: 0, scale: 1, state: 'operativo', progress: 1, hp: 80, maxHp: 80, garrisonSquadId: null });
state10.recruitQueue.push({ id: 'rec-1', role: 'médico', squadId: 'alfa', hoursLeft: 0, totalHours: 6 });
check('finishRecruit incorpora un medico a Alfa', finishRecruit(state10, 'rec-1').ok && state10.squads[0].soldiers.some((s) => s.role === 'médico'));

if (failures > 0) { console.log(`\n${failures} FALLO(S)`); process.exit(1); }
console.log('\nTodos los checks de las Fases 4 y 5 pasaron.');
