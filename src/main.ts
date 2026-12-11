import { Map, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createWorldLayer, SENTMENAT } from './three-layer';
import {
  datumAgeHours,
  deployObserver,
  infiltrateSpy,
  isDatumStale,
  isVisible,
  recallObserver,
  spyCoversZone,
  visionSources,
} from './sim/fog';
import {
  alertLabel,
  alertLevel,
  globalAlertLevel,
  resolveAllPendingRoutes,
  setEnemyRoute,
  type EnemyUnit,
} from './sim/enemy';
import { BALANCE, type SpeedMultiplier } from './data/balance';
// El worker de MapLibre NO se empaqueta dentro del bundle de Vite: por
// defecto MapLibre lo busca en ./maplibre-gl-worker.mjs junto al modulo,
// y en la build de produccion esa URL es ./assets/maplibre-gl-worker.mjs,
// que no existe (404). Sin worker las teselas vectoriales nunca se
// procesan: el estilo pinta su fondo pero no llega ninguna calle ni
// edificio y el evento 'load' no se dispara jamas. Por eso el mapa se
// veia negro en la Fase 1. Con ?url Vite copia el worker a dist/ y
// setWorkerUrl le dice a MapLibre donde esta de verdad.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  advance,
  cancelRoute,
  createInitialState,
  effectiveSpeedKmh,
  etaGameSeconds,
  remainingDistanceM,
  setRoute,
  type GameState,
  type Squad,
} from './sim/engine';
import {
  assignVehicle,
  createSquadFromTemplate,
  mergeSquads,
  moveOrgNode,
  moveSoldier,
  renameNode,
  setLeader,
  setSoldierRank,
  setSoldierRole,
  simulateCasualty,
  splitSquad,
  unassignVehicle,
} from './sim/org';
import { getRoute, routeSummary, type RouteLeg } from './sim/routing';
import { formatDistance, formatGameDuration } from './sim/time';
import { haversineM, pointAtDistance, type LngLat } from './sim/geo';
import { drawFlag, type FlagSpec, type FlagStroke } from './sim/identity';
import {
  assignGarrison,
  buyVehicle,
  destroyProp,
  recruitSoldier,
  repairProp,
  resupplySquad,
  routeViaPlayerRoad,
  startProp,
  startRoad,
  totalSupplies,
  type PropType,
} from './sim/economy';
import { loadSettings, saveSettings, type GameSettings } from './sim/settings';

setWorkerUrl(workerUrl);

// ---------------------------------------------------------------------------
// GUERRILLA SPAIN - Fases 4 y 5: identidad, construccion y economia
// Mapa claro (zonas verdes y agua azules) + simulacion con tick fijo,
// tiempo de juego, 2 escuadras en Sentmenat con LOD 3D, seleccion y
// movimiento por carreteras reales (OSRM, con plan B local), jerarquia
// editable, roles, rangos, plantillas y vehiculos con asientos.
// Nuevo en Fases 4 y 5: menu principal de juego, configuracion,
// identidad y editor de bandera, modo construccion (props y caminos
// nuevos), suministros con almacenes, apoyo popular y reclutamiento.
// Sin combate ni enemigo: eso llega en las Fases 7 y 8.
// ---------------------------------------------------------------------------

// Estilo vectorial gratuito, sin clave: OpenFreeMap "liberty" (claro:
// fondo crema, parques y bosques en verde, agua en azul, carreteras bien
// diferenciadas). El usuario pidio dejar atras el estilo oscuro, que se
// veia todo negro en general.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
// Estilo de reserva por si el principal falla (tambien claro).
const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';

// Sentmenat, Barcelona: punto de inicio de la guerrilla.
const START_CENTER: [number, number] = SENTMENAT;
const START_ZOOM = 13.5;

// --- Estado del juego (simulacion, separada del render) --------------------
// `let` y no `const`: "Nueva partida" vuelve a crear el estado desde cero.
let state: GameState = createInitialState();
let settings: GameSettings = loadSettings();
let selectedId: string | null = null;
/** true si el usuario cerro el panel de unidad a mano: no volver a
 *  abrirlo solo hasta que seleccione otra escuadra. Sin esto, el panel
 *  de unidad nunca se mostraba: updatePanel() lo rellenaba pero jamas
 *  quitaba el atributo hidden, asi que seleccionar una escuadra no
 *  abria ningun panel ni se veia resaltado. */
let panelDismissed = false;
/** Destinos pendientes de confirmar (waypoints), en orden. */
let pendingWaypoints: LngLat[] = [];
/** Tramos de la ruta pendiente (preview), o null si no hay. */
let pendingLegs: RouteLeg[] | null = null;
/** true mientras se esta calculando la ruta pendiente con OSRM. */
let pendingComputing = false;
/** Modo "anadir waypoint" (movil): los toques anaden waypoints en vez de
 *  sustituir el destino. En PC lo mismo se hace con Shift + clic. */
let waypointMode = false;
/** Modo construccion (Fase 4): el prop elegido que se va a colocar. */
let buildType: PropType | null = null;
/** Modo camino nuevo: puntos del trazado en curso. */
let roadMode = false;
let roadDraft: LngLat[] = [];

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
      map.addLayer(
        createWorldLayer(
          () => state.squads,
          () => selectedId,
          () => state.vehicles,
          () => state.props,
          () => state.identity,
          () => state.enemy.units,
          // Niebla de guerra (Fase 6): el enemigo solo se dibuja si una
          // de tus fuentes de vision lo ve; con la niebla desactivada en
          // Configuracion se ve todo.
          () =>
            settings.fogEnabled
              ? new Set(
                  state.enemy.units
                    .filter((u) => isVisible(state, u.pos))
                    .map((u) => u.id),
                )
              : new Set(state.enemy.units.map((u) => u.id)),
        ),
      );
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
  try {
    addPlayerRoadLayers();
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir las lineas de caminos propios:', err);
  }
  try {
    addFogLayers();
  } catch (err) {
    console.error('[GUERRILLA SPAIN] No se pudo anadir la capa de niebla:', err);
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

// --- Edificios extruidos (Fase 1, adaptado al estilo claro en Fase 3) -----
// El estilo liberty ya trae su propia capa 'building-3d', pero sin altura
// de reserva: los edificios sin render_height quedarian planos (altura 0).
// Se oculta la del estilo y se anade la nuestra ('gs-building-3d') con la
// misma expresion de alturas de la Fase 1 (render_height, si no levels x
// 3 m, si no 7 m) y un color gris azulado que se lee bien sobre el mapa
// claro. Si el estilo no trae capa 'building', no hay nada que extruir.
function addBuildingExtrusion(): void {
  const existing = map.getLayer('building');
  if (!existing) {
    console.warn('[GUERRILLA SPAIN] El estilo no trae capa "building"; sin extrusion.');
    return;
  }
  if (map.getLayer('building-3d')) {
    try {
      map.setLayoutProperty('building-3d', 'visibility', 'none');
    } catch {
      // Si no se puede ocultar, se sigue: nuestra capa va encima.
    }
  }
  if (map.getLayer('gs-building-3d')) return;
  map.addLayer(
    {
      id: 'gs-building-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-extrusion-color': '#7c8694',
        'fill-extrusion-opacity': 0.85,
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

// --- Niebla de guerra (Fase 6): capa oscura con agujeros de vision ------
// Un unico poligono que cubre todo el mapa visible, con un agujero circular
// por cada fuente de vision (escuadras, observadores, checkpoints y
// edificios propios, mas un circulo grande por cada ciudad con espia
// informante). Los ultimos datos conocidos se marcan con un circulo
// fantasma y su antiguedad. La capa se refresca 2 veces por segundo.
const FOG_BBOX: LngLat[] = [
  [1.4, 41.1],
  [3.0, 41.1],
  [3.0, 42.0],
  [1.4, 42.0],
  [1.4, 41.1],
];

function visionCircle(pos: LngLat, radiusM: number): LngLat[] {
  const pts: LngLat[] = [];
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((pos[1] * Math.PI) / 180));
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    pts.push([pos[0] + Math.cos(a) * dLng, pos[1] + Math.sin(a) * dLat]);
  }
  return pts;
}

function addFogLayers(): void {
  if (!map.getSource('fog-mask')) {
    map.addSource('fog-mask', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'fog-mask',
      type: 'fill',
      source: 'fog-mask',
      paint: { 'fill-color': '#0d1117', 'fill-opacity': 0.55 },
    });
  }
  if (!map.getSource('fog-ghosts')) {
    map.addSource('fog-ghosts', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'fog-ghosts',
      type: 'circle',
      source: 'fog-ghosts',
      paint: {
        'circle-radius': 14,
        'circle-color': '#8b949e',
        'circle-opacity': 0.5,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#e6edf3',
      },
    });
    map.addLayer({
      id: 'fog-ghosts-label',
      type: 'symbol',
      source: 'fog-ghosts',
      layout: {
        'text-field': ['get', 'label'],
        'text-size': 11,
        'text-offset': [0, 1.6],
        'text-anchor': 'top',
      },
      paint: { 'text-color': '#e6edf3', 'text-halo-color': '#0d1117', 'text-halo-width': 2 },
    });
  }
}

