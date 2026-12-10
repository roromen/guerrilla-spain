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
      lockReason: 'Bloqueado: necesita suministros o capturas (Fase 5)',
    },
  } as const,
} as const;

export type SpeedMultiplier = (typeof BALANCE.speeds)[number];
export type VehicleType = keyof typeof BALANCE.vehicles;
export type SquadTemplateId = keyof typeof BALANCE.squadTemplates;
export type RankId = keyof typeof BALANCE.ranks;
