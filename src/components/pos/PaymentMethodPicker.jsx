import React from 'react'
import { Banknote, CreditCard, ArrowLeftRight, Wallet, Check } from 'lucide-react'
import { cn } from '../../lib/utils'

const METHODS = [
  { id: 'Cash', label: 'Cash', icon: Banknote },
  { id: 'POS', label: 'POS Terminal', icon: CreditCard },
  { id: 'Transfer', label: 'Transfer', icon: ArrowLeftRight },
  { id: 'Credit', label: 'Credit / Owed', icon: Wallet },
]

export default function PaymentMethodPicker({ selectedMethods, onToggleMethod }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      {METHODS.map(({ id, label, icon: Icon }) => {
        const isSelected = selectedMethods.includes(id)
        return (
          <button
            key={id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onToggleMethod(id)}
            className={cn(
              'relative min-h-[60px] px-3 py-2.5 rounded-xl border transition-all flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/40 active:scale-[0.98]',
              isSelected
                ? 'border-[#1F45B8] bg-[#EDF2FE] dark:bg-[#1F45B8]/20 text-[#1F45B8] dark:text-[#9CB6F3] ring-1 ring-[#1F45B8]/40 font-semibold'
                : 'border-border bg-card text-muted-foreground hover:bg-muted/55 hover:text-foreground hover:border-foreground/15'
            )}
          >
            {isSelected && (
              <span className="absolute top-1.5 right-1.5 h-4 w-4 rounded-full bg-[#1F45B8] text-white flex items-center justify-center">
                <Check className="h-2.5 w-2.5" strokeWidth={3} />
              </span>
            )}
            <Icon className={cn('h-4 w-4 shrink-0', isSelected ? 'text-[#1F45B8] dark:text-[#9CB6F3]' : 'text-muted-foreground')} />
            <span className="text-[13px] leading-none truncate">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
