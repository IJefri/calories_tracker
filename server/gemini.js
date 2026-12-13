/**
 * Gemini (Google AI Studio) через Interactions API — відповідь строго за JSON-схемою.
 * Ключ — лише на сервері: змінна середовища GEMINI_API_KEY; модель — GEMINI_MODEL (за замовчуванням нижче).
 * store: false — Google не зберігає запит і відповідь для подальшого перегляду.
 */
import { HttpError } from './http.js'

const API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const API_REVISION = '2026-05-20'
/**
 * Основна модель; замінити — змінною GEMINI_MODEL. Бенчмарк 13.12.2026 (гілка bench/ai-models):
 * на безкоштовному тарифі gemini-4-hydrogen і 3.x-flash дають лише 20 запитів на день,
 * а Flash-Lite з ширшим лімітом читали етикетки й страви не гірше.
 */
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite'
/**
 * Запасні моделі по черзі: коли попередня вичерпала ліміт, перевантажена чи мовчить.
 * Gemma повільніша (до 15 с), зате безкоштовна з великим лімітом і на фото не помилялась.
 */
const FALLBACK_MODELS = ['gemini-3.1-flash-lite', 'gemma-4-26b-a4b-it']
/** Gemma не приймає thinking_level. */
const thinks = (/** @type {string} */ model) => !model.startsWith('gemma-')
const TIMEOUT_MS = 52_000
/** Скільки чекаємо першу модель, перш ніж спробувати запасну. */
const FIRST_TRY_MS = 30_000

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY)
export const geminiModel = () => process.env.GEMINI_MODEL || DEFAULT_MODEL

/**
 * @typedef {{ type: 'text', text: string } | { type: 'image' | 'audio', data: string, mime_type: string }} GeminiPart
 */

/**
 * Текст відповіді моделі: кроки `model_output` → частини `text` (запасні варіанти — на випадок зміни формату).
 * @param {unknown} data
 * @returns {string}
 */
export function interactionText(data) {
  const d = /** @type {Record<string, unknown>} */ (data && typeof data === 'object' ? data : {})
  const steps = Array.isArray(d.steps) ? d.steps : []
  const fromSteps = steps
    .filter((s) => s && s.type === 'model_output' && Array.isArray(s.content))
    .flatMap((s) => s.content)
    .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('')
  if (fromSteps) return fromSteps
  if (typeof d.output_text === 'string') return d.output_text
  const outputs = Array.isArray(d.outputs) ? d.outputs : []
  return outputs.filter((o) => o && typeof o.text === 'string').map((o) => o.text).join('')
}

/**
 * Запит до Gemini з JSON-схемою відповіді → розібраний JSON.
 * Помилки: не налаштовано — 503 ai_not_configured; ліміти Google — 429 ai_rate_limited;
 * інше — 502 ai_unavailable / ai_bad_response.
 * @param {{
 *   system: string, input: GeminiPart[], schema: Record<string, unknown>,
 *   maxOutputTokens?: number, fetchImpl?: typeof fetch, model?: string, models?: string[], timeoutMs?: number,
 * }} opts model — з якої моделі почати (типово geminiModel()); models — свій ланцюжок замість типового
 * @returns {Promise<unknown>}
 */
export async function geminiJson({
  system, input, schema, maxOutputTokens = 4096, fetchImpl = fetch, model: first, models: chain, timeoutMs = TIMEOUT_MS,
}) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new HttpError(503, 'ai_not_configured')
  /** @type {any} */
  let res
  // один строк на всі спроби — щоб разом вкластися в ліміт функції
  const deadline = Date.now() + timeoutMs
  // коли строк коротший (є ще запасний Groq), і першу модель чекаємо менше — щоб лишився час на другу
  const firstTryMs = Math.min(FIRST_TRY_MS, Math.round(timeoutMs * 0.6))
  const models = chain ?? [...new Set([first ?? geminiModel(), geminiModel(), ...FALLBACK_MODELS])]
  let limited = false // хоч одна модель відмовила через ліміт
  const failed = () => new HttpError(limited ? 429 : 502, limited ? 'ai_rate_limited' : 'ai_unavailable')
  for (const [i, model] of models.entries()) {
    const last = i === models.length - 1
    const left = Math.max(1, deadline - Date.now())
    const signal = AbortSignal.timeout(i === 0 ? Math.min(left, firstTryMs) : left)
    try {
      res = await fetchImpl(API_URL, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': API_REVISION },
        body: JSON.stringify({
          model,
          input,
          system_instruction: system,
          generation_config: { max_output_tokens: maxOutputTokens, ...(thinks(model) ? { thinking_level: 'low' } : {}) },
          response_format: { type: 'text', mime_type: 'application/json', schema },
          store: false,
        }),
        signal,
      })
    } catch (err) {
      console.error('gemini fetch failed', model, err instanceof Error ? `${err.name}: ${err.message}` : err)
      if (!last) continue
      throw failed()
    }
    if (res.ok) break
    // у лог — статус і початок відповіді Google (без ключа й без даних запиту): видно в логах Vercel
    console.error('gemini error', res.status, model, (await res.text().catch(() => '')).slice(0, 500))
    if (res.status === 429) limited = true
    // ліміт, перевантаження чи модель не прийняла запит: пробуємо наступну
    if (!last) continue
    throw failed()
  }
  const data = await res.json().catch(() => null)
  const text = interactionText(data)
  try {
    return JSON.parse(text)
  } catch {
    const d = /** @type {Record<string, unknown>} */ (data ?? {})
    const steps = Array.isArray(d.steps) ? d.steps.map((s) => s?.type) : []
    console.error('gemini bad response', JSON.stringify({ status: d.status, steps, usage: d.usage, text: text.slice(0, 200) }))
    throw new HttpError(502, 'ai_bad_response')
  }
}
