import React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-tight transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 shrink-0',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-[#1F45B8] text-white',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        destructive: 'border-red-500/20 bg-red-500/10 text-red-700 dark:text-red-300',
        outline: 'border-border text-foreground bg-transparent',
        success: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        warning: 'border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-300',
        brand: 'border-[#1F45B8]/20 bg-[#EDF2FE] dark:bg-[#1F45B8]/20 text-[#1F45B8] dark:text-[#9CB6F3]',
        neutral: 'border-border bg-muted text-muted-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
)

function Badge({ className, variant, ...props }) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
