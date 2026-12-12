import type { GameEvent, GameState } from '@shared/game.js'
import type { BodyRecord, Entry, Food, FoodItem, Profile } from '@shared/model.js'
import type { ShopItemId, ThemeId, UsableItemId } from '@shared/shop.js'
import type { DaySummary } from '@shared/stats.js'
import type { FoodBreakdown } from '@shared/insights.js'

/** Що Gemini прочитав з фото етикетки (api/ai.js). found: false — харчової цінності на фото не видно. */
export interface VoiceItem {
  name: string
  query: string
  branded: boolean
  /** Заклад, звідки їжа («McDonald’s», «Сінабон»), або порожньо */
  place: string
  /** Кількість, як сказано («2 штуки») */
  amount: string
  amountSaid: boolean
  grams: number
  /** Типова цінність за оцінкою Gemini */
  per100: { kcal: number; protein: number; fat: number; carbs: number }
}

export interface VoiceReading {
  heard: string
  items: VoiceItem[]
}

/** Страва закладу, знайдена ШІ (api/ai.js, action 'dish'). */
export interface Dish {
  item: FoodItem | null
  /** 'fatsecret' — з бази FatSecret, 'web' — з інтернету, 'memory' — оцінка з пам'яті ШІ */
  via: 'fatsecret' | 'web' | 'memory'
  sourceUrl: string | null
  /** калорії порції точні, а її масу оцінено */
  estimatedWeight?: boolean
}

/** Продукт зі скріншота чи фото з галереї. */
export interface ShotItem extends VoiceItem {
  /** харчова цінність прочитана із самого зображення, а не оцінена */
  fromScreen: boolean
}

export interface LabelReading {
  found: boolean
  name: string
  brand: string | null
  per100: { kcal: number; protein: number; fat: number; carbs: number } | null
  packageGrams: number | null
  confidence: 'high' | 'medium' | 'low'
  note: string
  /** Запит для пошуку товару в каталогах — коли на фото упаковка без таблиці */
  query: string
}


/** Скільки разів і коли востаннє додавали страву (для «Нещодавні» / «Часті»). */
export interface FoodUsage {
  n: number
  last: number
}

export interface GameResult {
  game: GameState
  events: GameEvent[]
}

export type DevOp =
  | 'addCoins'
  | 'addShields'
  | 'setStreak'
  | 'setLastActive'
  | 'clearToday'
  | 'unlockAchievement'
  | 'relockAchievement'
  | 'reset'

export type GameAction =
  | { action: 'claim'; id: string }
  | { action: 'seen'; id: string }
  | { action: 'dismissNotice' }
  | { action: 'buy'; item: ShopItemId }
  | { action: 'use'; item: UsableItemId }
  | { action: 'theme'; theme: ThemeId | 'default' | 'random' }
  | { action: 'dev'; op: DevOp; amount?: number; id?: string }

/** Сервер відповів помилкою (4xx/5xx). */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.name = 'ApiError'
    this.status = status
  }
}

/** До сервера не достукались (офлайн, таймаут). */
export class NetworkError extends Error {
  constructor() {
    super('network_error')
    this.name = 'NetworkError'
  }
}

/** Таймаут + скасування; AbortSignal.any є лише в нових браузерах (iOS 17.4+) — інакше лише сигнал скасування. */
function requestSignal(signal?: AbortSignal, timeoutMs = 15_000): AbortSignal | undefined {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
  if (!signal) return timeout
  if (!timeout) return signal
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([timeout, signal]) : signal
}

interface RequestOptions {
  signal?: AbortSignal
  /** 'default' — дозволити кеш браузера (пошук кешується сервером на годину) */
  cache?: RequestCache
  /** Довше за звичайні 15 с — для AI (Gemini читає фото кілька секунд, на сервері ліміт 30 с) */
  timeoutMs?: number
}

async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  // Часовий пояс — серверу: «сьогодні» і ачівки за місцевим часом («Рання пташка», «Нічний дожор»).
  const headers: Record<string, string> = { 'X-TZ-Offset': String(new Date().getTimezoneOffset()) }
  const init: RequestInit = { method, cache: opts.cache ?? 'no-store', headers }
  const signal = requestSignal(opts.signal, opts.timeoutMs)
  if (signal) init.signal = signal
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw new NetworkError()
  }
  if (res.status === 401) { window.location.assign('/api/login'); throw new NetworkError() } // потрібен пароль (middleware.js)
  const data: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const code =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `http_${res.status}`
    throw new ApiError(res.status, code)
  }
  if (data === null) throw new ApiError(res.status, 'bad_json')
  return data as T
}

const q = encodeURIComponent

