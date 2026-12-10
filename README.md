# GUERRILLA SPAIN — Fase 3: Organización

Juego táctico de guerrilla en tiempo real sobre el mapa real de España.
Empieza débil en Sentmenat, Barcelona. Ambientación ficticia: el enemigo se
llama de forma configurable ("Fuerzas del Estado" y "Policía"), sin personas
reales ni eventos reales actuales.

**Esta es la Fase 3.** Sobre el mapa y las unidades de las Fases 1-2 (ya
confirmadas por el usuario), añade la organización militar completa y un
mapa claro. No hay combate, economía, niebla de guerra ni guardado de
partida todavía: eso llega en las fases 4-10.

## Qué incluye la Fase 3

- **Cambio de estilo del mapa (petición del usuario):** el estilo oscuro
  de las Fases 1-2 se veía todo negro en general. Ahora el mapa base es
  OpenFreeMap **"liberty"** (claro): fondo crema, parques y bosques en
  verde, agua en azul, campo en tonos naturales y carreteras bien
  diferenciadas. La UI táctica oscura se mantiene por encima. El estilo
  de reserva pasa a ser OpenFreeMap "bright" (también claro).
- **Edificios extruidos adaptados al estilo claro:** el estilo liberty ya
  trae su propia capa `building-3d`, pero sin altura de reserva (los
  edificios sin `render_height` quedarían planos). Se oculta la del
  estilo y se añade la nuestra (`gs-building-3d`) con la misma expresión
  de alturas de la Fase 1 (`render_height`, si no `levels × 3 m`, si no
  7 m) y color gris azulado `#7c8694`, que se lee bien sobre el mapa
  claro. La fuente sigue siendo `openmaptiles` / `building`, igual que
  en el estilo oscuro.
- **Jerarquía editable** (`src/sim/org.ts`): Mando de Zona — Sentmenat >
  Brigada del Vallès > 1.ª Sección > Escuadra Alfa y Escuadra Bravo.
  Cada nodo se puede renombrar (casilla de texto) y mover a otro superior
  del nivel inmediatamente superior (menú "Mover a…", o arrastrar y
  soltar en PC). No se permiten saltos de nivel ni ciclos.
- **Soldados simples:** un rol y un rango cada uno. Roles: fusilero,
  ametrallador, tirador selecto, médico, conductor, ingeniero, observador,
  espía, logística, radio/mando. Rangos: Soldado (+0%), Cabo (+5%),
  Sargento (+10%), Teniente (+15%), Capitán (+20%) — solo etiqueta y
  bonus de mando del líder (el combate que lo usa llega en la Fase 8).
  Alfa empieza con sargento, ametrallador y médico; Bravo con tirador
  selecto e ingeniero.
- **Acciones de organización:** crear escuadra desde plantilla (Estándar,
  Apoyo, Reconocimiento), renombrar, dividir (soldados seleccionados con
  checkbox; cada parte queda entre 2 y 8 soldados), fusionar (total
  máximo 8), reasignar soldados uno a uno (checkbox + destino, o
  arrastrar y soltar en PC), poner líderes (★) y simular bajas.
- **Vehículos** (todo en `src/data/balance.ts`): coche (5 plazas,
  90 km/h), furgoneta (8, 80 km/h), camión (12, 70 km/h), moto (2,
  70 km/h), todoterreno (5, 85 km/h) y blindado ligero (6, 65 km/h,
  blindaje 60, **bloqueado** hasta tener suministros o capturas, Fase 5).
  Empieza con 1 coche y 1 furgoneta aparcados en Sentmenat, asignables
  desde el panel. Cada soldado tiene asiento (conductor, copiloto,
  pasajero, torreta en el blindado); si el conductor causa baja, otro
  toma el volante (primero un conductor de rol, si no un pasajero).
  Una escuadra con vehículo se mueve a la velocidad del vehículo por
  carretera (el ETA y la ruta OSRM usan esa velocidad) y se ve el
  vehículo 3D junto a su unidad en el mapa (a zoom ≥ 12).
- **Pantalla de organización:** botón "☰ Organización" en la barra
  superior (o tecla `O`). En móvil es una hoja inferior; en PC, un
  panel lateral. Árbol colapsable de la jerarquía, lista de soldados con
  rol y rango editables, selección múltiple, menú contextual con los
  menús desplegables, y sección de vehículos. Los cambios se reflejan
  en el mapa: una escuadra dividida aparece como dos unidades, una
  fusionada como una sola, y el icono con el número de soldados se
  actualiza.
