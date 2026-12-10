# GUERRILLA SPAIN — Fase 1: Mapa

Juego táctico de guerrilla en tiempo real sobre el mapa real de España.
Empieza débil en Sentmenat, Barcelona. Ambientación ficticia: el enemigo se
llama de forma configurable ("Fuerzas del Estado" y "Policía"), sin personas
reales ni eventos reales actuales.

**Esta es solo la Fase 1.** Incluye el mapa, los edificios extruidos y una
prueba visible de integración three.js. No hay unidades, combate, economía,
niebla de guerra ni guardado de partida todavía: eso llega en las fases 2-10.

## Qué incluye la Fase 1

- Vite + TypeScript, un solo código para PC y móvil.
- Mapa de toda España con MapLibre GL JS y datos de OpenStreetMap, cargado
  por teselas vectoriales bajo demanda.
- Estilo táctico oscuro, con carreteras diferenciadas por tipo.
- Vista inicial en Sentmenat, Barcelona (41.610, 2.137), zoom ~13.5.
  Zoom máximo 20: permite acercarse a unos 15 m sobre la calle.
- Edificios extruidos desde la huella de OSM (`fill-extrusion`):
  altura real (`render_height`) si existe, si no `building:levels × 3 m`,
  y si tampoco hay plantas, estimación de 7 m.
- three.js integrado sobre MapLibre mediante custom layer (misma cámara y
  proyección): una baliza 3D naranja animada en Sentmenat (octaedro flotante,
  haz vertical y anillo pulsante) demuestra que la integración funciona.
- PWA instalable: `manifest.webmanifest` + service worker (cache del app
  shell; las teselas no se cachean).
- UI mínima en español: barra superior con título, indicador de fase,
  coordenadas y zoom en vivo, botón para centrar en Sentmenat y aviso de
  prototipo. Controles de ratón y táctil nativos de MapLibre.

## Estilo de teselas elegido

**OpenFreeMap "dark"** — `https://tiles.openfreemap.org/styles/dark`

Se eligió frente a los demotiles de MapLibre porque es un estilo completo y
mantenido (47 capas, fuente vectorial `openmaptiles` del planeta OSM), con
fondo oscuro táctico, sin clave de API y sin Google Maps. Verificado con
HTTP 200 tanto el JSON del estilo como una tesela vectorial
(`.../planet/14/8115/6250.pbf` → 200). La capa de edificios del estilo es
plana; la extrusión 3D la añade este proyecto encima.

## Probar en local

Requisitos: Node.js 20+ y npm.

```bash
npm install
npm run dev      # servidor de desarrollo en http://localhost:5173
npm run build    # compila TypeScript y genera dist/
npm run preview  # sirve dist/ en http://localhost:4173
```

## Desplegar en GitHub Pages

El proyecto ya usa `base: './'` en `vite.config.ts`, así que funciona
bajo cualquier subruta (`https://<usuario>.github.io/guerrilla-spain/`).

1. Crea un repositorio público en GitHub, por ejemplo `guerrilla-spain`.
2. Sube el contenido de esta carpeta a la rama `main`.
3. Compila y publica el contenido de `dist/` en GitHub Pages, por ejemplo
   con GitHub Actions (workflow `actions/upload-pages-artifact` +
   `actions/deploy-pages` sobre `dist/`) o publicando `dist/` en la rama
   `gh-pages`.
4. Abre `https://<usuario>.github.io/guerrilla-spain/` en PC o móvil.
5. Para instalarlo como app: en iPhone, Safari → Compartir → Añadir a
   pantalla de inicio; en Android, Chrome → Instalar app.

No hay claves de API en el repositorio ni dependencias innecesarias:
solo `maplibre-gl`, `three` y las herramientas de build (`vite`,
`typescript`, `@types/three`).

## Qué falta (fases siguientes)

- Fase 2: unidades 3D con LOD, selección y movimiento por carreteras reales
  con ETA, tiempo de juego y multiplicadores.
- Fase 3: organización militar (jerarquía, roles, rangos, vehículos).
- Fase 4: identidad (nombre y editor de bandera) y construcción de props.
- Fase 5: economía de suministros, almacenes y reclutamiento.
- Fase 6: niebla de guerra, observadores y espías.
- Fase 7: enemigo (policía, alerta por zonas, ejército).
- Fase 8: combate en vivo 3D e informes de batalla.
- Fase 9: audio posicional.
- Fase 10: guardado (IndexedDB + exportar/importar), optimización móvil
  y pulido.

## Riesgos y limitaciones conocidas

- **Alturas de edificios en OSM:** la mayoría de edificios de pueblos como
  Sentmenat no tienen `height` ni `building:levels` en OSM. La huella es
  real, pero la altura se estima (7 m por defecto). No es un error del
  juego: es un límite de los datos.
- **Teselas:** dependen de tiles.openfreemap.org. Es un servicio gratuito
  sin clave; si cae o limita, el mapa no carga teselas nuevas. No hay
  teselas alojadas en el propio repo en la Fase 1 (PMTiles se evaluará
  más adelante, solo para la zona de Barcelona, porque el mapa completo
  de España pesa demasiado).
- **Tamaño del bundle:** el JS compilado es de ~1,6 MB sin comprimir
  (435 KB gzip) porque incluye MapLibre + three.js en un solo chunk.
  Aceptable para la Fase 1; en fases posteriores se separará en chunks.
- **Sin conexión:** el service worker cachea solo el app shell. Sin red,
  la app abre pero el mapa queda sin teselas.
- **No verificado en móvil real:** la build se ha servido y comprobado en
  este entorno (HTTP 200, sintaxis JS válida, URLs reales), pero la carga
  real de teselas, el render WebGL y la instalación PWA en iPhone/Android
  quedan pendientes de prueba en dispositivo real.
