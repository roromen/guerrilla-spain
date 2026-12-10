import { Map, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createWorldLayer, SENTMENAT } from './three-layer';
// El worker de MapLibre NO se empaqueta dentro del bundle de Vite: por
// defecto MapLibre lo busca en ./maplibre-gl-worker.mjs junto al modulo,
// y en la build de produccion esa URL es ./assets/maplibre-gl-worker.mjs,
// que no existe (404). Sin worker las teselas vectoriales nunca se
// procesan: el estilo pinta su fondo pero no llega ninguna calle ni
// edificio y el evento 'load' no se dispara jamas. Por eso el mapa se
// veia negro en la Fase 1. Con ?url Vite copia el worker a dist/ y
// setWorkerUrl le dice a MapLibre donde esta de verdad.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { BALANCE, type SpeedMultiplier } from './data/balance';
import {
  advance,
  cancelRoute,
  createInitialState,
  etaGameSeconds,
  remainingDistanceM,
  setRoute,
  type GameState,
  type Squad,
} from './sim/engine';
import { getRoute, routeSummary, type RouteLeg } from './sim/routing';
import { formatDistance, formatGameDuration } from './sim/time';
import { haversineM, pointAtDistance, type LngLat } from './sim/geo';

setWorkerUrl(workerUrl);

// ---------------------------------------------------------------------------
// GUERRILLA SPAIN - Fase 2: unidades y movimiento
// Mapa real de Espana (Fase 1) + simulacion con tick fijo, tiempo de juego
// con pausa y multiplicadores, 2 escuadras en Sentmenat con LOD 3D,
// seleccion y movimiento por carreteras reales (OSRM, con plan B local).
// Sin combate, sin economia, sin niebla: eso llega en fases posteriores.
// ---------------------------------------------------------------------------

// Estilo vectorial gratuito, sin clave: OpenFreeMap "dark".
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
// Estilo de reserva por si el principal falla.
const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Sentmenat, Barcelona: punto de inicio de la guerrilla.
const START_CENTER: [number, number] = SENTMENAT;
const START_ZOOM = 13.5;

// --- Estado del juego (simulacion, separada del render) --------------------
const state: GameState = createInitialState();
let selectedId: string | null = null;
/** Destinos pendientes de confirmar (waypoints), en orden. */
let pendingWaypoints: LngLat[] = [];
/** Tramos de la ruta pendiente (preview), o null si no hay. */
let pendingLegs: RouteLeg[] | null = null;
/** true mientras se esta calculando la ruta pendiente con OSRM. */
let pendingComputing = false;
/** Modo "anadir waypoint" (movil): los toques anaden waypoints en vez de
 *  sustituir el destino. En PC lo mismo se hace con Shift + clic. */
let waypointMode = false;

const selectedSquad = (): Squad | null =>
  state.squads.find((s) => s.id === selectedId) ?? null;

// --- Mapa -------------------------------------------------------------------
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
const clockEl = document.getElementById('game-clock') as HTMLDivElement;
const panel = document.getElementById('unit-panel') as HTMLElement;
const panelName = document.getElementById('panel-name') as HTMLElement;
const panelBody = document.getElementById('panel-body') as HTMLDivElement;
const panelRoute = document.getElementById('panel-route') as HTMLDivElement;
const panelHint = document.getElementById('panel-hint') as HTMLDivElement;
const btnConfirm = document.getElementById('btn-confirm') as HTMLButtonElement;
const btnCancelRoute = document.getElementById('btn-cancel-route') as HTMLButtonElement;
const btnWaypoint = document.getElementById('btn-waypoint') as HTMLButtonElement;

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

// --- Extras del mapa (extrusion + capa 3D + lineas de ruta) ----------------
// Se anaden cuando el estilo esta listo. Protegidos con try/catch y con
// comprobacion de duplicados: si algo falla aqui, el mapa base debe seguir
// funcionando y el error tiene que verse en pantalla.
function addMapExtras(): void {
  try {
    addBuildingExtrusion();
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir la extrusion de edificios:', err);
    setStatus(`Error en edificios 3D: ${err instanceof Error ? err.message : String(err)}`, true);
  }
  try {
    if (!map.getLayer('three-world')) {
      map.addLayer(createWorldLayer(() => state.squads, () => selectedId));
    }
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir la capa 3D:', err);
    setStatus(`Error en la capa 3D: ${err instanceof Error ? err.message : String(err)}`, true);
  }
  try {
    addRouteLayers();
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir las lineas de ruta:', err);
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

// Si el mapa no termina de cargar en 15 s, avisar en pantalla y probar
// con el estilo de reserva. Solo se intenta una vez.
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

// --- Edificios extruidos (Fase 1) ------------------------------------------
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
    'building',
  );
}

