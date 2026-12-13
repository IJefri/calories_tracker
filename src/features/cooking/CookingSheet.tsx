import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { NumberField } from '@/components/ui/Field'
import { haptic } from '@/lib/haptics'
import { parseNum } from '@/lib/format'
import { coefDate, removeCooking, saveBatch, saveCoef, useCookingList, type CookingItem } from '../add/cooked'

const positive = (v: string) => {
  const n = parseNum(v)
  return n !== null && n > 0 ? n : null
}
const fmt = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits).replace('.', ',')
const grams = (n: number | null | undefined) => (n ? fmt(n) : '')

const GRAINS = ['Гречка', 'Рис', 'Булгур', 'Макарони', 'Вівсянка', 'Кіноа', 'Перловка', 'Сочевиця']

/** Варка: суху масу пишемо одразу, готову — коли зважили. Обидві є — рахуємо й зберігаємо коефіцієнт. */
function saveBoth(name: string, dry: string, cooked: string) {
  const a = positive(dry)
  const b = positive(cooked)
  saveBatch(name, a, b)
  if (a && b) saveCoef(name, b / a)
}

/**
 * «Мої варки»: коефіцієнти круп (готова ÷ суха) з датою і варки, які ще не дозаповнили.
 * Голосом «гречка варена 300 г» поділимо на коефіцієнт і запишемо суху масу.
 */
export function CookingSheet() {
  const list = useCookingList()
  const [name, setName] = useState('')
  const [dry, setDry] = useState('')
  const [cooked, setCooked] = useState('')

  const canSave = name.trim() !== '' && (positive(dry) !== null || positive(cooked) !== null)
  const start = () => {
    if (!canSave) return
    haptic()
    saveBoth(name, dry, cooked)
    setName('')
    setDry('')
    setCooked('')
  }

  return (
    <div className="flex flex-col gap-5 pb-6">
      <p className="text-sm text-muted">
        Коефіцієнт = вага готової ÷ вага сухої. Коли скажеш голосом «гречка варена 300 г», поділю на нього й запишу суху масу.
      </p>

      <section className="card flex flex-col gap-3 rounded-2xl p-4">
        <h3 className="font-bold">Нова варка</h3>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">Що варю</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Гречка"
            className="h-12 rounded-xl border border-line bg-elevated px-3 text-base outline-none focus:border-primary"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {GRAINS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setName(g)}
              className={`rounded-full border px-3 py-1.5 text-sm ${name === g ? 'border-primary bg-primary/15 text-primary' : 'border-line'}`}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="Зварив сухої" suffix="г" value={dry} onChange={setDry} />
          <NumberField label="Вийшло готової" suffix="г" value={cooked} onChange={setCooked} />
        </div>
        <p className="text-xs text-muted">Готову можна вписати пізніше, коли зважиш, — варка збережеться і без неї.</p>
        <Button onClick={start} disabled={!canSave}>
          Зберегти варку
        </Button>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="font-bold">Мої крупи</h3>
        {list.length === 0 ? (
          <p className="text-sm text-muted">Ще порожньо. Збережіть першу варку вище.</p>
        ) : (
          list.map((item) => <CookingRow key={`${item.key}:${item.date}`} item={item} />)
        )}
      </section>
    </div>
  )
}

function CookingRow({ item }: { item: CookingItem }) {
  const { coef, batch, name } = item
  const [dry, setDry] = useState(() => grams(batch?.dry))
  const [cooked, setCooked] = useState(() => grams(batch?.cooked))
  const [k, setK] = useState(() => (coef ? fmt(coef.coef, 2) : ''))

  const pending = batch && (!batch.dry || !batch.cooked)
  const changeDry = (v: string) => {
    setDry(v)
    const next = positive(v) && positive(cooked) ? fmt(positive(cooked)! / positive(v)!, 2) : k
    setK(next)
    saveBoth(name, v, cooked)
  }
  const changeCooked = (v: string) => {
    setCooked(v)
    const next = positive(dry) && positive(v) ? fmt(positive(v)! / positive(dry)!, 2) : k
    setK(next)
    saveBoth(name, dry, v)
  }
  const changeK = (v: string) => {
    setK(v)
    const n = positive(v)
    if (n) saveCoef(name, n)
  }

  return (
    <article className={`card flex flex-col gap-3 rounded-2xl p-4 ${pending ? 'border border-warning/60' : ''}`}>
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{name}</p>
          <p className="text-xs text-muted">
            {coef ? `Коеф ${fmt(coef.coef, 2)}${coefDate(coef) ? ` · від ${coefDate(coef)}` : ''}` : 'Коефіцієнта ще немає'}
          </p>
          {pending && (
            <p className="text-xs text-warning">
              Варка від {coefDate(batch) || 'раніше'}: {batch.dry ? 'не вистачає ваги готової' : 'не вистачає ваги сухої'}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label={`Видалити «${name}»`}
          onClick={() => {
            haptic()
            removeCooking(name)
          }}
          className="p-1 text-muted"
        >
          <Trash2 className="size-5" />
        </button>
      </header>
      <div className="grid grid-cols-3 gap-2">
        <NumberField label="Сухої" suffix="г" value={dry} onChange={changeDry} />
        <NumberField label="Готової" suffix="г" value={cooked} onChange={changeCooked} />
        <NumberField label="Коеф" value={k} onChange={changeK} />
      </div>
    </article>
  )
}
