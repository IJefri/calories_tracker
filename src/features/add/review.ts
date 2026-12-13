import { words } from '@shared/match.js'
import { LIMITS, type FoodItem, type FoodSource, type Nutrients } from '@shared/model.js'
import { api, type Dish, type VoiceItem } from '@/data/api'
/** Коротко, звідки цифри, знайдені ШІ. */
export function dishSource({ via, sourceUrl, estimatedWeight }: Dish): string {
  if (via === 'fatsecret') return estimatedWeight ? 'FatSecret · вага порції орієнтовна' : 'FatSecret'
  if (via !== 'web') return 'оцінка ШІ, без джерела'
  const host = sourceUrl ? new URL(sourceUrl).hostname.replace(/^(?:www|mobile|m)\./, '') : ''
  return host ? `з інтернету · ${host}` : 'з інтернету'
}

/** Спільне для списків «перевір і додай» (голос і зображення з галереї). */

/** Звідки взяти калорії для продукту. */
export interface Option {
  source: string
  name: string
  per100: Nutrients
  foodId?: string
  shopUrl?: string | undefined
  imageUrl?: string | null | undefined
  /** сторінка, де можна перевірити цифри */
  link?: string | undefined
}

export interface Row {
  key: number
  item: VoiceItem
  grams: string
  options: Option[]
  selected: number
  /** чи додавати цей продукт */
  on: boolean
  /** як перерахували вагу (варена крупа → суха за коефіцієнтом) */
  note?: string
}

const SOURCE_LABELS: Record<FoodSource, string> = {
  own: 'Мої страви',
  basic: 'Довідник (середні значення)',
  silpo: 'Сільпо',
  novus: 'Novus',
  varus: 'Varus',
  zakaz: 'Zakaz.ua',
  off: 'Open Food Facts',
  ai: 'Знайшов ШІ',
}

/**
 * Пошук у каталогах. Коли знайдено замало, добираємо запитом без останнього слова
 * (зазвичай це смак) — варіанти, що підходять трохи гірше.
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
  const asked = words(query)
  if (found.length >= 5 || asked.length < 2) return found
  const wider = await search(asked.slice(0, -1).join(' '))
  return [...found, ...wider.filter((f) => !found.some((x) => x.id === f.id))]
}
export const toOption = (f: FoodItem): Option => ({
  source: SOURCE_LABELS[f.source],
  name: f.name,
  per100: f.per100,
  foodId: f.id,
  shopUrl: f.shopUrl,
  imageUrl: f.imageUrl,
  link: f.shopUrl ?? (f.source === 'off' && f.offCode ? `https://world.openfoodfacts.org/product/${f.offCode}` : undefined),
})
