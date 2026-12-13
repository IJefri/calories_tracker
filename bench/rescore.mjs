// Перераховує бали з results/voice.json за поточними voice-cases.mjs (без нових викликів).
import { HERE, join, readFileSync, writeFileSync } from './lib.mjs'
import { CASES, score } from './voice-cases.mjs'
const file = join(HERE, 'results', 'voice.json')
const rows = JSON.parse(readFileSync(file, 'utf8'))
for (const r of rows) {
  if (r.error) continue
  const items = r.items.map((s) => {
    const [name, q, place, g, k] = s.split(' | ')
    return { name, query: q.slice(2), place, grams: parseFloat(g), per100: { kcal: parseFloat(k) }, branded: !!r.branded?.[name] }
  })
  // branded у старих рядках не збережено: беремо з попереднього балу (промах «branded» → false)
  for (const i of items) i.branded = !r.fails.includes('branded')
  const cs = CASES.find((c) => c.id === r.case)
  ;[r.got, r.total, r.fails] = score(cs, { items })
}
writeFileSync(file, JSON.stringify(rows, null, 1))
