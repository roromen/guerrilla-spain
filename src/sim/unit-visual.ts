// ---------------------------------------------------------------------------
// Tamanos visuales de las unidades (Fases 2-5, corregido).
//
// LECCION: las unidades se dibujaban a escala real (un soldado de 1,5 m,
// un disco de formacion de 16 m de diametro, un icono de 70 m). A los
// zooms en los que se juega eso es invisible:
//   zoom 13,5 -> 1 m = 0,1 px: un soldado mide 0,15 px, el disco 1,6 px.
//   zoom 15,5 -> 1 m = 0,4 px: un soldado mide 0,6 px, el disco 6 px.
//   zoom 17,5 -> 1 m = 1,6 px: un soldado mide 2,4 px.
// Por eso en el navegador se veian las calles y los edificios pero ni un
// solo soldado, icono o etiqueta, a ningun zoom. Los juegos de estrategia
// exageran el tamano de las unidades: aqui los tamanos se definen en
// PIXELES DE PANTALLA y se convierten a metros segun el zoom, asi una
// escuadra se ve igual de grande a zoom 13 que a zoom 17.
// ---------------------------------------------------------------------------

/** Metros por pixel de pantalla a un zoom y latitud dados. */
export function metersPerPixel(zoom: number, lat: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

/** Metros que ocupan N pixeles de pantalla a ese zoom y latitud. */
export function pxToMeters(px: number, zoom: number, lat: number): number {
  return px * metersPerPixel(zoom, lat);
}

// --- Tamanos objetivo, en pixeles de pantalla ------------------------------
export const UNIT_VISUAL_PX = {
  /** Diametro del icono con el numero de soldados (zoom < 12). */
  iconDiameter: 56,
  /** Altura a la que flota el icono sobre la escuadra. */
  iconHeight: 44,
  /** Radio del disco de formacion (zoom medio). */
  formationRadius: 30,
  /** Radio de cada punto-soldado del marcador de formacion. */
  formationDotRadius: 6,
  /** Radio exterior del anillo de seleccion. */
  selectionRadius: 36,
  /** Altura deseada de un muneco 3D en pantalla (zoom cercano). */
  soldierHeight: 26,
  /** Longitud deseada de un vehiculo en pantalla. */
  vehicleLength: 26,
  /** Anchura deseada de un prop en pantalla (minimo visible). */
  propWidth: 20,
} as const;

/** Altura de un muneco 3D, en metros: 26 px de pantalla, con un minimo
 *  de 3 m (que no sea un enano a zoom 20) y un maximo de 18 m (que no sea
 *  un gigante a zoom 15,5). La capsula 3D mide 1,47 m de alto en local. */
export function soldierHeightM(zoom: number, lat: number): number {
  return Math.min(18, Math.max(3, pxToMeters(UNIT_VISUAL_PX.soldierHeight, zoom, lat)));
}

/** Factor por el que hay que escalar un vehiculo de 4,5 m para que mida
 *  ~26 px en pantalla (maximo x6: a zoom lejano sigue siendo pequeno,
 *  pero a partir de zoom 15 ya se ve bien). */
export function vehicleScaleFactor(zoom: number, lat: number): number {
  return Math.min(6, Math.max(1, pxToMeters(UNIT_VISUAL_PX.vehicleLength, zoom, lat) / 4.5));
}

/** Factor para un prop de ~4 m de ancho (maximo x3). */
export function propScaleFactor(zoom: number, lat: number): number {
  return Math.min(3, Math.max(1, pxToMeters(UNIT_VISUAL_PX.propWidth, zoom, lat) / 4));
}

/** Desplazamientos de la formacion, en PIXELES de pantalla
 *  [adelante, lado]. Antes eran metros (2,5 m), por eso los 5 soldados
 *  cabian en 2 px. */
export const FORMATION_OFFSETS_PX: [number, number][] = [
  [0, 0],
  [16, 12],
  [16, -12],
  [-16, 12],
  [-16, -12],
  [28, 0],
  [-28, 0],
  [0, 22],
];
