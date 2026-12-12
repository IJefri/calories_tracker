/**
 * GET /api/search?q=…   → { results: FoodItem[] } — публічний пошук продуктів.
 * GET /api/search?ean=… → { results: [FoodItem] | [] } — продукт за штрихкодом (сканер),
 *                          ті самі джерела по черзі, перший знайдений перемагає.
 *
 * Основні магазини — Сільпо (server/silpo.js) і Novus (server/zakaz.js): питаємо обидва
 * одразу, видачу чергуємо й пересортовуємо під запит.
 * Решта баз — усі одразу, коли в основних немає саме того товару (не всі слова запиту в назві),
 * замало результатів (< MIN_RESULTS) або вони впали:
 *   Auchan, ЕкоМаркет і Космос через Zakaz.ua (server/zakaz.js), Open Food Facts (server/off.js).
 *
 * Запит іде через наш сервер, а не з браузера напряму: так джерела бачать коректний
 * User-Agent, ми відсіюємо продукти без калорій і кешуємо відповіді на добу.
 *
 * Два рівні кешу, щоб не витрачати безкоштовні ліміти:
 *   1. CDN Vercel — повторний запит узагалі не викликає функцію;
 *   2. Redis — якщо CDN-копії в цьому регіоні немає, джерела не смикаємо.
 * Неповна відповідь (джерело впало, порожньо) кешується лише в Redis і коротко.
 */
import { HttpError, handler, query, send, sendCdnCached } from '../server/http.js'
import { nameKey, rankByQuery } from '../server/catalog.js'
import { MAX_RESULTS, findOffByEan, searchOff } from '../server/off.js'
import { findSilpoByEan, searchSilpo } from '../server/silpo.js'
import { KEYS, parseStored, redis } from '../server/store.js'
import { findZakazByEan, searchZakaz } from '../server/zakaz.js'
import { LIMITS, canonicalEan, normalizeQuery } from '../shared/model.js'

/** @typedef {import('../shared/model.js').FoodItem} FoodItem */

const CACHE_TTL_SEC = 24 * 60 * 60
const SHORT_TTL_SEC = 10 * 60
/** Менше стількох результатів — питаємо запасне джерело. */
const MIN_RESULTS = 5
/** Бюджет пошуку: користувач не має чекати довше (ліміт функції — maxDuration у vercel.json). */
const BUDGET_MS = 8500

/**
 * `budgetMs` — скільки найбільше чекаємо джерело, щоб завислий магазин не з'їв час наступних;
 * останнє бере все, що лишилось.
 * @typedef {{ budgetMs: number, search: (q: string, deadline: number) => Promise<{ results: FoodItem[], partial?: boolean }> }} Source
 */

/** Основні магазини (там і купують): обидва одразу. Порядок важливий — Сільпо перше. @type {Source[]} */
const MAIN_SOURCES = [
  { budgetMs: 3500, search: (q, deadline) => searchSilpo(q, { deadline }) },
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchZakaz(q, { deadline, source: 'novus' }) }) },
]

/** Інші бази — разом; порядок вирішує, чий дублікат лишиться. @type {Source[]} */
const BACKUP_SOURCES = [
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchZakaz(q, { deadline }) }) },
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchZakaz(q, { deadline, source: 'ekomarket' }) }) },
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchZakaz(q, { deadline, source: 'cosmos' }) }) },
  { budgetMs: BUDGET_MS, search: async (q, deadline) => ({ results: await searchOff(q, { deadline }) }) },
]

/** Знайдене за штрихкодом не змінюється — тримаємо довго. */
const EAN_TTL_SEC = 30 * 24 * 60 * 60

/**
 * @type {{ budgetMs: number, find: (ean: string, deadline: number) => Promise<FoodItem | null> }[]}
 */
const EAN_SOURCES = [
  { budgetMs: 3500, find: (ean, deadline) => findSilpoByEan(ean, { deadline }) },
  { budgetMs: 3500, find: (ean, deadline) => findZakazByEan(ean, { deadline, source: 'novus' }) },
  { budgetMs: 3500, find: (ean, deadline) => findZakazByEan(ean, { deadline }) },
  { budgetMs: BUDGET_MS, find: (ean, deadline) => findOffByEan(ean, { deadline }) },
]

