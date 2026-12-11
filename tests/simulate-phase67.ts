// ===========================================================================
// Tests de las Fases 6 y 7: niebla de guerra, observadores, espias, alerta
// y reaccion enemiga. Igual que los tests de las Fases 2, 3 y 4+5, se
// ejecutan con:  npx tsx tests/simulate-phase67.ts
// (sin navegador, sin OSRM: las rutas enemigas usan el plan B local).
// ===========================================================================
import { createInitialState, advance } from '../src/sim/engine';
import {
  isVisible,
  visionSources,
  spyCoversZone,
  datumAgeHours,
  isDatumStale,
  deployObserver,
  infiltrateSpy,
  recallObserver,
  recordSeen,
} from '../src/sim/fog';
import {
  alertLevel,
  globalAlertLevel,
  alertLabel,
  raiseAlert,
  createEnemyState,
  dispatchEnemy,
  setEnemyRoute,
  resolveAllPendingRoutes,
  enemyNear,
  enemySeesSquad,
} from '../src/sim/enemy';
import { BALANCE } from '../src/data/balance';
import type { LngLat } from '../src/sim/geo';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const SENTMENAT: LngLat = [2.137, 41.61];
const SABADELL: LngLat = [2.108, 41.543];
const LEJOS: LngLat = [2.3, 41.7];

console.log('Fase 6 — Niebla de guerra');

// 1) Al empezar solo se ve Sentmenat (donde estan las escuadras).
{
  const s = createInitialState();
  check('Sentmenat visible al inicio', isVisible(s, SENTMENAT));
  check('Sabadell oculta al inicio', !isVisible(s, SABADELL));
  check('un punto lejano oculto al inicio', !isVisible(s, LEJOS));
  const sources = visionSources(s);
  check('hay fuentes de vision (escuadras + almacen)', sources.length >= 3);
  check(
    'la vision de escuadra es 450 m',
    sources.some((v) => v.radiusM === BALANCE.fog.squadVisionM),
  );
}

// 2) Desplegar observador: 2 soldados salen de la escuadra, vision 1500 m.
{
  const s = createInitialState();
  const before = s.squads[0].soldiers.length;
  const res = deployObserver(s, s.squads[0].id, [2.15, 41.62]);
  check('observador desplegado', res.ok, res.ok ? '' : (res as { error: string }).error);
  check('la escuadra pierde 2 soldados', s.squads[0].soldiers.length === before - 2);
  check('el observador esta en la lista', s.fog.observers.length === 1);
  check('el observador esta desplegandose', s.fog.observers[0].status === 'desplegando');
  check('el punto del observador aun no se ve (desplegando)', !isVisible(s, [2.15, 41.62]));
  // Avanzar 3 h de juego: debe activarse.
  advance(s, 3 * 3600);
  check('observador activo tras 2 h', s.fog.observers[0].status === 'activo');
  check('vision de 1500 m del observador', isVisible(s, [2.16, 41.62]));
  // Retirarlo: los 2 soldados vuelven a la escuadra.
  const rec = recallObserver(s, s.fog.observers[0].id);
  check('observador retirado', rec.ok);
  check('los soldados vuelven a la escuadra', s.squads[0].soldiers.length === before);
}

// 3) No se puede desplegar observador si la escuadra quedaria con menos de 3.
{
  const s = createInitialState();
  s.squads[0].soldiers.splice(0, 3); // 5 -> 2 soldados
  const res = deployObserver(s, s.squads[0].id, SENTMENAT);
  check('observador rechazado con escuadra pequena', !res.ok);
}

// 4) Espia: necesita un soldado con rol espia; 12 h de infiltracion.
{
  const s = createInitialState();
  // Sin espia en la escuadra, debe fallar.
  const noSpy = infiltrateSpy(s, s.squads[0].id, 'sabadell');
  check('sin rol espia no se infiltra', !noSpy.ok);
  // Dar rol espia a un soldado y probar.
  s.squads[0].soldiers[0].role = 'espía';
  const res = infiltrateSpy(s, s.squads[0].id, 'sabadell');
  check('espia infiltrandose', res.ok, res.ok ? '' : (res as { error: string }).error);
  check('el espia sale de la escuadra', s.squads[0].soldiers.length === 4);
  check('Sabadell aun no desbloqueada', !spyCoversZone(s, 'sabadell'));
  check('un espia por ciudad: segundo rechazado', !infiltrateSpy(s, s.squads[1].id, 'sabadell').ok);
  // Avanzar 13 h: debe ser informante y desbloquear la ciudad. El
  // descubrimiento es aleatorio: en el test se fija Math.random para
  // que nunca ocurra (0,99 nunca es menor que el riesgo por paso).
  const realRandom = Math.random;
  Math.random = () => 0.99;
  advance(s, 13 * 3600);
  Math.random = realRandom;
  const spy = s.fog.spies[0];
  check('espia informante tras 12 h', spy.status === 'informante', `estado: ${spy.status}`);
  check('Sabadell desbloqueada por el espia', spyCoversZone(s, 'sabadell'));
  check('Sabadell visible con espia', isVisible(s, SABADELL));
}

