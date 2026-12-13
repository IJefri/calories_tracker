import { coefKey, findCoef, isDryGarnish, looksCooked, parseBatches, parseSaved, validCoef, type SavedBatch, type SavedCoef } from '@shared/cooked.js'
import type { Nutrients } from '@shared/model.js'
import { useEffect, useState } from 'react'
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
    changed()
  } catch {
    // сховище недоступне — коефіцієнт просто не запам'ятається
  }
}

const BATCH_KEY = 'coef-batch:v1'

export function allBatches(): Record<string, SavedBatch> {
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
    changed()
  } catch {
    // сховище недоступне — варка не запам'ятається
  }
}

/** «12.12» — коли задали коефіцієнт. */
export function coefDate(c: { date: string }): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(c.date)
  return m ? `${m[2]}.${m[1]}` : ''
}

/** Прибрати крупу з «Моїх варок»: і коефіцієнт, і недозаповнену варку. */
export function removeCooking(name: string) {
  const key = coefKey(name)
  try {
    const coefs = allCoefs()
    const batches = allBatches()
    delete coefs[key]
    delete batches[key]
    localStorage.setItem(KEY, JSON.stringify(coefs))
    localStorage.setItem(BATCH_KEY, JSON.stringify(batches))
    changed()
  } catch {
    // сховище недоступне
  }
}

const EVENT = 'cooking-change'
const changed = () => window.dispatchEvent(new Event(EVENT))

/** Одна крупа в «Моїх варках»: коефіцієнт і (можливо) недозаповнена варка. */
export interface CookingItem {
  key: string
  name: string
  coef: SavedCoef | null
  batch: SavedBatch | null
  /** найсвіжіша дата — для порядку */
  date: string
}

export function cookingList(): CookingItem[] {
  const coefs = allCoefs()
  const batches = allBatches()
  const keys = [...new Set([...Object.keys(coefs), ...Object.keys(batches)])]
  return keys
    .map((key) => {
      const coef = coefs[key] ?? null
      const batch = batches[key] ?? null
      const date = [coef?.date ?? '', batch?.date ?? ''].sort().at(-1) ?? ''
      return { key, name: batch?.name ?? coef?.name ?? key, coef, batch, date }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name))
}

/** Список, що оновлюється після кожного збереження (і з інших вкладок). */
export function useCookingList(): CookingItem[] {
  const [list, setList] = useState(cookingList)
  useEffect(() => {
    const update = () => setList(cookingList())
    window.addEventListener(EVENT, update)
    window.addEventListener('storage', update)
    return () => {
      window.removeEventListener(EVENT, update)
      window.removeEventListener('storage', update)
    }
  }, [])
  return list
}
