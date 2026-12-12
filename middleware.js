/**
 * Вхід за паролем. Пароль — у змінній APP_PASSWORD (Vercel → Settings → Environment Variables).
 * Поки її не задано, сайт відкритий, як раніше.
 * Пристрій запам'ятовує вхід у cookie на 400 днів (максимум браузерів), строк подовжується під час користування.
 * Захищаємо лише /api: дані там, а оболонка застосунку нічого особистого не містить.
 */
export const config = { matcher: '/api/:path*' }

const COOKIE = 'ct_auth'
const MAX_AGE = 400 * 24 * 60 * 60

async function sign(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ct-auth:${value}`))
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

const cookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`

function page(error = '') {
  const html = `<!doctype html><html lang="uk"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Calories Tracker</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0c1210;color:#fff;font-family:system-ui}
form{display:flex;flex-direction:column;gap:12px;width:min(320px,85vw)}input,button{font-size:17px;padding:14px;border-radius:12px;border:0}
button{background:#22c55e;color:#052e16;font-weight:700}p{color:#f87171;margin:0}small,small a{color:#94a3b8}</style>
<form method="post" action="/api/login"><h2>Calories Tracker</h2>
<input name="username" autocomplete="username" value="calories" hidden>
<input type="password" name="password" autocomplete="current-password" placeholder="Пароль" required>
<button>Увійти</button>${error ? `<p>${error}</p>` : ''}${process.env.FATSECRET_CONSUMER_KEY ? '<small><a href="https://platform.fatsecret.com">Powered by fatsecret Platform API</a></small>' : ''}</form></html>`
  return new Response(html, { status: error ? 401 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

export default async function middleware(request) {
  const password = process.env.APP_PASSWORD
  if (!password) return

  const { pathname } = new URL(request.url)
  // Крон Vercel приходить без cookie; його захищає CRON_SECRET (api/cron.js)
  if (pathname === '/api/cron') return

  const token = await sign(password)

  if (pathname === '/api/login') {
    if (request.method !== 'POST') return page()
    const form = await request.formData().catch(() => null)
    if ((await sign(String(form?.get('password') ?? ''))) !== token) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return page('Неправильний пароль')
    }
    return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookie(token) } })
  }

  const saved = (request.headers.get('cookie') ?? '').split(/;\s*/).includes(`${COOKIE}=${token}`)
  if (!saved) return Response.json({ error: 'login_required' }, { status: 401, headers: { 'Cache-Control': 'no-store' } })

  // Подовжуємо cookie, поки застосунком користуються; x-middleware-next передає запит далі
  if (pathname === '/api/day') return new Response(null, { headers: { 'x-middleware-next': '1', 'Set-Cookie': cookie(token) } })
}
