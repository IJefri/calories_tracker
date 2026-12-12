import type { FoodItem, FoodSource, Nutrients } from '@shared/model.js'
import type { VoiceItem } from '@/data/api'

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
