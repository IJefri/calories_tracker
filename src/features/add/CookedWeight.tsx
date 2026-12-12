import { CookingPot } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { NumberField } from '@/components/ui/Field'
import { parseNum } from '@/lib/format'
import { isDryGarnish, isGarnish, loadCoef, looksCooked, saveCoef } from './cooked'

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
  children: (open: boolean) => ReactNode
}) {
  const [saved] = useState(() => loadCoef(name))
  const [open, setOpen] = useState(() => saved !== null || isDryGarnish(name, kcal))
  const [coef, setCoef] = useState(() => (saved === null ? '' : fmt(saved, 2)))
  // останнє, що ввели в «готових»: поки суху масу не змінили деінде, воно головне
  const [typed, setTyped] = useState<{ cooked: string; grams: string } | null>(null)
  const [batchDry, setBatchDry] = useState('')
  const [batchCooked, setBatchCooked] = useState('')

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
    const n = positive(next)
    if (n) saveCoef(name, n)
    if (driven) fromCooked(typed.cooked, n)
  }

  const batch = (nextDry: string, nextCooked: string) => {
    setBatchDry(nextDry)
    setBatchCooked(nextCooked)
    const a = positive(nextDry)
    const b = positive(nextCooked)
    if (a && b) changeCoef(fmt(b / a, 2))
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-primary/40 p-3">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Готових" suffix="г" value={cooked} onChange={(v) => fromCooked(v, k)} />
        <NumberField label="Коеф" value={coef} onChange={changeCoef} />
      </div>
      {children(true)}
      <p className="text-xs text-muted">Суха маса = готових ÷ коеф. Калорії рахуються з сухої.</p>
      {looksCooked(name, kcal) && (
        <p className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning">
          Цифри цього продукту вже для готової страви — з коефіцієнтом калорії будуть занижені. Оберіть сухий продукт.
        </p>
      )}
      <p className="-mb-1 text-xs font-medium text-muted">Не знаєте коеф? Скільки зварили і скільки вийшло:</p>
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Зварив сухих" suffix="г" value={batchDry} onChange={(v) => batch(v, batchCooked)} />
        <NumberField label="Вийшло готових" suffix="г" value={batchCooked} onChange={(v) => batch(batchDry, v)} />
      </div>
    </div>
  )
}