- **Test headless de la organización** (`tests/simulate-phase3.ts`):
  40 checks (jerarquía inicial, renombrar, dividir, fusionar, mover
  soldados, líderes, plantillas, vehículos y asientos, baja del
  conductor y del líder, escuadra vacía que desaparece, mover nodos).
  El test de la Fase 2 sigue pasando (29 checks, OSRM en vivo 841 m).

## Qué incluye la Fase 2

- **Simulación separada del render, con tick fijo** (`src/sim/engine.ts`):
  la simulación avanza en pasos fijos de 0,5 s de juego, da igual el
  multiplicador de tiempo o los fps. El render solo lee el estado.
- **Tiempo de juego** (`src/sim/time.ts`): pausa activa (se pueden dar
  órdenes en pausa) y multiplicadores ⏸ ×1 ×2 ×5 ×10 ×30 ×60, con botones
  grandes en la barra superior (PC y móvil). La barra muestra el día y la
  hora de juego.
- **Fórmula del tiempo:** a ×1, un día de juego (24 h) dura 5 h reales,
  es decir **4,8 s de juego por cada segundo real**. Fórmula general:
  `sJuegoPorSReal = 4,8 × multiplicador`. Un viaje de 1 h de juego son
  12,5 min reales a ×1, 75 s a ×10 y 12,5 s a ×60.
- **Unidades iniciales:** Escuadra Alfa (naranja) y Escuadra Bravo
  (turquesa), 5 soldados cada una, en Sentmenat. Cada soldado es simple:
  nombre y rol (de momento todos fusileros).
- **LOD 3D con three.js** (`src/three-layer.ts`): zoom < 12 → icono con el
  número de soldados; zoom 12–15,5 → marcador de formación (anillo +
  puntos); zoom ≥ 15,5 → muñecos 3D lowpoly reales, uno por soldado (si
  una escuadra es de 5, se ven 5), con InstancedMesh para cuerpo y cabeza.
  La baliza 3D de la Fase 1 sigue en su sitio. Transiciones por
  visibilidad, sin crear ni destruir geometrías (sin parpadeos).
- **Selección y órdenes:** toca o haz clic en una escuadra para
  seleccionarla (anillo de selección pulsante + panel inferior con nombre,
  soldados, estado y ETA). Toca el mapa para marcar el destino: se dibuja
  la ruta (discontinua) con distancia y ETA **antes de confirmar**, y el
  botón "Confirmar ruta" pone la escuadra en marcha. Clic derecho en PC
  ordena mover directamente. "Cancelar ruta" detiene la escuadra donde
  está. La ruta activa se dibuja en el mapa en el color de la escuadra.
- **Waypoints (cadena de órdenes):** con Shift + clic en PC, o con el
  botón "＋ Waypoint" en el móvil, cada toque añade un punto intermedio;
  la ruta y el ETA total se recalculan para toda la cadena.
- **Movimiento por carreteras reales:** cada tramo se calcula con OSRM
  público (`router.project-osrm.org`, perfil a pie, sin clave) y la
  unidad viaja por la polilínea a 5 km/h de juego. Si OSRM falla o no
  responde en 8 s, ese tramo usa el **plan B local**: línea recta, campo
  a través, a 3 km/h, y el panel lo marca siempre como **"ruta
  aproximada"** (nunca se hace pasar una recta por una ruta real).
- **Balance en un solo archivo** (`src/data/balance.ts`): velocidades,
  tamaños de escuadra, escala de tiempo, LOD y límites de OSRM. Sin
  números escondidos en el código.
- **Test headless de la simulación** (`tests/simulate-phase2.ts`):
  29 checks (reloj, geometría, movimiento, cadenas de tramos,
  determinismo del tick fijo, cancelar ruta y OSRM en vivo).

## Cómo se juega (Fase 3)

1. Toca la Escuadra Alfa o Bravo en el mapa (o acércate y toca un
   muñeco). Se abre el panel inferior.
2. Toca un punto del mapa: aparece la ruta pendiente con distancia, ETA
   y origen (OSRM o aproximada).
3. Pulsa "Confirmar ruta" (o clic derecho en PC para ordenar directo).
4. La escuadra camina por la ruta. Cambia la velocidad (×10, ×30…)
   para verla avanzar rápido. En pausa puedes dar órdenes igualmente.
5. Con Shift + clic (PC) o el botón "＋ Waypoint" (móvil), añade puntos
   intermedios antes de confirmar.
6. Pulsa "☰ Organización" (o la tecla `O` en PC) para abrir la
   pantalla de organización: renombra unidades, cambia roles y rangos,
   divide o fusiona escuadras, mueve soldados y asigna el coche o la
   furgoneta a una escuadra. Con vehículo, la escuadra viaja mucho más
   rápido por carretera.

