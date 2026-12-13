import { CopyPlus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { LIMITS, type Entry, type EntryPortion } from '@shared/model.js'
import { scale } from '@shared/nutrition.js'
import { Button } from '@/components/ui/Button'
import { Field, NumberField } from '@/components/ui/Field'
import { GramsField } from '@/components/ui/GramsField'
import { SheetFooter } from '@/components/ui/Modal'
import { addEntry, removeEntry, updateEntry, useEntry, type EntryDraft, type EntryPatch } from '@/data/store'
import { useUiStore } from '@/store/ui'
import { grams, kcal, parseNum } from '@/lib/format'
import { NutrientsPreview } from './NutrientsPreview'
import { CookedWeight } from './add/CookedWeight'
import { PortionCounter } from './add/Portions'
import { portionGrams } from './add/portionMath'

interface EditEntryFormProps {
  date: string
  entryId: string
  onDone: () => void
}

export function EditEntryForm({ date, entryId, onDone }: EditEntryFormProps) {
  const live = useEntry(date, entryId)
  // Тримаємо останню версію: після видалення шторка закривається з анімацією і не «схлопується»
  const [entry, setEntry] = useState(live)
  if (live && live !== entry) setEntry(live)

  // Запис видалили — закриваємо модалку.
  useEffect(() => {
    if (!live) onDone()
  }, [live, onDone])

  if (!entry) return null
  return entry.mode === 'weight' && entry.per100 ? (
    <WeightEdit entry={entry} per100={entry.per100} onDone={onDone} />
  ) : (
    <QuickEdit entry={entry} onDone={onDone} />
  )
}

const inRange = (n: number | null, min: number, max: number): n is number =>
  n !== null && n >= min && n <= max

function commit(entry: Entry, patch: EntryPatch, onDone: () => void) {
  void updateEntry(entry, patch).catch(() => {}) // помилку покаже тост
  onDone()
}

function remove(entry: Entry, onDone: () => void) {
  removeEntry(entry) // тост «Видалено · Повернути»
  onDone()
}

/**
 * «Ще раз»: та сама страва з тією самою вагою — новим записом у той самий прийом їжі.
 * Звичайне додавання, не «копія з учора» (та рахується для ачівки «День бабака»).
 */
function again(entry: Entry, onDone: () => void) {
  const { date, meal, name } = entry
  const draft: EntryDraft =
    entry.mode === 'weight' && entry.per100 && entry.grams !== null
      ? { mode: 'weight', date, meal, name, grams: entry.grams, per100: entry.per100, portion: entry.portion ?? null, shopUrl: entry.shopUrl, imageUrl: entry.imageUrl }
      : { mode: 'quick', date, meal, name, kcal: entry.kcal, protein: entry.protein, fat: entry.fat, carbs: entry.carbs }
  void addEntry(draft).catch(() => {}) // помилку покаже тост
  useUiStore.getState().showToast(`Додано ще раз «${entry.name}»`, { tone: 'info' })
  onDone()
}

function WeightEdit({ entry, per100, onDone }: { entry: Entry; per100: Entry['per100'] & {}; onDone: () => void }) {
  const [value, setValue] = useState(String(entry.grams ?? ''))
  // запис додали порцією — міняємо кількість порцій; вага однієї — з самого запису
  const [portion, setPortion] = useState<EntryPortion | null>(entry.portion ?? null)
  const unitGrams = entry.portion && entry.grams ? entry.grams / entry.portion.count : null
  const g = parseNum(value)
  const valid = inRange(g, LIMITS.grams.min, LIMITS.grams.max)

  const setCount = (count: number) => {
    if (!portion || unitGrams === null) return
    setPortion({ ...portion, count })
    setValue(String(portionGrams(unitGrams, count)))
  }
  /** Грами змінили вручну — запис більше не порцією. */
  const setGrams = (v: string) => {
    setPortion(null)
    setValue(v)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (valid) commit(entry, { grams: g, portion }, onDone)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <p className="font-medium">{entry.name}</p>
        <p className="text-xs text-muted">
          На 100 г: {kcal(per100.kcal)} ккал · Б {grams(per100.protein)} · Ж {grams(per100.fat)} · В{' '}
          {grams(per100.carbs)}
        </p>
      </div>
      {portion && unitGrams !== null && (
        <PortionCounter unit={portion.unit} unitGrams={unitGrams} count={portion.count} onChange={setCount} />
      )}
      <CookedWeight name={entry.name} kcal={per100.kcal} food={{ per100, shopUrl: entry.shopUrl }} value={value} onChange={setGrams}>
        {(open) => (
          <GramsField label={open ? 'Суха маса' : 'Вага порції'} value={value} onChange={setGrams} autoFocus={!open && !entry.portion} />
        )}
      </CookedWeight>
      <NutrientsPreview value={scale(per100, valid ? g : 0)} />
      <Actions valid={valid} onDelete={() => remove(entry, onDone)} onAgain={() => again(entry, onDone)} />
    </form>
  )
}

function QuickEdit({ entry, onDone }: { entry: Entry; onDone: () => void }) {
  const [f, setF] = useState({
    name: entry.name,
    kcal: String(entry.kcal),
    protein: String(entry.protein),
    fat: String(entry.fat),
    carbs: String(entry.carbs),
  })
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }))

  const { quick } = LIMITS
  const values = {
    kcal: parseNum(f.kcal),
    protein: parseNum(f.protein),
    fat: parseNum(f.fat) ?? 0,
    carbs: parseNum(f.carbs) ?? 0,
  }
  const valid =
    inRange(values.kcal, 0, quick.kcal) &&
    inRange(values.protein, 0, quick.macro) &&
    inRange(values.fat, 0, quick.macro) &&
    inRange(values.carbs, 0, quick.macro)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid || values.kcal === null || values.protein === null) return
    commit(
      entry,
      { name: f.name, kcal: values.kcal, protein: values.protein, fat: values.fat, carbs: values.carbs },
      onDone,
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Назва" value={f.name} onChange={set('name')} />
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Калорії" suffix="ккал" value={f.kcal} onChange={set('kcal')} autoFocus />
        <NumberField label="Білки" suffix="г" value={f.protein} onChange={set('protein')} />
        <NumberField label="Жири" suffix="г" value={f.fat} onChange={set('fat')} />
        <NumberField label="Вуглеводи" suffix="г" value={f.carbs} onChange={set('carbs')} />
      </div>
      <Actions valid={valid} onDelete={() => remove(entry, onDone)} onAgain={() => again(entry, onDone)} />
    </form>
  )
}

function Actions({ valid, onDelete, onAgain }: { valid: boolean; onDelete: () => void; onAgain: () => void }) {
  return (
    <SheetFooter>
      <Button variant="danger" onClick={onDelete} aria-label="Видалити запис">
        <Trash2 className="size-5" />
      </Button>
      <Button variant="ghost" onClick={onAgain} aria-label="Додати ще раз" className="px-4">
        <CopyPlus className="size-5" /> Ще раз
      </Button>
      <Button type="submit" disabled={!valid} className="flex-1">
        Зберегти
      </Button>
    </SheetFooter>
  )
}
