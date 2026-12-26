'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowDownRight, ArrowLeft, ArrowRight, ArrowUp, BadgeCheck, BookOpen, ChevronDown, ChevronRight, Clock3,
  CircleHelp, Compass, Flame, History, Leaf, LockKeyhole, LogIn, LogOut, MapPin, Minus,
  Plus, Search, Settings2, ShieldCheck, ShoppingBag, Sparkles, Star, Store, Users, Utensils, X,
} from 'lucide-react'
import { api, configureApi, money, streamChat, streamOrderUpdates, type Cart, type Dish, type Message, type Order, type PaymentMode, type Preview, type Profile, type Restaurant, type ToolStep, type Usual } from './commerce'
import { Button, buttonVariants } from './ui/button'
import { FoodCards, FoodMenu } from './food-menu'
import { AddressForm, DeliveryTracker, cities } from './delivery'
import { Modal } from './ui/modal'
import { GroupOrder, groupURL } from './group-order'
import { TodayPicks } from './today-picks'
import { HelpCenter } from './help-center'
import { ChatOrderCard, ToolTrace, type ChatOrder } from './chat-feedback'

const diets = [['veg', 'Vegetarian'], ['nonveg', 'Non-vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian']]
const blank: Profile = { city: 'Bengaluru', diet: 'veg', allergens: [], address: '', budget: null, lat: null, lng: null }
const navigation = [
  { name: 'Genie Chat', icon: Sparkles },
  { name: 'Menu', icon: BookOpen },
  { name: 'Discover', icon: Compass },
  { name: 'Group order', icon: Users },
  { name: 'My Orders', icon: History },
  { name: 'Preferences', icon: Settings2 },
  { name: 'Help Center', icon: CircleHelp },
] as const
type View = (typeof navigation)[number]['name']
const quick = [
  { title: 'Something spicy', detail: 'Vegetarian · Under ₹300', text: 'Find something spicy and vegetarian under ₹300', icon: Flame, tone: 'bg-[#fcece2] text-[#a5401e]' },
  { title: 'Jain-friendly food', detail: 'Options near me', text: 'Find Jain-friendly options near me', icon: Leaf, tone: 'bg-[#e8efe2] text-[#2e5b39]' },
  { title: 'Fast delivery', detail: 'Within 30 minutes', text: 'Find food that arrives within 30 minutes', icon: Clock3, tone: 'bg-[#f7efda] text-[#795612]' },
]
const card = 'rounded-[20px] border border-[#e7e7df] bg-white'
const primary = buttonVariants()
const secondary = buttonVariants({ variant: 'outline' })
const control = 'min-h-11 w-full rounded-xl border border-[#dfe3db] bg-white px-3 text-sm'
const muted = 'text-[#59655b]'
const statusText = (s: string) => s.toLowerCase().replaceAll('_', ' ')

function Mark({ size = 23 }: { size?: number }) {
  return <Sparkles size={size} strokeWidth={1.8} aria-hidden="true" />
}

