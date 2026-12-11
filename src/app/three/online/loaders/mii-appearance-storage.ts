import { ADJUSTABLE, AdjustablePart, Adjustments, DEFAULT_APPEARANCE, MII_CATALOG, MiiAppearance, MiiColors } from './mii-appearance';

/*
 * Apariencia del Mii por piezas: validación y la copia antigua del navegador.
 *
 * Desde que existe `/users/me/appearance` el Mii se guarda en la cuenta.
 * localStorage solo conserva el Mii hecho antes de ese cambio: el editor lo
 * muestra para que el usuario lo suba a su cuenta, y el Mundo 3D lo usa si la
 * cuenta todavía no tiene Mii.
 */

const STORAGE_KEY = 'mii-appearance';
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Devuelve el valor si existe en la lista; si no, el de respaldo (datos viejos o editados a mano). */
function pick(value: unknown, options: readonly string[], fallback: string): string {
  return typeof value === 'string' && options.includes(value) ? value : fallback;
}

/** Igual que `pick`, pero la pieza es opcional (`null` = sin bigote, sin lentes…). */
function pickOptional(value: unknown, options: readonly string[]): string | null {
  return typeof value === 'string' && options.includes(value) ? value : null;
}

function pickNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : fallback;
}

/** Solo guarda los controles de posición que existen y con valores entre 0 y 1. */
function pickAdjustments(value: unknown): Adjustments {
  const saved = (value ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const adjust: Adjustments = {};
  for (const [part, sliders] of Object.entries(ADJUSTABLE) as [AdjustablePart, readonly string[]][]) {
    for (const slider of sliders) {
      const v = saved[part]?.[slider];
      if (typeof v === 'number' && v >= 0 && v <= 1) adjust[part] = { ...adjust[part], [slider]: v };
    }
  }
  return adjust;
}

function pickColors(value: unknown): MiiColors {
  const saved = (value ?? {}) as Partial<Record<keyof MiiColors, unknown>>;
  const colors = { ...DEFAULT_APPEARANCE.colors };
  for (const key of Object.keys(colors) as (keyof MiiColors)[]) {
    const color = saved[key];
    if (typeof color === 'string' && HEX_COLOR.test(color)) colors[key] = color;
  }
  return colors;
}

/** Valida cada campo: lo que viene de localStorage o de la red no es de fiar. */
function sanitize(raw: unknown): MiiAppearance {
  const data = (raw ?? {}) as Partial<Record<keyof MiiAppearance, unknown>>;
  const d = DEFAULT_APPEARANCE;
  const c = MII_CATALOG;
  return {
    head: pick(data.head, c.heads, d.head),
    hair: pick(data.hair, c.hair, d.hair),
    hairFlip: data.hairFlip === true,
    eyebrows: pick(data.eyebrows, c.eyebrows, d.eyebrows),
    eyes: pick(data.eyes, c.eyes, d.eyes),
    nose: pick(data.nose, c.noses, d.nose),
    mouth: pick(data.mouth, c.mouths, d.mouth),
    mustache: pickOptional(data.mustache, c.mustaches),
    beard: pickOptional(data.beard, c.beards),
    mole: data.mole === true,
    glasses: pickOptional(data.glasses, c.glasses),
    height: pickNumber(data.height, d.height),
    weight: pickNumber(data.weight, d.weight),
    top: pick(data.top, c.tops, d.top),
    bottoms: pick(data.bottoms, c.bottoms, d.bottoms),
    shoes: pick(data.shoes, c.shoes, d.shoes),
    colors: pickColors(data.colors),
    adjust: pickAdjustments(data.adjust),
  };
}

/**
 * Apariencia válida a partir de datos externos (backend, otros jugadores), o
 * `null` si no hay ninguna. Las piezas que no existan se cambian por las de
 * por defecto.
 */
export function parseAppearance(raw: unknown): MiiAppearance | null {
  return typeof raw === 'object' && raw !== null ? sanitize(raw) : null;
}

/** Apariencia guardada, o `null` si el usuario todavía no ha creado su Mii (se usa el maniquí). */
export function loadSavedAppearance(): MiiAppearance | null {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    return text ? sanitize(JSON.parse(text)) : null;
  } catch {
    return null; // JSON roto o almacenamiento bloqueado: maniquí
  }
}
