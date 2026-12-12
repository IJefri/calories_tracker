/** Крупи, макарони, бобові: сухими важать одне, а на тарілці — зовсім інше. */
const GARNISH =
  /макарон|спагет|вермішел|локшин|пенне|фузіл|фетучин|паста(?! (?:з )?(?:арахіс|горіх|томат|шоколад|мигдал))|гречк|гречан|булгур|кускус|перлов|пшон|ячн|крупа|крупи|вівсян|кіноа|сочевиц|квасол|горох|(?:^|[^\p{L}])(?:рис|нут)(?!\p{L})/iu

export const isGarnish = (name: string) => GARNISH.test(name)

/** Калорійність сухої крупи чи макаронів — калькулятор відкриваємо одразу. */
export const isDryGarnish = (name: string, kcal: number) => isGarnish(name) && kcal >= 280 && kcal <= 420

/** Цифри вже для готової страви: коефіцієнт тут занизив би калорії. */
export const looksCooked = (name: string, kcal: number) =>
  /варен|відварн|на воді/i.test(name) || (isGarnish(name) && kcal > 0 && kcal < 200)

const KEY = 'coef:v1'
const keyOf = (name: string) => name.trim().toLowerCase()

function all(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return value && typeof value === 'object' ? (value as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** Коефіцієнт, яким цей продукт рахували минулого разу (на цьому пристрої). */
export function loadCoef(name: string): number | null {
  const k = all()[keyOf(name)]
  return typeof k === 'number' && k > 0 ? k : null
}

export function saveCoef(name: string, coef: number) {
  if (!keyOf(name) || coef < 0.1 || coef > 10) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all(), [keyOf(name)]: coef }))
  } catch {
    // сховище недоступне — коефіцієнт просто не запам'ятається
  }
}
