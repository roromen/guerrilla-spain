// ---------------------------------------------------------------------------
// Identidad de la guerrilla (Fase 4): nombre, lema, colores y bandera.
//
// La bandera se guarda como una especificacion serializable (FlagSpec),
// no como una imagen: asi se puede dibujar igual en el editor del DOM,
// en la miniatura del HUD y como textura en los props 3D, y se podra
// guardar con la partida en la Fase 10 sin depender de archivos.
// ---------------------------------------------------------------------------

export type FlagShape = 'ninguna' | 'circulo' | 'estrella' | 'cruz';
export type FlagStripes = 'ninguna' | 'horizontal' | 'vertical';

export interface FlagStroke {
  color: string;
  points: Array<[number, number]>;
}

export interface FlagSpec {
  background: string;
  stripes: FlagStripes;
  stripeColor: string;
  shape: FlagShape;
  shapeColor: string;
  /** Trazos a mano alzada, en coordenadas 0-1 del lienzo. */
  strokes: FlagStroke[];
}

export interface Identity {
  name: string;
  motto: string;
  /** Color principal (banderas, props, HUD). */
  primary: string;
  /** Color secundario (acentos). */
  secondary: string;
  flag: FlagSpec;
}

export function defaultIdentity(): Identity {
  return {
    name: 'Guerrilla de Sentmenat',
    motto: 'Por el pueblo, desde el pueblo',
    primary: '#b91c1c',
    secondary: '#f59e0b',
    flag: {
      background: '#b91c1c',
      stripes: 'horizontal',
      stripeColor: '#f59e0b',
      shape: 'estrella',
      shapeColor: '#f8f4f0',
      strokes: [],
    },
  };
}

export function defaultFlag(): FlagSpec {
  return defaultIdentity().flag;
}

/** Dibuja la especificacion de bandera en un canvas 2D. `ctx` debe
 *  pertenecer a un canvas de tamano `w` x `h`. Sin DOM en los tests:
 *  esta funcion solo se llama desde el navegador. */
export function drawFlag(
  ctx: CanvasRenderingContext2D,
  spec: FlagSpec,
  w: number,
  h: number,
): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = spec.background;
  ctx.fillRect(0, 0, w, h);
  if (spec.stripes === 'horizontal') {
    ctx.fillStyle = spec.stripeColor;
    ctx.fillRect(0, h / 3, w, h / 3);
  } else if (spec.stripes === 'vertical') {
    ctx.fillStyle = spec.stripeColor;
    ctx.fillRect(w / 3, 0, w / 3, h);
  }
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.32;
  ctx.fillStyle = spec.shapeColor;
  if (spec.shape === 'circulo') {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  } else if (spec.shape === 'cruz') {
    const t = r * 0.45;
    ctx.fillRect(cx - t / 2, cy - r, t, r * 2);
    ctx.fillRect(cx - r, cy - t / 2, r * 2, t);
  } else if (spec.shape === 'estrella') {
    drawStar(ctx, cx, cy, r, r * 0.45, 5);
  }
  for (const stroke of spec.strokes) {
    if (stroke.points.length < 2) continue;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = Math.max(2, w * 0.02);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(stroke.points[0][0] * w, stroke.points[0][1] * h);
    for (const [x, y] of stroke.points.slice(1)) ctx.lineTo(x * w, y * h);
    ctx.stroke();
  }
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (i * Math.PI) / points - Math.PI / 2;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}
