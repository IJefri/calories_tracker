import { RotateCcw, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { LIMITS, type MealType } from '@shared/model.js'
import { scale } from '@shared/nutrition.js'
import { Button } from '@/components/ui/Button'
import { SheetFooter } from '@/components/ui/Modal'
import { addEntries } from '@/data/store'
import { kcal, parseNum } from '@/lib/format'
import { haptic } from '@/lib/haptics'
import { useUiStore } from '@/store/ui'
import type { Row } from './review'

const validGrams = (v: string) => {
  const g = parseNum(v)
  return g !== null && g >= LIMITS.grams.min && g <= LIMITS.grams.max ? g : null
}

/** Список розпізнаних продуктів, який можна поправити перед додаванням у щоденник. */
export function ReviewList({
  rows,
  onRows,
  meal,
  onDone,
  onAgain,
  againLabel,
  note,
  amountText,
  selectable = false,
}: {
  rows: Row[]
  onRows: (rows: Row[]) => void
  meal: MealType
  onDone: () => void
  onAgain: () => void
  againLabel: ReactNode
  note?: string
  /** підпис під назвою: скільки сказано чи видно на зображенні */
  amountText: (row: Row) => string
  /** позначки «додавати чи ні» — для довгих списків (кошик) */
  selectable?: boolean
}) {
  const date = useUiStore((s) => s.selectedDate)
  const update = (key: number, patch: Partial<Row>) => onRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const remove = (key: number) => {
    const rest = rows.filter((r) => r.key !== key)
    if (rest.length) onRows(rest)
    else onAgain()
  }

  const chosen = rows.filter((r) => r.on).map((r) => ({ option: r.options[r.selected]!, grams: validGrams(r.grams) }))
  const valid = chosen.length > 0 && chosen.every((c) => c.grams !== null)
  const total = chosen.reduce((sum, c) => sum + (c.grams === null ? 0 : scale(c.option.per100, c.grams).kcal), 0)
  const all = rows.every((r) => r.on)

  const save = () => {
    const items = chosen.flatMap(({ option, grams }) =>
      grams === null
        ? []
        : [
            {
              draft: { mode: 'weight' as const, date, meal, name: option.name, grams, per100: option.per100, shopUrl: option.shopUrl },
              foodId: option.foodId,
            },
          ],
    )
    haptic()
    void addEntries(items).catch(() => {})
    onDone()
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      {note && <p className="px-1 text-sm text-muted">{note}</p>}
      {selectable && rows.length > 1 && (
        <button
          type="button"
          onClick={() => onRows(rows.map((r) => ({ ...r, on: !all })))}
          className="self-start px-1 text-sm font-bold text-primary"
        >
          {all ? 'Зняти всі позначки' : 'Позначити всі'}
        </button>
      )}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const option = row.options[row.selected]!
          const g = validGrams(row.grams)
          return (
            <li key={row.key} className={`card flex flex-col gap-2 rounded-2xl p-3 ${row.on ? '' : 'opacity-50'}`}>
              <div className="flex items-start gap-2">
                {selectable && (
                  <input
                    type="checkbox"
                    aria-label={`Додавати «${option.name}»`}
                    checked={row.on}
                    onChange={(e) => update(row.key, { on: e.target.checked })}
                    className="mt-0.5 size-6 shrink-0 accent-primary"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">{option.name}</p>
                  <p className="text-xs text-muted">
                    {amountText(row)} · {option.source}
                  </p>
                </div>
                <button type="button" aria-label={`Прибрати «${option.name}»`} onClick={() => remove(row.key)} className="p-1 text-muted">
                  <X className="size-5" />
                </button>
              </div>
              {row.options.length > 1 && (
                <select
                  aria-label="Варіант продукту"
                  value={row.selected}
                  onChange={(e) => update(row.key, { selected: Number(e.target.value) })}
                  className="h-11 w-full rounded-xl border border-line bg-elevated px-2 text-base"
                >
                  {row.options.map((o, i) => (
                    <option key={i} value={i}>
                      {o.source}: {o.name} ({kcal(o.per100.kcal)} ккал)
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Грами"
                  value={row.grams}
                  onChange={(e) => update(row.key, { grams: e.target.value })}
                  className="h-11 w-24 rounded-xl border border-line bg-elevated px-3 text-base outline-none focus:border-primary"
                />
                <span className="text-sm text-muted">г</span>
                <span className="ml-auto text-sm font-bold">{g === null ? '—' : `${kcal(scale(option.per100, g).kcal)} ккал`}</span>
              </div>
            </li>
          )
        })}
      </ul>
      <SheetFooter>
        <Button variant="ghost" onClick={onAgain} className="px-3 text-sm whitespace-nowrap">
          <RotateCcw className="size-4" /> {againLabel}
        </Button>
        <Button onClick={save} disabled={!valid} className="flex-1">
          {selectable ? `Додати (${chosen.length})` : 'Додати все'} · {kcal(total)} ккал
        </Button>
      </SheetFooter>
    </div>
  )
}