// --- Lineas de ruta en el mapa ----------------------------------------------
// 'route-active': ruta que esta siguiendo cada escuadra en movimiento.
// 'route-preview': ruta pendiente de confirmar (discontinua).
function addRouteLayers(): void {
  if (!map.getSource('route-active')) {
    map.addSource('route-active', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'route-active',
      type: 'line',
      source: 'route-active',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 4,
        'line-opacity': 0.9,
      },
    });
  }
  if (!map.getSource('route-preview')) {
    map.addSource('route-preview', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'route-preview',
      type: 'line',
      source: 'route-preview',
      paint: {
        'line-color': '#ffffff',
        'line-width': 3,
        'line-dasharray': [2, 1.5],
        'line-opacity': 0.9,
      },
    });
  }
}

function remainingLegPoints(leg: RouteLeg, travelledM: number): LngLat[] {
  if (travelledM <= 0) return leg.points;
  // Punto actual dentro del tramo + vertices que aun quedan por delante.
  const at = pointAtDistance(leg.points, travelledM);
  const kept: LngLat[] = [at.point];
  let walked = 0;
  for (let i = 1; i < leg.points.length; i++) {
    walked += haversineM(leg.points[i - 1], leg.points[i]);
    if (walked > travelledM) kept.push(leg.points[i]);
  }
  return kept;
}

function refreshRouteLines(): void {
  const active = map.getSource('route-active') as
    | { setData: (data: unknown) => void }
    | undefined;
  if (active) {
    const features = state.squads
      .filter((s) => s.route && s.state === 'moving')
      .map((s) => {
        const coords: LngLat[] = [s.pos];
        const route = s.route;
        if (route) {
          for (let i = s.legIndex; i < route.length; i++) {
            const leg = route[i];
            const pts =
              i === s.legIndex ? remainingLegPoints(leg, s.legTravelledM) : leg.points;
            // El primer punto de cada tramo es la posicion actual (o el
            // final del tramo anterior): evitar duplicados.
            for (const p of pts.slice(1)) coords.push(p);
          }
        }
        return {
          type: 'Feature' as const,
          properties: { color: s.color },
          geometry: { type: 'LineString' as const, coordinates: coords },
        };
      });
    active.setData({ type: 'FeatureCollection', features });
  }
  const preview = map.getSource('route-preview') as
    | { setData: (data: unknown) => void }
    | undefined;
  if (preview) {
    const coords: LngLat[] = [];
    const squad = selectedSquad();
    if (pendingLegs && squad) {
      coords.push(squad.pos);
      for (const leg of pendingLegs) {
        for (const p of leg.points.slice(1)) coords.push(p);
      }
    }
    preview.setData({
      type: 'FeatureCollection',
      features:
        coords.length > 1
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: coords },
              },
            ]
          : [],
    });
  }
}

// --- Seleccion y ordenes ----------------------------------------------------
function selectSquad(id: string | null): void {
  selectedId = id;
  pendingWaypoints = [];
  pendingLegs = null;
  setWaypointMode(false);
  refreshRouteLines();
  updatePanel();
}

function setWaypointMode(on: boolean): void {
  waypointMode = on;
  btnWaypoint.setAttribute('aria-pressed', String(on));
  updatePanel();
}

/** Calcula la ruta pendiente desde la escuadra seleccionada y la dibuja. */
async function computePreview(autoConfirm: boolean): Promise<void> {
  const squad = selectedSquad();
  if (!squad || pendingWaypoints.length === 0) return;
  pendingComputing = true;
  updatePanel();
  const requestId = pendingWaypoints.join('|');
  const legs = await getRoute(
    squad.pos,
    pendingWaypoints.slice(0, -1),
    pendingWaypoints[pendingWaypoints.length - 1],
  );
  // Si el usuario cambio el destino mientras se calculaba, descartar.
  if (pendingWaypoints.join('|') !== requestId) return;
  pendingLegs = legs;
  pendingComputing = false;
  refreshRouteLines();
  updatePanel();
  if (autoConfirm) confirmRoute();
}

function confirmRoute(): void {
  const squad = selectedSquad();
  if (!squad || !pendingLegs) return;
  setRoute(squad, pendingLegs);
  pendingWaypoints = [];
  pendingLegs = null;
  refreshRouteLines();
  updatePanel();
}

map.on('click', (e) => {
  // 1) ¿Se ha tocado una escuadra? (distancia en pantalla al centro).
  let best: Squad | null = null;
  let bestDist: number = BALANCE.selectionHitRadiusPx;
  for (const squad of state.squads) {
    const p = map.project(squad.pos);
    const d = Math.hypot(p.x - e.point.x, p.y - e.point.y);
    if (d < bestDist) {
      bestDist = d;
      best = squad;
    }
  }
  if (best) {
    selectSquad(best.id);
    return;
  }
  // 2) Si hay una escuadra seleccionada, el toque marca destino.
  const squad = selectedSquad();
  if (!squad) return;
  const dest: LngLat = [e.lngLat.lng, e.lngLat.lat];
  const shift = (e.originalEvent as MouseEvent).shiftKey;
  if (pendingWaypoints.length > 0 && (shift || waypointMode)) {
    pendingWaypoints.push(dest);
  } else {
    pendingWaypoints = [dest];
  }
  void computePreview(false);
});