function refreshFogOverlay(): void {
  const mask = map.getSource('fog-mask') as
    | { setData: (data: unknown) => void }
    | undefined;
  const ghosts = map.getSource('fog-ghosts') as
    | { setData: (data: unknown) => void }
    | undefined;
  if (!mask || !ghosts) return;
  if (!settings.fogEnabled) {
    mask.setData({ type: 'FeatureCollection', features: [] });
    ghosts.setData({ type: 'FeatureCollection', features: [] });
    return;
  }
  const holes: LngLat[][] = visionSources(state).map((s) => visionCircle(s.pos, s.radiusM));
  // Ciudad con espia informante: circulo grande que la desbloquea entera.
  for (const spy of state.fog.spies) {
    if (spy.status !== 'informante') continue;
    const zone = state.zones.find((z) => z.id === spy.zoneId);
    if (zone) holes.push(visionCircle(zone.pos, 4500));
  }
  mask.setData({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [FOG_BBOX, ...holes] },
      },
    ],
  });
  ghosts.setData({
    type: 'FeatureCollection',
    features: Object.values(state.fog.lastSeen).map((d) => ({
      type: 'Feature' as const,
      properties: {
        label: `${d.label} · hace ${datumAgeHours(state, d).toFixed(0)} h${isDatumStale(state, d) ? ' (puede estar desfasado)' : ''}`,
      },
      geometry: { type: 'Point' as const, coordinates: d.pos },
    })),
  });
}

// --- Rutas enemigas por carretera (Fase 7) ----------------------------------
// Cuando una unidad enemiga necesita desplazarse (investigar, asaltar,
// volver a su base), la UI le calcula la ruta con OSRM; si OSRM falla, el
// plan B local (linea recta). Un mapa de promesas en curso evita pedir la
// misma ruta dos veces.
const enemyRouteInflight = new Set<string>();
function resolveEnemyRoutes(): void {
  for (const unit of state.enemy.units) {
    if (!unit.routePending || !unit.target) continue;
    if (enemyRouteInflight.has(unit.id)) continue;
    enemyRouteInflight.add(unit.id);
    const target = unit.target;
    getRoute(unit.pos, [], target, {
      roadKmh: BALANCE.enemy.reactionSpeedKmh,
      offRoadKmh: BALANCE.enemy.reactionSpeedKmh,
    })
      .then((legs) => setEnemyRoute(unit, legs))
      .catch(() => {
        // OSRM no respondio: plan B local para esa unidad.
        resolveAllPendingRoutes(state);
      })
      .finally(() => enemyRouteInflight.delete(unit.id));
  }
}

// --- Toasts de eventos (Fase 6: pulido) -------------------------------------
// Los eventos que genera el motor (recluta listo, observador descubierto,
// checkpoint terminado...) se muestran como avisos que desaparecen solos.
function showToast(text: string, kind: 'info' | 'alert' | 'enemy' | 'recruit' | 'build'): void {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = text;
  box.appendChild(el);
  window.setTimeout(() => el.classList.add('toast-out'), 4200);
  window.setTimeout(() => el.remove(), 4800);
  // No acumular mas de 4 avisos a la vez.
  while (box.children.length > 4) box.firstElementChild?.remove();
}

function drainEvents(): void {
  if (state.events.length === 0) return;
  const pending = state.events.splice(0, state.events.length);
  for (const ev of pending) showToast(ev.text, ev.kind);
}

// --- Caminos nuevos del jugador (Fase 4): linea en el mapa ----------------
// Los caminos propios se dibujan con una capa GeoJSON propia: solidos
// cuando estan operativos, discontinuos mientras se construyen. Son
// rutas locales del juego, no de OSRM.
function addPlayerRoadLayers(): void {
  if (!map.getSource('player-roads')) {
    map.addSource('player-roads', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'player-roads',
      type: 'line',
      source: 'player-roads',
      paint: {
        'line-color': '#f59e0b',
        'line-width': 4,
        'line-opacity': 0.9,
        'line-dasharray': [1, 0],
      },
    });
  }
  if (!map.getSource('road-draft')) {
    map.addSource('road-draft', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'road-draft',
      type: 'line',
      source: 'road-draft',
      paint: {
        'line-color': '#ffffff',
        'line-width': 3,
        'line-dasharray': [2, 1.5],
        'line-opacity': 0.9,
      },
    });
  }
}

function refreshPlayerRoads(): void {
  const src = map.getSource('player-roads') as
    | { setData: (data: unknown) => void }
    | undefined;
  if (src) {
    src.setData({
      type: 'FeatureCollection',
      features: state.roads
        .filter((r) => r.state !== 'destruido')
        .map((r) => ({
          type: 'Feature' as const,
          properties: {},
          geometry: { type: 'LineString' as const, coordinates: r.points },
        })),
    });
  }
  const draft = map.getSource('road-draft') as
    | { setData: (data: unknown) => void }
    | undefined;
  if (draft) {
    draft.setData({
      type: 'FeatureCollection',
      features:
        roadDraft.length > 1
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: roadDraft },
              },
            ]
          : [],
    });
  }
}

