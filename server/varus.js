/**
 * Пошук у каталозі Varus: великий асортимент, харчова цінність на 100 г прямо в результатах.
 * Це пошуковий API, з яким працює сайт varus.ua (не документований), тож усе перевіряємо.
 */
import { CATALOG_CODE_RE, LIMITS, SHOP_URL_RE, canonicalEan } from '../shared/model.js'
import { round1 } from '../shared/nutrition.js'
import { obj, str } from '../shared/validate.js'
import { fetchJson, parseNumber } from './catalog.js'
import { timeLeft } from './http.js'

/** @typedef {import('../shared/model.js').FoodItem} FoodItem */

const URL_BASE = 'https://varus.ua/api/catalog/vue_storefront_catalog_2/product_v2/_search'
const FIELDS = 'name,sku,barCode,url_path,energyKcal,protein,fat,carb'
const SIZE = 30
const TIMEOUT_MS = 3500

/**
 * @param {unknown} source поле `_source` результату
 * @returns {FoodItem | null}
 */
export function normalizeVarus(source) {
  const p = obj(source)
  const kcal = parseNumber(p.energyKcal)
  if (kcal === null || kcal < 0 || kcal > LIMITS.per100.kcal) return null
  /** @param {unknown} v */
  const macro = (v) => parseNumber(v) ?? 0
  const protein = macro(p.protein)
  const fat = macro(p.fat)
  const carbs = macro(p.carb)
  if ([protein, fat, carbs].some((v) => v < 0 || v > LIMITS.per100.macro)) return null

  const code = String(p.sku ?? '')
  const name = str(p.name, LIMITS.nameLength)
  if (!CATALOG_CODE_RE.test(code) || !name) return null
  const shopUrl = typeof p.url_path === 'string' ? `https://varus.ua/${p.url_path}` : ''
  return {
    id: `varus-${code}`,
    name,
    brand: null,
    per100: { kcal: round1(kcal), protein: round1(protein), fat: round1(fat), carbs: round1(carbs) },
    servingGrams: null,
    source: 'varus',
    offCode: code,
    barcode: canonicalEan(p.barCode),
    imageUrl: null,
    ...(SHOP_URL_RE.test(shopUrl) ? { shopUrl } : {}),
  }
}

/**
 * @param {string} q рядок запиту Elasticsearch
 * @param {{ deadline: number, fetchImpl: typeof fetch, all: boolean }} opts all — потрібні всі слова
 */
async function ask(q, { deadline, fetchImpl, all }) {
  const url = `${URL_BASE}?q=${encodeURIComponent(q)}&size=${SIZE}&_source_include=${FIELDS}${all ? '&default_operator=AND' : ''}`
  const data = obj(await fetchJson(url, { timeout: Math.min(TIMEOUT_MS, timeLeft(deadline)), fetchImpl }))
  const hits = obj(data.hits).hits
  return (Array.isArray(hits) ? hits : []).map((h) => normalizeVarus(obj(h)._source)).filter((i) => i !== null)
}

/**
 * Спершу товари з усіма словами запиту; якщо таких замало — з будь-якими (далі все одно ранжуємо).
 * @param {string} query
 * @param {{ deadline?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<FoodItem[]>}
 */
export async function searchVarus(query, { deadline = Infinity, fetchImpl = fetch } = {}) {
  // знаки, що мають значення в синтаксисі запиту, прибираємо
  const q = query.replace(/[^\p{L}\d%.,' ]+/gu, ' ').trim()
  if (!q) return []
  const strict = await ask(q, { deadline, fetchImpl, all: true })
  if (strict.length >= 3 || !q.includes(' ')) return strict
  const loose = await ask(q, { deadline, fetchImpl, all: false })
  return [...strict, ...loose.filter((i) => !strict.some((s) => s.id === i.id))]
}

/**
 * @param {string} ean canonicalEan
 * @param {{ deadline?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<FoodItem | null>}
 */
export async function findVarusByEan(ean, { deadline = Infinity, fetchImpl = fetch } = {}) {
  const found = await ask(`barCode:${ean}`, { deadline, fetchImpl, all: true })
  return found.find((i) => i.barcode === ean) ?? null
}