// 5) Ultimos datos conocidos: antiguedad y caducidad.
{
  const s = createInitialState();
  recordSeen(s, 'pat-1', 'Patrulla de policia', SABADELL);
  const datum = Object.values(s.fog.lastSeen)[0];
  check('dato registrado', !!datum);
  check('edad 0 h al registrar', datumAgeHours(s, datum) < 0.1);
  check('dato no caducado al registrar', !isDatumStale(s, datum));
  advance(s, 13 * 3600);
  check('edad 13 h despues', datumAgeHours(s, datum) >= 12.9);
  check('dato caducado tras 12 h', isDatumStale(s, datum));
}

console.log('Fase 7 — Enemigo: alerta y reaccion');

// 6) Alerta: niveles, etiquetas y propagacion a vecinas.
{
  const s = createInitialState();
  check('alerta inicial 0 en Sentmenat', alertLevel(s, 'sentmenat') === 0);
  check('alerta global inicial 0', globalAlertLevel(s) === 0);
  check('etiqueta 0 = Calma', alertLabel(0) === 'Calma');
  check('etiqueta 5 = Operación total', alertLabel(5) === 'Operación total');
  raiseAlert(s, 'sentmenat', 1, 'prueba');
  check('alerta sube en la zona', alertLevel(s, 'sentmenat') >= 1);
  // La propagacion es parcial (40%): el valor bruto de la vecina sube
  // pero no llega a subir de nivel (0,4 < 1).
  const castellarRaw = s.enemy.alertByZone['castellar'] ?? 0;
  const sentmenatRaw = s.enemy.alertByZone['sentmenat'] ?? 0;
  check(
    'la alerta propaga parcialmente a vecinas',
    castellarRaw > 0 && castellarRaw < sentmenatRaw,
    `castellar=${castellarRaw} sentmenat=${sentmenatRaw}`,
  );
  check('la alerta no pasa de 5', (() => {
    raiseAlert(s, 'sentmenat', 10, 'prueba');
    return alertLevel(s, 'sentmenat') <= 5;
  })());
  // Decaimiento: 48 h sin ruido bajan la alerta.
  const before = alertLevel(s, 'sentmenat');
  advance(s, 48 * 3600);
  check('la alerta baja con el tiempo si no hay ruido', alertLevel(s, 'sentmenat') < before);
}

// 7) Patrullas: se crean al inicio y patrullan por rutas reales.
{
  const s = createInitialState();
  check('3 patrullas de policia al inicio', s.enemy.units.length === 3);
  check(
    'todas son policia al inicio (sin militares)',
    s.enemy.units.every((u) => u.kind === 'policia'),
  );
  check(
    'todas patrullando al inicio',
    s.enemy.units.every((u) => u.state === 'patrulla'),
  );
  const p0 = s.enemy.units[0].pos;
  advance(s, 3600); // 1 h de juego
  const p1 = s.enemy.units[0].pos;
  check('la patrulla se mueve por su ruta', p0[0] !== p1[0] || p0[1] !== p1[1]);
}

// 8) Deteccion: una patrulla cerca de una escuadra la detecta y sube la alerta.
{
  const s = createInitialState();
  const patrol = s.enemy.units[0];
  // Poner la patrulla encima de la Escuadra Alfa (Sentmenat).
  patrol.pos = [...s.squads[0].pos];
  patrol.state = 'patrulla';
  const alertBefore = s.enemy.alertByZone['sentmenat'] ?? 0;
  advance(s, 600); // 10 min de juego
  check(
    'la patrulla detecta la escuadra y sube la alerta',
    (s.enemy.alertByZone['sentmenat'] ?? 0) > alertBefore,
    `antes=${alertBefore} despues=${s.enemy.alertByZone['sentmenat'] ?? 0}`,
  );
  check('la patrulla pasa a investigar', patrol.state === 'investiga');
  check('enemyNear detecta la patrulla cerca', enemyNear(s, s.squads[0].pos, 600));
  check('enemySeesSquad con vision de dia', enemySeesSquad(s, patrol, s.squads[0].pos));
}

