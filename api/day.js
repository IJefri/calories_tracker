/**
 * GET /api/day?date=YYYY-MM-DD → { entries: Entry[] } усі записи дня, за часом додавання.
 * GET /api/day?date=…&summary=1 → підсумок дня для віджета (widget/Calories.js): з'їдено, норма,
 * прийоми їжі, останні записи, серія й калокоїни.
 */
import { loadGame } from '../server/game.js'
import { handler, query, send } from '../server/http.js'
import { KEYS, parseStored, redis } from '../server/store.js'
import { goalsForDate } from '../shared/goals.js'
import { MEAL_LABELS, MEAL_TYPES } from '../shared/model.js'
import { sum } from '../shared/nutrition.js'
import { requireDate, sanitizeEntry, sanitizeProfile } from '../shared/validate.js'

export default handler(['GET'], async (req, res) => {
  const date = requireDate(query(req, 'date'))
  const r = redis()
  const raw = (await r.hgetall(KEYS.day(date))) ?? {}

  const entries = Object.values(raw)
    .flatMap((value) => {
      try {
        return [sanitizeEntry(parseStored(value))]
      } catch {
        return [] // зіпсований запис не повинен ламати весь день
      }
    })
    .sort((a, b) => a.createdAt - b.createdAt)

  if (query(req, 'summary') === undefined) return send(res, 200, { entries })
  send(res, 200, await summaryOf(r, date, entries))
})

/**
 * @param {import('../server/store.js').RedisClient} r
 * @param {string} date
 * @param {import('../shared/model.js').Entry[]} entries
 */
async function summaryOf(r, date, entries) {
  const [storedProfile, game] = await Promise.all([r.get(KEYS.profile), loadGame(r)])
  let profile = null
  try {
    profile = sanitizeProfile(parseStored(storedProfile))
  } catch {
    // профілю ще немає — норма за замовчуванням
  }
  return {
    date,
    eaten: sum(entries),
    goals: goalsForDate(profile, date),
    meals: MEAL_TYPES.map((meal) => ({
      label: MEAL_LABELS[meal],
      kcal: sum(entries.filter((e) => e.meal === meal)).kcal,
    })),
    last: entries.slice(-5).reverse().map((e) => ({ name: e.name, kcal: e.kcal })),
    streak: game.streak,
    coins: game.coins,
  }
}
