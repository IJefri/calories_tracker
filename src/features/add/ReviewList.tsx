import { RotateCcw, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { LIMITS, type MealType } from '@shared/model.js'
import { scale } from '@shared/nutrition.js'
import { Button } from '@/components/ui/Button'
import { SheetFooter } from '@/components/ui/Modal'
import { addEntries } from '@/data/store'
import { kcal, parseNum } from '@/lib/format'
import { haptic } from '@/lib/haptics'
import { useUiStore } from '@/store/ui'
import { CookedWeight } from './CookedWeight'
import { FatSecretCredit } from './FatSecretCredit'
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
  // у яких продуктів розгорнуто всі варіанти; у довгому списку з кошика спершу не показуємо жодного
  const [expanded, setExpanded] = useState<number[]>([])
  const preview = selectable && rows.length > 2 ? 0 : 3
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
              draft: { mode: 'weight' as const, date, meal, name: option.name, grams, per100: option.per100, shopUrl: option.shopUrl, imageUrl: option.imageUrl },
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
          const others = row.options.map((o, i) => ({ o, i })).filter((x) => x.i !== row.selected)
          const open = expanded.includes(row.key)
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
                  <p className="text-xs text-muted">{amountText(row)}</p>
                  <p className="text-xs text-muted">
                    Звідки: {option.source}
                    {option.link && (
                      <>
                        {' · '}
                        <a href={option.link} target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline">
                          перевірити
                        </a>
                      </>
                    )}
                  </p>
                </div>
                <button type="button" aria-label={`Прибрати «${option.name}»`} onClick={() => remove(row.key)} className="p-1 text-muted">
                  <X className="size-5" />
                </button>
              </div>
              <CookedWeight
                key={option.name}
                name={option.name}
                kcal={option.per100.kcal}
                food={option}
                value={row.grams}
                onChange={(grams) => update(row.key, { grams })}
                compact
              >
                {(cooking) => (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={cooking ? 'Суха маса' : 'Грами'}
                      value={row.grams}
                      onChange={(e) => update(row.key, { grams: e.target.value })}
                      className="h-11 w-24 rounded-xl border border-line bg-elevated px-3 text-base outline-none focus:border-primary"
                    />
                    <span className="text-sm text-muted">{cooking ? 'г сухої' : 'г'}</span>
                    <span className="ml-auto text-sm font-bold">{g === null ? '—' : `${kcal(scale(option.per100, g).kcal)} ккал`}</span>
                  </div>
                )}
              </CookedWeight>
              {others.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {(open || preview > 0) && <p className="text-xs text-muted">Інші варіанти — торкніться, щоб вибрати:</p>}
                  {(open ? others : others.slice(0, preview)).map(({ o, i }) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        haptic()
                        update(row.key, { selected: i })
                      }}
                      className="flex items-center gap-2 rounded-xl border border-line bg-elevated px-3 py-2 text-left active:bg-primary/20"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm">{o.name}</span>
                        <span className="block text-xs text-muted">{o.source}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted">{kcal(o.per100.kcal)} ккал/100 г</span>
                    </button>
                  ))}
                  {others.length > preview && (
                    <button
                      type="button"
                      onClick={() => setExpanded(open ? expanded.filter((k) => k !== row.key) : [...expanded, row.key])}
                      className="self-start px-1 py-1 text-sm font-bold text-primary"
                    >
                      {open ? 'Згорнути' : preview ? `Ще варіанти (${others.length - preview})` : `Інші варіанти (${others.length})`}
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {rows.some((r) => r.options.some((o) => o.source.startsWith('FatSecret'))) && <FatSecretCredit />}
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
