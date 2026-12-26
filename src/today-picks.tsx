import { useEffect, useState } from 'react'
import { CloudRain, Clock3, Plus, Sun, Utensils } from 'lucide-react'
import { api, money, type Cart, type Dish } from './commerce'
import { Button } from './ui/button'

type Picks = {
  city: string; meal: string
  weather: { temperature: number; condition: 'Rain' | 'Hot' | 'Cool' | 'Mild' } | null
  dishes: (Dish & { reason: string })[]
}

const muted = 'text-[#59655b]'

export function TodayPicks({ city, token, cart, busy, add }: {
  city: string; token: string; cart: Cart | null; busy: boolean; add: (id: string) => void
}) {
  const [picks, setPicks] = useState<Picks | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const load = () => {
      void api<Picks>(`/api/suggestions?city=${encodeURIComponent(city)}`, token, { signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) { setPicks(result); setError(false) } })
        .catch(() => { if (!controller.signal.aborted) { setPicks(null); setError(true) } })
    }
    const start = window.setTimeout(load, 0)
    const interval = window.setInterval(() => { if (!document.hidden) load() }, 120000)
    return () => { controller.abort(); window.clearTimeout(start); window.clearInterval(interval) }
  }, [city, token, retry, cart?.total, cart?.restaurant_name])
  const WeatherIcon = picks?.weather?.condition === 'Rain' ? CloudRain : Sun
  return <section className="mt-5 rounded-[20px] border border-[#e1e8db] bg-[#f1f5ed] p-4 sm:p-5" aria-labelledby="picks-title">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#254c37] text-white"><Utensils size={19} aria-hidden="true" /></span>
        <div><h2 id="picks-title" className="text-lg font-extrabold leading-tight">Good right now</h2><p className={`mt-1 ${muted}`}>{picks?.meal ? `${picks.meal} · ${picks.city}` : `Menu picks for ${city}`}</p></div>
      </div>
      {picks?.weather && <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#dce7d9] bg-white px-3 py-2 font-semibold text-[#315d42]"><WeatherIcon size={17} aria-hidden="true" /> {picks.weather.temperature}°C · {picks.weather.condition === 'Rain' ? 'Rainy' : picks.weather.condition}</span>}
    </div>
    {picks ? <>
      {picks.dishes.length > 0 ? <ul className="mt-3 divide-y divide-[#e2e9de] rounded-xl border border-[#e2e9de] bg-white">
        {picks.dishes.map(dish => <li key={dish.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0 flex-[1_1_175px]"><p className="font-bold break-words">{dish.name}</p><p className={`mt-0.5 ${muted}`}>{dish.restaurant_name} · {dish.reason}</p><p className={`mt-1 flex flex-wrap items-center gap-1.5 ${muted}`}><Clock3 size={15} aria-hidden="true" /> {dish.eta_minutes} min <span aria-hidden="true">·</span> {money(dish.price)} + {money(dish.delivery_fee)} delivery</p></div>
          <Button className="px-3" variant="outline" disabled={busy} aria-label={`Add ${dish.name} from suggestions`} onClick={() => add(dish.id)}>Add <Plus size={16} aria-hidden="true" /></Button>
        </li>)}
      </ul> : <p className={`mt-3 ${muted}`}>No suggestions fit your cart or saved preferences right now.</p>}
      <p className={`mt-2 ${muted}`}>{picks.weather ? 'City weather from Open-Meteo.' : 'Weather unavailable. Suggestions use local time.'}</p>
    </> : error ? <div className="mt-2 flex flex-wrap items-center gap-2"><p className={muted}>Suggestions are temporarily unavailable.</p><Button variant="outline" onClick={() => setRetry(n => n + 1)}>Try again</Button></div>
      : <p role="status" className={`mt-3 ${muted}`}>Checking the local menu…</p>}
  </section>
}
