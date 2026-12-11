// ---------------------------------------------------------------------------
// GUERRILLA SPAIN - Balance de la Fase 3 (y base para fases posteriores).
// Todo el balance vive aqui: nada de numeros escondidos en el codigo de la
// simulacion, el render o la UI. Si hay que ajustar velocidades, tamanos,
// roles, rangos o vehiculos, se toca solo este archivo.
// ---------------------------------------------------------------------------

export const BALANCE = {
  /** Tiempo de juego. A x1, un dia completo de juego (24 h) dura 5 h reales:
   *  24 h juego = 86.400 s juego; 5 h reales = 18.000 s reales.
   *  86.400 / 18.000 = 4,8 s de juego por cada segundo real a x1.
   *  Formula general: sJuegoPorSReal = 4,8 * multiplicador.
   *  Ejemplo: un viaje de 1 h de juego son 3.600 s juego:
   *    a x1  -> 3.600 / 4,8       = 750 s reales  (12,5 min)
   *    a x10 -> 3.600 / 48        = 75 s reales
   *    a x60 -> 3.600 / 288       = 12,5 s reales
   */
  time: {
    /** Segundos de juego que avanzan por cada segundo real a velocidad x1. */
    gameSecondsPerRealSecondAtX1: 4.8,
    /** Paso fijo de la simulacion, en segundos de juego. La simulacion
     *  avanza siempre en pasos de este tamano, da igual el multiplicador:
     *  a x60 se ejecutan mas pasos por frame, pero cada paso es identico. */
    tickGameSeconds: 0.5,
    /** Hora de inicio de la partida. */
    startDay: 1,
    startHour: 8,
    startMinute: 0,
  },

  /** Multiplicadores de tiempo disponibles (0 = pausa activa). */
  speeds: [0, 1, 2, 5, 10, 30, 60] as const,

  /** Velocidades de marcha a pie (km/h de juego). */
  movement: {
    /** Por carretera real (ruta OSRM). */
    walkRoadKmh: 5,
    /** Campo a traves / ruta aproximada (linea recta). */
    walkOffRoadKmh: 3,
  },

  /** Escuadras iniciales de la guerrilla en Sentmenat. */
  squads: {
    /** Soldados por escuadra inicial. */
    size: 5,
    /** Tamano minimo de una escuadra al dividirla (una escuadra dividida
     *  puede quedar en 2; para crear una escuadra nueva se usan 4-8). */
    minSize: 2,
    /** Tamano maximo de una escuadra (tambien limite al fusionar). */
    maxSize: 8,
    /** Separacion entre soldados de la formacion, en metros. */
    formationSpacingM: 2.5,
  },

  /** Rutas. */
  routing: {
    /** OSRM publico, perfil a pie, sin clave. Tiene limites de uso justo
     *  (fair use) y depende de internet: si falla, se usa el plan B local. */
    osrmBaseUrl: 'https://router.project-osrm.org/route/v1/foot',
    /** Tiempo maximo de espera a OSRM antes de usar el plan B. */
    osrmTimeoutMs: 8000,
  },

  /** LOD de las unidades 3D (segun el zoom de MapLibre). */
  lod: {
    /** zoom < iconMaxZoom: icono con el numero de soldados. */
    iconMaxZoom: 12,
    /** iconMaxZoom <= zoom < soldiersMinZoom: marcador de formacion. */
    soldiersMinZoom: 15.5,
    /** zoom >= soldiersMinZoom: munecos 3D lowpoly, uno por soldado. */
  },

  /** Seleccion con el dedo / raton: distancia maxima en pixeles de pantalla
   *  entre el toque y el centro de una escuadra para seleccionarla. */
  selectionHitRadiusPx: 40,

  // --- Organizacion (Fase 3) ------------------------------------------------

  /** Roles de soldado. Cada soldado tiene un rol y un rango; nada mas. */
  roles: [
    'fusilero',
    'ametrallador',
    'tirador selecto',
    'médico',
    'conductor',
    'ingeniero',
    'observador',
    'espía',
    'logística',
    'radio/mando',
  ] as const,

  /** Rangos: solo etiqueta + bonus de mando. El bonus lo aplica el lider
   *  de la unidad a la moral/coordinacion de su unidad (en esta fase se
   *  muestra en el panel; el combate que lo usa llega en la Fase 8). */
  ranks: {
    soldado: { label: 'Soldado', bonusPct: 0 },
    cabo: { label: 'Cabo', bonusPct: 5 },
    sargento: { label: 'Sargento', bonusPct: 10 },
    teniente: { label: 'Teniente', bonusPct: 15 },
    capitan: { label: 'Capitán', bonusPct: 20 },
  } as const,

  /** Orden de los rangos (para promocionar al siguiente al mando). */
  rankOrder: ['soldado', 'cabo', 'sargento', 'teniente', 'capitan'] as const,

  /** Plantillas de escuadra (copiables desde la pantalla de organizacion). */
  squadTemplates: {
    estandar: {
      name: 'Estándar',
      roles: ['fusilero', 'fusilero', 'fusilero', 'fusilero', 'fusilero'],
    },
    apoyo: {
      name: 'Apoyo',
      roles: ['fusilero', 'fusilero', 'ametrallador', 'médico', 'tirador selecto'],
    },
    reconocimiento: {
      name: 'Reconocimiento',
      roles: ['observador', 'tirador selecto', 'fusilero', 'fusilero', 'radio/mando'],
    },
  } as const,

  /** Vehiculos. Velocidad por carretera y campo a traves (km/h de juego),
   *  blindaje (0-100, abstracto) y consumo (litros/100 km, abstracto).
   *  El blindado ligero esta bloqueado hasta tener suministros o capturas
   *  (la economia llega en la Fase 5): no se puede asignar en la Fase 3. */
  vehicles: {
    coche: {
      label: 'Coche',
      capacity: 5,
      roadKmh: 90,
      offRoadKmh: 35,
      armor: 0,
      consumption: 6,
      locked: false,
    },
    furgoneta: {
      label: 'Furgoneta',
      capacity: 8,
      roadKmh: 80,
      offRoadKmh: 30,
      armor: 5,
      consumption: 9,
      locked: false,
    },
    camion: {
      label: 'Camión',
      capacity: 12,
      roadKmh: 70,
      offRoadKmh: 25,
      armor: 10,
      consumption: 14,
      locked: false,
    },
    moto: {
      label: 'Moto',
      capacity: 2,
      roadKmh: 70,
      offRoadKmh: 45,
      armor: 0,
      consumption: 3,
      locked: false,
    },
    todoterreno: {
      label: 'Todoterreno',
      capacity: 5,
      roadKmh: 85,
      offRoadKmh: 55,
      armor: 10,
      consumption: 8,
      locked: false,
    },
    blindado: {
      label: 'Vehículo blindado ligero',
      capacity: 6,
      roadKmh: 65,
      offRoadKmh: 40,
      armor: 60,
      consumption: 12,
      locked: true,
      lockReason: 'Bloqueado: se desbloquea comprándolo con suministros (Fase 5)',
    },
  } as const,

  // --- Economia de suministros (Fase 5) ------------------------------------
  // Un solo recurso: Suministros. Todo se compra o se mantiene con el.
  // Los precios estan aqui para balancear sin tocar el codigo.

  economy: {
    /** Suministros iniciales, guardados en el almacen de Sentmenat. */
    startingSupplies: 200,
    /** Capacidad del almacen inicial (y de cada almacen nuevo). */
    warehouseCapacity: 500,
    /** Coste de reclutar un soldado (fusilero por defecto). */
    recruitCost: 15,
    /** Horas de juego que tarda en estar listo un recluta. */
    recruitHours: 6,
    /** Donaciones por hora de juego cuando el apoyo de la zona es 100. */
    donationPerHourAt100Support: 2,
    /** Mantenimiento por dia de juego, en suministros. */
    upkeepPerSoldierPerDay: 0.5,
    upkeepPerVehiclePerDay: 1,
    upkeepPerPropPerDay: 1,
    /** Suministros que lleva una escuadra encima (para reabastecerse). */
    squadCarryMax: 20,
    /** Precio de compra de cada vehiculo (en suministros). */
    vehiclePrices: {
      coche: 80,
      furgoneta: 120,
      camion: 180,
      moto: 40,
      todoterreno: 150,
      blindado: 300,
    },
  } as const,

  // --- Props de construccion (Fase 4) ---------------------------------------
  // Coste en suministros, horas de juego para construirlo y vida. Un
  // checkpoint sin dotacion es solo un obstaculo; con una escuadra
  // asignada es efectivo (el bloqueo real de trafico enemigo llega en
  // la Fase 7, cuando exista ese trafico).

  props: {
    checkpoint: {
      label: 'Checkpoint',
      cost: 30,
      buildHours: 4,
      hp: 100,
      needsGarrison: true,
      description: 'Barrera, conos y sacos. Filtra el tráfico de la carretera si tiene dotación.',
    },
    observacion: {
      label: 'Puesto de observación',
      cost: 20,
      buildHours: 3,
      hp: 60,
      needsGarrison: false,
      description: 'Torre de vigilancia. Da visión de la zona (la niebla de guerra llega en la Fase 6).',
    },
    estandarte: {
      label: 'Bandera / estandarte',
      cost: 5,
      buildHours: 1,
      hp: 20,
      needsGarrison: false,
      description: 'Tu bandera ondeando en el punto. Marca territorio y sube la moral.',
    },
    cartel: {
      label: 'Cartel de propaganda',
      cost: 10,
      buildHours: 2,
      hp: 30,
      needsGarrison: false,
      description: 'Sube el apoyo popular de la zona con el tiempo.',
    },
    tienda: {
      label: 'Tienda / oficina de reclutamiento',
      cost: 40,
      buildHours: 6,
      hp: 80,
      needsGarrison: false,
      description: 'Sube el apoyo y permite reclutar soldados nuevos.',
    },
    almacen: {
      label: 'Almacén de suministros',
      cost: 50,
      buildHours: 8,
      hp: 120,
      needsGarrison: false,
      description: 'Guarda hasta 500 suministros. Si lo destruyen, se pierde lo guardado.',
    },
    barricada: {
      label: 'Barricada',
      cost: 15,
      buildHours: 2,
      hp: 80,
      needsGarrison: false,
      description: 'Obstáculo en la calle. Frena a quien pase por ahí.',
    },
    enfermeria: {
      label: 'Enfermería de campaña',
      cost: 35,
      buildHours: 5,
      hp: 70,
      needsGarrison: false,
      description: 'Atiende a los heridos (el sistema de heridos llega con el combate, Fase 8).',
    },
  } as const,

  // --- Caminos nuevos del jugador (Fase 4, version simple) ------------------
  // El jugador traza un camino entre puntos del mapa. OSRM no lo conoce:
  // es una ruta local del juego, guardada en la partida, y las unidades
  // la usan como camino propio a velocidad de campo a traves mejorada.

  roads: {
    /** Coste en suministros por cada 100 m de camino nuevo. */
    costPer100m: 5,
    /** Horas de juego para construir cada 100 m. */
    buildHoursPer100m: 1,
    /** Velocidad a pie por un camino propio (km/h de juego). */
    walkKmh: 4,
    /** Velocidad con vehiculo por un camino propio (km/h de juego). */
    vehicleKmh: 30,
    /** Distancia maxima para considerar que un punto esta "sobre" el camino. */
    snapDistanceM: 200,
  } as const,

  // --- Apoyo popular por zona (Fase 5) --------------------------------------
  // 0 = hostil, 50 = neutral, 100 = totalmente favorable. El apoyo sube
  // con carteles y tiendas, y baja con acciones impopulares (Fase 7-8).

  zones: [
    { id: 'sentmenat', name: 'Sentmenat', pos: [2.137, 41.61], support: 60, neighbors: ['castellar', 'palau', 'sabadell'] },
    { id: 'castellar', name: 'Castellar del Vallès', pos: [2.09, 41.616], support: 55, neighbors: ['sentmenat', 'sabadell', 'terrassa'] },
    { id: 'palau', name: 'Palau-solità i Plegamans', pos: [2.176, 41.586], support: 50, neighbors: ['sentmenat', 'sabadell'] },
    { id: 'sabadell', name: 'Sabadell', pos: [2.11, 41.547], support: 45, neighbors: ['sentmenat', 'castellar', 'palau', 'terrassa'] },
    { id: 'terrassa', name: 'Terrassa', pos: [2.01, 41.564], support: 40, neighbors: ['castellar', 'sabadell'] },
  ] as const,

  /** Subida de apoyo por dia de juego de cada prop operativo. */
  supportPerDay: {
    cartel: 0.5,
    tienda: 1,
    estandarte: 0.2,
  } as const,

  // --- Niebla de guerra (Fase 6) -------------------------------------------
  // Vision en metros de juego. De noche (22:00-06:00) la vision se
  // multiplica por nightFactor: se ve menos y moverse es mas discreto.
  fog: {
    /** Vision de una escuadra. */
    squadVisionM: 450,
    /** Vision de un observador desplegado. */
    observerVisionM: 1500,
    /** Vision de un checkpoint con dotacion. */
    checkpointVisionM: 800,
    /** Vision de un puesto de observacion operativo. */
    observationVisionM: 1200,
    /** Vision de un edificio propio (tienda, almacen, enfermeria). */
    buildingVisionM: 300,
    /** Factor de vision nocturna (0,6 = se ve un 40 % menos de noche). */
    nightFactor: 0.6,
    /** Hora de inicio y de fin de la noche (reloj de juego). */
    nightStartHour: 22,
    nightEndHour: 6,
    /** Horas de juego tras las que un dato conocido pasa a "antiguo". */
    staleAfterHours: 12,
  } as const,

  // --- Observadores (Fase 6) ------------------------------------------------
  observer: {
    /** Soldados que se sacan de una escuadra para formar el equipo. */
    teamSize: 2,
    /** Horas de juego para desplegarse en el punto. */
    deployHours: 2,
    /** Probabilidad por hora de juego de ser descubierto si una
     *  patrulla enemiga pasa a menos de 600 m. */
    discoveryRiskPerHour: 0.08,
    /** Radio dentro del cual una patrulla enemiga puede descubrirlo. */
    discoveryRadiusM: 600,
  } as const,

  // --- Espias (Fase 6) -------------------------------------------------------
  spy: {
    /** Horas de juego para infiltrarse en una ciudad. */
    infiltrateHours: 12,
    /** Probabilidad por hora de juego de ser descubierto durante la
     *  infiltracion (si lo descubren, sube la alerta y se pierde). */
    discoveryRiskPerHour: 0.05,
    /** Alerta que sube si descubren a un espia. */
    alertOnDiscovery: 1,
    /** Alerta que sube si descubren a un observador. */
    observerAlertOnDiscovery: 0.5,
  } as const,

  // --- Enemigo (Fase 7) ------------------------------------------------------
  // Faccion configurable: por defecto "Policía". La alerta es un valor
  // 0-5 por zona (float interno, nivel = suelo): sube con las acciones
  // del jugador y baja despacio si no hace ruido; propaga parcialmente
  // (40 %) a las zonas vecinas. Al inicio solo hay policia; el ejercito
  // entra a partir del nivel 3.
  enemy: {
    factionName: 'Policía',
    militaryFactionName: 'Fuerzas del Estado',
    /** Vision de una patrulla enemiga (m). */
    patrolVisionM: 350,
    /** Vision nocturna enemiga (m). */
    patrolVisionNightM: 200,
    /** Velocidad de patrulla por carretera (km/h de juego). */
    patrolSpeedKmh: 40,
    /** Velocidad de reaccion (km/h de juego) al investigar o asaltar. */
    reactionSpeedKmh: 60,
    /** Bajada de alerta por hora de juego sin ruido. */
    alertDecayPerHour: 0.05,
    /** Fraccion de la subida de alerta que se propaga a cada vecina. */
    alertPropagation: 0.4,
    /** Nivel de alerta a partir del cual entra el ejercito. */
    militaryUnlockLevel: 3,
    /** Tamano de un refuerzo (soldados por unidad enemiga). */
    reinforcementSize: 4,
    /** Tamano de una unidad militar. */
    militarySize: 6,
    /** Subidas de alerta por cada accion del jugador. */
    alertOn: {
      checkpoint: 0.3,
      cartel: 0.2,
      estandarte: 0.1,
      road: 0.1,
      contact: 0.5,
      spyDiscovered: 1,
      observerDiscovered: 0.5,
      propDestroyedByEnemy: 0.2,
    },
    /** Multiplicadores de dificultad: velocidad de reaccion y numero
     *  de patrullas enemigas (el tamano de cada unidad no cambia). */
    difficulty: {
      facil: { speedFactor: 0.7, patrolFactor: 0.7, label: 'Fácil' },
      normal: { speedFactor: 1, patrolFactor: 1, label: 'Normal' },
      dificil: { speedFactor: 1.4, patrolFactor: 1.4, label: 'Difícil' },
    },
    /** Puestos de policia: base de las patrullas y de los refuerzos.
     *  La comisaria de Sabadell es la base principal de la zona. */
    stations: [
      { id: 'com-sabadell', name: 'Comisaría de Sabadell', zoneId: 'sabadell', pos: [2.11, 41.547] },
      { id: 'com-terrassa', name: 'Comisaría de Terrassa', zoneId: 'terrassa', pos: [2.01, 41.564] },
      { id: 'com-sentmenat', name: 'Puesto de Sentmenat', zoneId: 'sentmenat', pos: [2.137, 41.609] },
    ],
    /** Rutas de patrulla: polilineas por carreteras reales de la zona
     *  (puntos sobre calles reales de Sabadell, Terrassa y Sentmenat).
     *  Las patrullas las recorren en bucle. */
    patrolRoutes: [
      {
        id: 'pat-sabadell',
        name: 'Patrulla Sabadell',
        stationId: 'com-sabadell',
        points: [[2.1, 41.545], [2.12, 41.55], [2.13, 41.555], [2.11, 41.56], [2.095, 41.55]],
      },
      {
        id: 'pat-terrassa',
        name: 'Patrulla Terrassa',
        stationId: 'com-terrassa',
        points: [[2.0, 41.56], [2.02, 41.565], [2.03, 41.56], [2.015, 41.555]],
      },
      {
        id: 'pat-sentmenat',
        name: 'Patrulla Sentmenat',
        stationId: 'com-sentmenat',
        points: [[2.13, 41.605], [2.145, 41.61], [2.14, 41.615], [2.125, 41.61]],
      },
    ],
  } as const,
} as const;

export type DifficultyId = keyof typeof BALANCE.enemy.difficulty;

export type SpeedMultiplier = (typeof BALANCE.speeds)[number];
export type VehicleType = keyof typeof BALANCE.vehicles;
export type SquadTemplateId = keyof typeof BALANCE.squadTemplates;
export type RankId = keyof typeof BALANCE.ranks;
