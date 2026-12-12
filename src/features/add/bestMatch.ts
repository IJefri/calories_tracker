import { rank } from '@shared/match.js'
import type { FoodItem } from '@shared/model.js'
import type { LabelReading } from '@/data/api'

/**
 * Товари від найбільш схожого на той, що на фото (правила — shared/match.js). Свої страви беремо,
 * лише якщо вони справді схожі; те, що не збіглося жодним словом, лишається в кінці.
 */
export function rankMatches(label: LabelReading, mine: readonly FoodItem[], found: readonly FoodItem[]): FoodItem[] {
  const query = [...new Set(`${label.query} ${label.name} ${label.brand ?? ''}`.split(/\s+/))].join(' ')
  const saved = new Set(mine.map((f) => f.id))
  const all: FoodItem[] = [...mine, ...found.filter((f) => !saved.has(f.id))]
  const good = rank(all, query)
    .filter((r) => !saved.has(r.item.id) || r.coverage >= 0.5)
    .map((r) => r.item)
  return [...good, ...found.filter((f) => !saved.has(f.id) && !good.some((g) => g.id === f.id))]
}