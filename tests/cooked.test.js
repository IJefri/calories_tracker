import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dryFromCooked, findCoef, garnishBase, garnishState, parseBatches, parseSaved } from '../shared/cooked.js'

const DRY = { kcal: 343, protein: 12.6, fat: 3.3, carbs: 62 }

test('варена чи суха — з назви, а без уточнення — з калорій', () => {
  assert.equal(garnishState('Гречка варена', 110), 'cooked')
  assert.equal(garnishState('Гречка суха', 343), 'dry')
  assert.equal(garnishState('Рис сирий', 340), 'dry')
  assert.equal(garnishState('Гречка', 343), 'dry')
  assert.equal(garnishState('Гречка', 110), 'cooked')
  assert.equal(garnishState('Сир кисломолочний', 120), null)
  assert.equal(garnishState('Банан', 89), null)
})

test('вид крупи', () => {
  assert.equal(garnishBase('Гречка ядриця Хуторок'), 'гречка')
  assert.equal(garnishBase('Спагеті Barilla №5'), 'макарони')
  assert.equal(garnishBase('Рис басмати'), 'рис')
  assert.equal(garnishBase('Ірис'), null)
})

test('коефіцієнт шукаємо за назвою, далі за видом: більше спільних слів, потім свіжіший', () => {
  const saved = parseSaved({
    'гречка ядриця хуторок': { coef: 2.4, date: '2026-12-01', name: 'Гречка ядриця Хуторок', per100: DRY },
    'гречка зелена': { coef: 2.1, date: '2026-12-10', name: 'Гречка зелена' },
    'рис басмати': { coef: 3, date: '2026-12-12', name: 'Рис басмати' },
  })
  assert.equal(findCoef(saved, 'Гречка ядриця Хуторок')?.coef, 2.4)
  // без уточнення — найсвіжіша гречка
  assert.equal(findCoef(saved, 'Гречка варена')?.coef, 2.1)
  assert.equal(findCoef(saved, 'Гречка ядриця варена')?.coef, 2.4)
  assert.equal(findCoef(saved, 'Рис варений')?.coef, 3)
  assert.equal(findCoef(saved, 'Булгур варений'), null)
})

test('старий формат без дати читається, сміття — ні', () => {
  const saved = parseSaved({ 'гречка': 2.5, 'погане': 50, 'теж': { coef: 'x' } })
  assert.deepEqual(Object.keys(saved), ['гречка'])
  assert.equal(saved['гречка']?.date, '')
  assert.equal(saved['гречка']?.per100, undefined)
})

test('варена 300 г при коеф 2,4 — 125 г сухої', () => {
  assert.equal(dryFromCooked(300, 2.4), 125)
  assert.equal(dryFromCooked(1, 9), 1)
})

test('недозаповнена варка: лише суха маса зберігається, порожня — ні', () => {
  const batches = parseBatches({
    'гречка ядриця': { name: 'Гречка ядриця', date: '2026-12-13', dry: 200, cooked: null },
    'рис': { name: 'Рис', date: '2026-12-12', dry: null, cooked: null },
    'булгур': { name: 'Булгур', date: '2026-12-12', dry: -5, cooked: 'x' },
  })
  assert.deepEqual(Object.keys(batches), ['гречка ядриця'])
  assert.equal(findCoef(batches, 'Гречка')?.dry, 200)
  assert.equal(findCoef(batches, 'Гречка ядриця')?.cooked, null)
})

test('профіль: «Мої варки» очищуються і зливаються (на кожну крупу — свіжіша)', async () => {
  const { sanitizeProfile } = await import('../shared/validate.js')
  const { mergeCooking, sanitizeCooking } = await import('../shared/cooked.js')
  const goals = { kcal: 2000, protein: 120, fat: 70, carbs: 220 }
  assert.deepEqual(sanitizeProfile({ goals, updatedAt: 1 }).cooking, { coefs: {}, batches: {} })
  const p = sanitizeProfile({
    goals,
    updatedAt: 1,
    cooking: {
      coefs: { 'гречка': { coef: 2.4, date: '2026-12-13', name: 'Гречка', shopUrl: 'javascript:alert(1)' }, 'зле': { coef: 99 } },
      batches: { 'рис': { name: 'Рис', date: '2026-12-13', dry: 200, cooked: null } },
    },
  })
  assert.deepEqual(Object.keys(p.cooking.coefs), ['гречка'])
  assert.equal(p.cooking.coefs['гречка']?.shopUrl, undefined)
  assert.equal(p.cooking.batches['рис']?.dry, 200)
  const server = sanitizeCooking({ coefs: { 'гречка': { coef: 2.2, date: '2026-12-01', name: 'Гречка' } } })
  const local = sanitizeCooking({ coefs: { 'гречка': { coef: 2.4, date: '2026-12-13', name: 'Гречка' }, 'рис': { coef: 3, date: '2026-12-02', name: 'Рис' } } })
  const merged = mergeCooking(server, local)
  assert.equal(merged.coefs['гречка']?.coef, 2.4)
  assert.equal(merged.coefs['рис']?.coef, 3)
})
