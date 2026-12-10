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
- Diagnóstico visible en la propia página: la línea de estado del pie
  muestra si el mapa está cargando, listo o con error (en el móvil no hay
  consola). Si el mapa no termina de cargar en 15 s, prueba
  automáticamente con el estilo de reserva OpenFreeMap "liberty".

## Incidencia resuelta: mapa negro (10-12-2026)

**Síntoma:** el mapa se veía negro: solo el fondo `rgb(12,12,12)` del
estilo, sin calles, edificios ni etiquetas, sin baliza 3D y sin que el
evento `load` de MapLibre se disparase.

**Causa raíz:** el worker de MapLibre no se empaquetaba. MapLibre procesa
las teselas vectoriales en un Web Worker que por defecto busca en
`./maplibre-gl-worker.mjs` junto al módulo; en la build de Vite el
módulo queda en `dist/assets/index-*.js`, así que el worker se pedía en
`dist/assets/maplibre-gl-worker.mjs`… que no existía (404). Sin worker,
las teselas nunca se procesan, quedan eternamente en estado "cargando"
y `load` no se dispara jamás. El estilo, los sprites, los glifos y las
teselas estaban bien (todos HTTP 200, y una tesela real de Sentmenat
decodificada contiene 79 tramos de carretera, edificios y el topónimo
Sentmenat). La capa de extrusión, la capa three.js y el service worker
quedaron descartados como causa: la extrusión referencia una
fuente/capa que sí existe en el estilo, la expresión de alturas es
válida según el style-spec, y el service worker solo intercepta el
mismo origen, nunca las teselas.

**Arreglo:** en `src/main.ts` se importa el worker con
`import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'`
(Vite lo copia a `dist/assets/`) y se llama a
`setWorkerUrl(workerUrl)` antes de crear el mapa. Además: los extras
del mapa (extrusión + baliza) van dentro de try/catch para que un fallo
suyo no pueda romper el bucle de render, la expresión de alturas usa
`case`/`has` en vez de `coalesce`/`to-number` sobre propiedades
ausentes, y hay estilo de reserva automático a los 15 s.

## Estilo de teselas elegido

**OpenFreeMap "dark"** — `https://tiles.openfreemap.org/styles/dark`

Se eligió frente a los demotiles de MapLibre porque es un estilo completo y
mantenido (47 capas, fuente vectorial `openmaptiles` del planeta OSM), con
fondo oscuro táctico, sin clave de API y sin Google Maps. Verificado con
HTTP 200 tanto el JSON del estilo como una tesela vectorial real de
Sentmenat (`.../planet/20261122_124456_pt/14/8289/6106.pbf` → 200, 22 KB,
decodificada: 79 tramos de carretera, edificios y topónimo Sentmenat).
Ojo: la URL de tesela sin el segmento de versión del planeta
(`.../planet/14/…`) responde 200 pero vacía (0 bytes); MapLibre usa la
URL versionada que devuelve el TileJSON, así que no es un problema en la
práctica. La capa de edificios del estilo es plana; la extrusión 3D la
añade este proyecto encima.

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
