import { MercatorCoordinate } from 'maplibre-gl';
import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';
import * as THREE from 'three';

/**
 * Capa personalizada de three.js sobre MapLibre (API MapLibre v6).
 *
 * Demuestra que three.js comparte camara y proyeccion con el mapa:
 * un marcador 3D (baliza) anclado a las coordenadas reales de Sentmenat.
 * En la Fase 1 es solo una prueba visible; en fases posteriores aqui
 * viviran soldados, vehiculos y props, con instancing y LOD.
 */

const SENTMENAT: [number, number] = [2.137, 41.61];

export function createBeaconLayer(): CustomLayerInterface {
  let map: MapLibreMap;
  let renderer: THREE.WebGLRenderer;
  let scene: THREE.Scene;
  let camera: THREE.Camera;
  let marker: THREE.Object3D;
  let ring: THREE.Mesh;

  return {
    id: 'three-beacon',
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

      // Luz ambiental + direccional para que el marcador se vea en cualquier zoom.
      scene.add(new THREE.AmbientLight(0xffffff, 0.9));
      const sun = new THREE.DirectionalLight(0xffffff, 1.2);
      sun.position.set(100, 200, 100);
      scene.add(sun);

      // Origen del modelo en coordenadas Mercator del mapa.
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

      // Octaedro flotante a 30 m de altura: la "baliza" de inicio.
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(10, 0), orange);
      gem.position.set(0, 0, 30);
      marker.add(gem);

      // Haz vertical de 90 m: visible desde lejos, como un faro tactico.
      // El cilindro de three.js tiene su eje en Y; en el espacio Mercator
      // la vertical es Z, asi que se gira 90 grados.
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 90, 12, 1, true), beamMat);
      beam.rotation.x = Math.PI / 2;
      beam.position.set(0, 0, 45);
      marker.add(beam);

      // Anillo en el suelo (radio 14 m) que pulsa. RingGeometry vive en el
      // plano XY, que en el espacio Mercator es el plano del suelo.
      ring = new THREE.Mesh(
        new THREE.RingGeometry(11, 14, 48),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
      );
      ring.position.set(0, 0, 0.5);
      marker.add(ring);

      scene.add(marker);
    },

    render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      const now = performance.now() / 1000;
      // Rotacion del octaedro y pulso del anillo.
      const gem = marker.children[0];
      gem.rotation.y = now * 0.8;
      gem.rotation.x = now * 0.3;
      const pulse = 1 + 0.12 * Math.sin(now * 2);
      ring.scale.set(pulse, pulse, 1);

      // Matriz modelo-vista-proyeccion de MapLibre: convierte las
      // coordenadas Mercator del mundo a espacio de clip.
      camera.projectionMatrix = new THREE.Matrix4().fromArray(
        options.modelViewProjectionMatrix as unknown as number[],
      );
      renderer.resetState();
      renderer.render(scene, camera);
      // MapLibre necesita que se le avise para repintar la capa animada.
      map.triggerRepaint();
    },

    onRemove() {
      renderer?.dispose();
    },
  };
}

export { SENTMENAT };
