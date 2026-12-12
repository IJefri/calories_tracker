/**
 * FatSecret Platform API — меню мереж і марки. Увімкнено, лише якщо є FATSECRET_CONSUMER_KEY і
 * FATSECRET_CONSUMER_SECRET. Безкоштовний тариф Basic: 5000 запитів на добу, лише американські дані англійською.
 * Вхід за OAuth 1.0: на відміну від 2.0 він не вимагає списку дозволених IP, а у Vercel вони змінні.
 * Умови (platform.fatsecret.com/terms): отримане не тримати в кеші довше 24 год і показувати, що дані від fatsecret.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { obj, str } from '../shared/validate.js'
import { geminiJson } from './gemini.js'
import { GROQ_VISION_MODEL, groqConfigured, groqJson } from './groq.js'

const API = 'https://platform.fatsecret.com/rest/server.api'

export const fatSecretConfigured = () =>
  Boolean(process.env.FATSECRET_CONSUMER_KEY && process.env.FATSECRET_CONSUMER_SECRET)

/** Кодування за RFC 3986, як того вимагає OAuth. @param {string} s */
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** Параметри запиту разом із підписом HMAC-SHA1. @param {Record<string, string>} params */
function signed(params) {
  /** @type {Record<string, string>} */
  const all = {
    ...params,
    format: 'json',
    oauth_consumer_key: (process.env.FATSECRET_CONSUMER_KEY ?? '').trim(),
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: '1.0',
  }
  const pairs = () => Object.keys(all).sort().map((k) => `${enc(k)}=${enc(all[k] ?? '')}`).join('&')
  const base = ['GET', enc(API), enc(pairs())].join('&')
  all.oauth_signature = createHmac('sha1', `${enc((process.env.FATSECRET_CONSUMER_SECRET ?? '').trim())}&`).update(base).digest('base64')
  return pairs()
}

/** @param {Record<string, string>} params @param {AbortSignal} signal */
async function call(params, signal) {
  const res = await fetch(`${API}?${signed(params)}`, { signal })
  const body = obj(await res.json().catch(() => null))
  if (!res.ok || body.error) throw new Error(`fatsecret ${res.status} code ${Number(obj(body.error).code) || 0}`)
  return body
}

/** Один елемент FatSecret віддає об'єктом, кілька — масивом. @param {unknown} v */
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(obj)

/** @param {unknown} s @returns {string[]} */
const tokens = (s) => String(s ?? '').toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []

const ENGLISH_SCHEMA = {
  type: 'object',
  properties: {
    brand: { type: 'string', description: 'мережа чи марка латиницею, як пишеться офіційно; порожньо, якщо її не названо' },
    item: { type: 'string', description: 'назва позиції англійською, як у меню цієї мережі, без марки та слів на кшталт bun, dessert' },
    grams: { type: 'number', description: 'типова маса однієї порції цієї позиції в грамах; 0, якщо не знаєш' },
  },
  required: ['brand', 'item', 'grams'],
}

const ENGLISH_SYSTEM = `Переклади названу українською страву мережі в назву з її американського меню.
Приклади: «Булочка Сінабон класична» → {"brand":"Cinnabon","item":"Classic Roll","grams":268}; «картопля фрі середня Макдональдс» → {"brand":"McDonald's","item":"Medium French Fries","grams":117}.`

/** @param {string} query @param {AbortSignal} signal */
async function toEnglish(query, signal) {
  const raw = groqConfigured()
    ? await groqJson({ system: ENGLISH_SYSTEM, content: query, schema: ENGLISH_SCHEMA, model: GROQ_VISION_MODEL, reasoning: 'none', maxTokens: 200, signal })
    : await geminiJson({ system: ENGLISH_SYSTEM, input: [{ type: 'text', text: query }], schema: ENGLISH_SCHEMA, maxOutputTokens: 1024, timeoutMs: 6000 })
  const o = obj(raw)
  const grams = Number(o.grams)
  return { brand: str(o.brand, 60), item: str(o.item, 80), grams: grams > 0 && grams <= 2000 ? Math.round(grams) : 0 }
}

/**
 * Позиція мережі у FatSecret — у вигляді відповіді моделі для toDish (server/dish.js); null — немає.
 * Беремо лише ту, де та сама мережа і в назві є кожне слово: інший смак — інша позиція.
 * @param {string} query
 * @param {AbortSignal} signal
 */
export async function findFatSecret(query, signal) {
  const { brand, item, grams: typical } = await toEnglish(query, signal)
  const wantBrand = tokens(brand)
  const want = tokens(item)
  if (!wantBrand.length || !want.length) {
    console.info('fatsecret: not a chain dish', JSON.stringify({ brand, item }))
    return null
  }

  const found = await call({ method: 'foods.search', search_expression: `${brand} ${item}`, max_results: '30' }, signal)
  const foods = list(obj(found.foods).food)
  const match = foods
    .filter((f) => {
      const owner = tokens(f.brand_name)
      const name = tokens(f.food_name)
      return wantBrand.every((w) => owner.includes(w)) && want.every((w) => name.some((t) => t === w || t === `${w}s` || `${t}s` === w))
    })
    .sort((a, b) => tokens(a.food_name).length - tokens(b.food_name).length)[0]
  if (!match) {
    const got = foods.slice(0, 5).map((f) => `${f.brand_name ?? ''}: ${f.food_name}`)
    console.info('fatsecret: no match', JSON.stringify({ brand, item, total: foods.length, got }))
    return null
  }

  const food = obj((await call({ method: 'food.get.v6', food_id: String(match.food_id) }, signal)).food)
  // порція з масою в грамах чи мілілітрах; похідні «100 г» (serving_id 0) — лише коли іншої немає
  const all = list(obj(food.servings).serving)
  const weighed = all.filter(
    (s) => Number(s.metric_serving_amount) > 0 && (s.metric_serving_unit === 'g' || s.metric_serving_unit === 'ml'),
  )
  const exact = weighed.find((s) => String(s.serving_id) !== '0') ?? weighed[0]
  // в американських даних мереж часто є лише «1 serving» без маси — тоді масу порції оцінюємо
  const serving = exact ?? (typical ? all.find((s) => Number(s.number_of_units) === 1) : undefined)
  if (!serving) {
    console.info('fatsecret: no usable serving', JSON.stringify(food.servings).slice(0, 300))
    return null
  }
  const grams = exact ? Number(exact.metric_serving_amount) : typical
  /** @param {unknown} v */
  const per100 = (v) => (Number(v) * 100) / grams
  return {
    found: true,
    estimated: !exact,
    name: `${String(food.food_name)} (${String(match.brand_name)})`,
    place: String(match.brand_name),
    kcal_100g: per100(serving.calories),
    protein_100g: per100(serving.protein),
    fat_100g: per100(serving.fat),
    carbs_100g: per100(serving.carbohydrate),
    portion_grams: String(serving.serving_id) === '0' ? 0 : grams,
    source_url: String(food.food_url ?? ''),
  }
}