// --- Seleccion y ordenes ----------------------------------------------------
function selectSquad(id: string | null): void {
  selectedId = id;
  if (id !== null) panelDismissed = false;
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
  // Primero, camino propio: si origen y destino estan sobre el mismo
  // camino construido por el jugador, se usa esa ruta local (sin OSRM).
  if (pendingWaypoints.length === 1) {
    const own = routeViaPlayerRoad(state, squad.pos, pendingWaypoints[0]);
    if (own) {
      const vehicle = state.vehicles.find((v) => v.id === squad.vehicleId);
      const kmh = vehicle ? BALANCE.roads.vehicleKmh : BALANCE.roads.walkKmh;
      pendingLegs = [
        {
          points: own.points,
          distanceM: own.distanceM,
          durationGameS: own.distanceM / ((kmh * 1000) / 3600),
          kind: 'camino',
          source: 'propio',
        },
      ];
      pendingComputing = false;
      refreshRouteLines();
      updatePanel();
      if (autoConfirm) confirmRoute();
      return;
    }
  }
  // La velocidad depende de si la escuadra lleva vehiculo asignado.
  const speeds = {
    roadKmh: effectiveSpeedKmh(state, squad, 'carretera'),
    offRoadKmh: effectiveSpeedKmh(state, squad, 'campo'),
  };
  const legs = await getRoute(
    squad.pos,
    pendingWaypoints.slice(0, -1),
    pendingWaypoints[pendingWaypoints.length - 1],
    speeds,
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
  const dest: LngLat = [e.lngLat.lng, e.lngLat.lat];
  // Modo construccion (Fase 4): el toque coloca el prop elegido.
  if (buildType) {
    placePropAt(dest);
    return;
  }
  // Modo camino nuevo: cada toque anade un punto al trazado.
  if (roadMode) {
    roadDraft.push(dest);
    refreshPlayerRoads();
    buildSay(`Punto ${roadDraft.length} del camino. Toca "Confirmar camino" cuando el trazado esté listo.`);
    return;
  }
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
  // El panel SI se muestra: antes updatePanel() nunca quitaba hidden.
  panel.hidden = panelDismissed && !squad;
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
  const eta = etaGameSeconds(state, squad);
  const vehicle = state.vehicles.find((v) => v.id === squad.vehicleId);
  const leader = squad.soldiers.find((s) => s.id === squad.leaderId);
  panelBody.textContent =
    `${squad.soldiers.length} soldados · ` +
    (leader ? `líder: ${leader.name} (${BALANCE.ranks[leader.rank].label}, +${BALANCE.ranks[leader.rank].bonusPct}% mando) · ` : '') +
    (vehicle ? `en ${vehicle.name} (${BALANCE.vehicles[vehicle.type].label}) · ` : 'a pie · ') +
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
        : summary.source === 'propio'
          ? 'por camino propio construido'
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

const orgPanel = document.getElementById('org-panel') as HTMLElement;
const orgTree = document.getElementById('org-tree') as HTMLDivElement;
const orgMsg = document.getElementById('org-msg') as HTMLDivElement;
const orgVehicles = document.getElementById('org-vehicles') as HTMLDivElement;
const orgNewName = document.getElementById('org-new-name') as HTMLInputElement;
const orgTemplate = document.getElementById('org-template') as HTMLSelectElement;
/** Soldados seleccionados con checkbox en el arbol (para dividir/mover). */
const orgSelectedSoldiers = new Set<string>();
/** Nodos del arbol colapsados (por id). */
const orgCollapsed = new Set<string>();

function orgSay(text: string, isError = false): void {
  orgMsg.textContent = text;
  orgMsg.classList.toggle('is-error', isError);
}

function orgResult(res: { ok: boolean; info?: string; error?: string }): void {
  if (res.ok) {
    if (res.info) orgSay(res.info);
    renderOrg();
    updatePanel();
    refreshRouteLines();
  } else {
    orgSay(res.error ?? 'No se pudo hacer.', true);
  }
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function roleOptions(selected: string): string {
  return BALANCE.roles.map((r) => `<option value="${esc(r)}" ${r === selected ? 'selected' : ''}>${esc(r)}</option>`).join('');
}

function rankOptions(selected: string): string {
  return BALANCE.rankOrder
    .map((r) => `<option value="${r}" ${r === selected ? 'selected' : ''}>${BALANCE.ranks[r].label}</option>`)
    .join('');
}

function squadOptions(exceptId?: string): string {
  return state.squads
    .filter((s) => s.id !== exceptId)
    .map((s) => `<option value="${s.id}">${esc(s.name)}</option>`)
    .join('');
}

/** Pinta el arbol de la jerarquia + soldados + vehiculos. */
function renderOrg(): void {
  const childrenOf = (parentId: string | null): Array<{ id: string; kind: string; name: string }> =>
    state.org
      .filter((n) => n.parentId === parentId)
      .map((n) => ({ id: n.id, kind: n.kind, name: n.name }));

  const renderNode = (node: { id: string; kind: string; name: string }, depth: number): string => {
    const collapsed = orgCollapsed.has(node.id);
    const kids = childrenOf(node.id);
    const kindLabel =
      node.kind === 'mando' ? 'MANDO' : node.kind === 'brigada' ? 'BRIGADA' : node.kind === 'peloton' ? 'PELOTÓN' : 'ESCUADRA';
    let html = `<div class="org-node" style="--depth:${depth}" data-node-id="${node.id}" data-kind="${node.kind}">` +
      `<div class="org-node-head">` +
      `<button type="button" class="org-toggle" data-action="toggle" data-id="${node.id}" aria-label="Colapsar o expandir">${collapsed ? '▸' : '▾'}</button>` +
      `<span class="org-kind">${kindLabel}</span>` +
      `<input class="org-name" type="text" value="${esc(node.name)}" data-action="rename" data-id="${node.id}" aria-label="Nombre de la unidad" />` +
      (node.kind !== 'mando'
        ? `<select class="org-parent" data-action="reparent" data-id="${node.id}" title="Mover a otro superior"><option value="">Mover a…</option>` +
          state.org
            .filter((n) => n.id !== node.id)
            .map((n) => `<option value="${n.id}">${esc(n.name)}</option>`)
            .join('') +
          `</select>`
        : '') +
      `</div>`;
    if (!collapsed) {
      if (node.kind === 'escuadra') {
        const squad = state.squads.find((s) => s.id === node.id);
        if (squad) html += renderSquadDetail(squad);
      }
      for (const kid of kids) html += renderNode(kid, depth + 1);
    }
    return html + `</div>`;
  };

  let html = '';
  for (const root of childrenOf(null)) html += renderNode(root, 0);
  // Nueva escuadra desde plantilla.
  html += `<div class="org-new"><strong>Nueva escuadra</strong> ` +
    `<input id="org-new-name" type="text" placeholder="Nombre, p. ej. Escuadra Charlie" value="${esc(orgNewName?.value ?? '')}" /> ` +
    `<select id="org-template">${(Object.keys(BALANCE.squadTemplates) as Array<keyof typeof BALANCE.squadTemplates>)
      .map((t) => `<option value="${t}" ${orgTemplate?.value === t ? 'selected' : ''}>${BALANCE.squadTemplates[t].name}</option>`)
      .join('')}</select> ` +
    `<select id="org-new-parent">${state.org
      .filter((n) => n.kind === 'peloton')
      .map((n) => `<option value="${n.id}">${esc(n.name)}</option>`)
      .join('')}</select> ` +
    `<button type="button" data-action="create-squad">Crear escuadra</button></div>`;
  // Mover soldados seleccionados.
  if (orgSelectedSoldiers.size > 0) {
    html += `<div class="org-bulk"><strong>${orgSelectedSoldiers.size} soldado(s) seleccionado(s)</strong> ` +
      `<select id="org-move-to">${squadOptions()}</select> ` +
      `<button type="button" data-action="move-selected">Mover a esa escuadra</button> ` +
      `<button type="button" data-action="clear-selected">Limpiar selección</button></div>`;
  }
  orgTree.innerHTML = html;

  // Vehiculos.
  orgVehicles.innerHTML = state.vehicles
    .map((v) => {
      const spec = BALANCE.vehicles[v.type];
      const assigned = v.squadId ? state.squads.find((s) => s.id === v.squadId) : undefined;
      const seats = v.seats
        .map((seat) => {
          const soldier = state.squads
            .flatMap((s) => s.soldiers)
            .find((s) => s.id === seat.soldierId);
          return soldier ? `${soldier.name} (${seat.seat})` : seat.seat;
        })
        .join(', ');
      return `<div class="org-vehicle"><strong>${esc(v.name)}</strong> · ${spec.label} · ` +
        `${spec.capacity} plazas · ${spec.roadKmh} km/h carretera · blindaje ${spec.armor} · consumo ${spec.consumption} l/100 km` +
        (spec.locked ? ` · <span class="locked">🔒 ${(spec as { lockReason?: string }).lockReason ?? 'Bloqueado'}</span>` : '') +
        (assigned
          ? ` · asignado a <strong>${esc(assigned.name)}</strong>${seats ? ` · asientos: ${esc(seats)}` : ''} ` +
            `<button type="button" data-action="unassign-vehicle" data-id="${v.id}">Quitar</button>`
          : ` · aparcado en Sentmenat ` +
            `<select data-vehicle-assign="${v.id}" ${spec.locked ? 'disabled' : ''}><option value="">Asignar a…</option>${squadOptions()}</select>`) +
        `</div>`;
    })
    .join('');
}

function renderSquadDetail(squad: import('./sim/engine').Squad): string {
  const leader = squad.soldiers.find((s) => s.id === squad.leaderId);
  let html = `<div class="org-squad-info">${squad.soldiers.length} soldados · ` +
    (leader ? `líder ${esc(leader.name)} (+${BALANCE.ranks[leader.rank].bonusPct}% mando)` : 'sin líder') +
    (squad.vehicleId
      ? ` · ${esc(state.vehicles.find((v) => v.id === squad.vehicleId)?.name ?? 'vehículo')}`
      : ' · a pie') +
    `</div><ul class="org-soldiers">`;
  for (const soldier of squad.soldiers) {
    const checked = orgSelectedSoldiers.has(soldier.id) ? 'checked' : '';
    html += `<li class="org-soldier" draggable="true" data-soldier-id="${soldier.id}">` +
      `<input type="checkbox" data-action="select-soldier" data-id="${soldier.id}" ${checked} aria-label="Seleccionar soldado" />` +
      `<span class="org-soldier-name">${esc(soldier.name)}</span>` +
      (squad.leaderId === soldier.id ? `<span class="org-leader" title="Líder de la escuadra">★</span>` : '') +
      `<select data-action="role" data-id="${soldier.id}" title="Rol">${roleOptions(soldier.role)}</select>` +
      `<select data-action="rank" data-id="${soldier.id}" title="Rango">${rankOptions(soldier.rank)}</select>` +
      `<button type="button" data-action="set-leader" data-id="${soldier.id}" data-squad="${squad.id}" title="Poner de líder">Líder</button>` +
      `<button type="button" data-action="casualty" data-id="${soldier.id}" title="Simular baja (si era el conductor, otro toma el volante)">Baja</button>` +
      `</li>`;
  }
  html += `</ul><div class="org-squad-actions">` +
    `<input type="text" placeholder="Nombre de la escuadra nueva" data-split-name="${squad.id}" /> ` +
    `<button type="button" data-action="split" data-id="${squad.id}">Dividir seleccionados</button> ` +
    `<select data-merge-with="${squad.id}"><option value="">Fusionar con…</option>${squadOptions(squad.id)}</select> ` +
    `<button type="button" data-action="merge" data-id="${squad.id}">Fusionar</button>` +
    `</div>`;
  return html;
}

// --- Eventos del panel de organizacion (delegacion) -------------------------
orgTree.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const btn = target.closest<HTMLElement>('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action ?? '';
  const id = btn.dataset.id ?? '';
  if (action === 'toggle') {
    if (orgCollapsed.has(id)) orgCollapsed.delete(id);
    else orgCollapsed.add(id);
    renderOrg();
    return;
  }
  if (action === 'set-leader') {
    orgResult(setLeader(state, btn.dataset.squad ?? '', id));
    return;
  }
  if (action === 'casualty') {
    orgResult(simulateCasualty(state, id));
    return;
  }
  if (action === 'split') {
    const nameInput = orgTree.querySelector<HTMLInputElement>(`[data-split-name="${id}"]`);
    const selected = state.squads
      .find((s) => s.id === id)
      ?.soldiers.filter((s) => orgSelectedSoldiers.has(s.id))
      .map((s) => s.id) ?? [];
    orgResult(splitSquad(state, id, selected, nameInput?.value ?? ''));
    orgSelectedSoldiers.clear();
    return;
  }
  if (action === 'merge') {
    const select = orgTree.querySelector<HTMLSelectElement>(`[data-merge-with="${id}"]`);
    if (!select?.value) {
      orgSay('Elige con qué escuadra fusionarla.', true);
      return;
    }
    orgResult(mergeSquads(state, id, select.value));
    return;
  }
  if (action === 'create-squad') {
    const nameInput = orgTree.querySelector<HTMLInputElement>('#org-new-name');
    const templateSelect = orgTree.querySelector<HTMLSelectElement>('#org-template');
    const parentSelect = orgTree.querySelector<HTMLSelectElement>('#org-new-parent');
    orgResult(
      createSquadFromTemplate(
        state,
        (templateSelect?.value ?? 'estandar') as keyof typeof BALANCE.squadTemplates,
        parentSelect?.value ?? 'peloton-1',
        nameInput?.value ?? '',
      ),
    );
    return;
  }
  if (action === 'move-selected') {
    const select = orgTree.querySelector<HTMLSelectElement>('#org-move-to');
    if (!select?.value) {
      orgSay('Elige la escuadra destino.', true);
      return;
    }
    let last: ReturnType<typeof moveSoldier> = { ok: true };
    for (const soldierId of [...orgSelectedSoldiers]) {
      const res = moveSoldier(state, soldierId, select.value);
      if (!res.ok) {
        orgSay(res.error, true);
        renderOrg();
        updatePanel();
        return;
      }
      last = res;
    }
    orgSelectedSoldiers.clear();
    orgResult(last);
    return;
  }
  if (action === 'clear-selected') {
    orgSelectedSoldiers.clear();
    renderOrg();
    return;
  }
  if (action === 'unassign-vehicle') {
    orgResult(unassignVehicle(state, id));
    return;
  }
});

orgTree.addEventListener('change', (e) => {
  const target = e.target as HTMLElement;
  if (target instanceof HTMLSelectElement) {
    if (target.dataset.action === 'role') {
      orgResult(setSoldierRole(state, target.dataset.id ?? '', target.value as never));
      return;
    }
    if (target.dataset.action === 'rank') {
      orgResult(setSoldierRank(state, target.dataset.id ?? '', target.value as never));
      return;
    }
    if (target.dataset.action === 'reparent') {
      if (!target.value) return;
      orgResult(moveOrgNode(state, target.dataset.id ?? '', target.value));
      return;
    }
    if (target.hasAttribute('data-vehicle-assign')) {
      if (!target.value) return;
      orgResult(assignVehicle(state, target.getAttribute('data-vehicle-assign') ?? '', target.value));
      return;
    }
  }
  if (target instanceof HTMLInputElement) {
    if (target.dataset.action === 'select-soldier') {
      if (target.checked) orgSelectedSoldiers.add(target.dataset.id ?? '');
      else orgSelectedSoldiers.delete(target.dataset.id ?? '');
      renderOrg();
      return;
    }
    if (target.dataset.action === 'rename') {
      const res = renameNode(state, target.dataset.id ?? '', target.value);
      if (!res.ok) orgSay(res.error ?? '', true);
      else renderOrg();
      return;
    }
  }
});

// Arrastrar y soltar (PC): un soldado se arrastra sobre otra escuadra
// para moverlo; una escuadra se arrastra sobre un peloton para cambiar
// de superior. En movil estan los menus y botones equivalentes.
orgTree.addEventListener('dragstart', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-soldier-id]');
  const node = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]');
  if (row) e.dataTransfer?.setData('text/soldier', row.dataset.soldierId ?? '');
  else if (node) e.dataTransfer?.setData('text/node', node.dataset.nodeId ?? '');
});
orgTree.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('text/soldier') || e.dataTransfer?.types.includes('text/node')) {
    e.preventDefault();
  }
});
orgTree.addEventListener('drop', (e) => {
  e.preventDefault();
  const nodeEl = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]');
  if (!nodeEl) return;
  const soldierId = e.dataTransfer?.getData('text/soldier');
  const nodeId = e.dataTransfer?.getData('text/node');
  if (soldierId && nodeEl.dataset.kind === 'escuadra') {
    orgResult(moveSoldier(state, soldierId, nodeEl.dataset.nodeId ?? ''));
  } else if (nodeId) {
    orgResult(moveOrgNode(state, nodeId, nodeEl.dataset.nodeId ?? ''));
  }
});

