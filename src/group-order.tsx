import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Clock3, Link2, LockKeyhole, ShoppingBag, Users } from 'lucide-react'
import { api, money, type Cart, type Dish } from './commerce'
import { FoodCards } from './food-menu'
import { Button } from './ui/button'

type Snapshot = {
  is_host: boolean
  expires_at: number
  restaurant_name: string
  city: string
  cuisine: string
  accepting_items: boolean
  cart: Pick<Cart, 'items' | 'subtotal' | 'delivery_fee' | 'total' | 'eta_minutes'>
  dishes: Dish[]
}

const panel = 'rounded-[20px] border border-[#e3e8dd] bg-white p-4 sm:p-5'
const muted = 'text-[#59655b]'
const inviteHeader = (code: string) => ({ 'X-Twiggy-Invite': code })
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'

export function groupURL(code: string) {
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = code ? `group=${code}` : ''
  return url
}

export function GroupOrder({ invite, token, cart, busy, assetBase, setInvite, signIn, browse, review }: {
  invite: string; token: string; cart: Cart | null; busy: boolean; assetBase: string
  setInvite: (code: string) => void; signIn: () => void; browse: () => void; review: () => void
}) {
  const [data, setData] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState(0)
  const inFlight = useRef(false)
  const revision = useRef(0)
  const link = useRef<HTMLInputElement>(null)
  const focus = useRef<HTMLHeadingElement>(null)

  useEffect(() => { focus.current?.focus() }, [])
  useEffect(() => {
    if (!invite || !token) return
    const controller = new AbortController()
    let reading = false
    async function load() {
      if (inFlight.current || reading) return
      reading = true
      const version = revision.current
      try {
        const next = await api<Snapshot>('/api/group', token, { headers: inviteHeader(invite), signal: controller.signal })
        if (!controller.signal.aborted && version === revision.current) { setData(next); setError('') }
      } catch (error) {
        if (!controller.signal.aborted && version === revision.current) {
          setError(message(error))
          if ((error as { status?: number }).status === 404) { setData(null); window.clearInterval(interval) }
        }
      } finally { reading = false }
    }
    const interval = window.setInterval(() => { if (!document.hidden) void load() }, 4000)
    void load()
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [invite, token, retry])

  async function mutate(action: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true; revision.current += 1
    setPending(true); setError(''); setNote('')
    try { await action() }
    catch (error) { setNote(message(error)) }
    finally { inFlight.current = false; setPending(false) }
  }

  async function share() {
    if (!token) { signIn(); return }
    await mutate(async () => {
      const result = await api<{ code: string }>('/api/group', token, { method: 'POST' })
      setInvite(result.code)
    })
  }

  async function copy() {
    const url = groupURL(invite).href
    try {
      await navigator.clipboard.writeText(url)
      setNote('Link copied. Send it to the friends you want to invite.')
    } catch {
      link.current?.focus(); link.current?.select()
      setNote('Copy the selected link to invite friends.')
    }
  }

  return <section className="@container space-y-4" aria-labelledby="group-title">
    <div className="rounded-[22px] border border-[#dfe8da] bg-[#ecf2e8] p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#234d37] text-white"><Users size={23} aria-hidden="true" /></span>
        <div>
          <h1 id="group-title" ref={focus} tabIndex={-1} className="text-3xl font-extrabold tracking-tight">Group order</h1>
          <p className={`mt-1 ${muted}`}>{invite ? 'Add dishes to one shared cart. Only the host can review and place the order.' : 'One restaurant, one cart. Send a link so friends can add what they’d like.'}</p>
        </div>
      </div>
    </div>
    {note && <p role="status" className="rounded-xl border border-[#e5d7bd] bg-[#fff5e3] p-3 text-[#5d4524]">{note}</p>}
    {!invite ? <div className={panel}>
      <h2 className="text-lg font-bold">Start from your cart</h2>
      <p className={`mt-1 ${muted}`}>{cart?.items.length ? `Share your ${cart.restaurant_name} cart. Creating a link replaces any previous invite for your cart.` : 'Add a dish from the menu first. Friends can then add from that same restaurant.'}</p>
      {!token ? <Button className="mt-4" onClick={signIn}>Sign in to start</Button> : cart?.items.length
        ? <Button className="mt-4" disabled={pending || busy} onClick={() => void share()}><Link2 size={17} aria-hidden="true" />{pending ? 'Creating link…' : 'Create invite link'}</Button>
        : <Button className="mt-4" onClick={browse}>Browse the menu <ArrowRight size={17} aria-hidden="true" /></Button>}
    </div> : !token ? <div className={panel}>
      <h2 className="text-lg font-bold">You’ve been invited</h2>
      <p className={`mt-1 ${muted}`}>Sign in or create an account to see the shared menu and add a dish.</p>
      <Button className="mt-4" onClick={signIn}>Sign in to join</Button>
    </div> : error ? <div className={panel}>
      <p role="alert">{error}</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" onClick={() => setRetry(n => n + 1)}>Check again</Button><Button variant="outline" onClick={() => setInvite('')}>Leave group view</Button></div>
    </div> : !data ? <p role="status" className={panel}>Opening the shared cart…</p> : <>
      {data.is_host ? <div className={panel}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-lg font-bold">Invite friends</h2><p className={muted}>Expires {new Date(data.expires_at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p></div>
        <div className="mt-2 flex flex-wrap gap-2">
          <input ref={link} aria-label="Group invite link" className="min-h-11 min-w-0 flex-[1_1_210px] rounded-xl border border-[#dfe3db] px-3" readOnly value={groupURL(invite).href} />
          <Button variant="outline" onClick={() => void copy()}><Link2 size={17} aria-hidden="true" /> Copy link</Button>
          <Button variant="outline" disabled={pending} onClick={() => void mutate(async () => {
            await api('/api/group', token, { method: 'DELETE', headers: inviteHeader(invite) })
            setInvite('')
          })}>Stop sharing</Button>
        </div>
        <p className={`mt-2 ${muted}`}>Anyone with the link and a Twiggy account can add dishes. Your delivery address and payment details aren’t shared.</p>
      </div> : <Button variant="outline" onClick={() => setInvite('')}>Leave group view</Button>}
      <div className="grid gap-4 @min-[720px]:grid-cols-[minmax(0,1fr)_250px] @min-[980px]:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 @min-[720px]:col-start-1 @min-[720px]:row-start-1">
          <div className="mb-3"><h2 className="text-xl font-extrabold">{data.restaurant_name}</h2><p className={muted}>{data.cuisine} · {data.city} · Illustrative dish photos</p></div>
          {!data.accepting_items ? <p className={panel}>This cart is not accepting additions right now.</p> : data.dishes.length ?
            <FoodCards dishes={data.dishes.map(d => ({ ...d, cuisine: data.cuisine }))} assetBase={assetBase} cart={data.cart} busy={pending || busy} add={id => void mutate(async () => {
              const added = data.dishes.find(d => d.id === id)
              const next = await api<Snapshot>('/api/group/items', token, { method: 'POST', headers: inviteHeader(invite), body: JSON.stringify({ dish_id: id }) })
              setData(next); setNote(`${added?.name ?? 'Dish'} added to the shared cart.`)
            })} />
            : <p className={panel}>No more dishes match the group’s order limits and your saved diet and allergens.</p>}
        </section>
        <aside aria-label="Shared cart" className={`${panel} h-fit @min-[720px]:sticky @min-[720px]:top-5 @min-[720px]:col-start-2 @min-[720px]:row-start-1`}>
          <h2 className="flex items-center gap-2 text-lg font-bold"><ShoppingBag size={20} aria-hidden="true" /> Shared cart</h2>
          <p className={`mt-1 ${muted}`}>Updates every few seconds</p>
          <ul className="mt-3 space-y-2">{data.cart.items.map(item => <li key={item.id} className="flex justify-between gap-2"><span className="min-w-0 break-words">{item.quantity} × {item.name}</span><strong className="shrink-0">{money(item.line_total)}</strong></li>)}</ul>
          <dl className="mt-3 grid gap-2 border-t border-[#e8eae3] pt-3">
            <div className={`flex justify-between gap-2 ${muted}`}><dt>Delivery fee</dt><dd>{money(data.cart.delivery_fee)}</dd></div>
            <div className="flex justify-between gap-2 font-bold"><dt>Total</dt><dd>{money(data.cart.total)}</dd></div>
          </dl>
          <p className={`mt-2 flex items-center gap-1.5 ${muted}`}><Clock3 size={16} aria-hidden="true" /> Estimated {data.cart.eta_minutes} min</p>
          {data.is_host
            ? <Button className="mt-4 w-full" disabled={pending || busy || !data.accepting_items} onClick={review}>Review group order <ArrowRight size={17} aria-hidden="true" /></Button>
            : <div className={`mt-4 space-y-1 border-t border-[#e8eae3] pt-3 ${muted}`}>
              <p className="flex items-center gap-2"><LockKeyhole size={16} aria-hidden="true" /> Only the host can check out.</p>
              <p>Other guests’ dishes may not match your preferences.</p>
            </div>}
        </aside>
      </div>
    </>}
  </section>
}
