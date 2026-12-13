import {
  coefKey,
  EMPTY_COOKING,
  findCoef,
  isDryGarnish,
  looksCooked,
  mergeCooking,
  parseBatches,
  parseSaved,
  validCoef,
  type Cooking,
  type SavedBatch,
  type SavedCoef,
} from '@shared/cooked.js'
import type { Nutrients } from '@shared/model.js'
import { useEffect, useMemo, useState } from 'react'
import { cookingPending, saveCooking, useDataStore } from '@/data/store'
import { toDateKey } from '@/lib/date'

export { coefKey, isDryGarnish, isGarnish, looksCooked } from '@shared/cooked.js'
export type { SavedBatch, SavedCoef }

/*
 * «Мої варки» живуть у профілі на сервері — однакові на всіх пристроях.
 * Раніше вони були лише в localStorage: ці записи один раз доливаємо в профіль (syncLocal),
 * а поки профіль не завантажився (перший запуск офлайн), пишемо туди ж, як раніше.
 */
const KEY = 'coef:v2'
const OLD_KEY = 'coef:v1'
const BATCH_KEY = 'coef-batch:v1'

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function localCooking(): Cooking {
  return {
    coefs: parseSaved(readJson(KEY) ?? readJson(OLD_KEY)),
    batches: parseBatches(readJson(BATCH_KEY)),
  }
}

function writeLocal(cooking: Cooking) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cooking.coefs))
    localStorage.setItem(BATCH_KEY, JSON.stringify(cooking.batches))
  } catch {
    // сховище недоступне
  }
}

function clearLocal() {
  try {
    localStorage.removeItem(KEY)
    localStorage.removeItem(OLD_KEY)
    localStorage.removeItem(BATCH_KEY)
  } catch {
    // сховище недоступне
  }
}

/** Профіль із сервера (у старому знімку поля могло ще не бути). */
const profileCooking = (): Cooking | null => {
  const p = useDataStore.getState().profile
  return p ? (p.cooking ?? EMPTY_COOKING) : null
}

function current(): Cooking {
  return profileCooking() ?? localCooking()
}

function store(next: Cooking) {
  if (!saveCooking(next)) writeLocal(next)
  window.dispatchEvent(new Event(EVENT))
}

/**
 * Записи з цього пристрою, яких ще немає в профілі (чи там старіші), доливаємо туди.
 * Повторний виклик нічого не робить, тож перевіряємо щоразу, як змінюється профіль.
 */
function syncLocal() {
  const server = profileCooking()
  if (!server) return
  const local = localCooking()
  const missing = (x: Record<string, { date: string }>, y: Record<string, { date: string }>) =>
    Object.entries(x).some(([k, v]) => !y[k] || v.date > (y[k]?.date ?? ''))
  if (!Object.keys(local.coefs).length && !Object.keys(local.batches).length) return
  if (missing(local.coefs, server.coefs) || missing(local.batches, server.batches)) {
    // після відправки локальна копія вже не потрібна — інакше видалене на іншому пристрої повернулося б
    saveCooking(mergeCooking(server, local), clearLocal)
  } else if (!cookingPending()) clearLocal()
}
if (typeof window !== 'undefined') {
  queueMicrotask(syncLocal)
  useDataStore.subscribe((s, prev) => {
    if (s.profile !== prev.profile) syncLocal()
  })
}

/** Усі запам'ятовані коефіцієнти. */
export const allCoefs = (): Record<string, SavedCoef> => current().coefs
export const allBatches = (): Record<string, SavedBatch> => current().batches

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
  const now = current()
  const prev = now.coefs[key]
  // продукт пам'ятаємо лише сухий: з цифрами готової страви коефіцієнт занизив би калорії
  const dry = food && isDryGarnish(name, food.per100.kcal) && !looksCooked(name, food.per100.kcal) ? food : undefined
  const entry: SavedCoef = { coef: Math.round(coef * 100) / 100, date: toDateKey(), name: name.trim() }
  const per100 = dry?.per100 ?? prev?.per100
  const foodId = dry ? dry.foodId : prev?.foodId
  const shopUrl = dry ? dry.shopUrl : prev?.shopUrl
  if (per100) entry.per100 = per100
  if (foodId) entry.foodId = foodId
  if (shopUrl) entry.shopUrl = shopUrl
  store({ ...now, coefs: { ...now.coefs, [key]: entry } })
}

/** Остання варка цього продукту (чи того самого виду крупи) — щоб дозаповнити пізніше. */
export const findBatch = (name: string): SavedBatch | null => findCoef(allBatches(), name)

/** Зберігаємо навіть недозаповнену варку: суху масу зараз, готову — коли зважу. */
export function saveBatch(name: string, dry: number | null, cooked: number | null) {
  const key = coefKey(name)
  if (!key) return
  const now = current()
  const batches = { ...now.batches }
  if (dry === null && cooked === null) delete batches[key]
  else batches[key] = { name: name.trim(), date: toDateKey(), dry, cooked }
  store({ ...now, batches })
}

/** «12.12» — коли задали коефіцієнт. */
export function coefDate(c: { date: string }): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(c.date)
  return m ? `${m[2]}.${m[1]}` : ''
}

/** Прибрати крупу з «Моїх варок»: і коефіцієнт, і недозаповнену варку (й тут, і в старому localStorage). */
export function removeCooking(name: string) {
  const key = coefKey(name)
  const drop = (c: Cooking): Cooking => {
    const coefs = { ...c.coefs }
    const batches = { ...c.batches }
    delete coefs[key]
    delete batches[key]
    return { coefs, batches }
  }
  writeLocal(drop(localCooking()))
  store(drop(current()))
}

const EVENT = 'cooking-change'

/** Одна крупа в «Моїх варках»: коефіцієнт і (можливо) недозаповнена варка. */
export interface CookingItem {
  key: string
  name: string
  coef: SavedCoef | null
  batch: SavedBatch | null
  /** найсвіжіша дата — для порядку */
  date: string
}

function listOf({ coefs, batches }: Cooking): CookingItem[] {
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

/** Список, що оновлюється після кожного збереження і коли з сервера прийшов профіль. */
export function useCookingList(): CookingItem[] {
  const profile = useDataStore((s) => s.profile)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const update = () => setTick((n) => n + 1)
    window.addEventListener(EVENT, update)
    window.addEventListener('storage', update)
    return () => {
      window.removeEventListener(EVENT, update)
      window.removeEventListener('storage', update)
    }
  }, [])
  // tick — щоб перечитати localStorage, поки профілю ще немає
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => listOf(current()), [profile, tick])
}
