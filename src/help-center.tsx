import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, CircleHelp, CreditCard, Headphones, MapPin, Search, Settings2, ShoppingBag, Sparkles, Users, X } from 'lucide-react'
import { Button } from './ui/button'

const topics = [
  { name: 'Orders', icon: ShoppingBag },
  { name: 'Payments', icon: CreditCard },
  { name: 'Delivery', icon: MapPin },
  { name: 'Group orders', icon: Users },
  { name: 'Account', icon: Settings2 },
] as const
type Topic = (typeof topics)[number]['name']
type Destination = 'My Orders' | 'Preferences' | 'Group order' | 'Genie Chat' | 'Menu'
type Article = {
  topic: Topic; question: string; answer: string; keywords?: string
  action?: { label: string; view: Destination }
}

const articles: Article[] = [
  { topic: 'Orders', question: 'Where can I see my order status?', answer: 'Open My Orders and select an order to see its progress and estimated arrival. The status updates automatically. Delivery tracking is simulated; no courier or restaurant is contacted.', keywords: 'track tracking order id ETA', action: { label: 'Open My Orders', view: 'My Orders' } },
  { topic: 'Orders', question: 'How do I change or cancel an order?', answer: 'Before checkout, change quantities in your cart and review the updated total. After confirmation, a demo order can be cancelled while it is Placed or Accepted. If the Cancel order button is missing, in-app cancellation is unavailable for that order.', keywords: 'remove item edit cart refund', action: { label: 'Open My Orders', view: 'My Orders' } },
  { topic: 'Orders', question: 'Why can’t I add a dish to my cart?', answer: 'A cart can contain dishes from one restaurant at a time. The restaurant also needs to be open and in your delivery area. Genie checks your diet, listed allergens, and budget before adding a dish.', keywords: 'unavailable rejected closed restaurant menu', action: { label: 'Browse the menu', view: 'Menu' } },
  { topic: 'Payments', question: 'How does demo payment work?', answer: 'Add a dish, save a delivery address, and select Review order. If demo mode is available, select Confirm demo payment. Your test order appears in My Orders. You won’t enter card details, be charged, or receive a delivery.', keywords: 'dummy payment fake test card checkout debit charge', action: { label: 'Open My Orders', view: 'My Orders' } },
  { topic: 'Payments', question: 'What if my checkout expired or didn’t finish?', answer: 'Return to your cart and review it again if the preview expired or the cart changed. If you returned from Stripe test checkout, use Check payment before starting again. A return link alone doesn’t confirm a payment or order.', keywords: 'pending failed stripe verify retry confirmation link' },
  { topic: 'Delivery', question: 'How do I change my delivery address?', answer: 'Open Preferences and select Edit delivery address, or edit it during order review. You can enter an address manually. If a new address is outside the restaurant’s delivery area, remove its dishes before changing the address.', keywords: 'change location postcode pin code city map', action: { label: 'Open Preferences', view: 'Preferences' } },
  { topic: 'Delivery', question: 'What does “Use my current location” do?', answer: 'If you give permission, Twiggy uses your location to check the delivery area and estimate travel time. It doesn’t look up your street address. You can remove the location pin and continue with a manually entered address.', keywords: 'gps geolocation privacy eta weather' },
  { topic: 'Group orders', question: 'How do I invite friends to a group order?', answer: 'Add a dish, open Group order, and select Create invite link. Signed-in friends can add dishes from the same restaurant. Everyone sees the shared cart, but only the host can review it and check out.', keywords: 'share invite link split bill friends host', action: { label: 'Open Group order', view: 'Group order' } },
  { topic: 'Group orders', question: 'Why isn’t my group invite working?', answer: 'Invite links expire after two hours. A link also stops working if the host replaces it, stops sharing, empties the cart, or places the order. Ask the host for a new link and sign in before opening it.', keywords: 'join guest revoke expired shared cart', action: { label: 'Open Group order', view: 'Group order' } },
  { topic: 'Account', question: 'Where do I update my diet, allergens, or budget?', answer: 'Sign in, open Preferences, and save your changes. Genie checks saved preferences against catalog information. No listed allergens doesn’t mean a dish is allergen-free, and kitchen cross-contact is not verified.', keywords: 'profile vegetarian veg jain allergy peanut dairy spending', action: { label: 'Open Preferences', view: 'Preferences' } },
  { topic: 'Account', question: 'Why can’t I see my saved orders?', answer: 'Sign in with the same email address you used at checkout. Your order history, cart, and preferences belong to that account. Browsing as a guest doesn’t show saved orders.', keywords: 'login sign in missing order history account', action: { label: 'Open My Orders', view: 'My Orders' } },
]

const shortcuts = [
  { title: 'Track an order', note: 'See your latest status', view: 'My Orders', icon: ShoppingBag },
  { title: 'Manage preferences', note: 'Address, diet, and allergens', view: 'Preferences', icon: Settings2 },
  { title: 'Ask Genie', note: 'Get help choosing a dish', view: 'Genie Chat', icon: Sparkles },
] as const

const muted = 'text-[#59655b]'
const panel = 'rounded-[20px] border border-[#e3e8dd] bg-white'
const normalize = (text: string) => text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

