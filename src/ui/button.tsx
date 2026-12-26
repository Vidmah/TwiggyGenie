import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

// shadcn/ui variant composition, with Twiggy's accessible sizes and tokens.
export const buttonVariants = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-semibold transition disabled:cursor-not-allowed',
  {
    variants: {
      variant: {
        default: 'bg-[#204b36] text-white hover:bg-[#153a29] disabled:bg-[#e5e8e1] disabled:text-[#535d52]',
        outline: 'border border-[#dfe5db] bg-white text-[#254c38] hover:bg-[#eff3ec] disabled:text-[#5a655b]',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

export function Button({ className, variant, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button type={type} className={twMerge(clsx(buttonVariants({ variant }), className))} {...props} />
}
