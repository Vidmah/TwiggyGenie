import { useEffect, useState, type FormEvent } from 'react'
import { Clock3, LocateFixed, MapPin, Truck } from 'lucide-react'
import { api, type Order, type Profile } from './commerce'
import { Button } from './ui/button'

export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']
const input = 'min-h-11 w-full rounded-xl border border-[#dfe3db] bg-white px-3 py-2 text-sm'
type Coordinates = { lat: number; lng: number }

export function AddressForm({ profile, token, onSave }: { profile: Profile; token: string; onSave: (value: Profile) => void }) {
  const [city, setCity] = useState(profile.city)
  const [address, setAddress] = useState(profile.address)
  const [location, setLocation] = useState<Coordinates | null>(profile.lat !== null && profile.lng !== null ? { lat: profile.lat, lng: profile.lng } : null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'detect' | 'save' | null>(null)

  async function detect() {
    setError(''); setStatus('')
    if (!navigator.geolocation) {
      setError('Location detection isn’t available in this browser. Enter your address manually.')
      return
    }
    setBusy('detect')
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 9000, maximumAge: 120000 })
      })
      const point = { lat: position.coords.latitude, lng: position.coords.longitude }
      const result = await api<{ city: string | null; serviceable: boolean }>('/api/delivery/detect', token, { method: 'POST', body: JSON.stringify(point) })
      if (!result.serviceable || !result.city) {
        setLocation(null)
        setError('This location is outside our supported delivery areas. Enter a different address manually.')
        return
      }
      setCity(result.city); setLocation(point)
      setStatus(`Detected ${result.city}. Check that the street address below is correct.`)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Location access was unavailable. You can enter your address manually.')
    } finally { setBusy(null) }
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy('save'); setError('')
    try {
      const next = await api<Profile>('/api/delivery/address', token, { method: 'PUT', body: JSON.stringify({ city, address: address.trim(), location }) })
      onSave(next)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the address.')
    } finally { setBusy(null) }
  }

  return <form className="grid gap-4" onSubmit={save}>
    <div className="rounded-xl border border-[#dce8d8] bg-[#edf4ea] p-3.5">
      <Button variant="outline" disabled={!!busy} onClick={() => void detect()}><LocateFixed size={18} aria-hidden="true" /> {busy === 'detect' ? 'Checking location…' : 'Use my current location'}</Button>
      <p className="mt-2 text-[#4b6050]">Optional. With your permission, we use your location to check the delivery area and improve your estimate. Enter the street address yourself.</p>
      {location && <div className="mt-2 flex flex-wrap items-center gap-x-3"><span className="font-bold text-[#2e563b]">Location pin attached</span><button type="button" className="min-h-11 underline underline-offset-4" disabled={!!busy} onClick={() => { setLocation(null); setStatus('Location pin removed. Your delivery estimate will use the city fallback.') }}>Remove pin</button></div>}
    </div>
    <label className="grid gap-1.5 font-semibold">Delivery city<select className={input} value={city} disabled={!!busy} onChange={e => { setCity(e.target.value); setLocation(null); setStatus('') }}>{cities.map(value => <option key={value}>{value}</option>)}</select></label>
    <label className="grid gap-1.5 font-semibold">Street address<textarea autoComplete="street-address" className={input} rows={3} minLength={8} maxLength={350} required value={address} disabled={!!busy} placeholder="Flat or house number, street, locality, PIN code" onChange={e => setAddress(e.target.value)} /></label>
    {status && <p role="status" className="font-semibold text-[#315d42]">{status}</p>}
    {error && <p role="alert" className="text-[#943918]">{error}</p>}
    <Button type="submit" disabled={!!busy || address.trim().length < 8}><MapPin size={17} aria-hidden="true" />{busy === 'save' ? 'Saving…' : 'Save delivery address'}</Button>
  </form>
}

const steps = [
  ['PLACED', 'Order placed'], ['ACCEPTED', 'Restaurant accepted'], ['PREPARING', 'Preparing your food'],
  ['OUT_FOR_DELIVERY', 'Out for delivery'], ['DELIVERED', 'Delivered'],
]

export function DeliveryTracker({ order }: { order: Order }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 15000)
    return () => window.clearInterval(timer)
  }, [])
  const active = steps.findIndex(step => step[0] === order.status)
  const eta = new Date(order.estimated_delivery_at * 1000)
  const minutes = now === null ? null : Math.max(0, Math.ceil((eta.getTime() - now) / 60000))
  const description = order.status === 'CANCELLED' ? 'Order cancelled' : steps[active]?.[1] ?? 'Checking order'
  return <div className="mt-4">
    <div className="flex items-start gap-3 rounded-2xl border border-[#dce8d8] bg-[#edf4ea] p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-[#315d42]"><Truck size={21} aria-hidden="true" /></span>
      <div><p role="status" className="text-lg font-extrabold">{description}</p>
        {active >= 0 && active < steps.length - 1 && <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[#4b6050]"><Clock3 size={16} aria-hidden="true" /> Estimated {eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{minutes !== null && (minutes > 0 ? ` · about ${minutes} min left` : ' · due now')}</p>}
        <p className="mt-1 text-[#4b6050]">Simulated delivery status · Updates automatically</p>
      </div>
    </div>
    {active >= 0 && <ol className="my-4 space-y-2">{steps.map(([key, label], i) => <li key={key} aria-current={i === active ? 'step' : undefined} className={`flex min-h-9 items-center gap-3 ${i <= active ? 'font-bold text-[#2e563b]' : 'text-[#59655b]'}`}><span className={`grid size-8 shrink-0 place-items-center rounded-full ${i <= active ? 'bg-[#dcebdd]' : 'bg-[#f0f1ea]'}`}>{i + 1}</span>{label}</li>)}</ol>}
  </div>
}
