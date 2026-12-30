import React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-[13px] font-semibold tracking-[-0.005em] ring-offset-background transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/45 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer active:scale-[0.985]',
  {
    variants: {
      variant: {
        default: 'bg-[#1F45B8] text-white hover:bg-[#1A3BA1] active:bg-[#17338A] shadow-[0_1px_2px_rgba(31,69,184,0.28)]',
        destructive: 'bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-[0_1px_2px_rgba(220,38,38,0.25)]',
        outline: 'border border-border bg-card text-foreground hover:bg-muted/70 hover:border-foreground/15 shadow-[0_1px_1px_rgba(15,23,42,0.03)]',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-muted/90',
        ghost: 'text-foreground/80 hover:bg-muted hover:text-foreground',
        link: 'text-[#1F45B8] dark:text-[#7DA0F2] underline-offset-4 hover:underline',
        brand: 'bg-[#EDF2FE] text-[#1F45B8] dark:bg-[#1F45B8]/20 dark:text-[#9CB6F3] hover:bg-[#DEE7FC] dark:hover:bg-[#1F45B8]/30',
      },
      size: {
        default: 'h-9 px-3.5 py-2',
        sm: 'h-8 rounded-lg px-2.5 text-xs',
        lg: 'h-10 rounded-xl px-5 text-sm',
        xl: 'h-12 rounded-xl px-6 text-sm font-semibold',
        icon: 'h-9 w-9 p-0',
        'icon-sm': 'h-8 w-8 p-0 rounded-lg',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

const Button = React.forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
  return (
    <button
      className={cn(buttonVariants({ variant, size, className }))}
      ref={ref}
      {...props}
    />
  )
})
Button.displayName = 'Button'

export { Button, buttonVariants }