export const api = {
  getDay: (date: string) => request<{ entries: Entry[] }>('GET', `/api/day?date=${q(date)}`),

  /**
   * У відповіді — і стан гри з подіями (нагороди нараховує сервер при збереженні).
   * source='copy' — запис створено кнопкою «Скопіювати з учора».
   */
  putEntry: (entry: Entry, source?: 'copy', foodId?: string) =>
    request<{ applied: boolean; entry: Entry; game?: GameResult }>(
      'PUT',
      `/api/entries?id=${q(entry.id)}${source ? `&source=${source}` : ''}${foodId ? `&food=${q(foodId)}` : ''}`,
      { entry },
    ),

  deleteEntry: (id: string, date: string) =>
    request<{ ok: true }>('DELETE', `/api/entries?id=${q(id)}&date=${q(date)}`),

  getProfile: () => request<{ profile: Profile }>('GET', '/api/profile'),

  putProfile: (profile: Profile) =>
    request<{ applied: boolean; profile: Profile }>('PUT', '/api/profile', { profile }),

  getFoods: () => request<{ foods: Food[]; usage?: Record<string, FoodUsage> }>('GET', '/api/foods'),

  putFood: (food: Food) =>
    request<{ applied: boolean; food: Food }>('PUT', `/api/foods?id=${q(food.id)}`, { food }),

  deleteFood: (id: string) => request<{ ok: true }>('DELETE', `/api/foods?id=${q(id)}`),

  getBody: () => request<{ records: BodyRecord[] }>('GET', '/api/body'),

  putBody: (record: BodyRecord) =>
    request<{ applied: boolean; record: BodyRecord }>('PUT', `/api/body?date=${q(record.date)}`, { record }),

  deleteBody: (date: string) => request<{ ok: true }>('DELETE', `/api/body?date=${q(date)}`),

  getGame: () => request<{ game: GameState }>('GET', '/api/game'),

  /** Пуш-сповіщення: публічний ключ VAPID і скільки пристроїв підписано. */
  getPush: () => request<{ publicKey: string; subscribed: number }>('GET', '/api/push'),
  savePush: (subscription: PushSubscriptionJSON, tzOffset: number) => request<{ ok: boolean }>('POST', '/api/push', { subscription, tzOffset }),
  testPush: () => request<{ sent: number }>('POST', '/api/push', { action: 'test' }),
  deletePush: (endpoint: string) => request<{ ok: boolean }>('DELETE', '/api/push', { endpoint }),

  /** Підсумки всіх днів із записами — для статистики й теплової карти. */
  getStats: () => request<{ days: DaySummary[] }>('GET', '/api/stats'),

  gameAction: (body: GameAction) => request<GameResult>('POST', '/api/game', body),

  /** Публічний пошук (Сільпо → Zakaz.ua → Open Food Facts) через наш сервер: лише продукти з калоріями, кеш. */
  search: (query: string, signal?: AbortSignal) =>
    // v — щоб після зміни пошуку браузер не віддавав годину стару відповідь зі свого кешу
    request<{ results: FoodItem[] }>('GET', `/api/search?v=4&q=${q(query)}`, undefined, {
      ...(signal ? { signal } : {}),
      cache: 'default',
    }),

  /** Що дає найбільше калорій за 28 днів до дати (кеш на сервері на добу). */
  getFoodMix: (today: string) => request<{ foods: FoodBreakdown }>('GET', `/api/stats?foods=${q(today)}`),

  /** Чи налаштовано AI на сервері (є ключ Gemini) і скільки викликів лишилось сьогодні. */
  aiStatus: () => request<{ configured: boolean; left: number }>('GET', '/api/ai'),

  /** Фото етикетки → назва, КБЖВ на 100 г, вага упаковки (Gemini). image — base64 без префікса. */
  readLabel: (image: string, mimeType: string, signal?: AbortSignal) =>
    request<{ label: LabelReading; left: number }>('POST', '/api/ai', { action: 'label', image, mimeType }, {
      ...(signal ? { signal } : {}),
      timeoutMs: 60_000,
    }),

  /** Скріншоти чи фото з галереї → список продуктів (Gemini). images — base64 JPEG без префікса. */
  readShot: (images: string[], signal?: AbortSignal) =>
    request<{ shot: { items: ShotItem[] }; left: number }>('POST', '/api/ai', { action: 'shot', images, mimeType: 'image/jpeg' }, {
      ...(signal ? { signal } : {}),
      timeoutMs: 60_000,
    }),

  /** Запис голосу → список продуктів із кількістю (Gemini). audio — base64 WAV без префікса. */
  readVoice: (audio: string, signal?: AbortSignal) =>
    request<{ voice: VoiceReading; left: number }>('POST', '/api/ai', { action: 'voice', audio, mimeType: 'audio/wav' }, {
      ...(signal ? { signal } : {}),
      timeoutMs: 60_000,
    }),

  /** Страва закладу чи товар, якого немає в каталогах: ШІ шукає в інтернеті. */
  findDish: (query: string, signal?: AbortSignal) =>
    request<Dish>('POST', '/api/ai', { action: 'dish', query }, { ...(signal ? { signal } : {}), timeoutMs: 60_000 }),

  /** Продукт за штрихкодом (сканер): ті самі джерела, перший знайдений; [] — ніде немає. */
  searchEan: (ean: string, signal?: AbortSignal) =>
    request<{ results: FoodItem[] }>('GET', `/api/search?ean=${q(ean)}`, undefined, {
      ...(signal ? { signal } : {}),
      cache: 'default',
    }),
}
