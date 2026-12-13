// Бенчмарк фото. node photo.mjs candidates.json [repeats]
// Кандидат: { id, kind: 'gemini', model, thinking? } або { id, kind: 'groq', model, reasoning? }.
// Кейси — photo-cases.mjs: { id, action: 'label' | 'shot', files: [...], check(out) → [got, total, fails] }.
import { HERE, P, gemini, groqJson, join, readFileSync, writeFileSync, existsSync, mkdirSync, sleep } from './lib.mjs'
import { CASES } from './photo-cases.mjs'

const cands = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const repeats = Number(process.argv[3] || 2)
const only = process.argv[4] ? new RegExp(process.argv[4]) : null
mkdirSync(join(HERE, 'results'), { recursive: true })
const outFile = join(HERE, 'results', 'photo.json')
const results = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : []
const done = new Set(results.map((r) => `${r.cand}|${r.case}|${r.rep}`))
const save = () => writeFileSync(outFile, JSON.stringify(results, null, 1))

const mimeOf = (f) => (/\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg')

async function run(c, cs) {
  const imgs = cs.files.map((f) => ({ data: readFileSync(join(HERE, 'photos', f)).toString('base64'), mime: mimeOf(f) }))
  const label = cs.action === 'label'
  const system = label ? P.LABEL_SYSTEM : P.SHOT_SYSTEM
  const schema = label ? P.LABEL_SCHEMA : P.SHOT_SCHEMA
  const ask = label ? 'Прочитай харчову цінність з етикетки або впізнай товар на фото.' : 'Випиши всі харчові продукти із зображень.'
  if (c.kind === 'gemini') {
    return gemini({
      model: c.model, system, schema, thinking: c.thinking === null ? null : (c.thinking ?? 'low'), maxOutputTokens: label ? 4096 : 8192,
      input: [{ type: 'text', text: ask }, ...imgs.map((i) => ({ type: 'image', data: i.data, mime_type: i.mime }))],
    })
  }
  return groqJson({
    model: c.model, system, schema, reasoning: c.reasoning, maxTokens: label ? 1500 : 3000,
    content: [{ type: 'text', text: ask }, ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))],
  })
}

for (let rep = 0; rep < repeats; rep++) {
  for (const cs of CASES) {
    if (only && !only.test(cs.id)) continue
    await Promise.all(cands.map(async (c) => {
      if (done.has(`${c.id}|${cs.id}|${rep}`)) return
      let r, err
      for (let attempt = 0; attempt < 3; attempt++) {
        try { r = await run(c, cs); err = null; break } catch (e) {
          err = e
          if (!/ 429| 503| 500|abort|timeout/i.test(String(e.message ?? e)) || /PerDay|per day/i.test(String(e.message))) break
          await sleep(15000 * (attempt + 1))
        }
      }
      const row = { cand: c.id, case: cs.id, rep }
      if (err) Object.assign(row, { error: String(err.message ?? err).replace(/\s+/g, " ").slice(0, 400), ms: err.ms ?? null })
      else {
        const out = cs.action === 'label' ? P.sanitizeLabel(r.json) : P.sanitizeShot(r.json)
        const [got, total, fails] = cs.check(out)
        Object.assign(row, { ms: r.ms, usage: r.usage, got, total, fails, out })
      }
      results.push(row)
      console.log(c.id.padEnd(28), cs.id.padEnd(18), row.error ? `ERR ${row.error.slice(0, 80)}` : `${row.got}/${row.total} ${row.ms}ms ${row.fails.join('; ')}`)
    }))
    save()
  }
}
save()
