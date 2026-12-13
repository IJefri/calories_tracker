import { LoaderCircle, RotateCcw, Search } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { LIMITS, type FoodItem, type MealType } from '@shared/model.js'
import { scale } from '@shared/nutrition.js'
import { Button } from '@/components/ui/Button'
import { Switch } from '@/components/ui/Switch'
import type { LabelReading } from '@/data/api'
import { usePublicSearch } from '@/data/search'
import { addEntry, saveFood, useFoods } from '@/data/store'
import { cn } from '@/lib/cn'
import { grams, kcal, macrosLine, parseNum } from '@/lib/format'
import { useUiStore } from '@/store/ui'
import { rankMatches } from './bestMatch'
import { CookedWeight } from './CookedWeight'
import { FoodRow, FoodThumb } from './FoodRow'

interface MatchStepProps {
  /** Що Gemini впізнав на фото упаковки */
  label: LabelReading
  meal: MealType
  onDone: () => void
  /** Жоден варіант не підходить — звичайний пошук із тим самим запитом */
  onSearch: () => void
}

const PRESETS = [100, 150, 200, 250]

/** Товар із фото упаковки: найсхожіший одразу з грамами й «Додати», решта — нижче на вибір. */
export function MatchStep({ label, meal, onDone, onSearch }: MatchStepProps) {
  const date = useUiStore((s) => s.selectedDate)
  const foods = useFoods()
  const pub = usePublicSearch(label.query)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [typed, setTyped] = useState<string | null>(null) // грами, введені руками
  const [saveToMine, setSaveToMine] = useState(false)
  const top = useRef<HTMLFormElement>(null)

  // чекаємо каталог, щоб перший варіант не «стрибав» на очах
  const waiting = pub.status === 'loading'
  const ranked = waiting ? [] : rankMatches(label, foods, pub.results)
  const item = ranked.find((f) => f.id === pickedId) ?? ranked[0]
  const others = ranked.filter((f) => f.id !== item?.id)

  if (waiting) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-sm text-muted">
        <LoaderCircle className="size-7 animate-spin" />
        Шукаю «{label.query}»…
      </div>
    )
  }

  if (!item) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-10 text-center text-sm text-muted">
        <p>
          {pub.status === 'error' ? 'Помилка пошуку для' : 'Нічого не знайдено за запитом'} «{label.query}»
        </p>
        {pub.status === 'error' && (
          <Button variant="ghost" onClick={pub.retry}>
            <RotateCcw className="size-4" /> Повторити
          </Button>
        )}
        <Button onClick={onSearch}>
          <Search className="size-4" /> Шукати самому
        </Button>
      </div>
    )
  }

  const saved = foods.find((f) => f.id === item.id)
  // своя страва — звична вага; інакше — вага з упаковки на фото
  const usual = saved?.servingGrams ?? label.packageGrams ?? item.servingGrams ?? item.portions?.[0]?.grams ?? 100
  const value = typed ?? String(usual)
  const g = parseNum(value)
  const valid = g !== null && g >= LIMITS.grams.min && g <= LIMITS.grams.max
  const total = scale(item.per100, valid ? g : 0)
  const presets = [...new Set([label.packageGrams, item.servingGrams, ...PRESETS].filter((n): n is number => !!n))]

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid) return
    void addEntry(
      { mode: 'weight', date, meal, name: item.name, grams: g, per100: item.per100, shopUrl: item.shopUrl, imageUrl: item.imageUrl },
      { foodId: item.id },
    ).catch(() => {})
    if (saveToMine && !saved) void saveFood({ ...item, servingGrams: g }).catch(() => {})
    onDone()
  }

  const pick = (next: FoodItem) => {
    setPickedId(next.id)
    top.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      <form ref={top} onSubmit={submit} className="card flex flex-col gap-3 rounded-2xl border border-primary/40 p-3">
        <div className="flex items-center gap-3">
          <FoodThumb key={item.id} imageUrl={item.imageUrl} className="size-20" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{item.name}</p>
            {item.brand && <p className="truncate text-xs text-muted">{item.brand}</p>}
            <p className="text-xs text-muted">{kcal(item.per100.kcal)} ккал на 100 г</p>
          </div>
        </div>

        <CookedWeight key={item.id} name={item.name} kcal={item.per100.kcal} food={{ per100: item.per100, foodId: item.id, shopUrl: item.shopUrl }} value={value} onChange={setTyped}>
          {(cooking) => (
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="decimal"
                aria-label={cooking ? 'Суха маса' : 'Грами'}
                value={value}
                onChange={(e) => setTyped(e.target.value)}
                className="h-11 w-24 rounded-xl border border-line bg-elevated px-3 text-base outline-none focus:border-primary"
              />
              <span className="text-sm text-muted">{cooking ? 'г сухої' : 'г'}</span>
              <span className="ml-auto text-right">
                <span className="block text-sm font-bold">{kcal(total.kcal)} ккал</span>
                <span className="block text-[11px] text-muted">{macrosLine(total)}</span>
              </span>
            </div>
          )}
        </CookedWeight>

        <div className="flex flex-wrap gap-2">
          {presets.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setTyped(String(n))}
              className={cn(
                'h-9 rounded-full border px-3 text-sm transition-colors',
                g === n ? 'border-primary bg-primary/15 text-primary' : 'border-line bg-elevated text-fg',
              )}
            >
              {grams(n)} г{n === label.packageGrams && <span className="ml-1 text-xs text-muted">· упаковка</span>}
            </button>
          ))}
        </div>

        {item.source !== 'own' && !saved && (
          <Switch checked={saveToMine} onChange={setSaveToMine} label="Зберегти в мої страви" />
        )}

        <Button type="submit" disabled={!valid} className="w-full">
          Додати
        </Button>
      </form>

      {others.length > 0 && (
        <section className="flex flex-col">
          <h3 className="px-2 pt-1 pb-1 text-xs font-bold tracking-wider text-muted uppercase">
            Не той? Інші варіанти <span className="font-normal">{others.length}</span>
          </h3>
          <ul>
            {others.map((f) => (
              <FoodRow key={f.id} item={f} saved={foods.some((x) => x.id === f.id)} onPick={pick} />
            ))}
          </ul>
        </section>
      )}

      <Button variant="ghost" onClick={onSearch} className="self-center text-sm">
        <Search className="size-4" /> Шукати самому
      </Button>
    </div>
  )
}
