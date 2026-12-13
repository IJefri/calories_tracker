import { coefKey, findCoef, isDryGarnish, looksCooked, parseBatches, parseSaved, validCoef, type SavedBatch, type SavedCoef } from '@shared/cooked.js'
import type { Nutrients } from '@shared/model.js'
import { toDateKey } from '@/lib/date'

export { coefKey, isDryGarnish, isGarnish, looksCooked } from '@shared/cooked.js'
export type { SavedBatch, SavedCoef }

const KEY = 'coef:v2'
const OLD_KEY = 'coef:v1'

/** Усі запам'ятовані коефіцієнти на цьому пристрої. */
export function allCoefs(): Record<string, SavedCoef> {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? '{}'
    return parseSaved(JSON.parse(raw))
  } catch {
    return {}
  }
}

/** Коефіцієнт для цього продукту (чи того самого виду крупи), з датою, коли його задали. */
export const findSavedCoef = (name: string): SavedCoef | null => findCoef(allCoefs(), name)

/** Коефіцієнт, яким цей продукт рахували минулого разу. */
export function loadCoef(name: string): number | null {
  return allCoefs()[coefKey(name)]?.coef ?? null
}

/** Сухий продукт, до якого прив'язано коефіцієнт: голосом «гречка варена» запишемо саме його. */
export interface CoefFood {
  per100: Nutrients
  foodId?: string | undefined
  shopUrl?: string | undefined
}

export function saveCoef(name: string, coef: number, food?: CoefFood) {
  const key = coefKey(name)
  if (!key || !validCoef(coef)) return
  const prev = allCoefs()
  // продукт пам'ятаємо лише сухий: з цифрами готової страви коефіцієнт занизив би калорії
  const dry = food && isDryGarnish(name, food.per100.kcal) && !looksCooked(name, food.per100.kcal) ? food : undefined
  const entry: SavedCoef = {
    coef: Math.round(coef * 100) / 100,
    date: toDateKey(),
    name: name.trim(),
    per100: dry?.per100 ?? prev[key]?.per100,
    foodId: dry ? dry.foodId : prev[key]?.foodId,
    shopUrl: dry ? dry.shopUrl : prev[key]?.shopUrl,
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...prev, [key]: entry }))
  } catch {
    // сховище недоступне — коефіцієнт просто не запам'ятається
  }
}

const BATCH_KEY = 'coef-batch:v1'

function allBatches(): Record<string, SavedBatch> {
  try {
    return parseBatches(JSON.parse(localStorage.getItem(BATCH_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

/** Остання варка цього продукту (чи того самого виду крупи) — щоб дозаповнити пізніше. */
export const findBatch = (name: string): SavedBatch | null => findCoef(allBatches(), name)

/** Зберігаємо навіть недозаповнену варку: суху масу зараз, готову — коли зважу. */
export function saveBatch(name: string, dry: number | null, cooked: number | null) {
  const key = coefKey(name)
  if (!key) return
  const all = allBatches()
  if (dry === null && cooked === null) delete all[key]
  else all[key] = { name: name.trim(), date: toDateKey(), dry, cooked }
  try {
    localStorage.setItem(BATCH_KEY, JSON.stringify(all))
  } catch {
    // сховище недоступне — варка не запам'ятається
  }
}

/** «12.12» — коли задали коефіцієнт. */
export function coefDate(c: { date: string }): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(c.date)
  return m ? `${m[2]}.${m[1]}` : ''
}
