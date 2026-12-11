// ---------------------------------------------------------------------------
// Ajustes del jugador (Fases 4+5). Se guardan en localStorage del
// navegador, no en la partida: son preferencias de la app, no del estado
// del juego. El audio real llega en la Fase 9; el volumen ya se guarda
// aqui para que la Fase 9 lo lea sin cambiar la UI.
// ---------------------------------------------------------------------------

import type { DifficultyId } from '../data/balance';

export type GraphicsQuality = 'bajo' | 'medio' | 'alto';

export interface GameSettings {
  /** Velocidad de tiempo por defecto al abrir la partida. */
  defaultSpeed: 0 | 1 | 2 | 5 | 10 | 30 | 60;
  /** Volumen general 0-100 (sin efecto audible hasta la Fase 9). */
  volume: number;
  /** Idioma de la UI. Solo 'es' por ahora; la estructura esta preparada
   *  para mas idiomas en la Fase 10. */
  language: 'es';
  /** Calidad de graficos / detalle 3D. */
  quality: GraphicsQuality;
  /** Mostrar los textos de ayuda de los paneles. */
  showHelp: boolean;
  /** Dificultad enemiga (Fase 7): facil, normal o dificil. */
  difficulty: DifficultyId;
  /** Niebla de guerra activa (Fase 6). Al quitarla se ve todo el mapa. */
  fogEnabled: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  defaultSpeed: 1,
  volume: 70,
  language: 'es',
  quality: 'medio',
  showHelp: true,
  difficulty: 'normal',
  fogEnabled: true,
};

const KEY = 'guerrilla-spain-settings-v1';

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      language: 'es',
      defaultSpeed: [0, 1, 2, 5, 10, 30, 60].includes(parsed.defaultSpeed as number)
        ? (parsed.defaultSpeed as GameSettings['defaultSpeed'])
        : 1,
      volume: Math.min(100, Math.max(0, parsed.volume ?? 70)),
      quality: ['bajo', 'medio', 'alto'].includes(parsed.quality as string)
        ? (parsed.quality as GraphicsQuality)
        : 'medio',
      difficulty: ['facil', 'normal', 'dificil'].includes(parsed.difficulty as string)
        ? (parsed.difficulty as DifficultyId)
        : 'normal',
      fogEnabled: parsed.fogEnabled !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Sin almacenamiento disponible: los ajustes solo duran la sesion.
  }
}

/** Zoom minimo para ver munecos 3D segun la calidad elegida. */
export function soldiersMinZoomForQuality(quality: GraphicsQuality): number {
  return quality === 'bajo' ? 17 : quality === 'alto' ? 14.5 : 15.5;
}