document.getElementById('btn-org')?.addEventListener('click', () => {
  const open = orgPanel.hidden;
  orgPanel.hidden = !open;
  if (open) renderOrg();
});
document.getElementById('org-close')?.addEventListener('click', () => {
  orgPanel.hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'o' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
    orgPanel.hidden = !orgPanel.hidden;
    if (!orgPanel.hidden) renderOrg();
  }
  if (e.key === 'Escape') {
    orgPanel.hidden = true;
  }
});
btnCancelRoute.addEventListener('click', () => {
  const squad = selectedSquad();
  if (!squad) return;
  cancelRoute(squad);
  refreshRouteLines();
  updatePanel();
});
btnWaypoint.addEventListener('click', () => setWaypointMode(!waypointMode));
document.getElementById('panel-close')?.addEventListener('click', () => {
  panelDismissed = true;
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


// ===========================================================================
// Fases 4 y 5: menu principal, configuracion, identidad, construccion,
// suministros y reclutamiento.
// ===========================================================================

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const menuEl = $('menu');
const hudSupplies = $('hud-supplies');
const hudMorale = $('hud-morale');
const hudName = $('hud-guerrilla-name');
const hudFlag = $('hud-flag') as HTMLCanvasElement;
const menuFlag = $('menu-flag') as HTMLCanvasElement;

function drawHudFlags(): void {
  for (const canvas of [hudFlag, menuFlag]) {
    const ctx = canvas.getContext('2d');
    if (ctx) drawFlag(ctx, state.identity.flag, canvas.width, canvas.height);
  }
  hudName.textContent = state.identity.name.toUpperCase();
  ($('menu-guerrilla-name') as HTMLElement).textContent = state.identity.name;
  ($('menu-guerrilla-motto') as HTMLElement).textContent = state.identity.motto;
  document.documentElement.style.setProperty('--identity-primary', state.identity.primary);
}

function updateHud(): void {
  hudSupplies.textContent = `▣ ${Math.floor(totalSupplies(state))} suministros`;
  hudMorale.hidden = !state.moraleLow;
  // Alerta enemiga (Fase 7): nivel global y etiqueta, con color segun
  // el nivel para leerlo de un vistazo.
  const hudAlert = $('hud-alert');
  const level = globalAlertLevel(state);
  hudAlert.textContent = `⚠ Alerta ${level} · ${alertLabel(level)}`;
  hudAlert.classList.toggle('alert-high', level >= 3);
  hudAlert.classList.toggle('alert-mid', level >= 1 && level < 3);
  drawHudFlags();
}

/** Cierra todos los paneles de juego (organizacion, identidad, etc.). */
function closeAllPanels(): void {
  for (const id of [
    'org-panel',
    'identity-panel',
    'build-panel',
    'supplies-panel',
    'recruit-panel',
    'enemy-panel',
    'settings-panel',
    'howto-panel',
  ]) {
    (document.getElementById(id) as HTMLElement).hidden = true;
  }
  buildType = null;
  roadMode = false;
  roadDraft = [];
  refreshPlayerRoads();
  syncActionBar();
}

function openPanel(id: string): void {
  const el = document.getElementById(id) as HTMLElement;
  const wasHidden = el.hidden;
  closeAllPanels();
  if (wasHidden) {
    el.hidden = false;
    if (id === 'identity-panel') renderIdentityPanel();
    if (id === 'build-panel') renderBuildPanel();
    if (id === 'supplies-panel') renderSuppliesPanel();
    if (id === 'recruit-panel') renderRecruitPanel();
    if (id === 'enemy-panel') renderEnemyPanel();
    if (id === 'settings-panel') renderSettingsPanel();
  }
  syncActionBar();
}

function syncActionBar(): void {
  ($('btn-build') as HTMLButtonElement).classList.toggle(
    'active',
    !($('build-panel') as HTMLElement).hidden || buildType !== null || roadMode,
  );
}

// --- Menu principal ---------------------------------------------------------
function showMenu(): void {
  menuEl.hidden = false;
  setSpeed(0);
  drawHudFlags();
}
function hideMenu(): void {
  menuEl.hidden = true;
  setSpeed(settings.defaultSpeed);
}
$('btn-continue').addEventListener('click', hideMenu);
$('btn-new-game').addEventListener('click', () => {
  resetGame();
  hideMenu();
});
$('btn-settings').addEventListener('click', () => {
  menuEl.hidden = true;
  openPanel('settings-panel');
});
$('btn-howto').addEventListener('click', () => {
  menuEl.hidden = true;
  openPanel('howto-panel');
});
$('btn-menu').addEventListener('click', showMenu);

/** Vuelve a crear el estado inicial: nueva partida. */
function resetGame(): void {
  state = createInitialState(settings.difficulty);
  selectedId = null;
  pendingWaypoints = [];
  pendingLegs = null;
  closeAllPanels();
  renderOrg();
  updatePanel();
  refreshRouteLines();
  refreshPlayerRoads();
  refreshFogOverlay();
  updateHud();
}

// --- Configuracion ----------------------------------------------------------
function renderSettingsPanel(): void {
  ($('set-speed') as HTMLSelectElement).value = String(settings.defaultSpeed);
  ($('set-volume') as HTMLInputElement).value = String(settings.volume);
  ($('set-volume-label') as HTMLElement).textContent = `${settings.volume} %`;
  ($('set-quality') as HTMLSelectElement).value = settings.quality;
  ($('set-help') as HTMLInputElement).checked = settings.showHelp;
  ($('set-difficulty') as HTMLSelectElement).value = settings.difficulty;
  ($('set-fog') as HTMLInputElement).checked = settings.fogEnabled;
  document.querySelectorAll('.panel-help').forEach((el) => {
    (el as HTMLElement).style.display = settings.showHelp ? '' : 'none';
  });
}
$('set-volume').addEventListener('input', () => {
  ($('set-volume-label') as HTMLElement).textContent =
    `${($('set-volume') as HTMLInputElement).value} %`;
});
$('set-save').addEventListener('click', () => {
  const wasFog = settings.fogEnabled;
  settings = {
    defaultSpeed: Number(($('set-speed') as HTMLSelectElement).value) as GameSettings['defaultSpeed'],
    volume: Number(($('set-volume') as HTMLInputElement).value),
    language: 'es',
    quality: ($('set-quality') as HTMLSelectElement).value as GameSettings['quality'],
    showHelp: ($('set-help') as HTMLInputElement).checked,
    difficulty: ($('set-difficulty') as HTMLSelectElement).value as GameSettings['difficulty'],
    fogEnabled: ($('set-fog') as HTMLInputElement).checked,
  };
  saveSettings(settings);
  if (wasFog !== settings.fogEnabled) refreshFogOverlay();
  renderSettingsPanel();
  ($('settings-msg') as HTMLElement).textContent =
    'Ajustes guardados. La dificultad se aplica al restablecer la partida.';
});
$('set-reset').addEventListener('click', () => {
  resetGame();
  ($('settings-msg') as HTMLElement).textContent = 'Partida restablecida: Día 1, 08:00, Sentmenat.';
});
$('settings-close').addEventListener('click', () => {
  ($('settings-panel') as HTMLElement).hidden = true;
});
$('howto-close').addEventListener('click', () => {
  ($('howto-panel') as HTMLElement).hidden = true;
  showMenu();
});

// --- Identidad y editor de bandera ------------------------------------------
const flagCanvas = $('flag-canvas') as HTMLCanvasElement;
let flagDraft: FlagSpec | null = null;
let flagDrawing: FlagStroke | null = null;

function renderIdentityPanel(): void {
  const id = state.identity;
  ($('identity-name') as HTMLInputElement).value = id.name;
  ($('identity-motto') as HTMLInputElement).value = id.motto;
  ($('identity-primary') as HTMLInputElement).value = id.primary;
  ($('identity-secondary') as HTMLInputElement).value = id.secondary;
  flagDraft = JSON.parse(JSON.stringify(id.flag)) as FlagSpec;
  syncFlagEditor();
}

function syncFlagEditor(): void {
  if (!flagDraft) return;
  const ctx = flagCanvas.getContext('2d');
  if (ctx) drawFlag(ctx, flagDraft, flagCanvas.width, flagCanvas.height);
  ($('flag-bg') as HTMLInputElement).value = flagDraft.background;
  ($('flag-stripes') as HTMLSelectElement).value = flagDraft.stripes;
  ($('flag-stripe-color') as HTMLInputElement).value = flagDraft.stripeColor;
  ($('flag-shape') as HTMLSelectElement).value = flagDraft.shape;
  ($('flag-shape-color') as HTMLInputElement).value = flagDraft.shapeColor;
}

function flagCanvasPos(e: PointerEvent): [number, number] {
  const rect = flagCanvas.getBoundingClientRect();
  return [
    Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
  ];
}
flagCanvas.addEventListener('pointerdown', (e) => {
  if (!flagDraft) return;
  flagCanvas.setPointerCapture(e.pointerId);
  flagDrawing = {
    color: ($('flag-stroke-color') as HTMLInputElement).value,
    points: [flagCanvasPos(e)],
  };
  flagDraft.strokes.push(flagDrawing);
});
flagCanvas.addEventListener('pointermove', (e) => {
  if (!flagDrawing || !flagDraft) return;
  flagDrawing.points.push(flagCanvasPos(e));
  syncFlagEditor();
});
flagCanvas.addEventListener('pointerup', () => {
  flagDrawing = null;
});
for (const [id, apply] of [
  ['flag-bg', (v: string) => { if (flagDraft) flagDraft.background = v; }],
  ['flag-stripes', (v: string) => { if (flagDraft) flagDraft.stripes = v as FlagSpec['stripes']; }],
  ['flag-stripe-color', (v: string) => { if (flagDraft) flagDraft.stripeColor = v; }],
  ['flag-shape', (v: string) => { if (flagDraft) flagDraft.shape = v as FlagSpec['shape']; }],
  ['flag-shape-color', (v: string) => { if (flagDraft) flagDraft.shapeColor = v; }],
] as const) {
  $(id).addEventListener('input', (e) => {
    apply((e.target as HTMLInputElement | HTMLSelectElement).value);
    syncFlagEditor();
  });
}
$('flag-clear-strokes').addEventListener('click', () => {
  if (!flagDraft) return;
  flagDraft.strokes = [];
  syncFlagEditor();
});
$('identity-save').addEventListener('click', () => {
  const name = ($('identity-name') as HTMLInputElement).value.trim();
  if (!name) {
    ($('identity-msg') as HTMLElement).textContent = 'La guerrilla necesita un nombre.';
    ($('identity-msg') as HTMLElement).classList.add('is-error');
    return;
  }
  state.identity = {
    name,
    motto: ($('identity-motto') as HTMLInputElement).value.trim(),
    primary: ($('identity-primary') as HTMLInputElement).value,
    secondary: ($('identity-secondary') as HTMLInputElement).value,
    flag: flagDraft ?? state.identity.flag,
  };
  ($('identity-msg') as HTMLElement).textContent = 'Identidad guardada: tu bandera ya ondea en los props.';
  ($('identity-msg') as HTMLElement).classList.remove('is-error');
  updateHud();
});
$('identity-close').addEventListener('click', () => {
  ($('identity-panel') as HTMLElement).hidden = true;
});

// --- Construccion -----------------------------------------------------------
function buildSay(text: string, isError = false): void {
  const el = $('build-msg') as HTMLElement;
  el.textContent = text;
  el.classList.toggle('is-error', isError);
}

function renderBuildPanel(): void {
  const list = $('build-list') as HTMLElement;
  list.innerHTML = (Object.keys(BALANCE.props) as PropType[])
    .map((type) => {
      const spec = BALANCE.props[type];
      return `<div class="build-item"><strong>${spec.label}</strong> · ${spec.cost} suministros · ${spec.buildHours} h · vida ${spec.hp}<br />${spec.description}<button type="button" data-build-type="${type}" class="${buildType === type ? 'selected' : ''}">${buildType === type ? 'Colocando…' : 'Construir'}</button></div>`;
    })
    .join('');
  list.querySelectorAll<HTMLButtonElement>('[data-build-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      buildType = btn.dataset.buildType as PropType;
      roadMode = false;
      roadDraft = [];
      refreshPlayerRoads();
      renderBuildPanel();
      buildSay(`Toca el mapa para colocar: ${BALANCE.props[buildType].label}. Usa los deslizadores de giro y tamaño.`);
      syncActionBar();
    });
  });
  renderBuiltList();
}

