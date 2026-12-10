// ---------------------------------------------------------------------------
// Reloj de juego. La simulacion avanza en segundos de juego; el render solo
// dibuja el estado. A x1, un dia de juego (24 h) dura 5 h reales, es decir
// 4,8 s de juego por cada segundo real (ver src/data/balance.ts).
// ---------------------------------------------------------------------------

import { BALANCE, type SpeedMultiplier } from '../data/balance';

export class GameClock {
  /** Dia de juego (empieza en 1). */
  day: number;
  /** Segundos transcurridos desde las 00:00 del dia actual. */
  secondsOfDay: number;
  /** Multiplicador actual (0 = pausa). */
  speed: SpeedMultiplier = 1;

  constructor() {
    this.day = BALANCE.time.startDay;
    this.secondsOfDay =
      BALANCE.time.startHour * 3600 + BALANCE.time.startMinute * 60;
  }

  /** Avanza el reloj una cantidad de segundos de juego. */
  advance(gameSeconds: number): void {
    this.secondsOfDay += gameSeconds;
    while (this.secondsOfDay >= 86400) {
      this.secondsOfDay -= 86400;
      this.day += 1;
    }
  }

  /** Segundos de juego que corresponden a `realSeconds` a la velocidad actual. */
  gameSecondsForRealSeconds(realSeconds: number): number {
    return (
      realSeconds *
      BALANCE.time.gameSecondsPerRealSecondAtX1 *
      this.speed
    );
  }

  /** Hora del dia como "08:00". */
  get timeString(): string {
    const h = Math.floor(this.secondsOfDay / 3600);
    const m = Math.floor((this.secondsOfDay % 3600) / 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  get label(): string {
    return `Día ${this.day} · ${this.timeString}`;
  }
}

/** Formatea una duracion en segundos de juego: "45 min", "2 h 15 min",
 *  "1 día 3 h". Se usa para los ETA. */
export function formatGameDuration(gameSeconds: number): string {
  if (!Number.isFinite(gameSeconds) || gameSeconds < 0) return '—';
  const totalMin = Math.round(gameSeconds / 60);
  if (totalMin < 1) return 'menos de 1 min';
  if (totalMin < 60) return `${totalMin} min`;
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'día' : 'días'}`);
  if (hours > 0) parts.push(`${hours} h`);
  if (mins > 0 && days === 0) parts.push(`${mins} min`);
  return parts.join(' ');
}

/** Formatea una distancia en metros: "850 m" o "3,2 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}
