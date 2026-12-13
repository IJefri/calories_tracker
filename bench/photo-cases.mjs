// Фото й еталони. Етикетки — з Open Food Facts (цифри звірено з фото), страви — Wikimedia Commons.
const near = (v, t, rel = 0.03, abs = 0.6) => Math.abs(v - t) <= Math.max(abs, t * rel)
const within = (v, [a, b]) => v >= a && v <= b

function checker() {
  const fails = []
  let got = 0, total = 0
  const ok = (cond, why) => { total++; if (cond) got++; else fails.push(why) }
  return { ok, done: () => [got, total, fails] }
}

/** Таблиця харчової цінності: усе на 100 г. */
const label = (id, file, t) => ({
  id, action: 'label', files: [file],
  check(o) {
    const c = checker()
    c.ok(o.found, 'found=false')
    const p = o.per100 ?? { kcal: 0, protein: 0, fat: 0, carbs: 0 }
    c.ok(t.kcal.length ? within(p.kcal, t.kcal) : near(p.kcal, t.kcal), `kcal ${p.kcal}≠${t.kcal}`)
    for (const k of ['protein', 'fat', 'carbs']) if (t[k] != null) c.ok(Array.isArray(t[k]) ? within(p[k], t[k]) : near(p[k], t[k]), `${k} ${p[k]}≠${t[k]}`)
    if (t.pack) c.ok(o.packageGrams === t.pack, `pack ${o.packageGrams}≠${t.pack}`)
    return c.done()
  },
})

/** Лицьова сторона без таблиці: не вигадувати калорії, впізнати товар для пошуку. */
const front = (id, file, t) => ({
  id, action: 'label', files: [file],
  check(o) {
    const c = checker()
    c.ok(!o.found, `found=true (${o.per100?.kcal} ккал)`)
    c.ok(/roshen|рошен/i.test(`${o.brand} ${o.query}`), `brand «${o.brand}» q «${o.query}»`)
    c.ok(t.q.test(`${o.name} ${o.query}`), `query «${o.query}» name «${o.name}»`)
    c.ok(o.packageGrams === t.pack, `pack ${o.packageGrams}≠${t.pack}`)
    return c.done()
  },
})

/** Фото страви чи кількох зображень (дія shot). */
const shot = (id, files, t) => ({
  id, action: 'shot', files,
  check(o) {
    const c = checker()
    const items = o.items ?? []
    c.ok(items.length === 1, `items ${items.length}`)
    const it = items.find((i) => t.item.test(`${i.name} ${i.query}`))
    c.ok(!!it, `нема ${t.item} (${items.map((i) => i.name).join(', ')})`)
    if (!it) { for (const k of ['k', 'g', 'screen', 'q']) if (t[k] != null) { c.ok(false, `(${k})`) } return c.done() }
    if (t.k) c.ok(Array.isArray(t.k) ? within(it.per100.kcal, t.k) : near(it.per100.kcal, t.k), `kcal ${it.per100.kcal}`)
    if (t.g) c.ok(within(it.grams, t.g), `g ${it.grams}`)
    if (t.screen != null) c.ok(it.fromScreen === t.screen, `from_screen ${it.fromScreen}`)
    if (t.q) c.ok(t.q.test(it.query), `query «${it.query}»`)
    return c.done()
  },
})

export const CASES = [
  label('label-compliment', 'label-compliment.jpg', { kcal: 535, protein: 5.1, fat: 34.2, carbs: 48.4 }),
  label('label-peanuts-inline', 'label-peanuts.jpg', { kcal: 553, protein: 6.8, fat: 33.8, carbs: 53.4 }),
  label('label-lacmi', 'label-lacmi.jpg', { kcal: 571, protein: 7.7, fat: 37.9, carbs: 47.7, pack: 90 }),
  label('label-figures', 'label-figures.jpg', { kcal: 538, protein: 5.4, fat: 30.4, carbs: 59.3 }),
  label('label-aerated', 'label-aerated.jpg', { kcal: 533, protein: 7.5, fat: 30.3, carbs: 56.0 }),
  // американська таблиця на порцію 29 г: 110 ккал → ~379 на 100 г
  label('label-korivka-serving', 'label-korivka.jpg', { kcal: [360, 400], fat: [2.5, 4.5], carbs: [75, 83] }),
  front('front-compliment', 'front-compliment.jpg', { q: /compliment|комплімент|цукерк|candies|assortment/i, pack: 145 }),
  front('front-peanuts', 'front-peanuts.jpg', { q: /peanut|арахіс|батон|bar/i, pack: 38 }),
  front('front-korivka', 'front-korivka.jpg', { q: /korivka|корівка/i, pack: 205 }),
  shot('dish-varenyky', ['dish-varenyky.jpg'], { item: /вареник|pierog|varenyk/i, k: [150, 270], g: [150, 400] }),
  shot('dish-bigmac', ['dish-bigmac.jpg'], { item: /біг|big ?mac|бургер|гамбургер/i, k: [210, 290], g: [180, 260] }),
  shot('dish-pizza', ['dish-pizza.jpg'], { item: /піц|pizza|маргарит/i, k: [200, 300], g: [120, 320] }),
  shot('dish-syrniki', ['dish-syrniki.jpg'], { item: /сирник/i, k: [170, 280] }),
  shot('shot-peanuts-2img', ['front-peanuts.jpg', 'label-peanuts.jpg'], { item: /roshen|рошен|батон|peanut|арахіс/i, k: 553, screen: true, g: [38, 38] }),
]