function renderBuiltList(): void {
  const el = $('build-built') as HTMLElement;
  if (state.props.length === 0 && state.roads.length === 0) {
    el.innerHTML = '<div class="build-item">Aún no has construido nada.</div>';
    return;
  }
  el.innerHTML =
    state.props
      .map((prop) => {
        const spec = BALANCE.props[prop.type];
        const garrison = prop.garrisonSquadId
          ? state.squads.find((s) => s.id === prop.garrisonSquadId)?.name ?? ''
          : '';
        return `<div class="build-item"><strong>${spec.label}</strong> · ${prop.state}${prop.state === 'construyendo' ? ` ${Math.round(prop.progress * 100)} %` : ''} · vida ${prop.hp}/${prop.maxHp}${garrison ? ` · dotación: ${garrison}` : ''}${spec.needsGarrison && !garrison ? ' · <em>sin dotación: solo obstáculo</em>' : ''}` +
          (prop.state !== 'destruido'
            ? ` <button type="button" data-repair="${prop.id}">Reparar</button> <button type="button" data-destroy="${prop.id}">Destruir</button>` +
              (spec.needsGarrison
                ? ` <select data-garrison="${prop.id}"><option value="">Dotación…</option>${state.squads.map((s) => `<option value="${s.id}" ${prop.garrisonSquadId === s.id ? 'selected' : ''}>${s.name}</option>`).join('')}</select>`
                : '')
            : '') +
          `</div>`;
      })
      .join('') +
    state.roads
      .map((road) => `<div class="build-item"><strong>Camino propio</strong> · ${road.state}${road.state === 'construyendo' ? ` ${Math.round(road.progress * 100)} %` : ''} · ${road.points.length} puntos · coste ${road.cost}</div>`)
      .join('');
  el.querySelectorAll<HTMLButtonElement>('[data-repair]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = repairProp(state, btn.dataset.repair ?? '');
      buildSay(res.ok ? (res.info ?? 'Reparado.') : (res.error ?? 'No se pudo reparar.'), !res.ok);
      renderBuildPanel();
      updateHud();
    });
  });
  el.querySelectorAll<HTMLButtonElement>('[data-destroy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = destroyProp(state, btn.dataset.destroy ?? '');
      buildSay(res.ok ? (res.info ?? 'Destruido.') : (res.error ?? 'No se pudo destruir.'), !res.ok);
      renderBuildPanel();
      updateHud();
    });
  });
  el.querySelectorAll<HTMLSelectElement>('[data-garrison]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const res = assignGarrison(state, sel.dataset.garrison ?? '', sel.value || null);
      buildSay(res.ok ? (res.info ?? 'Dotación actualizada.') : (res.error ?? 'No se pudo asignar.'), !res.ok);
      renderBuildPanel();
    });
  });
}