- Vite + TypeScript, un solo código para PC y móvil.
- Mapa de toda España con MapLibre GL JS y datos de OpenStreetMap, cargado
  por teselas vectoriales bajo demanda.
- Estilo claro OpenFreeMap "liberty" (Fase 3; antes "dark"): fondo crema,
  zonas arboladas en verde, agua en azul, carreteras diferenciadas por
  tipo. Estilo de reserva "bright".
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

## Estilo de teselas elegido (Fase 3: cambio a claro)

**OpenFreeMap "liberty"** — `https://tiles.openfreemap.org/styles/liberty`

En las Fases 1-2 se usaba OpenFreeMap "dark". El usuario pidió el cambio
porque el mapa se veía todo negro en general: liberty es claro (fondo
`#f8f4f0`), con parques en verde `#d8e8c8`, bosques en verde, agua en
azul `rgb(158,189,255)` y carreteras bien diferenciadas. Es el mismo
proveedor y la misma fuente vectorial `openmaptiles` del planeta OSM
(111 capas), sin clave de API y sin Google Maps. Verificado con HTTP 200
tanto el JSON del estilo como una tesela vectorial real de Sentmenat
(`.../planet/20261122_124456_pt/14/8289/6106.pbf` → 200, 22 KB). La capa
de edificios del estilo es plana; la extrusión 3D la añade este proyecto
encima (ver arriba: se oculta la `building-3d` del estilo para no
duplicar la extrusión).

## Probar en local

Requisitos: Node.js 20+ y npm.

```bash
npm install
npm run dev      # servidor de desarrollo en http://localhost:5173
npm run build    # compila TypeScript y genera dist/
npm run preview  # sirve dist/ en http://localhost:4173
# Test headless de la simulación de la Fase 2 (29 checks):
./node_modules/.bin/esbuild tests/simulate-phase2.ts --bundle --platform=node --format=esm --outfile=/tmp/gs-phase2-test.mjs
node /tmp/gs-phase2-test.mjs
# Test headless de la organización de la Fase 3 (40 checks):
./node_modules/.bin/esbuild tests/simulate-phase3.ts --bundle --platform=node --format=esm --outfile=/tmp/gs-phase3-test.mjs
node /tmp/gs-phase3-test.mjs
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

- Fase 4: identidad (nombre y editor de bandera) y construcción de props.
  Nota del usuario (10-12-2026): en esa fase se estudiará también poder
  construir terreno y carreteras nuevas (con equipo, tiempo y recursos);
  OSRM no conoce los descampados ni las carreteras que construya el
  jugador, así que esas carreteras nuevas tendrán que entrar en el grafo
  local de rutas del juego, no en OSRM.
- Fase 5: economía de suministros, almacenes y reclutamiento.
- Fase 6: niebla de guerra, observadores y espías.
- Fase 7: enemigo (policía, alerta por zonas, ejército).
- Fase 8: combate en vivo 3D e informes de batalla.
- Fase 9: audio posicional.
- Fase 10: guardado (IndexedDB + exportar/importar), optimización móvil
  y pulido.

## Riesgos y limitaciones conocidas

- **OSRM público:** servicio gratuito de uso justo, sin clave. Si limita
  o cae, el juego sigue funcionando con el plan B (línea recta, campo a
  través, 3 km/h), marcado como aproximado en la UI. El grafo local de
  OSM previsto en el plan sigue pendiente para fases posteriores.
  Además, OSRM se pide siempre con perfil a pie (también para las
  escuadras con vehículo: la geometría de la ruta es la misma y solo
  cambia la velocidad y el ETA); el perfil de coche y el grafo local
  llegarán con el grafo propio.
- **Estilo claro (Fase 3):** liberty trae su propia capa `building-3d`
  sin altura de reserva; el juego la oculta y pone la suya con alturas
  estimadas. Si OpenFreeMap cambia el nombre de esa capa, la extrusión
  del estilo quedaría visible y la nuestra se sumaría encima: se vería
  doble, pero el mapa seguiría funcionando.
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
  este entorno (HTTP 200, sintaxis JS válida, URLs reales, simulación
  con 29 checks y OSRM en vivo), pero el render 3D real de las unidades,
  los gestos táctiles, la selección por toque y la instalación PWA en
  iPhone/Android quedan pendientes de prueba en dispositivo real.
- **Sin guardado todavía:** al recargar la página, las escuadras vuelven
  a su posición inicial en Sentmenat y el reloj a Día 1, 08:00. El
  guardado llega en la Fase 10.
