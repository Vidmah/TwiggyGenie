import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, Clock3, ImageOff, Info, Leaf, Plus, Search, SlidersHorizontal, Star, Utensils } from 'lucide-react'
import { browseDishes, money, type Cart, type Dish, type Restaurant } from './commerce'
import { Button } from './ui/button'
import { Modal } from './ui/modal'

const pageSize = 18
const emptyFilters = { restaurant: '', cuisine: '', diet: '', jain: '', spice: '', price: '', prep: '', rating: '', delivery: '' }
type MenuFilters = typeof emptyFilters
type FilterOption = { value: string; label: string }
const options = (entries: [string | number, string][]): FilterOption[] => entries.map(([value, label]) => ({ value: String(value), label }))
const filterFields: { field: keyof MenuFilters; label: string; placeholder: string; options: FilterOption[] }[] = [
  { field: 'cuisine', label: 'Cuisine', placeholder: 'All cuisines', options: [] },
  { field: 'diet', label: 'Veg or non-veg', placeholder: 'Any diet type', options: options([['veg', 'Vegetarian'], ['nonveg', 'Non-vegetarian'], ['egg', 'Contains egg']]) },
  { field: 'jain', label: 'Jain-friendly', placeholder: 'Either', options: options([['yes', 'Jain-friendly only']]) },
  { field: 'spice', label: 'Spice level', placeholder: 'Any spice level', options: options([[0, '0 · Not spicy'], [1, '1 · Very mild'], [2, '2 · Mild'], [3, '3 · Medium'], [4, '4 · Hot'], [5, '5 · Very hot']]) },
  { field: 'price', label: 'Dish price', placeholder: 'Any price', options: [150, 250, 300, 500].map(value => ({ value: String(value), label: `${money(value)} or less` })) },
  { field: 'prep', label: 'Prep time', placeholder: 'Any prep time', options: [15, 25, 35, 45].map(value => ({ value: String(value), label: `${value} min or less` })) },
  { field: 'rating', label: 'Dish rating', placeholder: 'Any rating', options: [3.5, 4, 4.5].map(value => ({ value: String(value), label: `${value.toFixed(1)} and up` })) },
  { field: 'delivery', label: 'Delivery estimate', placeholder: 'Any delivery time', options: [30, 45, 60].map(value => ({ value: String(value), label: `${value} min or less` })) },
  { field: 'restaurant', label: 'Restaurant location', placeholder: 'All restaurants', options: [] },
]

function FilterSelect({ label, placeholder, value, options, onChange }: {
  label: string; placeholder: string; value: string; options: FilterOption[]; onChange: (value: string) => void
}) {
  return <label className="grid min-w-0 gap-1.5 font-bold text-[#45644a]">
    {label}
    <select className="min-h-11 w-full min-w-0 rounded-xl border border-[#d6e0d2] bg-white px-3 font-semibold text-[#22362a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#45644a]" value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{placeholder}</option>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>
}

function getPhoto(dish: Dish) {
  if (/ras ?malai|rabri|kheer/i.test(dish.name)) return 'rasmalai'
  if (/custard|fruit salad/i.test(dish.name)) return 'custard'
  if (/jamun|jalebi|dessert|kulfi|halwa|ice cream|rasgulla/i.test(dish.name)) return 'dessert'
  if (/idli/i.test(dish.name)) return 'idli'
  if (/medu vada|vada sambar/i.test(dish.name)) return 'vada'
  if (/dosa|uttapam/i.test(dish.name)) return 'dosa'
  if (/biryani/i.test(dish.name)) return dish.veg_type === 'nonveg' ? 'biryani' : 'paneer-rice'
  if (/noodle|chow mein|hakka|schezwan/i.test(dish.name) && dish.veg_type === 'veg') return 'noodles'
  if (/chaat|pani puri|bhel|dahi puri|samosa|dabeli/i.test(dish.name)) return 'chaat'
  if (/\bdal\b|naan|roti|kulcha|paratha/i.test(dish.name)) return 'dal'
  if (/paneer/i.test(dish.name) && !/rice|pulao/i.test(dish.name)) return 'paneer-curry'
  if (/curry|masala|makhani|korma|vindaloo/i.test(dish.name)) return dish.veg_type === 'nonveg' ? 'curry' : 'paneer-rice'
  if (/rice|biryani|pulao|paneer/i.test(dish.name)) return dish.veg_type === 'nonveg' ? 'curry' : 'paneer-rice'
  return null
}