function placePropAt(pos: LngLat): void {
  if (!buildType) return;
  const rotation = (Number(($('build-rotation') as HTMLInputElement).value) * Math.PI) / 180;
  const scale = Number(($('build-scale') as HTMLInputElement).value);
  const res = startProp(state, buildType, pos, rotation, scale);
  if (res.ok) {
    buildType = null;
    buildSay(res.info ?? 'En construcción.');
    renderBuildPanel();
    updateHud();
    syncActionBar();
  } else {
    buildSay(res.error ?? 'No se pudo construir.', true);
  }
}

$('build-rotation').addEventListener('input', () => {
  ($('build-rotation-label') as HTMLElement).textContent =
    `${($('build-rotation') as HTMLInputElement).value}°`;
});
$('build-scale').addEventListener('input', () => {
  ($('build-scale-label') as HTMLElement).textContent =
    `${Number(($('build-scale') as HTMLInputElement).value).toFixed(1).replace('.', ',')}×`;
});
$('btn-road-mode').addEventListener('click', () => {
  roadMode = !roadMode;
  roadDraft = [];
  buildType = null;
  refreshPlayerRoads();
  if (roadMode) {
    buildSay('Trazando camino: toca el mapa para añadir puntos. Cuando esté, pulsa "Confirmar camino".');
    ($('btn-road-mode') as HTMLButtonElement).textContent = '✓ Confirmar camino';
  } else {
    const res = roadDraft.length >= 2 ? startRoad(state, roadDraft) : { ok: false as const, error: 'El camino necesita al menos dos puntos.' };
    if (res.ok) {
      buildSay(res.info ?? 'Camino en construcción.');
      updateHud();
    } else {
      buildSay(res.error ?? 'No se pudo trazar el camino.', true);
    }
    roadDraft = [];
    refreshPlayerRoads();
    renderBuildPanel();
    ($('btn-road-mode') as HTMLButtonElement).textContent = '🛣 Trazar camino nuevo';
  }
});
$('btn-build-cancel').addEventListener('click', () => {
  buildType = null;
  roadMode = false;
  roadDraft = [];
  refreshPlayerRoads();
  renderBuildPanel();
  buildSay('Modo construcción cancelado.');
  syncActionBar();
});
$('build-close').addEventListener('click', () => {
  ($('build-panel') as HTMLElement).hidden = true;
  buildType = null;
  roadMode = false;
  roadDraft = [];
  refreshPlayerRoads();
  syncActionBar();
});