// Clic derecho en PC: ordenar mover directamente (sin confirmar).
map.on('contextmenu', (e) => {
  e.originalEvent.preventDefault();
  const squad = selectedSquad();
  if (!squad) return;
  pendingWaypoints = [[e.lngLat.lng, e.lngLat.lat]];
  void computePreview(true);
});

// --- Panel de unidad --------------------------------------------------------
function updatePanel(): void {
  const squad = selectedSquad();
  if (!squad) {
    panelName.textContent = 'Ninguna unidad seleccionada';
    panelBody.textContent = `2 escuadras en Sentmenat: Escuadra Alfa y Escuadra Bravo (${BALANCE.squads.size} soldados cada una).`;
    panelRoute.hidden = true;
    btnConfirm.disabled = true;
    btnCancelRoute.disabled = true;
    panelHint.textContent =
      'Toca una escuadra para seleccionarla. Con una escuadra seleccionada, toca el mapa para marcar el destino y confirma la ruta.';
    return;
  }
  panelName.textContent = squad.name;
  const moving = squad.state === 'moving';
  const eta = etaGameSeconds(squad);
  panelBody.textContent =
    `${squad.soldiers.length} soldados · ` +
    `${squad.soldiers.map((s) => s.role).join(', ')} · ` +
    (moving
      ? `Moviéndose · quedan ${formatDistance(remainingDistanceM(squad))} · ETA ${formatGameDuration(eta)} de juego`
      : 'En posición · sin órdenes de movimiento');
  if (pendingComputing) {
    panelRoute.hidden = false;
    panelRoute.textContent = 'Calculando ruta por carretera…';
  } else if (pendingLegs) {
    const summary = routeSummary(pendingLegs);
    const via =
      pendingWaypoints.length > 1
        ? ` · ${pendingWaypoints.length - 1} waypoint(s)`
        : '';
    panelRoute.hidden = false;
    panelRoute.innerHTML =
      `Ruta pendiente: ${formatDistance(summary.distanceM)} · ` +
      `ETA ${formatGameDuration(summary.durationGameS)} de juego${via} · ` +
      (summary.source === 'osrm'
        ? 'por carretera (OSRM)'
        : '<span class="approx">ruta aproximada (OSRM no disponible)</span>');
  } else {
    panelRoute.hidden = true;
  }
  btnConfirm.disabled = !pendingLegs || pendingComputing;
  btnCancelRoute.disabled = !moving;
  panelHint.textContent = waypointMode
    ? 'Modo waypoint: cada toque añade un punto a la ruta pendiente. Pulsa “＋ Waypoint” otra vez para salir del modo.'
    : 'Toca el mapa para marcar el destino (Shift + clic o modo Waypoint para añadir puntos intermedios). Clic derecho ordena mover directamente.';
}

btnConfirm.addEventListener('click', confirmRoute);
btnCancelRoute.addEventListener('click', () => {
  const squad = selectedSquad();
  if (!squad) return;
  cancelRoute(squad);
  refreshRouteLines();
  updatePanel();
});
btnWaypoint.addEventListener('click', () => setWaypointMode(!waypointMode));
document.getElementById('panel-close')?.addEventListener('click', () => {
  selectSquad(null);
  panel.hidden = true;
});

// --- Boton "centrar en Sentmenat" ------------------------------------------
document.getElementById('btn-center')?.addEventListener('click', () => {
  map.flyTo({ center: START_CENTER, zoom: START_ZOOM, pitch: 0, essential: true });
});

// --- Controles de velocidad del tiempo --------------------------------------
const speedButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('.speed-btn'),
);
function setSpeed(speed: SpeedMultiplier): void {
  state.clock.speed = speed;
  for (const btn of speedButtons) {
    btn.classList.toggle('active', Number(btn.dataset.speed) === speed);
  }
}
for (const btn of speedButtons) {
  btn.addEventListener('click', () => {
    setSpeed(Number(btn.dataset.speed) as SpeedMultiplier);
  });
}

// --- Bucle principal: tick fijo de simulacion + refresco de UI --------------
let lastFrameMs = performance.now();
let lastPanelMs = 0;
function frame(nowMs: number): void {
  const dtRealS = Math.min(0.25, Math.max(0, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;
  const gameSeconds = state.clock.gameSecondsForRealSeconds(dtRealS);
  if (gameSeconds > 0) advance(state, gameSeconds);
  clockEl.textContent = state.clock.label;
  // La UI del panel y las lineas de ruta se refrescan 4 veces por segundo:
  // suficiente para ver moverse las unidades y el ETA sin repintar el DOM
  // en cada frame.
  if (nowMs - lastPanelMs > 250) {
    lastPanelMs = nowMs;
    updatePanel();
    refreshRouteLines();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
updatePanel();

// --- PWA: service worker (solo en produccion) ------------------------------
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[GUERRILLA SPAIN] No se pudo registrar el service worker:', err);
    });
  });
}
