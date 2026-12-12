import type { FoodItem } from '@shared/model.js'
import type { LabelReading } from '@/data/api'

/**
 * Слова для порівняння: без лапок і розділових знаків, «2,6» → «2.6». Від слова лишаємо перші
 * 5 літер, щоб «ваніль», «ваніллю» й «ванільний» збігались.
 */
function stems(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
    .split(/[^\p{L}\p{N}.]+/u)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter((w) => w.length > 1 || /\d/.test(w))
  return [...new Set(words.map((w) => (/\d/.test(w) ? w : w.slice(0, 5))))]
}

/**
 * Товари від найбільш схожого на той, що на фото: спільні слова (марка й жирність важать більше),
 * трохи мінус за зайві слова в назві; мої страви — з невеликою перевагою. За рівних — порядок пошуку.
 */
export function rankMatches(label: LabelReading, mine: readonly FoodItem[], found: readonly FoodItem[]): FoodItem[] {
  const wanted = stems(`${label.query} ${label.name} ${label.brand ?? ''}`)
  const brand = stems(label.brand ?? '')
  const weight = (w: string) => (/\d/.test(w) || brand.includes(w) ? 2 : 1)
  const total = wanted.reduce((sum, w) => sum + weight(w), 0) || 1

  const score = (item: FoodItem) => {
    const have = stems(`${item.name} ${item.brand ?? ''}`)
    const hit = wanted.filter((w) => have.includes(w)).reduce((sum, w) => sum + weight(w), 0)
    return hit / total - 0.02 * have.filter((w) => !wanted.includes(w)).length
  }

  const saved = new Set(mine.map((f) => f.id))
  return [
    // свої страви беремо, лише якщо вони справді схожі
    ...mine.map((item) => ({ item, score: score(item) })).filter((m) => m.score >= 0.5),
    ...found.filter((f) => !saved.has(f.id)).map((item) => ({ item, score: score(item) })),
  ]
    .map((m) => ({ ...m, score: saved.has(m.item.id) ? m.score + 0.1 : m.score }))
    .sort((a, b) => b.score - a.score)
    .map((m) => m.item)
}
