/**
 * Крупи, макарони, бобові: сухими важать одне, а на тарілці — зовсім інше.
 * Коефіцієнт = готових ÷ сухих. Його запам'ятовуємо на продукт разом із датою варіння,
 * і голосом можна сказати і «гречка суха 150 г», і «гречка варена 300 г» (тоді 300 ÷ коеф).
 */

/** @typedef {import('./model.js').Nutrients} Nutrients */

/**
 * Запам'ятований коефіцієнт.
 * @typedef {{
 *   coef: number,
 *   date: string,
 *   name: string,
 *   per100?: Nutrients | undefined,
 *   foodId?: string | undefined,
 *   shopUrl?: string | undefined,
 * }} SavedCoef
 */

const GARNISH =
  /макарон|спагет|вермішел|локшин|пенне|фузіл|фетучин|паста(?! (?:з )?(?:арахіс|горіх|томат|шоколад|мигдал))|гречк|гречан|булгур|кускус|перлов|пшон|ячн|крупа|крупи|вівсян|кіноа|сочевиц|квасол|горох|(?:^|[^\p{L}])(?:рис|нут)(?!\p{L})/iu

/** Вид продукту: за ним шукаємо коефіцієнт, коли назва інша («Гречка варена» → «Гречка ядриця»). */
const BASES = /** @type {const} */ ([
  ['гречка', /гречк|гречан/iu],
  ['рис', /(?:^|[^\p{L}])рис(?!\p{L})/iu],
  ['булгур', /булгур/iu],
  ['кускус', /кускус/iu],
  ['перловка', /перлов/iu],
  ['пшоно', /пшон/iu],
  ['ячна', /ячн/iu],
  ['вівсянка', /вівсян/iu],
  ['кіноа', /кіноа/iu],
  ['сочевиця', /сочевиц/iu],
  ['квасоля', /квасол/iu],
  ['горох', /горох/iu],
  ['нут', /(?:^|[^\p{L}])нут(?!\p{L})/iu],
  ['макарони', /макарон|спагет|вермішел|локшин|пенне|фузіл|фетучин|паста(?! (?:з )?(?:арахіс|горіх|томат|шоколад|мигдал))/iu],
])

/** @param {string} name */
export const isGarnish = (name) => GARNISH.test(name)

/** @param {string} name */
export const garnishBase = (name) => BASES.find(([, re]) => re.test(name))?.[0] ?? null

/** Калорійність сухої крупи чи макаронів — калькулятор відкриваємо одразу. @param {string} name @param {number} kcal */
export const isDryGarnish = (name, kcal) => isGarnish(name) && kcal >= 280 && kcal <= 420

const COOKED_WORDS = /варен|відварн|готов|на воді/iu
/** «суха», «сухої маси», «сира» (про крупу), «в сухому вигляді» */
const DRY_WORDS = /сух|(?:^|[^\p{L}])сир(?:а|ої|ий|ого|у)(?!\p{L})/iu

/** Цифри вже для готової страви: коефіцієнт тут занизив би калорії. @param {string} name @param {number} kcal */
export const looksCooked = (name, kcal) => COOKED_WORDS.test(name) || (isGarnish(name) && kcal > 0 && kcal < 200)

/**
 * Що сказано голосом про крупу: суха маса, варена (готова) чи це взагалі не крупа.
 * Без уточнення Gemini називає крупу вареною — тоді це теж «готова».
 * @param {string} name
 * @param {number} kcal ккал на 100 г, як оцінив Gemini
 * @returns {'dry' | 'cooked' | null}
 */
export function garnishState(name, kcal) {
  if (!isGarnish(name)) return null
  if (DRY_WORDS.test(name)) return 'dry'
  if (COOKED_WORDS.test(name)) return 'cooked'
  return kcal >= 280 ? 'dry' : 'cooked'
}

/** Ключ запису: назва продукту як є. @param {string} name */
export const coefKey = (name) => name.trim().toLowerCase()

/** @param {string} name */
const meaningful = (name) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !COOKED_WORDS.test(w) && !DRY_WORDS.test(w))

/**
 * Коефіцієнт для продукту: спершу саме для цієї назви, далі — для того самого виду
 * (більше спільних слів, потім свіжіший). Так «гречка варена» знайде «Гречку ядрицю».
 * @template {{ name: string, date: string }} T
 * @param {Record<string, T>} saved
 * @param {string} name
 * @returns {T | null}
 */
export function findCoef(saved, name) {
  const exact = saved[coefKey(name)]
  if (exact) return exact
  const base = garnishBase(name)
  if (!base) return null
  const asked = meaningful(name)
  /** @param {T} c */
  const overlap = (c) => meaningful(c.name).filter((w) => asked.some((a) => a.slice(0, 5) === w.slice(0, 5))).length
  const same = Object.values(saved).filter((c) => garnishBase(c.name) === base)
  same.sort((a, b) => overlap(b) - overlap(a) || b.date.localeCompare(a.date))
  return same[0] ?? null
}

