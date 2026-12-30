import React from 'react'
import { Badge } from '../ui/badge'
import Money from '../ui/money'
import { cn } from '../../lib/utils'

export default function OrderRow({ order, selected, onClick, timeAgoText }) {
  const isVoid = order.status === 'void' || order.status === 'cancelled'
  const isPaid = order.status === 'paid'
  const isHeld = order.status === 'held'
  const isCredit = order.is_credit || Boolean(order.customer_name)
  const isOverdue = !isVoid && isCredit && order.created_at && (Date.now() - new Date(order.created_at).getTime() > 7 * 24 * 3600 * 1000)
  const isWaitingLong = order.status === 'waiting_for_payment' && !isCredit && order.created_at && (Date.now() - new Date(order.created_at).getTime() > 5 * 60 * 1000)

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'w-full min-h-[76px] px-4 py-3.5 text-left border-b border-border/70 transition-colors flex items-center justify-between gap-3 cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600/40',
        selected
          ? 'bg-[#EDF2FE] dark:bg-[#1F45B8]/18 border-l-[3px] border-l-[#1F45B8]'
          : 'hover:bg-muted/45 bg-card',
        isWaitingLong && !selected && 'border-l-[3px] border-l-amber-500',
        isVoid && 'opacity-60'
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className={cn('font-mono text-[13px] font-semibold text-foreground tabular-nums', isVoid && 'line-through')}>
            #{order.order_number}
          </span>
          {isVoid ? (
            <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Void</Badge>
          ) : isPaid && !isCredit ? (
            <Badge variant="success" className="text-[10px] px-1.5 py-0">Paid</Badge>
          ) : isOverdue ? (
            <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Overdue</Badge>
          ) : isCredit ? (
            <Badge variant="warning" className="text-[10px] px-1.5 py-0">Credit</Badge>
          ) : isHeld ? (
            <Badge variant="neutral" className="text-[10px] px-1.5 py-0">Held</Badge>
          ) : (
            <Badge variant="warning" className="text-[10px] px-1.5 py-0">Waiting</Badge>
          )}
        </div>
        <p className="text-[13px] text-muted-foreground truncate leading-snug">
          <span className="text-foreground/85 font-medium">{order.customer_name ? order.customer_name : (order.attendant_name || 'Attendant')}</span>
          <span className="mx-1.5 opacity-60">·</span>
          <span>{timeAgoText || 'just now'}</span>
        </p>
        <p className="text-[12px] text-muted-foreground">
          {order.items?.length || 0} item{(order.items?.length || 0) !== 1 ? 's' : ''}
        </p>
      </div>

      <div className="text-right shrink-0 pl-2">
        <Money amount={order.total_amount} className="text-[15px] font-semibold tracking-[-0.01em] text-foreground whitespace-nowrap" />
      </div>
    </button>
  )
}