// --- Suministros, almacenes, apoyo y tienda --------------------------------
function renderSuppliesPanel(): void {
  const body = $('supplies-body') as HTMLElement;
  body.innerHTML =
    `<div class="supply-row"><strong>Total: ${Math.floor(totalSupplies(state))} suministros</strong></div>` +
    state.warehouses
      .map(
        (w) =>
          `<div class="supply-row"><strong>${w.name}</strong> · ${Math.floor(w.stored)}/${w.capacity}` +
          (w.stored > 0 ? ` <button type="button" data-warehouse-empty="${w.id}">Vaciar (prueba)</button>` : '') +
          `</div>`,
      )
      .join('') +
    `<div class="supply-row">Donaciones: ${(
      BALANCE.economy.donationPerHourAt100Support *
      ((state.zones.find((z) => z.id === 'sentmenat')?.support ?? 0) / 100)
    ).toFixed(1).replace('.', ',')} por hora de juego (según apoyo de Sentmenat).</div>` +
    `<div class="supply-row">Mantenimiento por día: ${(
      state.squads.reduce((n, s) => n + s.soldiers.length, 0) *
        BALANCE.economy.upkeepPerSoldierPerDay +
      state.vehicles.length * BALANCE.economy.upkeepPerVehiclePerDay +
      state.props.filter((p) => p.state === 'operativo').length *
        BALANCE.economy.upkeepPerPropPerDay
    ).toFixed(1).replace('.', ',')} suministros.</div>` +
    (state.moraleLow
      ? '<div class="supply-row"><strong>⚠ Moral baja:</strong> no quedan suministros o no se pudo pagar el mantenimiento.</div>'
      : '');
  body.querySelectorAll<HTMLButtonElement>('[data-warehouse-empty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const w = state.warehouses.find((x) => x.id === btn.dataset.warehouseEmpty);
      if (w) {
        // Prueba del sistema: vaciar un almacen simula perderlo.
        const lost = Math.floor(w.stored);
        w.stored = 0;
        renderSuppliesPanel();
        updateHud();
        ($('supplies-body') as HTMLElement).insertAdjacentHTML(
          'beforeend',
          `<div class="supply-row">Se han perdido ${lost} suministros del almacén (prueba).</div>`,
        );
      }
    });
  });
  ($('supplies-prices') as HTMLElement).innerHTML =
    `<div class="price-row">Reclutar soldado: ${BALANCE.economy.recruitCost} suministros (${BALANCE.economy.recruitHours} h).</div>` +
    (Object.keys(BALANCE.props) as PropType[])
      .map((t) => `<div class="price-row">${BALANCE.props[t].label}: ${BALANCE.props[t].cost} suministros.</div>`)
      .join('') +
    (Object.keys(BALANCE.economy.vehiclePrices) as Array<keyof typeof BALANCE.economy.vehiclePrices>)
      .map((t) => `<div class="price-row">${BALANCE.vehicles[t].label}: ${BALANCE.economy.vehiclePrices[t]} suministros.</div>`)
      .join('');
  const support = $('support-body') as HTMLElement;
  support.innerHTML = state.zones
    .map((z) => {
      const pct = Math.round(z.support);
      const label = z.support >= 60 ? 'Favorable' : z.support >= 40 ? 'Neutral' : 'Hostil';
      return `<div class="support-row"><strong>${z.name}</strong> <span class="support-bar"><span style="width:${pct}%"></span></span> ${pct} · ${label}</div>`;
    })
    .join('');
  ($('buy-vehicle') as HTMLElement).innerHTML = (
    Object.keys(BALANCE.economy.vehiclePrices) as Array<keyof typeof BALANCE.economy.vehiclePrices>
  )
    .map(
      (t) =>
        `<div class="vehicle-buy-row"><strong>${BALANCE.vehicles[t].label}</strong> · ${BALANCE.economy.vehiclePrices[t]} suministros · ${BALANCE.vehicles[t].capacity} plazas <button type="button" data-buy-vehicle="${t}">Comprar</button></div>`,
    )
    .join('');
  ($('buy-vehicle') as HTMLElement)
    .querySelectorAll<HTMLButtonElement>('[data-buy-vehicle]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = buyVehicle(state, btn.dataset.buyVehicle as never);
        renderSuppliesPanel();
        renderOrg();
        updateHud();
        if (!res.ok) {
          ($('supplies-body') as HTMLElement).insertAdjacentHTML(
            'beforeend',
            `<div class="supply-row">${res.error}</div>`,
          );
        }
      });
    });
}
$('supplies-close').addEventListener('click', () => {
  ($('supplies-panel') as HTMLElement).hidden = true;
});

// --- Reclutamiento ----------------------------------------------------------
function renderRecruitPanel(): void {
  const hasShop = state.props.some((p) => p.type === 'tienda' && p.state === 'operativo');
  const body = $('recruit-body') as HTMLElement;
  body.innerHTML = hasShop
    ? `<div class="recruit-row">Tienda de reclutamiento operativa. Coste: ${BALANCE.economy.recruitCost} suministros por recluta, ${BALANCE.economy.recruitHours} h de juego.</div>`
    : '<div class="recruit-row"><strong>Sin tienda operativa:</strong> construye una tienda/oficina de reclutamiento para poder reclutar.</div>';
  if (hasShop) {
    body.innerHTML +=
      `<div class="recruit-row"><label>Rol <select id="recruit-role">${BALANCE.roles.map((r) => `<option value="${r}">${r}</option>`).join('')}</select></label>` +
      `<label>Escuadra <select id="recruit-squad">${state.squads.map((s) => `<option value="${s.id}">${s.name} (${s.soldiers.length}/${BALANCE.squads.maxSize})</option>`).join('')}</select></label>` +
      `<button type="button" id="btn-do-recruit">Reclutar (${BALANCE.economy.recruitCost})</button></div>` +
      `<div class="panel-msg" id="recruit-msg"></div>`;
    $('btn-do-recruit').addEventListener('click', () => {
      const res = recruitSoldier(
        state,
        ($('recruit-role') as HTMLSelectElement).value as never,
        ($('recruit-squad') as HTMLSelectElement).value,
      );
      renderRecruitPanel();
      renderSuppliesPanel();
      updateHud();
      const msg = $('recruit-msg') as HTMLElement | null;
      if (msg) {
        msg.textContent = res.ok ? (res.info ?? 'Recluta en camino.') : (res.error ?? 'No se pudo reclutar.');
        msg.classList.toggle('is-error', !res.ok);
      }
    });
  }
  ($('recruit-queue') as HTMLElement).innerHTML =
    state.recruitQueue.length === 0
      ? '<div class="recruit-row">Nadie en cola.</div>'
      : state.recruitQueue
          .map(
            (j) =>
              `<div class="recruit-row">${j.role} → ${state.squads.find((s) => s.id === j.squadId)?.name ?? '?'} · quedan ${j.hoursLeft.toFixed(1).replace('.', ',')} h de juego</div>`,
          )
          .join('');
}
$('recruit-close').addEventListener('click', () => {
  ($('recruit-panel') as HTMLElement).hidden = true;
});