/**
 * Записи з localStorage (і старий формат «назва → число» без дати).
 * @param {unknown} raw
 * @returns {Record<string, SavedCoef>}
 */
export function parseSaved(raw) {
  /** @type {Record<string, SavedCoef>} */
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'number') {
      if (validCoef(value)) out[key] = { coef: value, date: '', name: key }
      continue
    }
    if (!value || typeof value !== 'object') continue
    const v = /** @type {Record<string, unknown>} */ (value)
    if (typeof v.coef !== 'number' || !validCoef(v.coef)) continue
    const p = /** @type {Record<string, unknown> | null} */ (v.per100 && typeof v.per100 === 'object' ? v.per100 : null)
    const per100 =
      p && [p.kcal, p.protein, p.fat, p.carbs].every((n) => typeof n === 'number' && Number.isFinite(n))
        ? /** @type {Nutrients} */ ({ kcal: p.kcal, protein: p.protein, fat: p.fat, carbs: p.carbs })
        : undefined
    out[key] = {
      coef: v.coef,
      date: typeof v.date === 'string' ? v.date : '',
      name: typeof v.name === 'string' && v.name ? v.name : key,
      per100,
      foodId: typeof v.foodId === 'string' ? v.foodId : undefined,
      shopUrl: typeof v.shopUrl === 'string' ? v.shopUrl : undefined,
    }
  }
  return out
}

/**
 * Варка, яку ще не дозаповнили: «зварив 200 г сухих», а скільки вийшло — впишу потім.
 * @typedef {{ name: string, date: string, dry: number | null, cooked: number | null }} SavedBatch
 */

/**
 * @param {unknown} raw
 * @returns {Record<string, SavedBatch>}
 */
export function parseBatches(raw) {
  /** @type {Record<string, SavedBatch>} */
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  /** @param {unknown} n */
  const grams = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 100_000 ? n : null)
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue
    const v = /** @type {Record<string, unknown>} */ (value)
    const dry = grams(v.dry)
    const cooked = grams(v.cooked)
    if (dry === null && cooked === null) continue
    out[key] = {
      name: typeof v.name === 'string' && v.name ? v.name : key,
      date: typeof v.date === 'string' ? v.date : '',
      dry,
      cooked,
    }
  }
  return out
}

/** @param {number} coef */
export const validCoef = (coef) => Number.isFinite(coef) && coef >= 0.1 && coef <= 10

/** Суха маса з ваги готової, до грама. @param {number} cookedGrams @param {number} coef */
export const dryFromCooked = (cookedGrams, coef) => Math.max(1, Math.round(cookedGrams / coef))

/**
 * «Мої варки» в профілі на сервері.
 * @typedef {{ coefs: Record<string, SavedCoef>, batches: Record<string, SavedBatch> }} Cooking
 */

/** Скільки круп тримаємо — більше в «Моїх варках» не буває. */
const MAX_COOKING = 60
const NAME_MAX = 80

/**
 * @template {{ name: string, date: string }} T
 * @param {Record<string, T>} records
 * @returns {Record<string, T>}
 */
function trimRecords(records) {
  const entries = Object.entries(records)
    .filter(([key, v]) => key.length <= NAME_MAX && v.name.length <= NAME_MAX)
    .map(([key, v]) => /** @type {[string, T]} */ ([key, { ...v, date: /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : '' }]))
    .sort((a, b) => b[1].date.localeCompare(a[1].date))
    .slice(0, MAX_COOKING)
  return Object.fromEntries(entries)
}

/** @param {unknown} raw @returns {Cooking} */
export function sanitizeCooking(raw) {
  const o = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {}
  const coefs = trimRecords(parseSaved(o.coefs))
  for (const c of Object.values(coefs)) {
    // undefined у JSON не потрібні
    if (c.per100 === undefined) delete c.per100
    if (c.foodId === undefined) delete c.foodId
    if (c.shopUrl === undefined || !/^https:\/\//.test(c.shopUrl)) delete c.shopUrl
  }
  return { coefs, batches: trimRecords(parseBatches(o.batches)) }
}

/**
 * Злиття двох наборів (локальні дані з телефона й ті, що вже на сервері): на кожну крупу — свіжіша.
 * @param {Cooking} a
 * @param {Cooking} b
 * @returns {Cooking}
 */
export function mergeCooking(a, b) {
  /**
   * @template {{ date: string }} T
   * @param {Record<string, T>} x
   * @param {Record<string, T>} y
   */
  const merge = (x, y) => {
    /** @type {Record<string, T>} */
    const out = { ...x }
    for (const [k, v] of Object.entries(y)) {
      const cur = out[k]
      if (!cur || v.date > cur.date) out[k] = v
    }
    return out
  }
  return { coefs: merge(a.coefs, b.coefs), batches: merge(a.batches, b.batches) }
}

export const EMPTY_COOKING = /** @type {Cooking} */ ({ coefs: {}, batches: {} })
