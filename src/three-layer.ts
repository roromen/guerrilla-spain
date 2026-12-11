import { MercatorCoordinate } from 'maplibre-gl';
import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import * as THREE from 'three';
import { BALANCE } from './data/balance';
import {
  FORMATION_OFFSETS_PX,
  UNIT_VISUAL_PX,
  metersPerPixel,
  propScaleFactor,
  pxToMeters,
  soldierHeightM,
  vehicleScaleFactor,
} from './sim/unit-visual';
import type { Squad, Vehicle } from './sim/engine';
import type { Prop } from './sim/economy';
import { drawFlag, type Identity } from './sim/identity';
import { loadSettings, soldiersMinZoomForQuality } from './sim/settings';

/**
 * Capa personalizada de three.js sobre MapLibre (API MapLibre v6).
 *
 * Una sola escena y un solo renderer comparten camara y proyeccion con el
 * mapa: la baliza de inicio de la Fase 1 y, desde la Fase 2, las unidades
 * de la guerrilla con LOD por zoom:
 *   - zoom < 12:   icono con el numero de soldados de la escuadra.
 *   - 12 - 15.5:   marcador de formacion (anillo + puntos de soldados).
 *   - zoom >= 15.5: munecos 3D lowpoly reales, uno por soldado (si una
 *     escuadra es de 5, se ven 5), con InstancedMesh para cuerpo y cabeza.
 * La escuadra seleccionada lleva un anillo de seleccion pulsante.
 * Las transiciones son por visibilidad de objetos (sin crear ni destruir
 * geometrias), asi que no hay parpadeos.
 */

const SENTMENAT: [number, number] = [2.137, 41.61];

// Los desplazamientos de la formacion viven en src/sim/unit-visual.ts
// (FORMATION_OFFSETS_PX, en pixeles de pantalla, no en metros: a escala
// real los 5 soldados cabian en 2 px y eran invisibles).

const MAX_SOLDIERS = 64;

function makeIconTexture(label: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sin contexto 2D para el icono de unidad');
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#0d1117';
  ctx.stroke();
  ctx.fillStyle = '#0d1117';
  ctx.font = 'bold 56px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface SquadVisuals {
  icon: THREE.Sprite;
  formation: THREE.Group;
  color: THREE.Color;
  /** Numero de soldados con el que se dibujo el icono / la formacion. */
  count: number;
}

/** Color de cada tipo de vehiculo en el mapa. */
const VEHICLE_COLORS: Record<string, number> = {
  coche: 0xb8bec6,
  furgoneta: 0xe8e8e8,
  camion: 0x8a7f70,
  moto: 0xd43d2a,
  todoterreno: 0x4a6b3a,
  blindado: 0x4a5240,
};

