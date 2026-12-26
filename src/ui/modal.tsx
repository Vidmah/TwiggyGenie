import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog?.open) dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={heading} onCancel={e => { e.preventDefault(); close() }} className="fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,500px)] overflow-y-auto rounded-3xl border-0 bg-white p-5 text-[#203428] shadow-xl backdrop:bg-[#102b20]/55 sm:p-6">
    <div className="mb-4 flex items-start justify-between gap-2"><h2 className="pt-2 text-2xl leading-tight font-extrabold [overflow-wrap:anywhere]" id={heading}>{title}</h2><button type="button" aria-label="Close dialog" onClick={close} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[#eff3ec]"><X size={20} /></button></div>
    {children}
  </dialog>
}
