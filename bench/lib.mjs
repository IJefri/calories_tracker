// Спільне для бенчмарку: ключі, промпти застосунку, виклики Gemini та Groq із замірами.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const APP = process.env.APP_DIR || (existsSync(join(HERE, '..', 'api', 'ai.js')) ? join(HERE, '..') : 'C:/Users/ijefri/AppData/Local/Temp/claude/s/329621474412/scratchpad/ct')

for (const line of (existsSync(join(HERE, '.env')) ? readFileSync(join(HERE, '.env'), 'utf8') : '').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

/** Промпти й схеми беремо прямо з api/ai.js застосунку, щоб міряти те, що працює в проді. */
async function loadPrompts() {
  const src = readFileSync(join(APP, 'api/ai.js'), 'utf8')
    .replace(/from '\.\.\/(.+?)'/g, (_, p) => `from '${pathToFileURL(join(APP, p)).href}'`)
    .concat('\nexport { VOICE_SYSTEM, VOICE_SCHEMA, SHOT_SYSTEM, SHOT_SCHEMA, LABEL_SYSTEM, LABEL_SCHEMA }\n')
  const tmp = join(HERE, '.cache', 'ai-copy.mjs')
  mkdirSync(dirname(tmp), { recursive: true })
  writeFileSync(tmp, src)
  return import(pathToFileURL(tmp).href)
}
export const P = await loadPrompts()

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta'

/** Gemini через Interactions API, як у застосунку. */
export async function gemini({ model, system, input, schema, maxOutputTokens = 4096, thinking = 'low', timeoutMs = 60000 }) {
  const t = Date.now()
  const res = await fetch(`${GEMINI}/interactions`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({
      model, input, system_instruction: system,
      generation_config: { max_output_tokens: maxOutputTokens, ...(thinking ? { thinking_level: thinking } : {}) },
      response_format: { type: 'text', mime_type: 'application/json', schema },
      store: false,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const ms = Date.now() - t
  const body = await res.text()
  if (!res.ok) throw Object.assign(new Error(`gemini ${res.status}: ${body.slice(0, 300)}`), { ms })
  const data = JSON.parse(body)
  const text = (data.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('')
    || data.output_text || ''
  return { json: JSON.parse(text), ms, usage: data.usage ?? null }
}

export async function geminiModels() {
  const out = []
  let page = ''
  do {
    const r = await (await fetch(`${GEMINI}/models?pageSize=200${page ? `&pageToken=${page}` : ''}`, { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY } })).json()
    out.push(...(r.models ?? []))
    page = r.nextPageToken
  } while (page)
  return out
}

const GROQ = 'https://api.groq.com/openai/v1'
const groqAuth = () => ({ Authorization: `Bearer ${process.env.GROQ_API_KEY}` })

export async function groqModels() {
  return (await (await fetch(`${GROQ}/models`, { headers: groqAuth() })).json()).data ?? []
}

export async function groqTranscribe({ wav, model = 'whisper-large-v3' }) {
  const form = new FormData()
  form.set('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav')
  form.set('model', model)
  form.set('language', 'uk')
  form.set('response_format', 'json')
  const t = Date.now()
  const res = await fetch(`${GROQ}/audio/transcriptions`, { method: 'POST', body: form, headers: groqAuth(), signal: AbortSignal.timeout(60000) })
  const body = await res.text()
  if (!res.ok) throw Object.assign(new Error(`groq stt ${res.status}: ${body.slice(0, 300)}`), { ms: Date.now() - t })
  return { text: JSON.parse(body).text.trim(), ms: Date.now() - t }
}

export async function groqJson({ model, system, content, schema, reasoning, maxTokens = 3000 }) {
  const t = Date.now()
  const res = await fetch(`${GROQ}/chat/completions`, {
    method: 'POST',
    headers: { ...groqAuth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: `${system}\n\nВідповідай лише одним JSON-об'єктом з усіма полями за схемою:\n${JSON.stringify(schema)}` },
        { role: 'user', content },
      ],
      response_format: { type: 'json_object' },
      ...(reasoning ? { reasoning_effort: reasoning } : {}),
      max_completion_tokens: maxTokens,
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(60000),
  })
  const ms = Date.now() - t
  const body = await res.text()
  if (!res.ok) throw Object.assign(new Error(`groq ${res.status}: ${body.slice(0, 300)}`), { ms, status: res.status })
  const data = JSON.parse(body)
  return { json: JSON.parse(data.choices[0].message.content), ms, usage: data.usage ?? null }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN }
export const p90 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : NaN }
export { existsSync, readFileSync, writeFileSync, join, mkdirSync }
