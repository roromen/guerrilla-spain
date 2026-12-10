// Test headless de la simulacion de la Fase 2 (sin DOM ni navegador).
// Se empaqueta con esbuild y se ejecuta con node:
//   ../../node_modules/.bin/esbuild tests/simulate-phase2.ts --bundle \
//     --platform=node --format=esm --outfile=/tmp/gs-phase2-test.mjs
//   node /tmp/gs-phase2-test.mjs
import {
  advance,
  cancelRoute,
  createInitialState,
  etaGameSeconds,
  remainingDistanceM,
  setRoute,
} from '../src/sim/engine';
import { haversineM, pointAtDistance, polylineLengthM } from '../src/sim/geo';
import { formatGameDuration, formatDistance, GameClock } from '../src/sim/time';
import { fallbackLeg, routeSummary } from '../src/sim/routing';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function approx(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

// 1) Reloj: a x1, 5 h reales = 1 dia de juego (24 h).
const clock = new GameClock();
check('reloj x1: 18000 s reales = 86400 s juego', clock.gameSecondsForRealSeconds(18000) === 86400);
clock.speed = 60;
check('reloj x60: 300 s reales = 86400 s juego', clock.gameSecondsForRealSeconds(300) === 86400);
clock.speed = 0;
check('reloj pausa: 0 s juego', clock.gameSecondsForRealSeconds(3600) === 0);
check('reloj empieza Dia 1 08:00', clock.label === 'Día 1 · 08:00');
clock.advance(3600);
check('reloj +1 h juego = 09:00', clock.timeString === '09:00');

// 2) Formato de duraciones y distancias.
check('formato 3600 s = 1 h', formatGameDuration(3600) === '1 h');
check('formato 5400 s = 1 h 30 min', formatGameDuration(5400) === '1 h 30 min');
check('formato 2700 s = 45 min', formatGameDuration(2700) === '45 min');
check('formato 850 m', formatDistance(850) === '850 m');
check('formato 3200 m = 3,2 km', formatDistance(3200) === '3,2 km');

// 3) Geometria: distancia entre las dos escuadras iniciales.
const alfa: [number, number] = [2.137, 41.61];
const bravo: [number, number] = [2.1445, 41.6062];
const d = haversineM(alfa, bravo);
check('haversine Alfa-Bravo entre 500 y 1000 m', d > 500 && d < 1000, `${d.toFixed(0)} m`);
const line: [number, number][] = [alfa, [2.14, 41.608], bravo];
check('longitud polilinea > distancia directa', polylineLengthM(line) > d);
const mid = pointAtDistance(line, polylineLengthM(line) / 2);
check('punto medio dentro de la polilinea', !mid.atEnd);

// 4) Movimiento: ruta aproximada de ~1 km, a 3 km/h campo a traves.
//    1000 m a 3 km/h = 1200 s de juego.
const state = createInitialState();
check('estado inicial: 2 escuadras de 5', state.squads.length === 2 && state.squads.every((s) => s.soldiers.length === 5));
const squad = state.squads[0];
const dest: [number, number] = [2.147, 41.612];
const leg = fallbackLeg(squad.pos, dest);
check('plan B: ruta aproximada campo a traves', leg.source === 'aproximada' && leg.kind === 'campo');
check('plan B: duracion = distancia / 3 km/h', approx(leg.durationGameS, (leg.distanceM / 3000) * 3600, 1), `${leg.distanceM.toFixed(0)} m -> ${leg.durationGameS.toFixed(0)} s`);
setRoute(squad, [leg]);
check('escuadra en movimiento tras setRoute', squad.state === 'moving');
check('ETA inicial = duracion del tramo', approx(etaGameSeconds(state, squad), leg.durationGameS, 1));
advance(state, leg.durationGameS / 2);
check('a mitad de camino sigue moviendose', squad.state === 'moving');
check(
  'restan ~mitad de la distancia',
  approx(remainingDistanceM(squad), leg.distanceM / 2, leg.distanceM * 0.05),
  `${remainingDistanceM(squad).toFixed(0)} m de ${leg.distanceM.toFixed(0)} m`,
);
advance(state, leg.durationGameS / 2);
check('llega al destino y queda idle', squad.state === 'idle' && squad.route === null);
check(
  'posicion final = destino',
  approx(squad.pos[0], dest[0], 0.0001) && approx(squad.pos[1], dest[1], 0.0001),
);

// 5) Cadena de dos tramos: el tiempo se reparte entre tramos.
const state2 = createInitialState();
const s2 = state2.squads[1];
const legA = fallbackLeg(s2.pos, [2.15, 41.61]);
const legB = fallbackLeg([2.15, 41.61], [2.16, 41.615]);
setRoute(s2, [legA, legB]);
const total = routeSummary([legA, legB]);
check('resumen de 2 tramos suma distancias', approx(total.distanceM, legA.distanceM + legB.distanceM, 1));
advance(state2, legA.durationGameS + 10);
check('tras el primer tramo sigue en el segundo', s2.state === 'moving' && s2.legIndex === 1);
advance(state2, legB.durationGameS + 10);
check('completa la cadena de 2 tramos', s2.state === 'idle');

// 6) Determinismo del tick fijo: avanzar de golpe o en pasos pequenos
//    tiene que dar la misma posicion.
function runInSteps(stepS: number): [number, number] {
  const st = createInitialState();
  const sq = st.squads[0];
  setRoute(sq, [fallbackLeg(sq.pos, [2.16, 41.62])]);
  let left = 333;
  while (left > 0) {
    const s = Math.min(stepS, left);
    advance(st, s);
    left -= s;
  }
  return sq.pos;
}
const pBig = runInSteps(333);
const pSmall = runInSteps(0.5);
check(
  'tick fijo determinista (333 s de golpe = en pasos de 0,5 s)',
  approx(pBig[0], pSmall[0], 1e-9) && approx(pBig[1], pSmall[1], 1e-9),
);

// 7) Cancelar ruta deja la escuadra quieta donde esta.
const state3 = createInitialState();
const s3 = state3.squads[0];
setRoute(s3, [fallbackLeg(s3.pos, [2.16, 41.62])]);
advance(state3, 100);
const posBefore = [...s3.pos];
cancelRoute(s3);
advance(state3, 1000);
check(
  'cancelar ruta: no se mueve mas',
  s3.state === 'idle' && s3.pos[0] === posBefore[0] && s3.pos[1] === posBefore[1],
);

// 8) OSRM en vivo (si hay red): ruta a pie real en Sentmenat.
//    No es un fallo del test si no hay red: se informa y se sigue.
try {
  const url = `https://router.project-osrm.org/route/v1/foot/2.137,41.61;2.1445,41.6062?overview=full&geometries=geojson`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const data = (await res.json()) as { code?: string; routes?: Array<{ distance: number }> };
  if (res.ok && data.code === 'Ok' && data.routes?.[0]) {
    console.log(`PASS OSRM en vivo: ruta a pie ${data.routes[0].distance.toFixed(0)} m en Sentmenat`);
  } else {
    console.log(`INFO OSRM en vivo no disponible (HTTP ${res.status}, code ${data.code ?? '?'}) — el plan B local cubre el fallo`);
  }
} catch (err) {
  console.log(`INFO OSRM en vivo no disponible (${err instanceof Error ? err.message : String(err)}) — el plan B local cubre el fallo`);
}

if (failures > 0) {
  console.log(`\n${failures} FALLO(S)`);
  process.exit(1);
}
console.log('\nTodos los checks de simulacion pasaron.');