// --- Panel de enemigo, alerta y niebla de guerra (Fases 6 y 7) -------------
function renderEnemyPanel(): void {
  // Alerta global y por zona.
  const global = globalAlertLevel(state);
  const alertEl = $('enemy-alert');
  alertEl.innerHTML = '';
  const globalRow = document.createElement('div');
  globalRow.className = `alert-row ${global >= 3 ? 'alert-high' : global >= 1 ? 'alert-mid' : ''}`;
  globalRow.textContent = `⚠ Alerta global: nivel ${global} · ${alertLabel(global)}`;
  alertEl.appendChild(globalRow);
  for (const zone of state.zones) {
    const lvl = alertLevel(state, zone.id);
    const row = document.createElement('div');
    row.className = 'alert-row';
    row.innerHTML = '';
    const bar = document.createElement('div');
    bar.className = 'alert-bar';
    const fill = document.createElement('div');
    fill.className = `alert-fill alert-fill-${Math.round(lvl)}`;
    fill.style.width = `${Math.round((lvl / 5) * 100)}%`;
    bar.appendChild(fill);
    const label = document.createElement('span');
    label.textContent = `${zone.name}: ${lvl.toFixed(1)} · ${alertLabel(lvl)}${spyCoversZone(state, zone.id) ? ' · 🕵 espía infiltrado' : ''}`;
    row.appendChild(label);
    row.appendChild(bar);
    alertEl.appendChild(row);
  }

  // Selectores: escuadra (para el observador) y ciudad (para el espia).
  const squadSel = $('fog-squad') as HTMLSelectElement;
  squadSel.innerHTML = '';
  for (const squad of state.squads) {
    const opt = document.createElement('option');
    opt.value = squad.id;
    opt.textContent = `${squad.name} (${squad.soldiers.length} soldados)`;
    squadSel.appendChild(opt);
  }
  if (selectedId) squadSel.value = selectedId;
  const zoneSel = $('fog-zone') as HTMLSelectElement;
  zoneSel.innerHTML = '';
  for (const zone of state.zones) {
    const opt = document.createElement('option');
    opt.value = zone.id;
    const hasSpy = state.fog.spies.some((s) => s.zoneId === zone.id && s.status !== 'descubierto');
    opt.textContent = hasSpy ? `${zone.name} (espía ya infiltrado)` : zone.name;
    zoneSel.appendChild(opt);
  }

  // Listas de observadores y espias, con opcion de retirar.
  const listsEl = $('fog-lists');
  listsEl.innerHTML = '';
  const obsTitle = document.createElement('div');
  obsTitle.className = 'org-section';
  obsTitle.innerHTML = '<strong>Observadores</strong>';
  listsEl.appendChild(obsTitle);
  if (state.fog.observers.length === 0) {
    const p = document.createElement('p');
    p.className = 'panel-help';
    p.textContent = 'Ningún observador desplegado.';
    listsEl.appendChild(p);
  }
  for (const obs of state.fog.observers) {
    const row = document.createElement('div');
    row.className = 'fog-row';
    const label = document.createElement('span');
    label.textContent =
      obs.status === 'desplegando'
        ? `Desplegando… ${Math.max(0, obs.hoursLeft).toFixed(1)} h restantes`
        : obs.status === 'activo'
          ? `Activo · visión 1.500 m`
          : `Descubierto (ya no da visión)`;
    row.appendChild(label);
    if (obs.status !== 'descubierto') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Retirar';
      btn.addEventListener('click', () => {
        const res = recallObserver(state, obs.id);
        ($('fog-msg') as HTMLElement).textContent = res.ok
          ? (res.info ?? 'Observador retirado.')
          : (res.error ?? 'No se pudo retirar.');
        renderEnemyPanel();
        refreshFogOverlay();
      });
      row.appendChild(btn);
    }
    listsEl.appendChild(row);
  }
  const spyTitle = document.createElement('div');
  spyTitle.className = 'org-section';
  spyTitle.innerHTML = '<strong>Espías</strong>';
  listsEl.appendChild(spyTitle);
  if (state.fog.spies.length === 0) {
    const p = document.createElement('p');
    p.className = 'panel-help';
    p.textContent = 'Ningún espía infiltrado.';
    listsEl.appendChild(p);
  }
  for (const spy of state.fog.spies) {
    const zone = state.zones.find((z) => z.id === spy.zoneId);
    const row = document.createElement('div');
    row.className = 'fog-row';
    row.textContent =
      spy.status === 'infiltrando'
        ? `Infiltrándose en ${zone?.name ?? spy.zoneId}… ${Math.max(0, spy.hoursLeft).toFixed(1)} h restantes`
        : spy.status === 'informante'
          ? `Informante en ${zone?.name ?? spy.zoneId}: la ciudad está desbloqueada`
          : `Descubierto en ${zone?.name ?? spy.zoneId}`;
    listsEl.appendChild(row);
  }

  // Unidades enemigas que ves ahora mismo.
  const unitsEl = $('enemy-units');
  unitsEl.innerHTML = '';
  const visible = state.enemy.units.filter(
    (u) => !settings.fogEnabled || isVisible(state, u.pos),
  );
  if (visible.length === 0) {
    const p = document.createElement('p');
    p.className = 'panel-help';
    p.textContent = settings.fogEnabled
      ? 'No ves ninguna unidad enemiga: están fuera de tu visión.'
      : 'No hay unidades enemigas en el mapa.';
    unitsEl.appendChild(p);
  }
  for (const unit of visible) {
    const row = document.createElement('div');
    row.className = 'fog-row';
    const stateLabel: Record<EnemyUnit['state'], string> = {
      patrulla: 'Patrullando',
      investiga: 'Investigando un contacto',
      asalta: 'Asaltando un checkpoint',
      vuelve: 'Volviendo a su base',
      bloquea: 'Bloqueando un checkpoint',
    };
    row.textContent = `${unit.kind === 'militar' ? '🪖' : '👮'} ${unit.name} · ${unit.size} efectivos · ${stateLabel[unit.state]}`;
    unitsEl.appendChild(row);
  }

  // Ultimos datos conocidos (pueden estar desfasados).
  const ghostsEl = $('enemy-ghosts');
  ghostsEl.innerHTML = '';
  const ghosts = Object.values(state.fog.lastSeen);
  if (ghosts.length === 0) {
    const p = document.createElement('p');
    p.className = 'panel-help';
    p.textContent = 'Aún no has visto ninguna unidad enemiga.';
    ghostsEl.appendChild(p);
  }
  for (const datum of ghosts) {
    const row = document.createElement('div');
    row.className = 'fog-row';
    row.textContent = `${datum.label} · visto hace ${datumAgeHours(state, datum).toFixed(0)} h${isDatumStale(state, datum) ? ' · puede estar desfasado' : ''}`;
    ghostsEl.appendChild(row);
  }
}

$('btn-deploy-observer').addEventListener('click', () => {
  const squadId = ($('fog-squad') as HTMLSelectElement).value;
  const squad = state.squads.find((s) => s.id === squadId);
  if (!squad) return;
  const res = deployObserver(state, squadId, squad.pos);
  ($('fog-msg') as HTMLElement).textContent = res.ok
    ? (res.info ?? 'Observador desplegado.')
    : (res.error ?? 'No se pudo desplegar.');
  renderEnemyPanel();
  refreshFogOverlay();
});

$('btn-infiltrate-spy').addEventListener('click', () => {
  const squadId = ($('fog-squad') as HTMLSelectElement).value;
  const zoneId = ($('fog-zone') as HTMLSelectElement).value;
  const res = infiltrateSpy(state, squadId, zoneId);
  ($('fog-msg') as HTMLElement).textContent = res.ok
    ? (res.info ?? 'Espía infiltrándose.')
    : (res.error ?? 'No se pudo infiltrar.');
  renderEnemyPanel();
});

// --- Barra de acciones ------------------------------------------------------
$('btn-build').addEventListener('click', () => openPanel('build-panel'));
$('btn-identity').addEventListener('click', () => openPanel('identity-panel'));
$('btn-supplies').addEventListener('click', () => openPanel('supplies-panel'));
$('btn-recruit').addEventListener('click', () => openPanel('recruit-panel'));
$('btn-enemy').addEventListener('click', () => openPanel('enemy-panel'));
$('enemy-close').addEventListener('click', () => {
  ($('enemy-panel') as HTMLElement).hidden = true;
});
$('btn-resupply').addEventListener('click', () => {
  const squad = selectedSquad();
  if (!squad) return;
  const res = resupplySquad(state, squad.id);
  ($('panel-hint') as HTMLElement).textContent = res.ok
    ? (res.info ?? 'Reabastecida.')
    : (res.error ?? 'No se pudo reabastecer.');
  updateHud();
  updatePanel();
});


// --- Bucle principal: tick fijo de simulacion + refresco de UI --------------
let lastFrameMs = performance.now();
let lastPanelMs = 0;
function frame(nowMs: number): void {
  const dtRealS = Math.min(0.25, Math.max(0, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;
  const gameSeconds = state.clock.gameSecondsForRealSeconds(dtRealS);
  if (gameSeconds > 0) advance(state, gameSeconds);
  // Rutas enemigas por carretera (Fase 7): OSRM, con plan B si falla.
  resolveEnemyRoutes();
  clockEl.textContent = state.clock.label;
  // La UI del panel y las lineas de ruta se refrescan 4 veces por segundo:
  // suficiente para ver moverse las unidades y el ETA sin repintar el DOM
  // en cada frame.
  if (nowMs - lastPanelMs > 250) {
    lastPanelMs = nowMs;
    updatePanel();
    refreshRouteLines();
    refreshPlayerRoads();
    refreshFogOverlay();
    drainEvents();
    updateHud();
    // Panel de enemigo abierto: refrescar sus datos en vivo, salvo que
    // el usuario este tocando un control del panel (para no robarle la
    // seleccion del desplegable).
    const enemyPanelEl = document.getElementById('enemy-panel');
    if (
      enemyPanelEl &&
      !enemyPanelEl.hidden &&
      !(enemyPanelEl.contains(document.activeElement) && document.activeElement !== document.body)
    ) {
      renderEnemyPanel();
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
updatePanel();
renderSettingsPanel();
setSpeed(0);
showMenu();
updateHud();

// --- PWA: service worker (solo en produccion) ------------------------------
// Cuando un worker nuevo toma el control, recargar una vez: sin esto el
// móvil seguiría corriendo el JS viejo hasta que el usuario recargara a mano
// (eso pasó al pasar de Fase 2 a Fase 3).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[GUERRILLA SPAIN] No se pudo registrar el service worker:', err);
    });
  });
  let reloadedForNewWorker = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadedForNewWorker) {
      reloadedForNewWorker = true;
      window.location.reload();
    }
  });
}
