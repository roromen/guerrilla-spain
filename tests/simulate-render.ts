// Test headless de los tamanos visuales de las unidades (sin DOM ni navegador).
// Regresion del bug "las escuadras existen pero no se ven": todo se
// dibujaba a escala real (soldado 1,5 m = 0,15 px a zoom 13,5).
//   ../../node_modules/.bin/esbuild tests/simulate-render.ts --bundle \
//     --platform=node --format=esm --outfile=/tmp/gs-render-test.mjs
//   node /tmp/gs-render-test.mjs
import {
  FORMATION_OFFSETS_PX,
  UNIT_VISUAL_PX,
  metersPerPixel,
  pxToMeters,
  soldierHeightM,
  vehicleScaleFactor,
} from '../src/sim/unit-visual';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else { failures++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function approx(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

const LAT = 41.61;
// A zoom 13,5, 1 m son ~0,1 px (el bug): lo viejo era invisible.
check('zoom 13,5: 1 m = 0,1 px aprox', approx(metersPerPixel(13.5, LAT), 10.1, 0.2), `${metersPerPixel(13.5, LAT).toFixed(2)} m/px`);
check('zoom 17,5: 1 m = 1,6 px aprox', approx(metersPerPixel(17.5, LAT), 0.63, 0.05), `${metersPerPixel(17.5, LAT).toFixed(2)} m/px`);
// Lo viejo: soldado 1,5 m a zoom 13,5 = 0,15 px; disco 16 m = 1,6 px.
check('bug viejo: soldado 1,5 m a zoom 13,5 < 1 px', 1.5 / metersPerPixel(13.5, LAT) < 1);
check('bug viejo: disco 16 m a zoom 13,5 < 2 px', 16 / metersPerPixel(13.5, LAT) < 2);
// Lo nuevo: tamanos en px de pantalla, constantes a cualquier zoom.
for (const zoom of [12, 13.5, 15.5, 17.5, 20]) {
  const iconPx = pxToMeters(UNIT_VISUAL_PX.iconDiameter, zoom, LAT) / metersPerPixel(zoom, LAT);
  check(`icono mide 56 px a zoom ${zoom}`, approx(iconPx, 56, 0.01), `${iconPx.toFixed(1)} px`);
  const discPx = pxToMeters(UNIT_VISUAL_PX.formationRadius * 2, zoom, LAT) / metersPerPixel(zoom, LAT);
  check(`disco de formacion mide 60 px a zoom ${zoom}`, approx(discPx, 60, 0.01), `${discPx.toFixed(1)} px`);
  // Los munecos solo se dibujan a partir de zoom 15,5: por debajo no
  // se comprueba su tamano en pantalla.
  if (zoom >= 15.5) {
    const hPx = soldierHeightM(zoom, LAT) / metersPerPixel(zoom, LAT);
    check(`muneco mide entre 3 y 28 px a zoom ${zoom}`, hPx >= 3 && hPx <= 28, `${hPx.toFixed(1)} px`);
  }
}
check('muneco a zoom 17,5 mide ~26 px', approx(soldierHeightM(17.5, LAT) / metersPerPixel(17.5, LAT), 26, 1));
check('muneco con tope: a zoom 15,5 no es un gigante de 65 m', soldierHeightM(15.5, LAT) <= 18, `${soldierHeightM(15.5, LAT).toFixed(1)} m`);
check('muneco con minimo: a zoom 20 mide al menos 3 m', soldierHeightM(20, LAT) >= 3, `${soldierHeightM(20, LAT).toFixed(1)} m`);
check('formacion: 8 offsets en px, el primero es el centro', FORMATION_OFFSETS_PX.length === 8 && FORMATION_OFFSETS_PX[0][0] === 0 && FORMATION_OFFSETS_PX[0][1] === 0);
check('vehiculo: factor >= 1 y <= 6', vehicleScaleFactor(13.5, LAT) >= 1 && vehicleScaleFactor(13.5, LAT) <= 6 && vehicleScaleFactor(20, LAT) === 1);

if (failures > 0) { console.log(`\n${failures} FALLO(S)`); process.exit(1); }
console.log('\nTodos los checks de render pasaron.');
