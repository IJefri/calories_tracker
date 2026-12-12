import { LIMITS, type FoodItem, type FoodSource, type Nutrients } from '@shared/model.js'
import { api, type VoiceItem } from '@/data/api'

/** Спільне для списків «перевір і додай» (голос і зображення з галереї). */

/** Звідки взяти калорії для продукту. */
export interface Option {
  source: string
  name: string
  per100: Nutrients
  foodId?: string
  shopUrl?: string | undefined
}

export interface Row {
  key: number
  item: VoiceItem
  grams: string
  options: Option[]
  selected: number
  /** чи додавати цей продукт */
  on: boolean
}

const SOURCE_LABELS: Record<FoodSource, string> = {
  own: 'Мої страви',
  silpo: 'Сільпо',
  novus: 'Novus',
  zakaz: 'Zakaz.ua',
  off: 'Open Food Facts',
}

export const words = (s: string) => s.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean)
export const stem = (w: string) => (w.length > 4 ? w.slice(0, -2) : w.length === 4 ? w.slice(0, 3) : w)

/** Корінь для порівняння назв: коротший, ніж для пошуку, щоб «ванільний» збігся з «ванілі». */
export const root = (w: string) => (w.length > 5 ? w.slice(0, 5) : stem(w))

/** Як приготовано — це враховують калорії, а в назві товару такого слова зазвичай немає. */
export const PREPARATION = /^(?:сух|варен|свіж|сир)(?:а|ий|е|і)$/

/** Чи є в назві (чи марці) товару всі слова запиту — тобто це саме той товар, а не лише схожий. */
export function hasAll(f: FoodItem, query: string): boolean {
  const name = words(`${f.name} ${f.brand ?? ''}`)
  return words(query)
    .filter((w) => w.length > 1 && !PREPARATION.test(w))
    .every((w) => name.some((n) => n.startsWith(root(w))))
}

/**
 * Пошук у каталогах. Коли збігів мало чи жоден не містить усіх слів, добираємо запитом без останнього
 * слова (зазвичай це смак: «йогурт Галичина персик» → «йогурт Галичина») — варіанти трохи гірші.
 */
export async function findProducts(query: string, signal: AbortSignal): Promise<FoodItem[]> {
  const search = async (q: string): Promise<FoodItem[]> => {
    if (q.length < LIMITS.searchQuery.min) return []
    return api
      .search(q, signal)
      .then((r) => r.results)
      .catch(() => [])
  }
  const found = await search(query)
  const asked = words(query).filter((w) => w.length > 1 && !PREPARATION.test(w))
  const exact = found.some((f) => hasAll(f, query))
  const shorter = (asked.length > 1 ? asked.slice(0, -1) : asked).join(' ')
  if ((found.length >= 5 && exact) || !shorter || shorter === query.toLowerCase()) return found
  const wider = await search(shorter)
  return [...found, ...wider.filter((f) => !found.some((x) => x.id === f.id))]
}

/** Наскільки товар схожий на типові значення: 0 — ті самі калорії й БЖВ. */
export function gap(f: FoodItem, item: VoiceItem): number {
  const rel = (a: number, b: number, min: number) => Math.abs(a - b) / Math.max(b, min)
  const p = f.per100
  const q = item.per100
  return rel(p.kcal, q.kcal, 50) + rel(p.protein, q.protein, 10) + rel(p.fat, q.fat, 10) + rel(p.carbs, q.carbs, 10)
}

export const toOption = (f: FoodItem): Option => ({
  source: SOURCE_LABELS[f.source],
  name: f.name,
  per100: f.per100,
  foodId: f.id,
  shopUrl: f.shopUrl,
})
