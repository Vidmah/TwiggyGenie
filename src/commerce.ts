export type Profile = { city: string; diet: string; allergens: string[]; address: string; budget: number | null; lat: number | null; lng: number | null }
export type Dish = { id: string; name: string; restaurant_id: string; restaurant_name?: string; cuisine?: string; veg_type: string; jain_friendly: boolean; spice_level: number; prep_minutes: number; allergens: string[] | null; price: number; delivery_fee: number; eta_minutes: number; rating: number; eligible: boolean }
export type Restaurant = { id: string; name: string; city: string; cuisine: string; rating: number; eta_minutes: number; is_open: boolean }
export type Cart = { items: (Dish & { quantity: number; line_total: number })[]; restaurant_name: string | null; subtotal: number; delivery_fee: number; total: number; budget_ok: boolean; dietary_ok: boolean; eta_minutes: number }
export type Preview = Cart & { confirmation_id: string; expires_at: number; requires_additional_confirmation: boolean }
export type Order = { order_id: string; status: string; estimated_delivery_at: number; cart: Cart; payment_mode?: 'simulated' | 'stripe_test' | 'demo' }
export type PaymentMode = 'stripe_test' | 'demo' | 'unavailable'
export type ToolStep = { name: string; ok: boolean; label?: string; detail?: string }
export type Message = { role: 'user' | 'assistant'; content: string; at?: number; steps?: ToolStep[] }
export type Usual = Dish & { restaurant_name: string; times_ordered: number }
export type OrderUpdate = { type: 'order_update'; order_id: string; status: string; restaurant_name: string; placed_at: number; estimated_delivery_at: number }
type Event =
  | ({ type: 'tool' } & ToolStep)
  | { type: 'results'; dishes: Dish[]; constraints?: Record<string, unknown> }
  | { type: 'cart'; cart: Cart }
  | { type: 'checkout'; text: string; constraints?: Record<string, unknown> }
  | { type: 'text' | 'delta' | 'refusal' | 'clarification' | 'error'; text: string }
  | { type: 'done' | 'usage' }

let apiBase = ''
export function configureApi(value: string) { apiBase = value.replace(/\/$/, '') }
export const money = (value: number) => `₹${value.toLocaleString('en-IN')}`

async function request(path: string, token: string, init?: RequestInit) {
  let response: Response
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...init,
      headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
    })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error('Could not reach the Twiggy service. Check your connection and try again.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    const validation = Array.isArray(body.detail) ? body.detail.map((entry: { msg: string }) => entry.msg).join(' · ') : ''
    throw Object.assign(new Error(typeof body.detail === 'string' ? body.detail : validation || 'Twiggy’s service is unavailable. Try again shortly.'), { status: response.status })
  }
  return response
}

export async function api<T = unknown>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await request(path, token, init)
  if (!response.headers.get('content-type')?.includes('json')) throw new Error('The Twiggy service is not connected.')
  return response.json()
}

export async function browseDishes(city: string, token: string, signal: AbortSignal) {
  const search = new URLSearchParams({ city, is_open: 'true', limit: '100' })
  const { restaurants } = await api<{ restaurants: Restaurant[] }>(`/api/restaurants?${search}`, token, { signal })
  const menus: Dish[][] = []
  for (let start = 0; start < restaurants.length; start += 5) {
    const batch = await Promise.all(restaurants.slice(start, start + 5).map(async restaurant => {
      const { dishes } = await api<{ dishes: Dish[] }>(`/api/restaurants/${restaurant.id}/menu?limit=100`, token, { signal })
      return dishes.map(dish => ({ ...dish, restaurant_name: restaurant.name, cuisine: restaurant.cuisine }))
    }))
    menus.push(...batch)
  }
  // Interleave complete menus so the first page is not dominated by one restaurant.
  const menuSize = Math.max(0, ...menus.map(menu => menu.length))
  const dishes = Array.from({ length: menuSize }, (_, position) => menus.flatMap(menu => menu[position] ? [menu[position]] : [])).flat()
  return { dishes, restaurants }
}

async function* streamEvents<T>(response: Response) {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('The live connection is unavailable.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const records = pending.split(/\r?\n\r?\n/)
      pending = records.pop() ?? ''
      for (const record of records) {
        const data = record.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
        if (data) yield JSON.parse(data) as T
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export async function streamChat(token: string, messages: Message[], handle: (event: Event) => void, signal?: AbortSignal) {
  const response = await request('/api/genie', token, {
    method: 'POST', signal, body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  })
  for await (const event of streamEvents<Event>(response)) {
    if (event.type === 'done') return
    handle(event)
  }
  throw new Error('The stream ended early. Check your cart before retrying.')
}

type OrderFeedEvent = OrderUpdate | { type: 'ready' } | { type: 'session_ended' }
export async function streamOrderUpdates(token: string, signal: AbortSignal, handle: (event: OrderFeedEvent) => void) {
  const response = await request('/api/genie/order-events', token, { signal, cache: 'no-store' })
  for await (const event of streamEvents<OrderFeedEvent>(response)) {
    handle(event)
    if (event.type === 'session_ended') return false
  }
  return true
}
