/**
 * Спільне для магазинних каталогів (server/silpo.js, server/zakaz.js, server/varus.js):
 * запит JSON з таймаутом і розбір чисел. Відбір товарів під запит — shared/match.js.
 */
import { HttpError } from './http.js'
import { USER_AGENT } from './off.js'

/**
 * Перше число з поля каталогу: 16, "16", "489,6", "14.00г".
 * @param {unknown} v
 * @returns {number | null}
 */
export function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const m = typeof v === 'string' ? v.match(/\d+(?:[.,]\d+)?/) : null
  return m ? Number(m[0].replace(',', '.')) : null
}

/**
 * Ключ для прибирання дублікатів між джерелами: назва без регістру, пробілів і лапок.
 * @param {string} name
 */
export function nameKey(name) {
  return name.toLowerCase().replace(/[^\p{L}\d]+/gu, '')
}

/**
 * GET → JSON. Будь-яка проблема (мережа, таймаут, не 2xx, не JSON) — HttpError 502.
 * @param {string} url
 * @param {{ timeout: number, fetchImpl: typeof fetch, headers?: Record<string, string> }} opts
 * @returns {Promise<unknown>}
 */
export async function fetchJson(url, { timeout, fetchImpl, headers = {} }) {
  if (timeout <= 0) throw new HttpError(502, 'catalog_unavailable')
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeout),
    })
    if (!res.ok) throw new Error(String(res.status))
    return await res.json()
  } catch {
    throw new HttpError(502, 'catalog_unavailable')
  }
}
