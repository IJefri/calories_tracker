import { CookingPot } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { NumberField } from '@/components/ui/Field'
import { parseNum } from '@/lib/format'
import { coefDate, coefKey, findBatch, findSavedCoef, isDryGarnish, isGarnish, looksCooked, saveBatch, saveCoef, type CoefFood } from './cooked'

const positive = (v: string) => {
  const n = parseNum(v)
  return n !== null && n > 0 ? n : null
}
const fmt = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits).replace('.', ',')

/**
 * «Готових» ↔ «Коеф» ↔ «Суха маса»: суха = готових ÷ коеф, готових = суха × коеф.
 * Суха маса — це вага запису, її поле малює той, хто викликає (children).
 */
export function CookedWeight({
  name,
  kcal,
  value,
  onChange,
  compact = false,
  food,
  children,
}: {
  name: string
  /** ккал на 100 г — щоб відрізнити суху крупу від готової страви */
  kcal: number
  /** суха маса, г */
  value: string
  onChange: (grams: string) => void
  /** у списках кнопку показуємо лише для круп і макаронів */
  compact?: boolean
  /** сам продукт: коефіцієнт запам'ятаємо разом із ним, щоб голосом «гречка варена» записати саме його */
  food?: CoefFood
  children: (open: boolean) => ReactNode
}) {
  // свій коефіцієнт продукту, а як його немає — того самого виду крупи (останній)
  const [saved] = useState(() => findSavedCoef(name))
  // недозаповнена варка: «зварив 200 г сухих» вписали раніше, готову вагу — зараз
  const [stored] = useState(() => findBatch(name))
  const [open, setOpen] = useState(() => saved !== null || stored !== null || isDryGarnish(name, kcal))
  const [coef, setCoef] = useState(() => (saved === null ? '' : fmt(saved.coef, 2)))
  const [edited, setEdited] = useState(false)
  // останнє, що ввели в «готових»: поки суху масу не змінили деінде, воно головне
  const [typed, setTyped] = useState<{ cooked: string; grams: string } | null>(null)
  const [batchDry, setBatchDry] = useState(() => (stored?.dry ? fmt(stored.dry) : ''))
  const [batchCooked, setBatchCooked] = useState(() => (stored?.cooked ? fmt(stored.cooked) : ''))
  // готову вагу ввели саме зараз (а не підставили з минулої варки)
  const [cookedNow, setCookedNow] = useState(false)
  const [batchSaved, setBatchSaved] = useState(false)

  if (!open) {
    return (
      <>
        {children(false)}
        {(!compact || isGarnish(name)) && (
          <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1.5 self-start px-1 text-sm font-bold text-primary">
            <CookingPot className="size-4" /> Зважую готовим (коефіцієнт)
          </button>
        )}
      </>
    )
  }

  const k = positive(coef)
  const dry = positive(value)
  const driven = typed !== null && typed.grams === value
  const cooked = driven ? typed.cooked : k && dry ? fmt(dry * k) : ''

  const fromCooked = (next: string, by: number | null) => {
    const c = parseNum(next)
    const grams = !by ? value : next.trim() === '' ? '' : c !== null ? fmt(c / by) : value
    setTyped({ cooked: next, grams })
    if (grams !== value) onChange(grams)
  }

  const changeCoef = (next: string) => {
    setCoef(next)
    setEdited(true)
    const n = positive(next)
    if (n) saveCoef(name, n, food)
    if (driven) fromCooked(typed.cooked, n)
  }

  const batch = (nextDry: string, typedCooked: string, cookedTyped: boolean) => {
    // нова варка: стара готова вага до неї не стосується, інакше коеф вийде хибний
    const nextCooked = cookedTyped || cookedNow ? typedCooked : ''
    if (cookedTyped) setCookedNow(true)
    setBatchDry(nextDry)
    setBatchCooked(nextCooked)
    const a = positive(nextDry)
    const b = positive(nextCooked)
    saveBatch(name, a, b)
    setBatchSaved(true)
    if (a && b) changeCoef(fmt(b / a, 2))
  }
  const batchA = positive(batchDry)
  const batchB = positive(batchCooked)
  const batchNote = batchSaved
    ? batchA && !batchB
      ? 'Збережено. Коли зважиш готову — впиши «Вийшло готових» (тут або наступного разу).'
      : batchA && batchB
        ? `Збережено: коеф ${fmt(batchB / batchA, 2)}.`
        : batchB
          ? 'Збережено. Впиши ще, скільки зварив сухих.'
          : ''
    : stored
      ? `Варка від ${coefDate(stored) || 'раніше'}${stored.dry && !stored.cooked ? ' — не вистачає ваги готової' : ''}.`
      : ''

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-primary/40 p-3">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Готових" suffix="г" value={cooked} onChange={(v) => fromCooked(v, k)} />
        <NumberField label="Коеф" value={coef} onChange={changeCoef} />
      </div>
      {children(true)}
      <p className="text-xs text-muted">
        Суха маса = готових ÷ коеф. Калорії рахуються з сухої.
        {saved && !edited && (
          <>
            {' '}
            Коеф {coefKey(saved.name) === coefKey(name) ? '' : `з «${saved.name}» `}
            {coefDate(saved) ? `від ${coefDate(saved)}` : 'збережений раніше'}.
          </>
        )}
      </p>
      {looksCooked(name, kcal) && (
        <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning">
          Цифри цього продукту вже для готової страви — з коефіцієнтом калорії будуть занижені. Оберіть сухий продукт.
        </p>
      )}
      <p className="-mb-1 text-xs font-medium text-muted">Не знаєте коеф? Скільки зварили і скільки вийшло:</p>
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Зварив сухих" suffix="г" value={batchDry} onChange={(v) => batch(v, batchCooked, false)} />
        <NumberField label="Вийшло готових" suffix="г" value={batchCooked} onChange={(v) => batch(batchDry, v, true)} />
      </div>
      {batchNote && <p className="-mt-1 text-xs text-muted">{batchNote}</p>}
    </div>
  )
}