// 9) Reaccion: dispatchEnemy manda la unidad por carretera (plan B en test).
{
  const s = createInitialState();
  const patrol = s.enemy.units[0];
  dispatchEnemy(patrol, SABADELL, 'investiga');
  check('la ruta queda pendiente (la UI la calcula con OSRM)', patrol.routePending);
  resolveAllPendingRoutes(s);
  check('plan B local resuelve la ruta', !patrol.routePending && !!patrol.route);
  const from = [...patrol.pos] as LngLat;
  // 10 s de juego: aun viajando (el objetivo esta a ~300 m).
  advance(s, 10);
  check('la unidad sigue investigando mientras viaja', patrol.state === 'investiga');
  check(
    'la unidad se desplaza hacia el objetivo',
    patrol.pos[0] !== from[0] || patrol.pos[1] !== from[1],
  );
  // 1 h de juego: ya llego, miro y vuelve a su base.
  advance(s, 3600);
  check('tras investigar, la unidad vuelve a su base', patrol.state === 'vuelve');
}

// 10) Asalto a checkpoint: una patrulla se detiene ante un checkpoint con
// dotacion (bloquea) y lo destruye si no tiene dotacion.
{
  const s = createInitialState();
  // Checkpoint sin dotacion en Sentmenat.
  const prop = {
    id: 'chk-test',
    type: 'checkpoint' as const,
    pos: [2.14, 41.615] as LngLat,
    rotation: 0,
    scale: 1,
    state: 'operativo' as const,
    progress: 1,
    hp: 100,
    maxHp: 100,
    garrisonSquadId: null as string | null,
  };
  s.props.push(prop);
  const patrol = s.enemy.units[0];
  dispatchEnemy(patrol, prop.pos, 'asalta', prop.id);
  resolveAllPendingRoutes(s);
  // Acercar la patrulla al checkpoint (simular viaje largo).
  patrol.pos = [2.1405, 41.6155];
  // La patrulla llega en ~9 min y retira el checkpoint tras 1 h de
  // bloqueo: hacen falta 2 h de juego en total.
  advance(s, 7200);
  check(
    'checkpoint sin dotacion destruido por la patrulla',
    s.props.find((p) => p.id === 'chk-test')?.state === 'destruido',
  );

  // Checkpoint CON dotacion: la patrulla se queda bloqueada, no lo destruye.
  const prop2 = {
    id: 'chk-test-2',
    type: 'checkpoint' as const,
    pos: [2.14, 41.615] as LngLat,
    rotation: 0,
    scale: 1,
    state: 'operativo' as const,
    progress: 1,
    hp: 100,
    maxHp: 100,
    garrisonSquadId: 'alfa',
  };
  s.props.push(prop2);
  const patrol2 = s.enemy.units[1];
  dispatchEnemy(patrol2, prop2.pos, 'asalta', prop2.id);
  resolveAllPendingRoutes(s);
  patrol2.pos = [2.1405, 41.6155];
  advance(s, 3600);
  check(
    'checkpoint con dotacion no destruido',
    s.props.find((p) => p.id === 'chk-test-2')?.state === 'operativo',
  );
  check('la patrulla se queda bloqueada ante el checkpoint', patrol2.state === 'bloquea');
}

// 11) Nivel 3+: entran unidades militares (sin combate, Fase 8).
{
  const s = createInitialState();
  raiseAlert(s, 'sentmenat', 5, 'prueba');
  check('alerta 5 en Sentmenat', alertLevel(s, 'sentmenat') === 5);
  advance(s, 600);
  check(
    'el ejercito entra a nivel 3+',
    s.enemy.units.some((u) => u.kind === 'militar'),
    `unidades: ${s.enemy.units.map((u) => u.kind).join(', ')}`,
  );
  check('militares marcados como desplegados', s.enemy.militaryDeployed);
}

// 12) Dificultad: facil tiene menos patrullas, dificil mas.
{
  const facil = createEnemyState('facil', 1);
  const normal = createEnemyState('normal', 1);
  const dificil = createEnemyState('dificil', 1);
  check('facil: 2 patrullas', facil.units.length === 2, `facil=${facil.units.length}`);
  check('normal: 3 patrullas', normal.units.length === 3, `normal=${normal.units.length}`);
  check('dificil: 4 patrullas', dificil.units.length === 4, `dificil=${dificil.units.length}`);
  check(
    'dificil reacciona mas rapido que facil',
    BALANCE.enemy.difficulty.dificil.speedFactor >
      BALANCE.enemy.difficulty.facil.speedFactor,
  );
}

// 13) Regresion rapida: la simulacion base sigue avanzando (reloj, escuadras).
{
  const s = createInitialState();
  const dayBefore = s.clock.day;
  advance(s, 3600);
  check('el reloj avanza con niebla y enemigo activos', s.clock.label !== '' && s.clock.day === dayBefore);
  check('las escuadras siguen en Sentmenat', s.squads.length === 2);
  check('los suministros iniciales no bajan', s.warehouses[0].stored >= 200);
}

console.log(`\nFases 6 y 7: ${passed} PASS, ${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