export function HelpCenter({ open }: { open: (view: Destination) => void }) {
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState<Topic | 'All topics'>('All topics')
  const heading = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => { heading.current?.focus() }, [])

  const words = normalize(query).split(' ').filter(Boolean)
  const matches = articles.filter(article => {
    if (topic !== 'All topics' && article.topic !== topic) return false
    const text = normalize(`${article.topic} ${article.question} ${article.answer} ${article.keywords ?? ''}`)
    return words.every(word => text.includes(word))
  })
  const searching = query.trim().length > 0 || topic !== 'All topics'

  function reset() {
    setTopic('All topics'); setQuery(''); search.current?.focus()
  }

  return <div className="@container space-y-5">
    <section aria-labelledby="help-title" className="relative isolate overflow-hidden rounded-[23px] bg-[#193b2c] px-5 py-7 text-white sm:px-8 sm:py-9">
      <svg aria-hidden="true" viewBox="0 0 320 230" className="pointer-events-none absolute -right-10 -bottom-12 -z-10 hidden h-full w-auto text-[#52715c] sm:block">
        <circle cx="210" cy="123" r="48" fill="#2e5340" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="210" cy="123" r="75" fill="none" stroke="currentColor" />
        <circle cx="210" cy="123" r="109" fill="none" stroke="currentColor" />
        <path d="M191 123v-5a19 19 0 0 1 38 0v5m-38-2a6 6 0 0 0-6 6v5a6 6 0 0 0 6 6h5v-17zm38 0a6 6 0 0 1 6 6v5a6 6 0 0 1-6 6h-5v-17zm0 17c0 6-4 11-11 11h-8" fill="none" stroke="#b9cdbd" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="inline-flex items-center gap-2 rounded-full border border-[#83a290] bg-[#2a4b39] px-3 py-1 text-sm font-bold"><Headphones size={16} aria-hidden="true" /> Twiggy Help Center</p>
      <h1 id="help-title" ref={heading} tabIndex={-1} className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">How can we help?</h1>
      <p className="mt-2 max-w-md text-[#edf4eb]">Find answers about orders, payments, delivery, and your account.</p>
      <div className="mt-5 flex max-w-lg items-center gap-2 rounded-xl bg-white px-3 text-[#22362a] focus-within:ring-2 focus-within:ring-[#a6c8a2]">
        <Search size={19} aria-hidden="true" className="shrink-0 text-[#42634a]" />
        <input ref={search} type="search" aria-label="Search the Help Center" value={query} onChange={e => setQuery(e.target.value)} placeholder="Try “demo payment” or “group invite”" className="min-h-12 min-w-0 grow px-1 outline-none! placeholder:text-[#626e64] [&::-webkit-search-cancel-button]:hidden" />
        {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus() }} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-[#edf3ea]"><X size={17} aria-hidden="true" /></button>}
      </div>
    </section>

    <section aria-labelledby="topics-title">
      <h2 id="topics-title" className="mb-2 font-extrabold">Browse by topic</h2>
      <div role="group" aria-labelledby="topics-title" className="flex flex-wrap gap-2">
        {[{ name: 'All topics', icon: CircleHelp } as const, ...topics].map(({ name, icon: Icon }) =>
          <button key={name} type="button" aria-pressed={topic === name} onClick={() => setTopic(name)} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 font-semibold ${topic === name ? 'border-[#254c37] bg-[#254c37] text-white' : 'border-[#dfe7dc] bg-white text-[#34553d] hover:bg-[#edf3ea]'}`}><Icon size={17} aria-hidden="true" /> {name}</button>
        )}
      </div>
    </section>

    <div className="grid items-start gap-4 @min-[730px]:grid-cols-[minmax(0,1fr)_245px] @min-[980px]:grid-cols-[minmax(0,1fr)_280px]">
      <section className={`${panel} min-w-0 p-4 sm:p-5`} aria-labelledby="answers-title">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1.5">
          <h2 id="answers-title" className="text-lg font-extrabold">{searching ? 'Matching articles' : 'Frequently asked questions'}</h2>
          <p role="status" className={muted}>{matches.length} {matches.length === 1 ? 'article' : 'articles'}</p>
        </div>
        {matches.length ? <div className="divide-y divide-[#e8eee6]">
          {matches.map(article => <details name="help-articles" key={article.question} className="group py-1">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-2 font-bold text-[#284736] [&::-webkit-details-marker]:hidden">{article.question}<ChevronDown size={18} aria-hidden="true" className="shrink-0 text-[#4b6852] group-open:rotate-180" /></summary>
            <p className={`max-w-prose pb-2 ${muted}`}>{article.answer}</p>
            {article.action && <button type="button" onClick={() => open(article.action!.view)} className="mb-2 inline-flex min-h-11 items-center gap-2 rounded-lg font-bold text-[#315c3e] underline-offset-4 hover:underline">{article.action.label}<ArrowRight size={16} aria-hidden="true" /></button>}
          </details>)}
        </div> : <div className="rounded-xl bg-[#eff4ec] p-4">
          <p className="font-bold">No matching articles</p>
          <p className={`mt-1 ${muted}`}>Try a broader term or clear the filters to see all topics.</p>
          <Button className="mt-3" variant="outline" onClick={reset}>Clear filters</Button>
        </div>}
      </section>
      <aside className={`${panel} p-4 sm:p-5`} aria-labelledby="shortcuts-title">
        <h2 id="shortcuts-title" className="text-lg font-extrabold">Quick links</h2>
        <ul className="mt-2 divide-y divide-[#e8eee6]">
          {shortcuts.map(({ title, note, view, icon: Icon }) => <li key={title}>
            <button type="button" onClick={() => open(view)} className="flex min-h-14 w-full items-center gap-2 rounded-lg py-2 text-left hover:bg-[#f2f5ee]">
              <Icon size={18} aria-hidden="true" className="shrink-0 text-[#42634a]" /><span className="min-w-0 grow"><strong className="block">{title}</strong><span className={muted}>{note}</span></span><ArrowRight size={16} aria-hidden="true" className="shrink-0 text-[#42634a]" />
            </button>
          </li>)}
        </ul>
      </aside>
    </div>
  </div>
}