function dietLabel(d: Dish) {
  return d.veg_type === 'veg' ? 'Vegetarian' : d.veg_type === 'egg' ? 'Contains egg' : 'Non-vegetarian'
}

function allergenLabel(d: Dish) {
  return d.allergens === null ? 'Allergen information unknown' : d.allergens.length ? `Listed allergens: ${d.allergens.map(a => a.replaceAll('_', ' ')).join(', ')}` : 'No listed allergens'
}

function DishArtwork({ dish, assetBase }: { dish: Dish; assetBase: string }) {
  const photo = getPhoto(dish)
  const [failed, setFailed] = useState(false)
  return <div className="relative isolate flex aspect-[16/9] items-center justify-center overflow-hidden bg-[#e8eee2]">
    <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,#f4f4ec_0%,#e2ebdf_78%)]" />
    {photo && !failed
      ? <img alt="" src={`${assetBase}menu/${photo}.webp`} width={620} height={409} loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onError={() => setFailed(true)} />
      : <span aria-hidden="true" className="grid size-16 place-items-center rounded-full border border-[#c5d6c4] bg-[#f7f9f2] text-[#416548]">{failed ? <ImageOff size={23} /> : <Utensils size={25} strokeWidth={1.6} />}</span>}
  </div>
}

export function FoodCards({ dishes, assetBase, cart, busy, replacing, city, add, openRestaurant }: {
  dishes: Dish[]; assetBase: string; cart: Pick<Cart, 'items'> | null; busy: boolean; replacing?: boolean
  city?: string; add: (id: string) => void; openRestaurant?: (id: string) => void
}) {
  const [selected, setSelected] = useState<Dish | null>(null)
  return <div className="@container">
    <div className="grid items-stretch gap-3 @min-[385px]:grid-cols-2 @min-[645px]:grid-cols-3">
      {dishes.map(d => {
        const quantity = cart?.items.find(item => item.id === d.id)?.quantity
        const diet = dietLabel(d)
        return <article key={d.id} className="flex min-w-0 flex-col overflow-hidden rounded-[18px] border border-[#e3e8dd] bg-white">
          <div className="relative">
            <DishArtwork dish={d} assetBase={assetBase} />
            <span className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${d.veg_type === 'veg' ? 'bg-[#f3f8ed] text-[#2a4e32]' : 'bg-[#fff0e4] text-[#763d22]'}`}>
              {d.veg_type === 'veg' && <Leaf aria-hidden="true" size={13} />}{d.jain_friendly ? 'Jain-friendly' : diet}
            </span>
          </div>
          <div className="flex grow flex-col p-3.5 sm:p-4">
            <h3 className="text-base leading-snug font-extrabold [overflow-wrap:anywhere]"><button type="button" onClick={() => setSelected(d)} className="flex min-h-11 w-full items-center justify-between gap-2 text-left underline-offset-4 hover:underline" aria-label={`View details for ${d.name}`}>{d.name}<Info className="shrink-0 text-[#4e6c50]" size={17} aria-hidden="true" /></button></h3>
            {d.restaurant_name && (openRestaurant
              ? <button type="button" className="-ml-1 flex min-h-11 w-fit items-center gap-1 rounded-md px-1 text-left font-semibold text-[#45644a] underline-offset-4 hover:underline" onClick={() => openRestaurant(d.restaurant_id)} aria-label={`See full menu for ${d.restaurant_name}`}>{d.restaurant_name}</button>
              : <p className="mt-1 text-[#59655b]">{d.restaurant_name}</p>)}
            {(d.cuisine || city) && <p className="text-[#59655b]">{[d.cuisine, city].filter(Boolean).join(' · ')}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[#536154]">
              <span className="inline-flex items-center gap-1"><Clock3 size={15} aria-hidden="true" /> {d.eta_minutes} min delivery</span>
              <span className="inline-flex items-center gap-1"><Star className="text-[#855b20]" size={15} aria-hidden="true" /><span className="sr-only">Rating: </span>{d.rating.toFixed(1)}</span>
            </div>
            <p className="mt-2 mb-3 text-[#59655b]">{allergenLabel(d)}</p>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[#edf0e8] pt-2.5">
              <span className="flex flex-col"><strong className="text-lg font-extrabold">{money(d.price)}</strong><span className="text-[#59655b]">+ {money(d.delivery_fee)} delivery</span>{!!quantity && <span className="text-[#3e6849]">{quantity} in cart</span>}</span>
              <Button className="shrink-0 px-3" variant="outline" disabled={busy || !d.eligible} onClick={() => add(d.id)} aria-label={`${replacing ? 'Replace with' : 'Add'} ${d.name}`}>
                {replacing ? 'Replace' : 'Add'} <Plus size={15} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </article>
      })}
    </div>
    {selected && <Modal title={selected.name} close={() => setSelected(null)}>
      <div className="overflow-hidden rounded-2xl"><DishArtwork dish={selected} assetBase={assetBase} /></div>
      <p className="mt-2 text-[#59655b]">{[selected.restaurant_name, city, 'Illustrative photo'].filter(Boolean).join(' · ')}</p>
      <dl className="my-4 grid grid-cols-2 gap-2">
        {[
          ...(selected.cuisine ? [['Cuisine', selected.cuisine]] : []), ['Diet', dietLabel(selected)],
          ['Jain-friendly', selected.jain_friendly ? 'Yes' : 'No'], ['Rating', `${selected.rating.toFixed(1)} / 5`],
          ['Spice level', selected.spice_level === 0 ? 'Not spicy' : `${selected.spice_level} / 5`], ['Prep time', `${selected.prep_minutes} min`],
          ['Dish price', money(selected.price)], ['Delivery estimate', `${selected.eta_minutes} min`],
        ].map(([label, value]) => <div key={label} className="rounded-xl bg-[#eff4eb] p-3"><dt className="text-[#59655b]">{label}</dt><dd className="mt-0.5 font-extrabold">{value}</dd></div>)}
      </dl>
      <div className="rounded-xl border border-[#e7e9e0] p-3"><p className="font-bold">{allergenLabel(selected)}</p><p className="mt-1 text-[#59655b]">Full ingredients are not supplied. Kitchen cross-contact is not verified.</p></div>
      <div className="mt-3 flex flex-wrap justify-between gap-2"><span>One dish + {money(selected.delivery_fee)} delivery</span><strong>{money(selected.price + selected.delivery_fee)}</strong></div>
      <Button className="mt-4 w-full" disabled={busy || !selected.eligible} onClick={() => { const id = selected.id; setSelected(null); add(id) }}>
        {replacing ? 'Replace with this dish' : 'Add to cart'} · {money(selected.price)} <Plus size={17} aria-hidden="true" />
      </Button>
    </Modal>}
  </div>
}

export function FoodMenu({ city, token, assetBase, cart, busy, add, openRestaurant }: {
  city: string; token: string; assetBase: string; cart: Cart | null; busy: boolean
  add: (id: string) => void; openRestaurant: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(emptyFilters)
  const [avoid, setAvoid] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const [retry, setRetry] = useState(0)
  const [state, setState] = useState<{ key: string; dishes: Dish[]; restaurants: Restaurant[]; error?: string } | null>(null)
  const key = JSON.stringify([city, retry, !!token])
  const ready = state?.key === key ? state : null
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    browseDishes(city, token, controller.signal)
      .then(result => { if (!controller.signal.aborted) setState({ key, ...result }) })
      .catch(error => {
        if (!controller.signal.aborted) setState({ key, dishes: [], restaurants: [], error: error instanceof Error ? error.message : 'Please try again.' })
      })
    return () => controller.abort()
  }, [city, token, key])

  const search = query.trim().toLowerCase()
  const cuisines = [...new Set(ready?.restaurants.map(restaurant => restaurant.cuisine))].sort()
  const allergens = [...new Set(ready?.dishes.flatMap(dish => dish.allergens ?? []))].sort()
  const activeCount = Object.values(filters).filter(Boolean).length + avoid.length
  const dishes = ready?.dishes.filter(dish =>
    (!filters.restaurant || dish.restaurant_id === filters.restaurant)
    && (!filters.cuisine || dish.cuisine === filters.cuisine)
    && (!filters.diet || dish.veg_type === filters.diet)
    && (!filters.jain || dish.jain_friendly)
    && (!filters.spice || dish.spice_level === Number(filters.spice))
    && (!filters.price || dish.price <= Number(filters.price))
    && (!filters.prep || dish.prep_minutes <= Number(filters.prep))
    && (!filters.rating || dish.rating >= Number(filters.rating))
    && (!filters.delivery || dish.eta_minutes <= Number(filters.delivery))
    && (!avoid.length || (dish.allergens !== null && !dish.allergens.some(allergen => avoid.includes(allergen))))
    && (!search || [dish.name, dish.restaurant_name, dish.cuisine, city].some(value => value?.toLowerCase().includes(search)))) ?? []
  const pages = Math.ceil(dishes.length / pageSize)
  const currentPage = Math.min(page, Math.max(0, pages - 1))
  const start = currentPage * pageSize
  const shown = dishes.slice(start, start + pageSize)

  function clearFilters() {
    setQuery('')
    setFilters(emptyFilters)
    setAvoid([])
    setPage(0)
  }

  function turnPage(next: number) {
    setPage(next)
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start' })
  }

  return <section aria-labelledby="food-menu-title" className="min-w-0 space-y-4">
    <div className="rounded-[22px] border border-[#dfe8da] bg-[#ecf2e8] p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#234d37] text-white"><BookOpen size={21} aria-hidden="true" /></span>
        <div>
          <p className="font-bold text-[#45644a]">Order from local restaurants</p>
          <h1 id="food-menu-title" className="mt-0.5 text-3xl font-extrabold tracking-tight">Full food menu</h1>
          <p className="mt-1 text-[#536154]">Browse every available dish from open restaurants in {city}.{token && ' Your saved preferences apply.'}</p>
        </div>
      </div>
      <label className="mt-4 flex min-h-11 items-center gap-2 rounded-xl border border-[#d6e0d2] bg-white px-3 text-[#45644a] focus-within:ring-2 focus-within:ring-[#5d8260]">
        <Search size={18} aria-hidden="true" />
        <input aria-label="Search the food menu" className="min-h-11 w-full min-w-0 text-[#22362a] outline-none! placeholder:text-[#657064]" placeholder="Search dishes, restaurants, or cuisines" value={query} maxLength={100} type="search" onChange={e => { setQuery(e.target.value); setPage(0) }} />
      </label>
      {ready && !ready.error && <details className="group mt-3 rounded-xl border border-[#d6e0d2] bg-[#f8faf6]">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 font-bold text-[#31583b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#45644a] [&::-webkit-details-marker]:hidden">
          <SlidersHorizontal size={17} aria-hidden="true" /> Filters
          {!!activeCount && <span className="rounded-full bg-[#e5eee0] px-2 py-0.5 text-xs">{activeCount} active</span>}
          <ChevronDown size={17} aria-hidden="true" className="ml-auto group-open:rotate-180" />
        </summary>
        <div className="border-t border-[#d6e0d2] p-3 sm:p-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filterFields.map(field => <FilterSelect key={field.field} {...field} value={filters[field.field]}
              label={field.field === 'restaurant' ? `Restaurant in ${city}` : field.label}
              options={field.field === 'restaurant' ? ready.restaurants.map(restaurant => ({ value: restaurant.id, label: restaurant.name }))
                : field.field === 'cuisine' ? cuisines.map(cuisine => ({ value: cuisine, label: cuisine })) : field.options}
              onChange={value => { setFilters(previous => ({ ...previous, [field.field]: value })); setPage(0) }} />)}
          </div>
          {!!allergens.length && <fieldset className="mt-4 min-w-0 border-t border-[#d6e0d2] pt-2">
            <legend className="pr-2 font-bold text-[#45644a]">Allergens to avoid</legend>
            <p className="mb-1 text-[#59655b]">Hides dishes with missing allergen information. Kitchen cross-contact is not verified.</p>
            <div className="flex flex-wrap gap-x-4">
              {allergens.map(allergen => <label key={allergen} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[#22362a]">
                <input type="checkbox" className="size-4 accent-[#254c37] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#45644a]" checked={avoid.includes(allergen)} onChange={event => {
                  const checked = event.target.checked
                  setAvoid(previous => checked ? [...previous, allergen] : previous.filter(value => value !== allergen))
                  setPage(0)
                }} />
                {allergen.replaceAll('_', ' ')}
              </label>)}
            </div>
          </fieldset>}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[#59655b]">Dish prices exclude delivery. Prep time is separate from delivery.</p>
            <Button variant="outline" disabled={!activeCount && !query} onClick={clearFilters}>Clear filters</Button>
          </div>
        </div>
      </details>}
    </div>
    <div aria-live="polite" aria-busy={!ready}>
      {!ready ? <p className="rounded-xl border border-[#e7e9e0] bg-white p-4 text-[#59655b]">Loading dishes in {city}…</p>
        : ready.error ? <div className="rounded-xl border border-[#e7e9e0] bg-white p-4"><p>{ready.error}</p><Button className="mt-2" variant="outline" onClick={() => setRetry(n => n + 1)}>Try again</Button></div>
        : !dishes.length ? <div className="rounded-xl border border-[#e7e9e0] bg-white p-4"><p className="font-bold">No dishes match</p><p className="mt-1 text-[#59655b]">{activeCount || search ? 'Try a different search or clear your menu filters.' : 'No dishes are available for this location and your current preferences.'}</p>{(activeCount > 0 || !!search) && <Button className="mt-3" variant="outline" onClick={clearFilters}>Clear filters</Button>}</div>
        : <><div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1"><h2 ref={heading} tabIndex={-1} className="scroll-mt-4 font-bold">Showing {start + 1}–{start + shown.length} of {dishes.length} {dishes.length === 1 ? 'dish' : 'dishes'}</h2><p className="text-[#59655b]">Food imagery is illustrative.</p></div>
          <FoodCards dishes={shown} city={city} assetBase={assetBase} cart={cart} busy={busy} add={add} openRestaurant={openRestaurant} />
          {pages > 1 && <div className="mt-4 flex flex-wrap items-center justify-between gap-2" aria-label="Menu pages"><Button variant="outline" disabled={currentPage === 0} onClick={() => turnPage(currentPage - 1)}><ArrowLeft size={16} aria-hidden="true" /> Previous</Button><span className="text-[#59655b]">Page {currentPage + 1} of {pages}</span><Button variant="outline" disabled={currentPage + 1 >= pages} onClick={() => turnPage(currentPage + 1)}>Next <ArrowRight size={16} aria-hidden="true" /></Button></div>}
        </>}
    </div>
  </section>
}
