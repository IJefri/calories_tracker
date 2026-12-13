/**
 * GET /api/search?q=…   → { results: FoodItem[] } — публічний пошук продуктів.
 * GET /api/search?ean=… → { results: [FoodItem] | [] } — продукт за штрихкодом (сканер),
 *                          джерела по черзі, перший знайдений перемагає.
 *
 * Основні каталоги — Сільпо (server/silpo.js), Novus (server/zakaz.js) і Varus (server/varus.js):
 * питаємо одразу. Решта (Auchan, ЕкоМаркет, Космос, Open Food Facts) — коли в основних немає саме
 * того товару чи знайдено замало. Усе разом ранжується одними правилами (shared/match.js), а для
 * простих продуктів без марки попереду стоїть довідник (shared/basics.js).
 *
 * Запит іде через наш сервер, а не з браузера напряму: так джерела бачать коректний
 * User-Agent, ми відсіюємо продукти без калорій і кешуємо відповіді на добу.
 *
 * Два рівні кешу, щоб не витрачати безкоштовні ліміти:
 *   1. CDN Vercel — повторний запит узагалі не викликає функцію;
 *   2. Redis — якщо CDN-копії в цьому регіоні немає, джерела не смикаємо.
 * Неповна відповідь (джерело впало, порожньо) кешується лише в Redis і коротко.
 */import { HttpError, handler, query, send, sendCdnCached } from '../server/http.js'
import { nameKey } from '../server/catalog.js'
import { MAX_RESULTS, findOffByEan, searchOff } from '../server/off.js'
import { findSilpoByEan, searchSilpo } from '../server/silpo.js'
import { KEYS, parseStored, redis } from '../server/store.js'
import { findVarusByEan, searchVarus } from '../server/varus.js'
import { findZakazByEan, searchZakaz } from '../server/zakaz.js'
import { findBasics } from '../shared/basics.js'
import { PREPARATION, brandQueries, rank, soloQueries, storeQuery } from '../shared/match.js'
import { LIMITS, canonicalEan, normalizeQuery } from '../shared/model.js'

/** @typedef {import('../shared/model.js').FoodItem} FoodItem */

const CACHE_TTL_SEC = 24 * 60 * 60
const SHORT_TTL_SEC = 10 * 60
/** Менше стількох результатів — питаємо й інші бази. */
const MIN_RESULTS = 5
/** Бюджет пошуку: користувач не має чекати довше (ліміт функції — maxDuration у vercel.json). */
const BUDGET_MS = 8500

/**
 * `budgetMs` — скільки найбільше чекаємо джерело, щоб завислий магазин не з'їв час наступних;
 * останнє бере все, що лишилось.
 * @typedef {{ budgetMs: number, search: (q: string, deadline: number) => Promise<{ results: FoodItem[], partial?: boolean }> }} Source
 */

/** Основні каталоги, усі одразу. Порядок вирішує, чий дублікат лишиться: Сільпо й Novus — перші. @type {Source[]} */
const MAIN_SOURCES = [
  { budgetMs: 3500, search: (q, deadline) => searchSilpo(q, { deadline }) },
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchZakaz(q, { deadline, source: 'novus' }) }) },
  { budgetMs: 3500, search: async (q, deadline) => ({ results: await searchVarus(q, { deadline }) }) },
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
  { budgetMs: 3500, find: (ean, deadline) => findVarusByEan(ean, { deadline }) },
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

/**
 * Основні каталоги разом; якщо там немає саме того товару чи знайдено замало — усі інші бази.
 * Кидає 502, лише якщо не відповіло жодне джерело й у довіднику порожньо.
 * `complete` — усі опитані джерела відповіли повністю (можна кешувати на добу).
 * @param {string} q
 * @param {number} deadline
 * @returns {Promise<{ results: FoodItem[], complete: boolean }>}
 */
async function searchCatalogs(q, deadline) {
  /** @type {FoodItem[]} */
  const pool = []
  const seen = new Set()
  let complete = true
  let anyOk = false

  // магазинам — їхнє написання («кока-кола» → «coca cola») і без слів про приготування
  const spelled = storeQuery(q)
  const named = spelled.split(' ').filter((w) => !PREPARATION.test(w)).join(' ') || spelled
  const asked = named.replace(/(\d)\.(\d)/g, '$1,$2') // жирність у назвах пишуть із комою

  /** @param {FoodItem[]} items дублікати (та сама назва чи штрихкод) — лишається раніший */
  const add = (items) => {
    for (const item of items) {
      const keys = [nameKey(item.name), ...(item.barcode ? [`ean:${item.barcode}`] : [])]
      if (keys.some((k) => seen.has(k))) continue
      keys.forEach((k) => seen.add(k))
      pool.push(item)
    }
  }
  /** @param {Source} source @param {string} text */
  const ask = async (source, text) => {
    try {
      const found = await source.search(text, Math.min(deadline, Date.now() + source.budgetMs))
      anyOk = true
      if (found.partial) complete = false
      return found.results
    } catch {
      complete = false
      return []
    }
  }
  /** Видачу джерел чергуємо (merge): за рівної відповідності — по одному з кожного. @param {Source[]} sources @param {string[]} [texts] */
  const gather = (sources, texts = [asked]) => Promise.all(texts.flatMap((text) => sources.map((source) => ask(source, text))))
  /** @param {FoodItem[][]} lists */
  const merge = (lists) => {
    for (let i = 0; lists.some((list) => i < list.length); i++) {
      add(lists.flatMap((list) => list[i] ?? []))
    }
  }

  // марку питаємо ще й окремо в обох написаннях: «сінабон» у Сільпо є, а за «cinnabon» — ні
  merge(await gather(MAIN_SOURCES, [...new Set([asked, ...brandQueries(q)])]))
  let ranked = rank(pool, q)
  if (ranked.length < MIN_RESULTS || !ranked.some((r) => r.exact)) {
    // саме того товару немає: магазинний пошук на кілька слів часто тоне в найпопулярнішому з них
    // («мюллер шоколадний» → шоколад), тож основним каталогам — ще й кожне слово окремо
    const solo = ranked.some((r) => r.exact) ? [] : soloQueries(named)
    const [main, backup] = await Promise.all([solo.length ? gather(MAIN_SOURCES, solo) : [], gather(BACKUP_SOURCES)])
    merge(main) // основні каталоги — першими: їхній дублікат лишається
    merge(backup)
    ranked = rank(pool, q)
  }
  const basics = findBasics(q)
  if (!anyOk && !basics.length) throw new HttpError(502, 'catalog_unavailable')
  return { results: [...basics, ...ranked.map((r) => r.item)].slice(0, MAX_RESULTS), complete }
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