function ProfileFields({ profile, update, compact = false }: { profile: Profile; update: (profile: Profile) => void; compact?: boolean }) {
  return <div className="grid gap-4 sm:grid-cols-2">
    <label className="grid gap-1.5 font-semibold">City<select className={control} value={profile.city} onChange={e => update({ ...profile, city: e.target.value, lat: null, lng: null, address: '' })}>{cities.map(c => <option key={c}>{c}</option>)}</select></label>
    <label className="grid gap-1.5 font-semibold">Diet<select className={control} value={profile.diet} onChange={e => update({ ...profile, diet: e.target.value })}>{diets.map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
    {!compact && <>
    <label className="grid gap-1.5 font-semibold sm:col-span-2">Allergens <input className={control} defaultValue={profile.allergens.join(', ')} placeholder="e.g. peanuts, dairy" onChange={e => update({ ...profile, allergens: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })} /><span className={`font-normal ${muted}`}>Separate multiple allergens with commas.</span></label>
    <label className="grid gap-1.5 font-semibold">Default budget (₹)<input className={control} type="number" min="1" max="100000" value={profile.budget ?? ''} placeholder="No default limit" onChange={e => update({ ...profile, budget: e.target.value ? Number(e.target.value) : null })} /></label>
    </>}
  </div>
}

function Totals({ cart, demo = false }: { cart: Cart | null; demo?: boolean }) {
  return <dl className="grid gap-2.5 text-sm">
    <div className={`flex justify-between ${muted}`}><dt>Subtotal</dt><dd>{money(cart?.subtotal ?? 0)}</dd></div>
    <div className={`flex justify-between ${muted}`}><dt>Delivery fee</dt><dd>{cart?.items.length ? money(cart.delivery_fee) : '—'}</dd></div>
    <div className="mt-1 flex justify-between border-t border-[#e8eae3] pt-3 text-base font-bold"><dt>{demo ? 'Demo order total' : 'Total payable'}</dt><dd>{money(cart?.total ?? 0)}</dd></div>
  </dl>
}

function CartPanel({ cart, busy, change, review, group }: { cart: Cart | null; busy: boolean; change: (id: string, quantity: number) => void; review: () => void; group: () => void }) {
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0
  return <aside aria-label="Live cart" id="cart" className="min-w-0 scroll-mt-20 min-[900px]:sticky min-[900px]:top-5 min-[900px]:self-start">
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center gap-3 border-b border-[#eeeee7] p-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-[13px] bg-[#eaf0e7] text-[#2d543d]"><ShoppingBag size={19} /></span>
        <div className="grow"><h2 className="text-lg font-bold">Your cart</h2><p className={muted}>Updates as you add dishes</p></div>
        <span className="shrink-0 rounded-full bg-[#eff2ec] px-2.5 py-1 text-xs font-bold whitespace-nowrap text-[#3d583f]">{count} {count === 1 ? 'item' : 'items'}</span>
      </div>
      {count ? <div className="space-y-3 p-5">
        <p className="font-semibold">{cart?.restaurant_name}</p>
        {cart?.items.map(i => <div className="border-t border-[#e9ede5] pt-2" key={i.id}><div className="flex justify-between gap-2"><p className="font-semibold">{i.name}</p><p>{money(i.line_total)}</p></div><div className="flex items-center gap-2"><button aria-label={`Remove one ${i.name}`} disabled={busy} onClick={() => change(i.id, i.quantity - 1)} className="grid size-11 place-items-center rounded-lg hover:bg-[#eff3ec]"><Minus size={15} /></button><span>{i.quantity}</span><button aria-label={`Add one ${i.name}`} disabled={busy} onClick={() => change(i.id, i.quantity + 1)} className="grid size-11 place-items-center rounded-lg hover:bg-[#eff3ec]"><Plus size={15} /></button></div></div>)}
        <p className={muted}>{cart?.dietary_ok ? 'Dietary checks passed' : 'Dietary review required'} · {cart?.budget_ok ? 'Within budget' : 'Over budget'}</p>
      </div> : <div className="flex flex-col items-center px-6 py-8 text-center">
        <span className="mb-3 grid size-16 place-items-center rounded-full bg-[#f2f4ed] text-[#607c5e]"><ShoppingBag size={29} strokeWidth={1.5} /></span>
        <p className="font-bold">Your cart is empty</p>
        <p className={`mt-1 max-w-[220px] ${muted}`}>Add a dish from the menu or ask Genie for a recommendation.</p>
      </div>}
      <div className="border-t border-[#eeeee7] px-5 pt-4 pb-5"><Totals cart={cart} /><Button className="mt-4 w-full" disabled={!count || busy} onClick={review}>Review order <ArrowRight size={17} /></Button>{count > 0 && <Button className="mt-2 w-full" variant="outline" onClick={group}><Users size={17} aria-hidden="true" /> Order with friends</Button>}</div>
    </section>
    <section className="mt-4 flex gap-3 rounded-2xl border border-[#dce6d9] bg-[#edf3e9] p-4">
      <ShieldCheck className="mt-0.5 shrink-0 text-[#315d42]" size={20} />
      <div><h3 className="font-bold text-[#2e513a]">You’re always in control</h3><p className={`mt-1 ${muted}`}>Genie checks your preferences and never places an order without your approval.</p></div>
    </section>
  </aside>
}

export default function App({ apiUrl = '', assetBase = '/' }: { apiUrl?: string; assetBase?: string }) {
  const [view, setView] = useState<View>('Genie Chat')
  const [profile, setProfile] = useState<Profile>(blank)
  const [token, setToken] = useState('')
  const [cart, setCart] = useState<Cart | null>(null)
  const [groupInvite, setGroupInvite] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [orderUpdates, setOrderUpdates] = useState<ChatOrder[]>([])
  const [feed, setFeed] = useState<'connecting' | 'live' | 'reconnecting' | 'unavailable'>('connecting')
  const [usual, setUsual] = useState<Usual | null>(null)
  const [results, setResults] = useState<Dish[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [authMode, setAuthMode] = useState<'login' | 'register' | null>(null)
  const [authError, setAuthError] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [formProfile, setFormProfile] = useState<Profile>(blank)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [highValue, setHighValue] = useState(false)
  const [deliveryOpen, setDeliveryOpen] = useState(false)
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('unavailable')
  const [checkoutError, setCheckoutError] = useState('')
  const [paymentSession, setPaymentSession] = useState('')
  const [reviewRequest, setReviewRequest] = useState<Record<string, unknown> | null>(null)
  const previewConstraints = useRef<Record<string, unknown>>({})
  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [search, setSearch] = useState('')
  const [menu, setMenu] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [selected, setSelected] = useState('')
  const [heroFailed, setHeroFailed] = useState(false)
  const [online, setOnline] = useState(false)
  const [requestConstraints, setRequestConstraints] = useState<Record<string, unknown>>({})
  const composer = useRef<HTMLInputElement>(null)
  const activity = useRef<HTMLDivElement>(null)
  const chatRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    configureApi(apiUrl)
    try { setToken(sessionStorage.getItem('twiggy.session') ?? '') } catch { /* Session is held in memory if storage is unavailable. */ }
    const params = new URLSearchParams(window.location.search)
    const invite = new URLSearchParams(window.location.hash.slice(1)).get('group')
    if (invite && /^[A-Za-z0-9_-]{43}$/.test(invite)) { setGroupInvite(invite); setView('Group order') }
    const session = params.get('payment_session')
    if (session && /^cs_test_[A-Za-z0-9_]{1,192}$/.test(session)) { setPaymentSession(session); setView('My Orders') }
    if (params.has('payment_cancelled')) {
      setNotice('You left Stripe checkout. You can review your cart again. A return link does not confirm payment.')
      const url = new URL(window.location.href)
      url.searchParams.delete('payment_cancelled')
      window.history.replaceState(null, '', url)
    }
  }, [apiUrl])

  useEffect(() => {
    if (activity.current) activity.current.scrollTop = activity.current.scrollHeight
  }, [messages, orderUpdates])

  useEffect(() => () => chatRequest.current?.abort(), [])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    let retry: number | undefined
    let delay = 1000
    setFeed('connecting')

    async function connect() {
      try {
        const resume = await streamOrderUpdates(token, controller.signal, event => {
          if (controller.signal.aborted) return
          if (event.type === 'ready') { setFeed('live'); delay = 1000 }
          if (event.type === 'session_ended') setFeed('unavailable')
          if (event.type !== 'order_update') return
          const at = Date.now()
          setOrderUpdates(prior => {
            const previous = prior.find(order => order.order_id === event.order_id)
            if (previous?.status === event.status) return prior
            const terminal = event.status === 'DELIVERED' || event.status === 'CANCELLED'
            if (!previous && terminal && at - event.placed_at * 1000 > 15 * 60000) return prior
            return [...prior.filter(order => order.order_id !== event.order_id), { ...event, at }].slice(-6)
          })
        })
        if (resume && !controller.signal.aborted) retry = window.setTimeout(() => void connect(), 250)
      } catch (error) {
        if (controller.signal.aborted) return
        if ([401, 403, 404].includes((error as { status?: number }).status ?? 0)) { setFeed('unavailable'); return }
        setFeed('reconnecting')
        retry = window.setTimeout(() => void connect(), delay)
        delay = Math.min(delay * 2, 15000)
      }
    }
    void connect()
    return () => { controller.abort(); window.clearTimeout(retry) }
  }, [apiUrl, token])

  useEffect(() => {
    if (!token || view !== 'Genie Chat') return
    const controller = new AbortController()
    setUsual(null)
    void api<Usual | null>('/api/genie/usual', token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setUsual(result) }).catch(() => {})
    return () => controller.abort()
  }, [view, token, apiUrl, profile, cart?.total, cart?.restaurant_name])

  function report(error: unknown) { setNotice(error instanceof Error ? error.message : 'Something went wrong. Please try again.') }
  function go(next: View) {
    if (next === 'Group order' && groupInvite) window.history.replaceState(null, '', groupURL(groupInvite))
    if (next !== 'Group order' && window.location.hash.startsWith('#group=')) {
      const url = new URL(window.location.href)
      url.hash = ''
      window.history.replaceState(null, '', url)
    }
    setView(next); setNotice(''); setMenu(null)
  }
  function updateGroupInvite(code: string) {
    setGroupInvite(code)
    window.history.replaceState(null, '', groupURL(code))
    if (token) void api<Cart>('/api/cart', token).then(setCart).catch(report)
  }
  function guard() { if (!token) { setAuthError(''); setAuthMode('login'); return false } return true }
  function clearSession() {
    chatRequest.current?.abort()
    try { sessionStorage.removeItem('twiggy.session') } catch { /* No browser storage to clear. */ }
    setToken(''); setCart(null); setProfile(blank); setFormProfile(blank); setBusy(false)
    setMessages([]); setOrders([]); setOrderUpdates([]); setUsual(null); setSelected(''); setResults([]); setPreview(null); setRequestConstraints({}); setDraft('')
    setDeliveryOpen(false); setReviewRequest(null); setCheckoutError('')
  }
  async function sync(key: string, signal?: AbortSignal) {
    const [p, c] = await Promise.all([api<Profile>('/api/profile', key, { signal }), api<Cart>('/api/cart', key, { signal })])
    if (!signal?.aborted) { setProfile(p); setFormProfile(p); setCart(c) }
  }
  useEffect(() => {
    const controller = new AbortController()
    api('/health', '', { signal: controller.signal }).then(() => setOnline(true)).catch(() => {})
    if (token) sync(token, controller.signal).catch(error => {
      if (!controller.signal.aborted) {
        if (error.status === 401) clearSession()
        else report(error)
      }
    })
    return () => controller.abort()
  }, [token])

  useEffect(() => {
    if (view !== 'Discover') return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api<{ restaurants: Restaurant[] }>(`/api/restaurants?${new URLSearchParams({ city: profile.city, query: search, limit: '40' })}`, token, { signal: controller.signal })
        .then(data => { setRestaurants(data.restaurants); setNotice('') })
        .catch(error => { if (!controller.signal.aborted) report(error) })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [view, search, profile.city, profile.lat, profile.lng, token])

  useEffect(() => {
    if (view !== 'My Orders' || !token) return
    const controller = new AbortController()
    const refresh = () => api<Order[]>('/api/orders', token, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setOrders(data)
    }).catch(error => { if (!controller.signal.aborted) report(error) })
    void refresh()
    const interval = window.setInterval(refresh, 5000)
    return () => { clearInterval(interval); controller.abort() }
  }, [view, token])

  useEffect(() => {
    if (!token || !groupInvite || busy || view === 'Group order') return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      if (!document.hidden) void api<Cart>('/api/cart', token, { signal: controller.signal })
        .then(value => { if (!controller.signal.aborted) setCart(value) }).catch(() => {})
    }, 4000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [token, groupInvite, busy, view])

  async function authenticate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    setBusy(true); setAuthError('')
    try {
      const data = await api<{ token: string }>(`/api/auth/${authMode}`, '', {
        method: 'POST', body: JSON.stringify({ email: fields.get('email'), password: fields.get('password'), ...(authMode === 'register' ? { profile: formProfile } : {}) }),
      })
      try { sessionStorage.setItem('twiggy.session', data.token) } catch { /* Keep this session in memory. */ }
      setToken(data.token); setAuthMode(null); setOnline(true); setNotice('')
      requestAnimationFrame(() => composer.current?.focus())
    } catch (error) { setAuthError(error instanceof Error ? error.message : 'Unable to sign in.') }
    finally { setBusy(false) }
  }

  async function logout() {
    setBusy(true)
    try { await api('/api/auth/logout', token, { method: 'POST' }); clearSession(); go('Genie Chat') }
    catch (error) { if ((error as { status?: number }).status === 401) clearSession(); else report(error) }
    finally { setBusy(false) }
  }

  async function change(id: string, quantity?: number, fromChat = false) {
    if (!guard()) return
    setBusy(true); setNotice('')
    try {
      const updated = await api<Cart>('/api/cart/items', token, {
        method: 'POST', body: JSON.stringify({
          dish_id: id, quantity: quantity ?? 1, operation: quantity === undefined ? 'add' : 'set',
          ...(fromChat ? requestConstraints : {}),
        }),
      })
      setCart(updated); setPreview(null)
      setNotice(updated.items.length ? `Cart updated. Total ${money(updated.total)}.` : 'Your cart is now empty.')
    } catch (error) { report(error) } finally { setBusy(false) }
  }

  async function review(constraints: Record<string, unknown> = {}) {
    if (!guard()) return
    if (profile.address.trim().length < 8) {
      setReviewRequest(constraints); setDeliveryOpen(true); return
    }
    await loadPreview(constraints)
  }

  async function loadPreview(constraints: Record<string, unknown>) {
    setBusy(true); setNotice('')
    setPaymentMode('unavailable'); setCheckoutError('')
    previewConstraints.current = constraints
    try {
      const [result, payment] = await Promise.all([
        api<Preview>('/api/genie/preview', token, { method: 'POST', body: JSON.stringify(constraints) }),
        api<{ mode: PaymentMode }>('/api/payments/config', token).catch(() => null),
      ])
      setPaymentMode(payment?.mode ?? 'unavailable')
      setPreview(result); setCart(result); setHighValue(false)
    } catch (error) { report(error) } finally { setBusy(false) }
  }

  function showOrder(order: Order, message: string) {
    setPreview(null); setCart(null); setSelected(order.order_id)
    setOrders(prior => [order, ...prior.filter(item => item.order_id !== order.order_id)])
    setRequestConstraints({}); go('My Orders'); setNotice(message)
  }

  async function approveCheckout() {
    if (!preview || paymentMode === 'unavailable') return
    setBusy(true); setCheckoutError('')
    try {
      const approval = { confirmation_id: preview.confirmation_id, confirm_high_value: highValue }
      if (paymentMode === 'demo') {
        const order = await api<Order>('/api/payments/demo', token, { method: 'POST', body: JSON.stringify(approval) })
        showOrder(order, 'Demo order confirmed. No money was charged.')
        setBusy(false)
        return
      }
      const data = await api<{ checkout_url: string }>('/api/payments/start', token, { method: 'POST', body: JSON.stringify({ ...approval, origin: window.location.origin }) })
      const url = new URL(data.checkout_url)
      if (url.protocol !== 'https:' || url.host !== 'checkout.stripe.com') throw new Error('The Stripe checkout link was invalid.')
      window.location.assign(url.href)
    } catch (error) { setCheckoutError(error instanceof Error ? error.message : 'Could not complete checkout.'); setBusy(false) }
  }

  useEffect(() => {
    if (!token || !paymentSession) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => void checkPayment(controller.signal), 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [token, paymentSession])

  async function checkPayment(signal?: AbortSignal) {
    if (!guard() || !paymentSession) return
    setBusy(true); setNotice('')
    try {
      const order = await api<Order>('/api/payments/finish', token, { method: 'POST', signal, body: JSON.stringify({ session_id: paymentSession }) })
      if (signal?.aborted) return
      const url = new URL(window.location.href)
      url.searchParams.delete('payment_session')
      window.history.replaceState(null, '', url)
      setPaymentSession('')
      showOrder(order, 'Stripe test payment verified. Your test order is confirmed.')
    } catch (error) { if (!signal?.aborted) report(error) } finally { if (!signal?.aborted) setBusy(false) }
  }

  async function send(text: string) {
    const value = text.trim()
    if (!value || busy) return
    if (!guard()) { setDraft(value); return }
    const controller = new AbortController()
    chatRequest.current = controller
    const at = Date.now()
    const context: Message[] = [...messages.filter(m => m.content), { role: 'user' as const, content: value, at }].slice(-23)
    let steps: ToolStep[] = []
    let reply = ''
    const renderReply = () => setMessages([...context, { role: 'assistant', content: reply, at: at + 1, steps }])
    renderReply(); setDraft(''); setResults([]); setNotice(''); setBusy(true)
    setRequestConstraints({})
    let checkout: Record<string, unknown> | null = null
    try {
      await streamChat(token, context, event => {
        if (controller.signal.aborted) return
        if (event.type === 'tool') { steps = [...steps, event]; renderReply() }
        if (event.type === 'results') { setResults(event.dishes); setRequestConstraints(event.constraints ?? {}) }
        if (event.type === 'cart') { setCart(event.cart); setPreview(null) }
        if (event.type === 'checkout') checkout = event.constraints ?? {}
        if ('text' in event && event.text) {
          reply += (event.type === 'delta' || !reply ? '' : '\n') + event.text
          renderReply()
        }
      }, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      report(error)
      if (!reply) { reply = 'Genie couldn’t finish this reply.'; renderReply() }
      return
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      if (chatRequest.current === controller) chatRequest.current = null
    }
    const requested = checkout as Record<string, unknown> | null
    if (requested) void review(requested)
  }

  async function loadMenu(id: string) {
    setBusy(true); setNotice('')
    try { setMenu(await api<{ restaurant: Restaurant; dishes: Dish[] }>(`/api/restaurants/${id}/menu`, token)) }
    catch (error) { report(error) } finally { setBusy(false) }
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!guard()) return
    setBusy(true)
    try {
      const next = await api<Profile>('/api/profile', token, { method: 'PUT', body: JSON.stringify(formProfile) })
      setProfile(next); setPreview(null); setCart(await api<Cart>('/api/cart', token)); setNotice('Preferences saved.')
    } catch (error) { report(error) } finally { setBusy(false) }
  }

  async function cancelOrder(order: Order) {
    setBusy(true)
    try {
      const result = await api<Order>(`/api/orders/${order.order_id}/cancel`, token, { method: 'POST' })
      setOrders(prior => prior.map(o => o.order_id === result.order_id ? result : o)); setNotice('Order cancelled.')
    } catch (error) { report(error) } finally { setBusy(false) }
  }

  const tracked = orders.find(o => o.order_id === selected)
  const city = profile.city
  const showPersonalCart = view !== 'Group order' && view !== 'Help Center'
  const chatEntries = [
    ...messages.map((message, index) => ({ kind: 'message' as const, message, at: message.at ?? index, key: `message-${message.at ?? index}-${message.role}` })),
    ...orderUpdates.map(update => ({ kind: 'order' as const, update, at: update.at, key: update.order_id })),
  ].sort((left, right) => left.at - right.at)
  return <div className="mx-auto min-h-screen max-w-[1920px] lg:grid lg:grid-cols-[223px_minmax(0,1fr)] xl:grid-cols-[241px_minmax(0,1fr)]">
    <aside className="flex min-w-0 flex-col border-b border-[#e8e9df] bg-[#fbfbf6] px-4 lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-b-0 lg:px-5">
      <button onClick={() => go('Genie Chat')} className="flex min-h-20 w-fit items-center gap-2.5 text-left" aria-label="Twiggy Genie home">
        <span className="grid size-10 place-items-center rounded-[13px] bg-[#254c37] text-[#f9fff2]"><Mark size={22} /></span>
        <span><span className="block text-[19px] leading-5 font-extrabold tracking-[-0.055em]">Twiggy<span className="text-[#476945]"> Genie</span></span><span className={`mt-0.5 block text-sm ${muted}`}>AI food ordering</span></span>
      </button>
      <p className={`mt-6 mb-2 hidden px-2 text-xs font-bold tracking-[0.15em] uppercase lg:block ${muted}`}>Workspace</p>
      <nav aria-label="Workspace" className="grid grid-cols-2 gap-1 pb-3 sm:grid-cols-3 lg:grid-cols-1">
        {navigation.map(({ name, icon: Icon }) => <button key={name} onClick={() => go(name)} aria-current={view === name ? 'page' : undefined} className={`flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl px-2.5 text-left font-semibold transition lg:px-3 ${view === name ? 'bg-[#e6eee3] text-[#254c36]' : 'text-[#4d594f] hover:bg-[#f0f2eb]'}`}><Icon size={19} strokeWidth={1.8} className="shrink-0" /><span>{name}</span>{view === name && <span aria-hidden="true" className="ml-auto hidden size-1.5 rounded-full bg-[#4b7450] lg:block" />}</button>)}
      </nav>
      <div className="mt-auto hidden pb-5 lg:block">
        <div className="mb-3 rounded-xl border border-[#e1e8db] bg-[#f1f5ed] p-3"><div className="flex items-center gap-2 font-semibold"><span className={`size-2 rounded-full ${online ? 'bg-[#427448]' : 'bg-[#a56d29]'}`} /> MCP workspace</div><p className={`mt-1 ${muted}`}>Secure, tool-powered ordering</p></div>
        <button className={`${secondary} w-full justify-start`} disabled={busy} onClick={() => token ? void logout() : setAuthMode('login')}>{token ? <LogOut size={17} /> : <LogIn size={17} />}{token ? 'Sign out' : 'Sign in'}</button>
      </div>
    </aside>

    <div className="min-w-0">
      <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-2 border-b border-[#e8e9df] bg-[#fbfbf6] px-4 sm:px-7 xl:px-9">
        <div className={`flex items-center gap-2 font-medium ${muted}`}><span className="hidden sm:inline">Workspace</span><ChevronRight size={15} className="hidden sm:inline" /><strong className="text-[#26392b]">{view}</strong></div>
        <div className="flex items-center gap-2 sm:gap-3">
          <button onClick={() => { if (guard()) { setReviewRequest(null); setDeliveryOpen(true) } }} className={`${secondary} min-h-11 px-3`} aria-label={`Edit delivery address, ${city}`}><MapPin size={17} className="text-[#416749]" /><span>{city}</span><ChevronDown size={15} /></button>
          {showPersonalCart && <a className={`${secondary} px-3 min-[900px]:hidden`} aria-label="Show cart" href="#cart"><ShoppingBag size={18} /></a>}
          {token ? <button onClick={() => go('Preferences')} className="grid size-11 shrink-0 place-items-center rounded-full bg-[#edece0] font-bold text-[#4e643f] hover:bg-[#e2e8d8]" aria-label="Account preferences"><Settings2 size={17} /></button>
            : <Button onClick={() => setAuthMode('login')} className="shrink-0 px-3"><LogIn size={17} aria-hidden="true" /> Sign in</Button>}
        </div>
      </header>

      <main className="mx-auto grid max-w-[1450px] items-start gap-5 p-4 sm:p-7 min-[900px]:grid-cols-[minmax(0,1fr)_266px] lg:grid-cols-[minmax(0,1fr)_283px] xl:grid-cols-[minmax(0,1fr)_310px] xl:gap-6 xl:px-9">
        <div className={`min-w-0 ${showPersonalCart ? '' : 'min-[900px]:col-span-2'}`}>
          {notice && <div role="status" className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-[#e5d7bd] bg-[#fff5e3] px-4 text-[#5d4524]"><span>{notice}</span><button className="grid size-11 shrink-0 place-items-center" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={17} /></button></div>}
          {paymentSession && <section className={`${card} mb-4 flex flex-wrap items-center justify-between gap-2 p-4`}><p className="font-semibold">{token ? 'Verify your Stripe test payment with Twiggy.' : 'Sign in to the same account to verify your Stripe test payment.'}</p><Button variant="outline" disabled={busy} onClick={() => void checkPayment()}>{busy ? 'Checking payment…' : token ? 'Check payment' : 'Sign in'}</Button></section>}
          {view === 'Genie Chat' && <>
            <section aria-labelledby="hero-title" className="relative isolate overflow-hidden rounded-[23px] bg-[#102c22] px-5 py-7 text-white sm:px-8 sm:py-8">
              {!heroFailed && <img src={`${assetBase}genie-hero.png`} alt="" fetchPriority="high" className="absolute inset-0 -z-20 size-full object-cover object-[65%_center] sm:object-right" onError={() => setHeroFailed(true)} />}
              <div className="absolute inset-0 -z-10 bg-linear-to-r from-[#102b21] via-[#102b21]/88 to-[#102b21]/25 sm:via-[#102b21]/45 sm:to-transparent" />
              <div className="max-w-[440px]">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#aac1a9]/45 bg-[#314b39] px-2.5 py-1 text-xs font-semibold tracking-[0.09em] uppercase text-[#f1f6e9]"><Sparkles size={13} /> Your AI food concierge</span>
                <h1 id="hero-title" className="mt-3 text-[clamp(2.1rem,4.1vw,3.75rem)] leading-[0.98] font-semibold tracking-[-0.058em]">What are you<br /> craving today<span className="text-[#e4ad75]">?</span></h1>
                <p className="mt-3 max-w-[310px] text-base leading-6 text-[#f2f5ed]">Tell Genie what sounds good. We’ll find a meal that fits your taste, budget, and time.</p>
              </div>
            </section>
            <section aria-labelledby="try-title" className="mt-5">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2"><h2 id="try-title" className="flex items-center gap-2 text-sm font-bold"><span className="text-[#41684b]"><Mark size={16} /></span> Try asking Genie</h2><button className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-bold text-[#365e40] hover:bg-[#edf2e9]" onClick={() => go('Menu')}>Browse menu <ArrowRight size={16} aria-hidden="true" /></button></div>
              <div className="grid gap-2 sm:grid-cols-3">
                {quick.map(({ title, detail, text, icon: Icon, tone }) => <button key={title} disabled={busy} onClick={() => { setDraft(text); composer.current?.focus() }} className={`${card} group flex min-h-[79px] items-center gap-2.5 px-3 py-3 text-left transition hover:border-[#a8c2a0] hover:bg-[#fafff8]`}>
                  <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${tone}`}><Icon size={17} strokeWidth={1.9} /></span><span className="min-w-0 grow"><span className="block font-bold leading-tight">{title}</span><span className={`mt-1 block leading-tight ${muted}`}>{detail}</span></span><ArrowDownRight className="hidden shrink-0 text-[#54805c] 2xl:block" size={16} />
                </button>)}
              </div>
            </section>
            <section aria-labelledby="chat-title" className={`${card} mt-5 overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eeeFE8] px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2.5"><span className="grid size-10 place-items-center rounded-xl bg-[#e9f0e5] text-[#355b40]"><Mark size={19} /></span><div><h2 id="chat-title" className="text-base font-bold leading-tight">Genie assistant</h2><span className={muted}>Your personal ordering chat</span></div></div>
                <button className={`${secondary} px-3`} disabled={busy} onClick={() => { setMessages([]); setResults([]); setDraft(''); composer.current?.focus() }}><Plus size={16} /> New chat</button>
              </div>
              {token && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[#edf1eb] bg-[#f6f8f3] px-4 py-2 sm:px-5">
                <p role="status" className={`flex items-center gap-2 font-semibold ${muted}`}><span aria-hidden="true" className={`size-2 rounded-full ${feed === 'live' ? 'bg-[#427448]' : 'bg-[#956522]'}`} />{{
                  connecting: 'Connecting order updates…', live: 'Live order updates', reconnecting: 'Reconnecting order updates…', unavailable: 'Live updates unavailable · Check My Orders',
                }[feed]}</p>
                {usual && !messages.length && <button type="button" title={usual.name} className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg text-left font-bold text-[#315c3e] underline-offset-4 hover:underline" disabled={busy} onClick={() => void send(`My usual from ${usual.restaurant_name}?`)}><History size={16} aria-hidden="true" className="shrink-0" /> <span className="min-w-0 break-words">{usual.times_ordered > 1 ? 'Your usual from' : 'Order again from'} {usual.restaurant_name}?</span></button>}
              </div>}
              <div className="max-h-[480px] min-h-[155px] space-y-3 overflow-y-auto px-4 py-5 sm:px-5" role="log" aria-label="Conversation" ref={activity}>
                {!messages.length && <div className="flex items-start gap-2.5"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#264d37] text-white"><Mark size={16} /></span><div className="max-w-[465px] rounded-2xl rounded-tl-sm bg-[#f0f4ec] px-4 py-3"><p className="font-bold">Hi, I’m Genie.</p><p className={`mt-1 ${muted}`}>Tell me what you’re craving, or share a budget, a delivery time, and anything you’d like to avoid.</p></div></div>}
                {chatEntries.map(entry => {
                  if (entry.kind === 'order') return <ChatOrderCard key={entry.key} update={entry.update} open={id => { go('My Orders'); setSelected(id) }} />
                  const m = entry.message
                  return <div key={entry.key} className={`flex items-start gap-2.5 ${m.role === 'user' ? 'justify-end' : ''}`}>
                    {m.role === 'assistant' && <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#264d37] text-white"><Mark size={16} /></span>}
                    <div className={`${m.steps?.length ? 'w-full max-w-[465px]' : 'max-w-[85%]'} min-w-0 space-y-2`}>
                      <p className={`whitespace-pre-wrap rounded-2xl px-4 py-3 [overflow-wrap:anywhere] ${m.role === 'assistant' ? 'rounded-tl-sm bg-[#f0f4ec]' : 'rounded-tr-sm bg-[#234c36] text-white'}`}>{m.content || 'Checking your options…'}</p>
                      {!!m.steps?.length && <ToolTrace steps={m.steps} />}
                    </div>
                  </div>
                })}
              </div>
              {results.length > 0 && <div className="px-4 pb-4 sm:px-5"><h3 className="mb-2 font-bold">Verified options</h3><FoodCards dishes={results} city={city} assetBase={assetBase} cart={cart} busy={busy} replacing={requestConstraints.operation === 'replace'} add={id => void change(id, undefined, true)} /><p className={`mt-2 ${muted}`}>Food imagery is illustrative.</p></div>}
              <form onSubmit={e => { e.preventDefault(); void send(draft) }} className="border-t border-[#eeefe8] p-4 sm:px-5">
                <div className="flex items-center gap-2 rounded-xl border border-[#dce3d7] bg-[#fcfdfb] p-1.5 pl-3 focus-within:border-[#729879]">
                  <span className="hidden text-[#577859] sm:block"><Mark size={17} /></span>
                  <input ref={composer} value={draft} maxLength={4000} onChange={e => setDraft(e.target.value)} aria-label="Message Genie" placeholder="Ask Genie to find your next meal…" className="min-h-11 min-w-0 grow px-1 outline-none! placeholder:text-[#657064]" />
                  <button disabled={busy || !draft.trim()} className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-[#234d37] text-white hover:bg-[#173b28] disabled:bg-[#3e664e]" aria-label="Send message"><ArrowUp size={20} /></button>
                </div>
                <p className={`mt-2 flex items-center justify-center gap-1.5 text-center ${muted}`}><LockKeyhole size={13} /> Orders always require your confirmation.</p>
              </form>
            </section>
            <TodayPicks key={JSON.stringify([city, !!token, profile.diet, profile.allergens, profile.budget])} city={city} token={token} cart={cart} busy={busy} add={id => void change(id)} />
          </>}

          {view === 'Group order' && <GroupOrder key={`${groupInvite}:${!!token}`} invite={groupInvite} token={token} cart={cart} busy={busy} assetBase={assetBase} setInvite={updateGroupInvite} signIn={guard} browse={() => go('Menu')} review={() => void review()} />}
          {view === 'Menu' && !menu && <FoodMenu key={JSON.stringify([city, profile.lat, profile.lng, profile.diet, profile.allergens, profile.budget])} city={city} token={token} assetBase={assetBase} cart={cart} busy={busy} add={id => void change(id)} openRestaurant={id => void loadMenu(id)} />}
          {(view === 'Menu' || view === 'Discover') && menu && <section className={`${card} p-5 sm:p-6`}>
            <button onClick={() => setMenu(null)} className={secondary}><ArrowLeft size={16} /> {view === 'Menu' ? 'Back to food menu' : 'All restaurants'}</button><h1 className="mt-5 text-3xl font-bold tracking-tight">{menu.restaurant.name}</h1><p className={`mt-1 mb-4 ${muted}`}>{menu.restaurant.cuisine} · {menu.restaurant.city} · {menu.restaurant.is_open ? 'Open' : 'Closed'}</p>
            {menu.dishes.length ? <><FoodCards dishes={menu.dishes.map(dish => ({ ...dish, restaurant_name: menu.restaurant.name, cuisine: menu.restaurant.cuisine }))} city={menu.restaurant.city} assetBase={assetBase} cart={cart} busy={busy || !menu.restaurant.is_open} add={id => void change(id)} /><p className={`mt-3 ${muted}`}>Food imagery is illustrative.</p></> : <p>No dishes fit the current filters and dietary preferences.</p>}
          </section>}
          {view === 'Discover' && !menu && <section className={`${card} p-5 sm:p-6`}>
              <h1 className="text-3xl font-bold tracking-tight">Discover restaurants</h1><p className={`mt-1 ${muted}`}>Explore menus in {city}.</p><div className="my-4 flex items-center gap-2"><Search size={20} /><input className={control} aria-label="Search restaurants and dishes" placeholder="Search restaurants, dishes, or cuisines" value={search} onChange={e => setSearch(e.target.value)} /></div>
                <div className="grid gap-3 sm:grid-cols-2">{restaurants.map(r => <button key={r.id} disabled={busy} onClick={() => void loadMenu(r.id)} className={`${card} flex items-center gap-3 p-4 text-left hover:border-[#9db69a]`}><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#edf2e8] text-[#3f6444]"><Store size={19} /></span><span className="min-w-0 grow"><strong className="block">{r.name}</strong><span className={`mt-1 flex flex-wrap items-center gap-1.5 ${muted}`}><Star size={14} /> {r.rating} · {r.cuisine} · {r.eta_minutes} min</span></span><ChevronRight size={17} className="shrink-0" /></button>)}</div>
                {!restaurants.length && <p className={muted}>{notice ? 'The catalog is unavailable.' : 'No matching restaurants to display yet.'}</p>}
          </section>}

          {view === 'Help Center' && <HelpCenter open={go} />}
          {view === 'Preferences' && <section className={`${card} p-5 sm:p-6`}>
            <h1 className="text-3xl font-bold tracking-tight">Your preferences</h1><p className={`mt-1 mb-5 ${muted}`}>Tell Genie what works for you. These settings are checked before ordering.</p>
            {!token ? <div className="space-y-4"><label className="block max-w-xs font-semibold">Browse city<select className={`${control} mt-1`} value={city} onChange={e => { setProfile({ ...blank, city: e.target.value }); setFormProfile({ ...blank, city: e.target.value }) }}>{cities.map(c => <option key={c}>{c}</option>)}</select></label><button className={primary} onClick={() => setAuthMode('login')}>Sign in to save preferences <ArrowRight size={16} /></button></div> :
              <><form onSubmit={save}><ProfileFields key={profile.allergens.join(',')} profile={formProfile} update={setFormProfile} /><div className="mt-5 flex flex-wrap gap-3"><button className={primary} disabled={busy}>Save preferences</button><button type="button" className={secondary} disabled={busy} onClick={() => void logout()}>Sign out</button></div></form>
              <div className="mt-5 border-t border-[#e8eae3] pt-4"><h2 className="font-bold">Delivery address</h2><p className={`mt-1 break-words ${muted}`}>{profile.address ? `${profile.address}, ${profile.city}` : 'No delivery address saved.'}</p><Button className="mt-2" variant="outline" onClick={() => { setReviewRequest(null); setDeliveryOpen(true) }}>Edit delivery address</Button></div></>}
          </section>}

          {view === 'My Orders' && <section className={`${card} p-5 sm:p-6`}>
            <h1 className="text-3xl font-bold tracking-tight">{tracked ? 'Track your order' : 'My orders'}</h1>
            {!token ? <button className={`${primary} mt-4`} onClick={() => setAuthMode('login')}>Sign in to view orders</button> : tracked ? <>
              <button className={`${secondary} mt-3`} onClick={() => setSelected('')}><ArrowLeft size={16} /> All orders</button>
              <h2 className="mt-5 text-xl font-bold">{tracked.cart.restaurant_name}</h2>
              <p className={`mt-1 ${muted}`}>Order {tracked.order_id} · {money(tracked.cart.total)}</p>
              <p className={muted}>{tracked.payment_mode === 'stripe_test' ? 'Stripe test payment verified' : tracked.payment_mode === 'demo' ? 'Demo payment · No money charged' : 'Simulated order · No payment collected'}</p>
              <DeliveryTracker order={tracked} />
              {tracked.payment_mode !== 'stripe_test' && ['PLACED', 'ACCEPTED'].includes(tracked.status) && <button disabled={busy} onClick={() => void cancelOrder(tracked)} className={secondary}>Cancel order</button>}
            </> : <div className="mt-4 grid gap-3">{orders.map(o => <button onClick={() => setSelected(o.order_id)} key={o.order_id} className={`${card} flex items-center justify-between gap-3 p-4 text-left hover:border-[#9db69a]`}><span className="min-w-0"><strong>{o.cart.restaurant_name}</strong><span className={`block capitalize ${muted}`}>{statusText(o.status)} · {money(o.cart.total)}</span></span><ChevronRight size={18} /></button>)}{!orders.length && <p className={muted}>No orders yet. Once you confirm a checkout, it will appear here.</p>}</div>}
          </section>}
        </div>
        {showPersonalCart && <CartPanel cart={cart} busy={busy} change={(id, quantity) => void change(id, quantity)} review={() => void review()} group={() => go('Group order')} />}
      </main>
      <footer className={`mx-auto flex max-w-[1450px] flex-wrap items-center justify-between gap-x-3 px-4 pb-6 sm:px-7 xl:px-9 ${muted}`}><span className="flex items-center gap-1.5"><Utensils size={15} /> Twiggy Genie</span><div className="flex flex-wrap items-center gap-x-4"><span>Test orders only · No actual deliveries</span><button onClick={() => go('Help Center')} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg font-semibold text-[#345d3d] underline-offset-4 hover:underline"><CircleHelp size={16} aria-hidden="true" /> Help Center</button></div></footer>
    </div>

    {authMode && <Modal title={authMode === 'login' ? 'Sign in to Twiggy Genie' : 'Create your account'} close={() => { setAuthMode(null); setAuthError('') }}>
      <p className={`mb-4 ${muted}`}>{authMode === 'login' ? 'Use the email and password you registered with to chat, save preferences, and order.' : 'Choose your city and diet to get started. You can add allergens and delivery details in Preferences.'}</p>
      <form onSubmit={authenticate} className="grid gap-4" key={authMode}>
        <label className="grid gap-1.5 font-semibold">Email<input autoFocus className={control} required name="email" type="email" autoComplete="username" value={authEmail} onChange={e => setAuthEmail(e.target.value)} /></label>
        <label className="grid gap-1.5 font-semibold">Password<input className={control} required minLength={authMode === 'register' ? 10 : undefined} maxLength={256} name="password" type="password" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} aria-describedby={authMode === 'register' ? 'password-hint' : undefined} />{authMode === 'register' && <span id="password-hint" className={`font-normal ${muted}`}>Use at least 10 characters.</span>}</label>
        {authMode === 'register' && <ProfileFields profile={formProfile} update={setFormProfile} compact />}
        {authError && <p role="alert" className="text-[#943918]">{authError}</p>}
        <button className={primary} disabled={busy}>{busy ? 'Please wait…' : authMode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="mt-2 min-h-11 font-semibold text-[#345d3d] underline disabled:cursor-not-allowed" disabled={busy} onClick={() => { setAuthError(''); setAuthMode(authMode === 'login' ? 'register' : 'login') }}>{authMode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</button>
    </Modal>}
    {deliveryOpen && <Modal title="Delivery address" close={() => { setDeliveryOpen(false); setReviewRequest(null) }}>
      <AddressForm profile={profile} token={token} onSave={value => {
        setProfile(value); setFormProfile(value); setDeliveryOpen(false); setMenu(null)
        if (reviewRequest) void loadPreview(reviewRequest)
        else { void sync(token).catch(report); setNotice('Delivery address saved.') }
        setReviewRequest(null)
      }} />
    </Modal>}
    {preview && !deliveryOpen && <Modal title="Review your order" close={() => { if (!busy) setPreview(null) }}>
      <p className={`mb-3 ${muted}`}>{preview.restaurant_name} · Estimated {preview.eta_minutes} min. This preview expires in a few minutes.</p>
      <section className="mb-4 rounded-xl bg-[#eff4eb] p-3"><p className="flex items-center gap-2 font-bold"><MapPin size={17} aria-hidden="true" /> Deliver to</p><p className="mt-1 break-words">{profile.address}, {profile.city}</p><button type="button" className="min-h-11 font-semibold text-[#345d3d] underline underline-offset-4" disabled={busy} onClick={() => { setPreview(null); setReviewRequest(previewConstraints.current); setDeliveryOpen(true) }}>Edit delivery address</button></section>
      <ul className="mb-4 space-y-2">{preview.items.map(i => <li key={i.id} className="flex justify-between gap-2"><span>{i.quantity} × {i.name}</span><strong>{money(i.line_total)}</strong></li>)}</ul>
      <Totals cart={preview} demo={paymentMode === 'demo'} />
      {preview.requires_additional_confirmation && <label className="my-3 flex min-h-11 items-center gap-2"><input type="checkbox" checked={highValue} onChange={e => setHighValue(e.target.checked)} className="size-5 shrink-0 accent-[#254c37]" /> I separately approve this order above ₹2,000.</label>}
      {paymentMode === 'demo' ? <div className="mt-4 rounded-xl border border-[#dce8d8] bg-[#eff4eb] p-3"><p className="flex items-center gap-2 font-bold"><BadgeCheck size={18} aria-hidden="true" /> Demo payment</p><p className={`mt-1 ${muted}`}>No card details needed. No money will be charged or food delivered.</p></div>
        : <p className={`mt-4 ${muted}`}>{paymentMode === 'stripe_test' ? 'Test mode: use a Stripe test card, not a real card. No actual delivery will be made.' : 'Payments are not configured. No payment or order will be placed.'}</p>}
      {checkoutError && <p role="alert" className="mt-2 text-[#943918]">{checkoutError}</p>}
      <Button className="mt-4 w-full" disabled={busy || paymentMode === 'unavailable' || (preview.requires_additional_confirmation && !highValue)} onClick={() => void approveCheckout()}><LockKeyhole size={17} aria-hidden="true" />{busy ? 'Confirming…' : paymentMode === 'stripe_test' ? `Yes, continue to test payment · ${money(preview.total)}` : paymentMode === 'demo' ? 'Confirm demo payment' : 'Payment unavailable'}</Button>
    </Modal>}
  </div>
}
