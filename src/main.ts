import { Map, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createBeaconLayer, SENTMENAT } from './three-layer';
// El worker de MapLibre NO se empaqueta dentro del bundle de Vite: por
// defecto MapLibre lo busca en ./maplibre-gl-worker.mjs junto al modulo,
// y en la build de produccion esa URL es ./assets/maplibre-gl-worker.mjs,
// que no existe (404). Sin worker las teselas vectoriales nunca se
// procesan: el estilo pinta su fondo pero no llega ninguna calle ni
// edificio y el evento 'load' no se dispara jamas. Por eso el mapa se
// veia negro. Con ?url Vite copia el worker a dist/ y setWorkerUrl le
// dice a MapLibre donde esta de verdad.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);

// ---------------------------------------------------------------------------
// GUERRILLA SPAIN - Fase 1: mapa
// Mapa real de Espana con MapLibre GL JS + OpenStreetMap, edificios
// extruidos y una capa three.js de prueba (baliza 3D en Sentmenat).
// Sin unidades, sin combate, sin economia: eso llega en fases posteriores.
// ---------------------------------------------------------------------------

// Estilo vectorial gratuito, sin clave: OpenFreeMap "dark".
// Se eligio frente a los demotiles de MapLibre porque es un estilo
// completo y mantenido (47 capas, teselas vectoriales del planeta OSM),
// con fondo oscuro tactico y carreteras diferenciadas por tipo.
// URL verificada (HTTP 200): https://tiles.openfreemap.org/styles/dark
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
// Estilo de reserva (misma fuente de teselas, estilo claro) por si el
// principal falla: se activa solo si el mapa no termina de cargar.
const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Sentmenat, Barcelona: punto de inicio de la guerrilla.
const START_CENTER: [number, number] = SENTMENAT;
const START_ZOOM = 13.5;

const map = new Map({
  container: 'map',
  style: STYLE_URL,
  center: START_CENTER,
  zoom: START_ZOOM,
  minZoom: 4,
  // Zoom 20 permite acercarse a unos 15 m sobre la calle.
  maxZoom: 20,
  pitch: 0,
  maxPitch: 60,
  attributionControl: { compact: true },
});

map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');

const readout = document.getElementById('readout') as HTMLDivElement;
const statusEl = document.getElementById('map-status') as HTMLDivElement | null;

function setStatus(text: string, isError = false): void {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.classList.toggle('is-error', isError);
  statusEl.classList.toggle('is-ok', !isError);
}

function updateReadout(): void {
  const c = map.getCenter();
  readout.textContent =
    `Sentmenat ${c.lat.toFixed(4)}, ${c.lng.toFixed(4)} · zoom ${map.getZoom().toFixed(1)}`;
}

map.on('move', updateReadout);

// --- Extras del mapa (extrusion + baliza 3D) --------------------------------
// Se anaden cuando el estilo esta listo. Protegidos con try/catch y con
// comprobacion de duplicados: si algo falla aqui (por ejemplo la capa
// three.js), el mapa base debe seguir funcionando y el error tiene que
// verse en pantalla, no romper el bucle de render de MapLibre.
function addMapExtras(): void {
  try {
    addBuildingExtrusion();
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir la extrusion de edificios:', err);
    setStatus(`Error en edificios 3D: ${err instanceof Error ? err.message : String(err)}`, true);
  }
  try {
    if (!map.getLayer('three-beacon')) {
      map.addLayer(createBeaconLayer());
    }
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir la baliza 3D:', err);
    setStatus(`Error en la baliza 3D: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

map.on('load', () => {
  updateReadout();
  setStatus('Mapa listo · Sentmenat');
  addMapExtras();
});

// Tras un cambio de estilo (reserva) hay que volver a anadir los extras,
// porque setStyle elimina las capas personalizadas.
map.on('style.load', () => {
  if (map.loaded()) addMapExtras();
});

map.on('idle', () => {
  if (map.loaded()) setStatus('Mapa listo · Sentmenat');
});

// Errores visibles en la propia pagina, no solo en consola: en el movil
// del usuario no hay consola, asi que el diagnostico tiene que verse aqui.
map.on('error', (e) => {
  const msg = e.error instanceof Error ? e.error.message : String(e.error ?? 'error desconocido');
  console.error('[GUERRILLA SPAIN] Error del mapa:', e.error);
  setStatus(`Error del mapa: ${msg}`, true);
});

// Si el mapa no termina de cargar en 15 s (por ejemplo, el estilo o las
// teselas no responden), avisar en pantalla y probar con el estilo de
// reserva. Solo se intenta una vez.
let fallbackTried = false;
window.setTimeout(() => {
  if (map.loaded() || fallbackTried) return;
  fallbackTried = true;
  console.warn('[GUERRILLA SPAIN] El mapa no termino de cargar en 15 s; probando estilo de reserva.');
  setStatus('El mapa no termina de cargar, probando estilo de reserva…', true);
  map.once('style.load', () => {
    setStatus('Mapa cargado con estilo de reserva');
    addMapExtras();
  });
  map.setStyle(FALLBACK_STYLE_URL);
}, 15000);

// --- Edificios extruidos ----------------------------------------------------
// El estilo OpenFreeMap ya trae una capa "building" plana. Encima anadimos
// una capa fill-extrusion con la misma fuente (openmaptiles / building).
// Altura: se usa render_height si existe; si no, building:levels x 3 m;
// si tampoco hay plantas, se estima 7 m (planta baja + 1 planta).
// LIMITACION CONOCIDA: OSM no tiene altura ni plantas en la mayoria de
// edificios de pueblos como Sentmenat, asi que casi todo se extruye con
// la estimacion de 7 m. La huella es real; la altura, estimada.
function addBuildingExtrusion(): void {
  const existing = map.getLayer('building');
  if (!existing) {
    console.warn('[GUERRILLA SPAIN] El estilo no trae capa "building"; sin extrusion.');
    return;
  }
  if (map.getLayer('building-3d')) return;
  map.addLayer(
    {
      id: 'building-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': '#2b313c',
        'fill-extrusion-opacity': 0.92,
        'fill-extrusion-base': [
          'case',
          ['has', 'render_min_height'],
          ['get', 'render_min_height'],
          0,
        ],
        'fill-extrusion-height': [
          'case',
          ['has', 'render_height'],
          ['get', 'render_height'],
          ['case',
            ['has', 'building:levels'],
            ['*', ['to-number', ['get', 'building:levels']], 3],
            7,
          ],
        ],
        'fill-extrusion-vertical-gradient': true,
      },
    },
    // Colocar la extrusion justo antes de la capa de edificios plana,
    // para que las etiquetas sigan por encima.
    'building',
  );
}

// --- Boton "centrar en Sentmenat" ------------------------------------------
document.getElementById('btn-center')?.addEventListener('click', () => {
  map.flyTo({ center: START_CENTER, zoom: START_ZOOM, pitch: 0, essential: true });
});

// --- PWA: service worker (solo en produccion) ------------------------------
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[GUERRILLA SPAIN] No se pudo registrar el service worker:', err);
    });
  });
}
