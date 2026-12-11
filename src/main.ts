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

setWorkerUrl(workerUrl);

// ---------------------------------------------------------------------------
// GUERRILLA SPAIN - Fase 3: organizacion militar
// Mapa claro de la Fase 3 (zonas verdes y agua azules, ya no todo negro) +
// simulacion con tick fijo, tiempo de juego, 2 escuadras en Sentmenat con
// LOD 3D, seleccion y movimiento por carreteras reales (OSRM, con plan B
// local). Nuevo en esta fase: jerarquia editable (mando > brigada >
// peloton > escuadra), roles y rangos por soldado, plantillas, vehiculos
// con asientos y pantalla de organizacion. Sin combate, sin economia,
// sin niebla: eso llega en fases posteriores.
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
      map.addLayer(
        createWorldLayer(
          () => state.squads,
          () => selectedId,
          () => state.vehicles,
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
