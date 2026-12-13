// Зведення: node report.mjs voice|photo prices.json
// prices.json: { "<id кандидата>": { "in": $/1M, "out": $/1M, "audio": $/1M аудіо-токенів?, "sttHour": $/год Whisper? } }
import { HERE, join, readFileSync, median, p90 } from './lib.mjs'

const kind = process.argv[2]
const prices = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : {}
const rows = JSON.parse(readFileSync(join(HERE, 'results', `${kind}.json`), 'utf8'))
const by = Object.groupBy(rows, (r) => r.cand)

const tok = (u, ...names) => { for (const n of names) if (typeof u?.[n] === 'number') return u[n]; return 0 }
const out = []
for (const [cand, list] of Object.entries(by)) {
  const ok = list.filter((r) => !r.error)
  const got = ok.reduce((s, r) => s + r.got, 0), total = list.reduce((s, r) => s + (r.total ?? 0), 0)
  // помилка = 0 балів із максимуму цього кейсу
  const maxOf = (c) => rows.find((r) => r.case === c && r.total)?.total ?? 0
  const full = list.reduce((s, r) => s + (r.error ? maxOf(r.case) : r.total), 0)
  const perfect = ok.filter((r) => r.got === r.total).length
  const ms = ok.map((r) => r.ms)
  const inT = median(ok.map((r) => tok(r.usage, 'total_input_tokens', 'input_tokens', 'prompt_tokens')))
  const outT = median(ok.map((r) => tok(r.usage, 'total_output_tokens', 'output_tokens', 'completion_tokens') + tok(r.usage, 'total_thought_tokens', 'thought_tokens')))
  const p = prices[cand]
  const cost = p ? ((inT * p.in + outT * p.out) / 1e6 + (p.sttHour ? (p.sttHour * 4) / 3600 : 0)) * 1000 : null
  out.push({
    cand, acc: full ? (100 * got) / full : 0, perfect: `${perfect}/${list.length}`, errors: list.length - ok.length,
    med: median(ms), p90: p90(ms), inT, outT, cost,
  })
}
out.sort((a, b) => b.acc - a.acc)
console.log('| Кандидат | Точність | Без промахів | Помилки | Медіана, с | p90, с | Токени in/out | $ за 1000 |')
console.log('|---|---|---|---|---|---|---|---|')
for (const r of out) console.log(`| ${r.cand} | ${r.acc.toFixed(0)}% | ${r.perfect} | ${r.errors} | ${(r.med / 1000).toFixed(1)} | ${(r.p90 / 1000).toFixed(1)} | ${r.inT}/${r.outT} | ${r.cost == null ? '?' : r.cost.toFixed(2)} |`)

if (process.argv.includes('--fails')) {
  for (const r of rows.filter((r) => r.error || r.got < r.total)) console.log(r.cand, r.case, r.error ?? r.fails.join('; '), r.heard ? `«${r.heard}»` : '')
}
