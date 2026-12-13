/**
 * Groq — запасний шлях, коли всі моделі Gemini вичерпали ліміт або не відповідають.
 * Увімкнено, лише якщо є GROQ_API_KEY (console.groq.com → API Keys).
 * Голос: Whisper перетворює запис на текст, далі текст розбирає мовна модель. Фото — Qwen (бачить картинки).
 * Голос через Whisper + Qwen у бенчмарку точніший за gpt-oss-120b (93% проти 90%), тож Qwen іде першим.
 */
import { HttpError } from './http.js'

const API = 'https://api.groq.com/openai/v1'
const SPEECH_MODEL = 'whisper-large-v3'
export const GROQ_TEXT_MODEL = 'openai/gpt-oss-120b'
export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b'
/**
 * Моделі з вбудованим пошуком в інтернеті (console.groq.com/docs/tool-use/built-in-tools/browser-search).
 * Один пошук з'їдає майже весь безкоштовний ліміт токенів за хвилину, а ліміт у кожної моделі свій.
 */
export const SEARCH_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']

export const groqConfigured = () => Boolean(process.env.GROQ_API_KEY)

/**
 * Модель з пошуком інколи віддає відповідь викликом неіснуючого інструмента «json»: Groq це відхиляє,
 * але саму відповідь повертає в помилці.
 * @param {string} body
 * @returns {string | null}
 */
export function jsonToolAnswer(body) {
  try {
    const { code, failed_generation: failed } = JSON.parse(body).error
    if (code !== 'tool_use_failed') return null
    const made = JSON.parse(failed)
    return made.name === 'json' && made.arguments ? JSON.stringify(made.arguments) : null
  } catch {
    return null
  }
}

/**
 * @param {string} path @param {RequestInit} init @param {typeof fetch} fetchImpl
 * @returns {Promise<any>}
 */
async function call(path, init, fetchImpl) {
  /** @type {Response} */
  let res
  try {
    res = await fetchImpl(`${API}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    })
  } catch (err) {
    console.error('groq fetch failed', path, err instanceof Error ? `${err.name}: ${err.message}` : err)
    throw new HttpError(502, 'ai_unavailable')
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('groq error', res.status, path, body.slice(0, 500))
    if (res.status === 429) throw new HttpError(429, 'ai_rate_limited')
    const answer = jsonToolAnswer(body)
    if (answer) return { choices: [{ message: { content: answer } }] }
    throw new HttpError(502, 'ai_unavailable')
  }
  return res.json().catch(() => null)
}

/**
 * Запис голосу (base64 WAV) → текст.
 * @param {{ data: string, signal?: AbortSignal, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<string>}
 */
export async function groqTranscribe({ data, signal, fetchImpl = fetch }) {
  const form = new FormData()
  form.set('file', new Blob([Buffer.from(data, 'base64')], { type: 'audio/wav' }), 'speech.wav')
  form.set('model', SPEECH_MODEL)
  form.set('language', 'uk')
  form.set('response_format', 'json')
  const out = await call('/audio/transcriptions', { method: 'POST', body: form, ...(signal ? { signal } : {}) }, fetchImpl)
  return typeof out?.text === 'string' ? out.text.trim() : ''
}

/**
 * Запит до мовної моделі з відповіддю-JSON. Схему описуємо в інструкції (режим JSON її не гарантує —
 * відповідь далі все одно проходить очищення в api/ai.js).
 * @param {{
 *   system: string, content: string | object[], schema: Record<string, unknown>, model: string,
 *   reasoning: 'none' | 'low', maxTokens: number, signal?: AbortSignal, fetchImpl?: typeof fetch,
 * }} opts
 * @returns {Promise<unknown>}
 */
export async function groqJson({ system, content, schema, model, reasoning, maxTokens, signal, fetchImpl = fetch }) {
  const out = await call(
    '/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: `${system}\n\nВідповідай лише одним JSON-об'єктом з усіма полями за схемою:\n${JSON.stringify(schema)}`,
          },
          { role: 'user', content },
        ],
        response_format: { type: 'json_object' },
        reasoning_effort: reasoning,
        max_completion_tokens: maxTokens,
        temperature: 0.2,
      }),
      ...(signal ? { signal } : {}),
    },
    fetchImpl,
  )
  try {
    return JSON.parse(out.choices[0].message.content)
  } catch {
    console.error('groq bad response', JSON.stringify(out)?.slice(0, 300))
    throw new HttpError(502, 'ai_bad_response')
  }
}

/** Моделі для запасного розбору тексту: денний ліміт у кожної свій, а пошук в інтернеті з'їдає gpt-oss. */
const TEXT_CHAIN = /** @type {const} */ ([
  { model: GROQ_VISION_MODEL, reasoning: 'none' },
  { model: GROQ_TEXT_MODEL, reasoning: 'low' },
  { model: 'openai/gpt-oss-20b', reasoning: 'low' },
])

/**
 * groqJson для тексту: модель вичерпала ліміт чи зірвалась — пробуємо наступну.
 * @param {Omit<Parameters<typeof groqJson>[0], 'model' | 'reasoning'>} opts
 * @returns {Promise<unknown>}
 */
export async function groqTextJson(opts) {
  let failure
  for (const next of TEXT_CHAIN) {
    try {
      return await groqJson({ ...opts, ...next })
    } catch (err) {
      failure = err
    }
  }
  throw failure
}

/**
 * Відповідь із пошуком в інтернеті. Зі структурованою відповіддю пошук несумісний, тож повертаємо текст.
 * @param {{ system: string, content: string, model: string, signal?: AbortSignal, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<string>}
 */
export async function groqSearch({ system, content, model, signal, fetchImpl = fetch }) {
  const out = await call(
    '/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        tools: [{ type: 'browser_search' }],
        tool_choice: 'required',
        reasoning_effort: 'low',
        max_completion_tokens: 2048,
        temperature: 0.2,
      }),
      ...(signal ? { signal } : {}),
    },
    fetchImpl,
  )
  const text = out?.choices?.[0]?.message?.content
  return typeof text === 'string' ? text : ''
}
