// Фрази для диктовки й що з них має вийти. Кожна перевірка — окремий бал.
// item: регулярка по name+query; g: [min,max] грамів; k: [min,max] ккал/100 г;
// q: регулярка, якій має відповідати query (марка латиницею); place: регулярка закладу; brand: branded === true.
export const CASES = [
  { id: 'muller', say: 'Мюллер шоколадний', n: 1, items: [{ item: /м[юу]ллер|m[uü]e?ller|йогурт|десерт|рис/i, q: /m[uü]e?ller/i, brand: true, k: [70, 200] }] },
  { id: 'buckwheat-cooked', say: 'Гречка варена 300 грам', n: 1, items: [{ item: /греч/i, name: /вар/i, g: [300, 300], k: [85, 135] }] },
  { id: 'buckwheat-dry', say: 'Гречка суха 150 грам', n: 1, items: [{ item: /греч/i, name: /сух/i, g: [150, 150], k: [300, 360] }] },
  { id: 'eggs-milk', say: 'Два яйця і склянка молока', n: 2, items: [{ item: /яй/i, g: [90, 130], k: [130, 170] }, { item: /молок/i, g: [200, 260], k: [35, 70] }] },
  { id: 'mcd', say: 'Біг Мак і середня картопля фрі в Макдональдсі', n: 2, items: [{ item: /біг|big/i, place: /mc ?donald|макдональдс/i, g: [190, 240], k: [200, 280] }, { item: /фрі|картопл|fries/i, place: /mc ?donald|макдональдс/i, g: [90, 140], k: [270, 340] }] },
  { id: 'jacobs', say: 'Кава Якобс з молоком', n: 1, min: 1, items: [{ item: /кав|jacobs/i, q: /jacobs/i, brand: true }] },
  { id: 'cinnabon', say: 'Булочка Сінабон класична', n: 1, items: [{ item: /булоч|сінабон|cinnabon/i, place: /cinnabon|сінабон/i, g: [100, 300], k: [300, 420] }] },
  { id: 'oats-banana', say: 'Вівсянка на воді двісті п\'ятдесят грам і банан', n: 2, items: [{ item: /вівс|овс/i, g: [250, 250], k: [55, 110] }, { item: /банан/i, g: [90, 150], k: [80, 100] }] },
  { id: 'halychyna', say: 'Йогурт Галичина персиковий, триста грам', n: 1, items: [{ item: /йогурт/i, q: /галичин/i, brand: true, g: [300, 300], k: [50, 110] }] },
  { id: 'olive-oil', say: 'Столова ложка оливкової олії', n: 1, items: [{ item: /олі/i, g: [10, 20], k: [850, 900] }] },
  { id: 'dominos', say: 'Два шматки піци Маргарита з Доміно', n: 1, items: [{ item: /піц|маргарит/i, place: /domino|доміно/i, g: [140, 320], k: [200, 290] }] },
  { id: 'borsch', say: 'Тарілка борщу зі сметаною', n: 1, min: 1, items: [{ item: /борщ/i, g: [250, 450], k: [30, 90] }] },
  { id: 'president', say: 'Сирок глазурований Президент', n: 1, items: [{ item: /сир/i, q: /president/i, brand: true, g: [25, 60], k: [330, 450] }] },
  { id: 'pasta-chicken', say: 'Макарони варені двісті грам і куряча грудка сто п\'ятдесят грам', n: 2, items: [{ item: /макарон|паст/i, g: [200, 200], k: [100, 170] }, { item: /груд|кур/i, g: [150, 150], k: [100, 200] }] },
  { id: 'cola', say: 'Пів літра коли', n: 1, items: [{ item: /кол/i, q: /coca|cola|кол/i, g: [480, 520], k: [35, 48] }] },
  { id: 'lays', say: 'Чіпси Лейс сметана і цибуля, маленька пачка', n: 1, items: [{ item: /чіпс|lay/i, q: /lay'?s/i, brand: true, g: [25, 90], k: [480, 570] }] },
  { id: 'rice-dry', say: 'Рис сухий вісімдесят грам', n: 1, items: [{ item: /рис/i, name: /сух/i, g: [80, 80], k: [320, 370] }] },
  { id: 'salo-bread', say: 'Сало сто грам і два шматки чорного хліба', n: 2, items: [{ item: /сало/i, g: [100, 100], k: [650, 920] }, { item: /хліб/i, g: [40, 90], k: [180, 270] }] },
  { id: 'shawarma', say: 'Велика шаурма з куркою', n: 1, items: [{ item: /шаурм|шаверм/i, g: [300, 600], k: [150, 260] }] },
  { id: 'monster', say: 'Банка енергетика Монстр', n: 1, items: [{ item: /енерг|monster/i, q: /monster/i, brand: true, g: [450, 520], k: [0, 55] }] },
  { id: 'none', say: 'Привіт, як справи, що робиш сьогодні ввечері?', n: 0, items: [] },
]

const text = (i) => `${i.name} ${i.query} ${i.place}`

/** Оцінка розбору: [балів, з скількох, список промахів]. */
export function score(c, out) {
  const fails = []
  let got = 0, total = 0
  const ok = (cond, why) => { total++; if (cond) got++; else fails.push(why) }
  const items = out.items ?? []
  ok(c.min ? items.length >= c.min : items.length === c.n, `items ${items.length}≠${c.n}`)
  const used = new Set()
  for (const e of c.items) {
    const idx = items.findIndex((i, n) => !used.has(n) && e.item.test(text(i)))
    const it = items[idx]
    ok(!!it, `нема ${e.item}`)
    if (!it) { for (const k of ['name', 'g', 'k', 'q', 'place', 'brand']) if (e[k]) { total++; fails.push(`(${k})`) } continue }
    used.add(idx)
    if (e.name) ok(e.name.test(it.name), `name «${it.name}»`)
    if (e.g) ok(it.grams >= e.g[0] && it.grams <= e.g[1], `g ${it.grams}`)
    if (e.k) ok(it.per100.kcal >= e.k[0] && it.per100.kcal <= e.k[1], `kcal ${it.per100.kcal}`)
    if (e.q) ok(e.q.test(it.query), `query «${it.query}»`)
    if (e.place) ok(e.place.test(it.place), `place «${it.place}»`)
    if (e.brand) ok(it.branded === true, 'branded')
  }
  return [got, total, fails]
}
