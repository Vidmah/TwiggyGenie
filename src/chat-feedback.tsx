import { ArrowRight, ChevronDown, CircleAlert, CircleCheck, Clock3, ListChecks, Truck } from 'lucide-react'
import type { OrderUpdate, ToolStep } from './commerce'
import { Button } from './ui/button'

export type ChatOrder = OrderUpdate & { at: number }
const labels: Record<string, string> = {
  PLACED: 'Order placed', ACCEPTED: 'Order accepted', PREPARING: 'Preparing your order',
  OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', CANCELLED: 'Order cancelled',
}
const muted = 'text-[#59655b]'

export function ToolTrace({ steps }: { steps: ToolStep[] }) {
  return <details className="group rounded-xl border border-[#e2e8de] bg-white px-3">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-bold text-[#34513a] [&::-webkit-details-marker]:hidden">
      <ListChecks size={17} className="shrink-0" aria-hidden="true" /> Tool activity <span className={`font-normal ${muted}`}>· {steps.length} {steps.length === 1 ? 'step' : 'steps'}</span>
      <ChevronDown size={17} className="ml-auto shrink-0 group-open:rotate-180" aria-hidden="true" />
    </summary>
    <ol className="divide-y divide-[#edf1eb] border-t border-[#edf1eb] pb-1">
      {steps.map((step, index) => <li key={index} className="flex items-start gap-2 py-2">
        {step.ok ? <CircleCheck size={16} className="mt-0.5 shrink-0 text-[#3d6949]" aria-hidden="true" />
          : <CircleAlert size={16} className="mt-0.5 shrink-0 text-[#963c22]" aria-hidden="true" />}
        <div className="min-w-0 break-words">
          <p className="font-bold">{step.label ?? step.name.replaceAll('_', ' ')}</p>
          <p className={muted}>{step.detail ?? (step.ok ? 'Completed.' : 'Couldn’t complete this step.')}</p>
        </div>
      </li>)}
    </ol>
  </details>
}

export function ChatOrderCard({ update, open }: { update: ChatOrder; open: (id: string) => void }) {
  const active = update.status !== 'DELIVERED' && update.status !== 'CANCELLED'
  return <article className="rounded-2xl border border-[#dce7d8] bg-[#eff5eb] p-3.5 sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 gap-2.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-[#315d42]"><Truck size={20} aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className={`font-semibold ${muted}`}>Order update · Simulated delivery</p>
          <h3 className="mt-0.5 font-extrabold">{labels[update.status] ?? 'Order updated'}</h3>
          <p className={`mt-0.5 break-words ${muted}`}>{update.restaurant_name} · #{update.order_id.slice(0, 8)}</p>
          {active && <p className={`mt-1 flex items-center gap-1.5 ${muted}`}><Clock3 size={15} aria-hidden="true" /> Estimated {new Date(update.estimated_delivery_at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>}
        </div>
      </div>
      <Button className="px-3" variant="outline" onClick={() => open(update.order_id)}>View order <ArrowRight size={16} aria-hidden="true" /></Button>
    </div>
  </article>
}
