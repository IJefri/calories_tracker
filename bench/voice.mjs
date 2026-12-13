// Бенчмарк диктовки. node voice.mjs candidates.json [repeats]
// Кандидат: { id, kind: 'gemini', model, thinking? } — звук одразу в Gemini;
//           { id, kind: 'groq', stt, llm, reasoning? } — Whisper на Groq → текстова модель на Groq;
//           { id, kind: 'stt+gemini', stt, model } — Whisper на Groq → текстова Gemini.
import { HERE, P, gemini, groqJson, groqTranscribe, join, readFileSync, writeFileSync, existsSync, mkdirSync, sleep } from './lib.mjs'
import { CASES, score } from './voice-cases.mjs'

const cands = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const repeats = Number(process.argv[3] || 2)
mkdirSync(join(HERE, 'results'), { recursive: true })
const outFile = join(HERE, 'results', 'voice.json')
const results = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : []
const done = new Set(results.map((r) => `${r.cand}|${r.case}|${r.rep}`))
const save = () => writeFileSync(outFile, JSON.stringify(results, null, 1))
const sttCache = new Map()

async function stt(model, id, wav) {
  const key = `${model}|${id}`
  if (!sttCache.has(key)) sttCache.set(key, await groqTranscribe({ wav, model }))
  return sttCache.get(key)
}

async function run(c, cs, wav) {
  if (c.kind === 'gemini') {
    const r = await gemini({
      model: c.model, system: P.VOICE_SYSTEM, schema: P.VOICE_SCHEMA, thinking: c.thinking === null ? null : (c.thinking ?? 'low'),
      input: [{ type: 'text', text: 'Запиши, що людина з’їла.' }, { type: 'audio', data: wav.toString('base64'), mime_type: 'audio/wav' }],
    })
    return { ...r, heard: r.json.heard }
  }
  const t = await stt(c.stt, cs.id, wav)
  const content = `Розшифровка запису: «${t.text}». Запиши, що людина з’їла.`
  const r = c.kind === 'groq'
    ? await groqJson({ model: c.llm, system: P.VOICE_SYSTEM, content, schema: P.VOICE_SCHEMA, reasoning: c.reasoning })
    : await gemini({ model: c.model, system: P.VOICE_SYSTEM, schema: P.VOICE_SCHEMA, input: [{ type: 'text', text: content }], thinking: c.thinking ?? 'low' })
  return { ...r, ms: r.ms + t.ms, sttMs: t.ms, heard: t.text }
}

for (let rep = 0; rep < repeats; rep++) {
  for (const cs of CASES) {
    const wav = readFileSync(join(HERE, 'audio', `${cs.id}.wav`))
    await Promise.all(cands.map(async (c) => {
      if (done.has(`${c.id}|${cs.id}|${rep}`)) return
      let r, err
      for (let attempt = 0; attempt < 3; attempt++) {
        try { r = await run(c, cs, wav); err = null; break } catch (e) {
          err = e
          if (!/ 429| 503| 500|abort|timeout/i.test(String(e.message ?? e)) || /PerDay|per day/i.test(String(e.message))) break
          await sleep(15000 * (attempt + 1))
        }
      }
      const row = { cand: c.id, case: cs.id, rep }
      if (err) Object.assign(row, { error: String(err.message ?? err).replace(/\s+/g, " ").slice(0, 400), ms: err.ms ?? null })
      else {
        const parsed = P.sanitizeVoice(r.json)
        const [got, total, fails] = score(cs, parsed)
        Object.assign(row, { ms: r.ms, sttMs: r.sttMs, usage: r.usage, got, total, fails, heard: r.heard, items: parsed.items.map((i) => `${i.name} | q:${i.query} | ${i.place} | ${i.grams}г | ${i.per100.kcal}ккал`) })
      }
      results.push(row)
      console.log(c.id.padEnd(28), cs.id.padEnd(18), row.error ? `ERR ${row.error.slice(0, 80)}` : `${row.got}/${row.total} ${row.ms}ms ${row.fails.join('; ')}`)
    }))
    save()
  }
}
save()