export function createWorldLayer(
  getSquads: () => Squad[],
  getSelectedId: () => string | null,
  getVehicles: () => Vehicle[] = () => [],
  getProps: () => Prop[] = () => [],
  getIdentity: () => Identity | null = () => null,
): CustomLayerInterface {
  let map: MapLibreMap;
  let renderer: THREE.WebGLRenderer;
  let scene: THREE.Scene;
  let camera: THREE.Camera;
  let marker: THREE.Object3D;
  let ring: THREE.Mesh;
  let bodies: THREE.InstancedMesh;
  let heads: THREE.InstancedMesh;
  let selectionRing: THREE.Mesh;
  const visuals = new Map<string, SquadVisuals>();
  const vehicleVisuals = new Map<string, THREE.Group>();
  const propVisuals = new Map<string, THREE.Group>();
  // La calidad de graficos se lee de los ajustes, pero no en cada frame:
  // se refresca una vez por segundo de render.
  let cachedQuality = loadSettings().quality;
  let qualityFrameCount = 0;
  let flagTexture: THREE.CanvasTexture | null = null;
  let flagTextureKey = '';

  /** Textura de la bandera de la guerrilla, generada desde su
   *  especificacion (la misma que dibuja el editor). Se regenera solo
   *  cuando cambia la bandera. */
  function getFlagTexture(identity: Identity | null): THREE.CanvasTexture | null {
    if (!identity) return null;
    const key = JSON.stringify(identity.flag) + identity.primary;
    if (flagTexture && key === flagTextureKey) return flagTexture;
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    drawFlag(ctx, identity.flag, 120, 80);
    flagTexture?.dispose();
    flagTexture = new THREE.CanvasTexture(canvas);
    flagTexture.colorSpace = THREE.SRGBColorSpace;
    flagTextureKey = key;
    return flagTexture;
  }

  /** Un prop de construccion como grupo 3D simple, con los colores de
   *  la identidad. La bandera ondea en checkpoints y estandartes. */
  function buildPropVisual(prop: Prop, identity: Identity | null): THREE.Group {
    const g = new THREE.Group();
    const primary = new THREE.Color(identity?.primary ?? '#b91c1c');
    const secondary = new THREE.Color(identity?.secondary ?? '#f59e0b');
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a7f70 });
    const sand = new THREE.MeshStandardMaterial({ color: 0xc2b280 });
    const add = (mesh: THREE.Mesh, x: number, y: number, z: number): void => {
      mesh.position.set(x, y, z);
      g.add(mesh);
    };
    const box = (w: number, d: number, h: number, mat: THREE.Material): THREE.Mesh =>
      new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat);
    switch (prop.type) {
      case 'checkpoint': {
        add(box(1.2, 0.6, 0.6, sand), -1.5, 0, 0.3);
        add(box(1.2, 0.6, 0.6, sand), 1.5, 0, 0.3);
        add(box(4, 0.25, 0.25, new THREE.MeshStandardMaterial({ color: 0xd43d2a })), 0, 0, 1.1);
        add(box(0.2, 0.2, 2.2, wood), -1.8, 0, 1.1);
        add(box(0.2, 0.2, 2.2, wood), 1.8, 0, 1.1);
        break;
      }
      case 'observacion': {
        const tower = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.6, 6, 8),
          wood,
        );
        add(tower, 0, 0, 3);
        add(box(2.4, 2.4, 0.4, wood), 0, 0, 6.2);
        add(box(2.4, 2.4, 1, new THREE.MeshStandardMaterial({ color: primary })), 0, 0, 6.9);
        break;
      }
      case 'estandarte':
      case 'cartel': {
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 5, 8),
          wood,
        );
        add(pole, 0, 0, 2.5);
        const tex = getFlagTexture(identity);
        const flagMat = tex
          ? new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
          : new THREE.MeshBasicMaterial({ color: primary, side: THREE.DoubleSide });
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), flagMat);
        flag.position.set(1.3, 0, 4.2);
        g.add(flag);
        break;
      }
      case 'tienda': {
        const tent = new THREE.Mesh(
          new THREE.ConeGeometry(2.2, 2, 4),
          new THREE.MeshStandardMaterial({ color: secondary }),
        );
        add(tent, 0, 0, 1);
        add(box(3, 3, 0.8, new THREE.MeshStandardMaterial({ color: primary })), 0, 0, 0.4);
        break;
      }
      case 'almacen': {
        add(box(5, 4, 3, new THREE.MeshStandardMaterial({ color: 0x8a7f70 })), 0, 0, 1.5);
        add(box(5.4, 4.4, 0.4, new THREE.MeshStandardMaterial({ color: primary })), 0, 0, 3.2);
        break;
      }
      case 'barricada': {
        add(box(2, 0.8, 0.8, wood), -0.8, 0, 0.4);
        add(box(2, 0.8, 0.8, wood), 0.8, 0.3, 1);
        add(box(1.5, 0.7, 0.7, sand), 0, -0.4, 0.35);
        break;
      }
      case 'enfermeria': {
        add(box(3.5, 3, 2.4, new THREE.MeshStandardMaterial({ color: 0xf8f4f0 })), 0, 0, 1.2);
        const crossMat = new THREE.MeshBasicMaterial({ color: 0xd43d2a });
        add(box(1.2, 0.3, 0.3, crossMat), 0, 1.55, 1.6);
        add(box(0.3, 0.3, 1.2, crossMat), 0, 1.55, 1.6);
        break;
      }
    }
    return g;
  }
  const tmpMatrix = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  return {
    id: 'three-world',
    type: 'custom',
    renderingMode: '3d',

    onAdd(m: MapLibreMap, gl: WebGL2RenderingContext) {
      map = m;
      camera = new THREE.Camera();
      scene = new THREE.Scene();

      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;

      scene.add(new THREE.AmbientLight(0xffffff, 0.9));
      const sun = new THREE.DirectionalLight(0xffffff, 1.2);
      sun.position.set(100, 200, 100);
      scene.add(sun);

      // --- Baliza de inicio (Fase 1) -------------------------------------
      const merc = MercatorCoordinate.fromLngLat(SENTMENAT, 0);
      const scale = merc.meterInMercatorCoordinateUnits();
      marker = new THREE.Group();
      marker.position.set(merc.x, merc.y, merc.z);
      marker.scale.set(scale, scale, scale);

      const orange = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.9,
        transparent: true,
        opacity: 0.95,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(10, 0), orange);
      gem.position.set(0, 0, 30);
      marker.add(gem);
      // El cilindro de three.js tiene su eje en Y; en el espacio Mercator
      // la vertical es Z, asi que se gira 90 grados.
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(2.5, 2.5, 90, 12, 1, true),
        beamMat,
      );
      beam.rotation.x = Math.PI / 2;
      beam.position.set(0, 0, 45);
      marker.add(beam);
      ring = new THREE.Mesh(
        new THREE.RingGeometry(11, 14, 48),
        new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
        }),
      );
      ring.position.set(0, 0, 0.5);
      marker.add(ring);
      scene.add(marker);
      marker.traverse((o) => { o.frustumCulled = false; });

      // --- Soldados (InstancedMesh: un cuerpo y una cabeza por soldado) ---
      // frustumCulled = false es obligatorio: el bounding sphere de un
      // InstancedMesh se calcula desde su geometria en el origen (0,0,0
      // del mundo Mercator), no desde las matrices de las instancias, asi
      // que three.js lo descartaria entero por estar "fuera de pantalla"
      // aunque las instancias esten en Sentmenat.
      const bodyGeo = new THREE.CapsuleGeometry(0.26, 0.95, 4, 10);
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
      bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_SOLDIERS);
      bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      bodies.frustumCulled = false;
      scene.add(bodies);
      const headGeo = new THREE.SphereGeometry(0.21, 12, 10);
      const headMat = new THREE.MeshStandardMaterial({ color: 0xd9a066 });
      heads = new THREE.InstancedMesh(headGeo, headMat, MAX_SOLDIERS);
      heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      heads.frustumCulled = false;
      scene.add(heads);

      // --- Anillo de seleccion (una sola malla, se mueve a la escuadra) ---
      // Geometria en pixeles de pantalla (radio 30-36 px): antes era
      // 11-13,5 m, es decir ~1 px a zoom 13,5, invisible aunque la
      // seleccion funcionara.
      selectionRing = new THREE.Mesh(
        new THREE.RingGeometry(
          UNIT_VISUAL_PX.selectionRadius - 4,
          UNIT_VISUAL_PX.selectionRadius,
          48,
        ),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.95,
          side: THREE.DoubleSide,
          depthTest: false,
        }),
      );
      selectionRing.visible = false;
      selectionRing.frustumCulled = false;
      scene.add(selectionRing);
    },

    render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      const now = performance.now() / 1000;
      const squads = getSquads();
      const selectedId = getSelectedId();
      const zoom = map.getZoom();

      // Animacion de la baliza. A zoom lejano se exagera x2-4: el haz de
      // 90 m son solo 9 px a zoom 13,5, asi que sin esto tampoco se ve.
      const gem = marker.children[0];
      gem.rotation.y = now * 0.8;
      gem.rotation.x = now * 0.3;
      const pulse = 1 + 0.12 * Math.sin(now * 2);
      ring.scale.set(pulse, pulse, 1);
      const beaconMerc = MercatorCoordinate.fromLngLat(SENTMENAT, 0);
      const beaconFactor = Math.min(4, Math.max(1, Math.pow(2, 15 - zoom)));
      const beaconScale = beaconMerc.meterInMercatorCoordinateUnits() * beaconFactor;
      marker.scale.set(beaconScale, beaconScale, beaconScale);

      // --- LOD por zoom ---------------------------------------------------
      const showIcons = zoom < BALANCE.lod.iconMaxZoom;
      qualityFrameCount += 1;
      if (qualityFrameCount % 60 === 0) cachedQuality = loadSettings().quality;
      const soldiersMinZoom = soldiersMinZoomForQuality(cachedQuality);
      const showSoldiers = zoom >= soldiersMinZoom;
      const showFormation = !showIcons && !showSoldiers;

      // --- Props de construccion (Fase 4) ---------------------------------
      // Se dibujan a zoom medio/cercano. En construccion se ven a media
      // altura y semitransparentes; destruidos no se dibujan.
      const showProps = zoom >= 12;
      const identity = getIdentity();
      for (const prop of getProps()) {
        if (prop.state === 'destruido') {
          const old = propVisuals.get(prop.id);
          if (old) old.visible = false;
          continue;
        }
        let pg = propVisuals.get(prop.id);
        if (!pg) {
          pg = buildPropVisual(prop, identity);
          pg.traverse((o) => { o.frustumCulled = false; });
          scene.add(pg);
          propVisuals.set(prop.id, pg);
        }
        const pmerc = MercatorCoordinate.fromLngLat(prop.pos, 0);
        const pscale = pmerc.meterInMercatorCoordinateUnits();
        const propFactor = propScaleFactor(zoom, prop.pos[1]);
        pg.visible = showProps;
        pg.position.set(pmerc.x, pmerc.y, 0);
        pg.scale.set(pscale * prop.scale * propFactor, pscale * prop.scale * propFactor, pscale * prop.scale * propFactor);
        pg.rotation.z = -prop.rotation;
        if (prop.state === 'construyendo') {
          pg.scale.z = pscale * prop.scale * propFactor * (0.3 + 0.7 * prop.progress);
        }
      }

      let soldierIndex = 0;
      for (const squad of squads) {
        let vis = visuals.get(squad.id);
        if (!vis) {
          const color = new THREE.Color(squad.color);
          const icon = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: makeIconTexture(String(squad.soldiers.length), squad.color),
              depthTest: false,
              transparent: true,
            }),
          );
          icon.frustumCulled = false;
          scene.add(icon);

          const formation = new THREE.Group();
          const disc = new THREE.Mesh(
            new THREE.CircleGeometry(UNIT_VISUAL_PX.formationRadius, 32),
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.25,
              side: THREE.DoubleSide,
              depthTest: false,
            }),
          );
          disc.position.set(0, 0, 0.3);
          formation.add(disc);
          const ringMesh = new THREE.Mesh(
            new THREE.RingGeometry(UNIT_VISUAL_PX.formationRadius, UNIT_VISUAL_PX.formationRadius + 4, 48),
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.9,
              side: THREE.DoubleSide,
              depthTest: false,
            }),
          );
          ringMesh.position.set(0, 0, 0.4);
          formation.add(ringMesh);
          for (const [along, side] of FORMATION_OFFSETS_PX.slice(0, squad.soldiers.length)) {
            const dot = new THREE.Mesh(
              new THREE.CircleGeometry(UNIT_VISUAL_PX.formationDotRadius, 16),
              new THREE.MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.95,
                side: THREE.DoubleSide,
                depthTest: false,
              }),
            );
            dot.position.set(side, along, 0.5);
            formation.add(dot);
          }
          // Sin esto, three.js podria descartar el grupo por su
          // bounding sphere en el origen Mercator (igual que pasaba con
          // el InstancedMesh de los soldados).
          formation.traverse((o) => { o.frustumCulled = false; });
          scene.add(formation);
          vis = { icon, formation, color, count: squad.soldiers.length };
          visuals.set(squad.id, vis);
        }

        // Si la escuadra cambio de tamano (division, fusion, bajas), el
        // icono con el numero y los puntos de la formacion se redibujan.
        if (vis.count !== squad.soldiers.length) {
          vis.count = squad.soldiers.length;
          const oldMap = (vis.icon.material as THREE.SpriteMaterial).map;
          vis.icon.material.map = makeIconTexture(String(squad.soldiers.length), squad.color);
          oldMap?.dispose();
          // Puntos de la formacion: los dos primeros hijos son el disco
          // y el anillo; los demas son los puntos de los soldados.
          while (vis.formation.children.length > 2) {
            const child = vis.formation.children[2];
            vis.formation.remove(child);
          }
          for (const [along, side] of FORMATION_OFFSETS_PX.slice(0, squad.soldiers.length)) {
            const dot = new THREE.Mesh(
              new THREE.CircleGeometry(UNIT_VISUAL_PX.formationDotRadius, 16),
              new THREE.MeshBasicMaterial({
                color: vis.color,
                transparent: true,
                opacity: 0.95,
                side: THREE.DoubleSide,
                depthTest: false,
              }),
            );
            dot.position.set(side, along, 0.5);
            vis.formation.add(dot);
          }
        }

        const merc = MercatorCoordinate.fromLngLat(squad.pos, 0);
        const scale = merc.meterInMercatorCoordinateUnits();

        // Icono (lejos): 56 px de pantalla flotando a 44 px de altura.
        // Antes era 70 m = 1,2 px a zoom 11 y 7 px a zoom 13,5.
        const squadMpp = metersPerPixel(zoom, squad.pos[1]);
        const pxMerc = squadMpp * scale; // 1 px de pantalla, en unidades Mercator
        vis.icon.visible = showIcons;
        if (showIcons) {
          vis.icon.position.set(merc.x, merc.y, pxToMeters(UNIT_VISUAL_PX.iconHeight, zoom, squad.pos[1]) * scale);
          const iconSize = pxToMeters(UNIT_VISUAL_PX.iconDiameter, zoom, squad.pos[1]) * scale;
          vis.icon.scale.set(iconSize, iconSize, 1);
        }

        // Marcador de formacion (medio): el grupo usa 1 unidad local =
        // 1 px de pantalla, asi el disco mide 60 px de diametro a
        // cualquier zoom. Antes el disco era de 16 m = 1,6 px a zoom 13,5.
        vis.formation.visible = showFormation;
        if (showFormation) {
          vis.formation.position.set(merc.x, merc.y, merc.z);
          vis.formation.scale.set(pxMerc, pxMerc, pxMerc);
        }

        // Munecos 3D (cerca): un soldado por instancia, en formacion
        // orientada segun el rumbo de la escuadra. Altura en pantalla
        // ~26 px (antes 1,5 m reales = 0,15 px a zoom 13,5 y 2,4 px a
        // zoom 17,5). La capsula de three.js tiene su eje en Y, pero en
        // Mercator lo vertical es Z: sin girarla 90 grados el muneco
        // quedaba tumbado en horizontal.
        const forwardX = Math.sin(squad.heading);
        const forwardY = Math.cos(squad.heading);
        const rightX = Math.cos(squad.heading);
        const rightY = -Math.sin(squad.heading);
        const heightM = soldierHeightM(zoom, squad.pos[1]);
        const instScale = (heightM / 1.47) * scale;
        const qStand = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
        const qHeading = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -squad.heading);
        tmpQuat.copy(qHeading).multiply(qStand);
        for (let i = 0; i < squad.soldiers.length; i++) {
          const [alongPx, sidePx] = FORMATION_OFFSETS_PX[i % FORMATION_OFFSETS_PX.length];
          const dx = (forwardX * alongPx + rightX * sidePx) * pxMerc;
          const dy = (forwardY * alongPx + rightY * sidePx) * pxMerc;
          tmpColor.set(squad.color).multiplyScalar(0.55);
          if (showSoldiers) {
            tmpPos.set(merc.x + dx, merc.y + dy, (heightM / 2) * scale);
            tmpScale.set(instScale, instScale, instScale);
            tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
            bodies.setMatrixAt(soldierIndex, tmpMatrix);
            bodies.setColorAt(soldierIndex, tmpColor);
            tmpPos.set(merc.x + dx, merc.y + dy, heightM * 0.92 * scale);
            tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
            heads.setMatrixAt(soldierIndex, tmpMatrix);
          }
          soldierIndex++;
        }
      }
      bodies.count = showSoldiers ? soldierIndex : 0;
      heads.count = showSoldiers ? soldierIndex : 0;
      bodies.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;

      // --- Vehiculos: una caja + cabina por vehiculo. Si esta asignado,
      // va junto a su escuadra (detras de la formacion); si no, aparcado
      // en su deposito de Sentmenat. Solo se ven a zoom medio/cercano.
      const showVehicles = zoom >= 12;
      for (const vehicle of getVehicles()) {
        let vg = vehicleVisuals.get(vehicle.id);
        if (!vg) {
          vg = new THREE.Group();
          const vcolor = VEHICLE_COLORS[vehicle.type] ?? 0x999999;
          const body = new THREE.Mesh(
            new THREE.BoxGeometry(2, 4.5, 1.2),
            new THREE.MeshStandardMaterial({ color: vcolor }),
          );
          body.position.set(0, 0, 0.7);
          vg.add(body);
          const cabin = new THREE.Mesh(
            new THREE.BoxGeometry(1.8, 2, 0.9),
            new THREE.MeshStandardMaterial({ color: 0x22303f }),
          );
          cabin.position.set(0, -0.4, 1.6);
          vg.add(cabin);
          vg.traverse((o) => { o.frustumCulled = false; });
          scene.add(vg);
          vehicleVisuals.set(vehicle.id, vg);
        }
        const squadOfVehicle = squads.find((s) => s.id === vehicle.squadId);
        const vpos: [number, number] = squadOfVehicle
          ? [squadOfVehicle.pos[0] + 0.00012, squadOfVehicle.pos[1] - 0.00012]
          : vehicle.depot;
        const vmerc = MercatorCoordinate.fromLngLat(vpos, 0);
        const vscale = vmerc.meterInMercatorCoordinateUnits();
        const vFactor = vehicleScaleFactor(zoom, vpos[1]);
        vg.visible = showVehicles;
        vg.position.set(vmerc.x, vmerc.y, 0);
        vg.scale.set(vscale * vFactor, vscale * vFactor, vscale * vFactor);
        vg.rotation.z = squadOfVehicle ? -squadOfVehicle.heading : 0;
      }

      // Anillo de seleccion sobre la escuadra seleccionada.
      const selected = squads.find((s) => s.id === selectedId);
      if (selected) {
        const merc = MercatorCoordinate.fromLngLat(selected.pos, 0);
        const scale = merc.meterInMercatorCoordinateUnits();
        selectionRing.visible = true;
        selectionRing.position.set(merc.x, merc.y, pxToMeters(1, zoom, selected.pos[1]) * scale);
        const selPulse = 1 + 0.06 * Math.sin(now * 3);
        const selPx = metersPerPixel(zoom, selected.pos[1]) * scale * selPulse;
        selectionRing.scale.set(selPx, selPx, 1);
      } else {
        selectionRing.visible = false;
      }

      camera.projectionMatrix = new THREE.Matrix4().fromArray(
        options.modelViewProjectionMatrix as unknown as number[],
      );
      renderer.resetState();
      renderer.render(scene, camera);
      // La baliza y las unidades se mueven: avisar a MapLibre para repintar.
      map.triggerRepaint();
    },

    onRemove() {
      renderer?.dispose();
    },
  };
}

export { SENTMENAT };