export default handler(['GET'], async (req, res) => {
  const rawEan = query(req, 'ean')
  if (rawEan !== undefined) {
    const ean = canonicalEan(rawEan)
    if (!ean) throw new HttpError(400, 'invalid_ean')
    return byEan(ean, res)
  }

  const raw = query(req, 'q')
  const q = normalizeQuery(typeof raw === 'string' ? raw : '')
  if (q.length < LIMITS.searchQuery.min) throw new HttpError(400, 'query_too_short')

  const r = redis()
  const key = KEYS.search(q)
  const cached = parseStored(await r.get(key))
  if (Array.isArray(cached)) return sendCdnCached(res, { results: cached, cached: true }, CACHE_TTL_SEC)

  const { results, complete } = await searchCatalogs(q, Date.now() + BUDGET_MS)
  if (!complete || results.length === 0) {
    await r.set(key, results, { ex: SHORT_TTL_SEC })
    return send(res, 200, { results, cached: false })
  }
  await r.set(key, results, { ex: CACHE_TTL_SEC })
  sendCdnCached(res, { results, cached: false }, CACHE_TTL_SEC)
})

/** @param {string} s */
const words = (s) => s.toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean)

/**
 * Чи є в назві (чи марці) всі слова запиту — тобто це саме той товар, а не лише схожий.
 * @param {FoodItem} item @param {string} q
 */
function isExact(item, q) {
  const have = words(`${item.name} ${item.brand ?? ''}`)
  return words(q)
    .filter((w) => w.length > 1)
    .every((w) => have.some((h) => h.startsWith(w.length > 5 ? w.slice(0, 5) : w.slice(0, Math.max(3, w.length - 1)))))
}

/**
 * Спершу основні магазини разом; якщо там немає саме того товару чи знайдено замало — усі інші бази.
 * Знайдений там точний товар стає першим, решта звідти додається, лише коли в основних замало.
 * Кидає 502, лише якщо не відповіло жодне джерело. Дублікати (та сама назва чи штрихкод) прибираються.
 * `complete` — усі опитані джерела відповіли повністю (можна кешувати на добу).
 * @param {string} q
 * @param {number} deadline
 * @returns {Promise<{ results: FoodItem[], complete: boolean }>}
 */
async function searchCatalogs(q, deadline) {
  /** @type {FoodItem[]} */
  const results = []
  const seen = new Set()
  let complete = true
  let anyOk = false

  /** @param {FoodItem[]} items */
  const add = (items) => {
    for (const item of items) {
      const keys = [nameKey(item.name), ...(item.barcode ? [`ean:${item.barcode}`] : [])]
      if (keys.some((k) => seen.has(k))) continue
      keys.forEach((k) => seen.add(k))
      results.push(item)
    }
  }
  /** @param {Source} source */
  const ask = async (source) => {
    try {
      const found = await source.search(q, Math.min(deadline, Date.now() + source.budgetMs))
      anyOk = true
      if (found.partial) complete = false
      return found.results
    } catch {
      complete = false
      return []
    }
  }

  // видачу магазинів чергуємо, а тоді пересортовуємо під запит: за рівної відповідності — по черзі
  const lists = await Promise.all(MAIN_SOURCES.map(ask))
  const mixed = []
  for (let i = 0; lists.some((list) => i < list.length); i++) {
    for (const list of lists) {
      const item = list[i]
      if (item) mixed.push({ title: item.name, item })
    }
  }
  add(rankByQuery(mixed, q).map((m) => m.item))

  const exact = results.some((item) => isExact(item, q))
  const few = results.length < MIN_RESULTS
  if (!exact || few) {
    const found = (await Promise.all(BACKUP_SOURCES.map(ask))).flat()
    if (!exact) {
      const before = results.length
      add(found.filter((item) => isExact(item, q)))
      results.unshift(...results.splice(before))
    }
    if (few) add(found)
  }
  if (!anyOk) throw new HttpError(502, 'catalog_unavailable')
  return { results: results.slice(0, MAX_RESULTS), complete }
}
/**
 * Пошук за штрихкодом із кешем: знайдене — 30 діб (і CDN), «немає» — доба,
 * неповна відповідь (джерело впало, а інші не знайшли) — 10 хвилин лише в Redis.
 * @param {string} ean
 * @param {import('../server/http.js').ApiResponse} res
 */
async function byEan(ean, res) {
  const r = redis()
  const key = KEYS.ean(ean)
  const cached = parseStored(await r.get(key))
  if (Array.isArray(cached)) return send(res, 200, { results: cached, cached: true })

  const deadline = Date.now() + BUDGET_MS
  let complete = true
  let anyOk = false
  for (const source of EAN_SOURCES) {
    try {
      const item = await source.find(ean, Math.min(deadline, Date.now() + source.budgetMs))
      anyOk = true
      if (item) {
        await r.set(key, [item], { ex: EAN_TTL_SEC })
        return sendCdnCached(res, { results: [item], cached: false }, CACHE_TTL_SEC)
      }
    } catch {
      complete = false
    }
  }
  if (!anyOk) throw new HttpError(502, 'catalog_unavailable')
  await r.set(key, [], { ex: complete ? CACHE_TTL_SEC : SHORT_TTL_SEC })
  send(res, 200, { results: [], cached: false })
}
