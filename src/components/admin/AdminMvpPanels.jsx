import { useState, useEffect, useMemo, useCallback } from 'react'
import { supabase } from '../../lib/supabase'
import { runEmmanuelMvpCheckmate } from '../../lib/mvpCheckmate'
import {
  REMOVAL_REASONS,
  ADDITION_REASONS,
  classifyExpiry,
  formatNaira,
  roundMoney,
} from '../../lib/mvpEngine'
import { printOrderReceipt, whatsappReceiptUrl } from '../../utils/printReceipt'
import { getServerTodayStr, formatServerDateISO, formatServerDate, formatServerTime } from '../../utils/serverTime'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../ui/card'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { Input } from '../ui/input'
import { NativeSelect } from '../ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../ui/dialog'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '../ui/table'
import Money from '../ui/money'
import { cn } from '../../lib/utils'
import { toast } from 'sonner'
import {
  ShieldCheck,
  Printer,
  Share2,
  Ban,
  Loader2,
  Layers,
  SlidersHorizontal,
  History,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from 'lucide-react'

/* ═══════════════════════════════════════════════════════════════
   1. SALES HISTORY & ADMIN VOID PANEL
   ═══════════════════════════════════════════════════════════════ */
export function SalesHistoryPanel({ orders = [], onRefresh }) {
  const [dateFilter, setDateFilter] = useState(getServerTodayStr())
  const [staffFilter, setStaffFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [methodFilter, setMethodFilter] = useState('all')
  const [voidTarget, setVoidTarget] = useState(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidBusy, setVoidBusy] = useState(false)

  const staffNames = useMemo(() => {
    const set = new Set()
    for (const o of orders) {
      if (o?.attendant_name) set.add(o.attendant_name)
    }
    return Array.from(set).sort()
  }, [orders])

  const filtered = useMemo(() => {
    return (orders || []).filter((o) => {
      if (!o) return false
      if (dateFilter) {
        const orderDate = formatServerDateISO(o.paid_at || o.created_at)
        if (orderDate !== dateFilter) return false
      }
      if (staffFilter !== 'all' && o.attendant_name !== staffFilter) return false
      if (statusFilter !== 'all' && o.status !== statusFilter) return false
      if (methodFilter !== 'all') {
        const pm = String(o.payment_method || '').toLowerCase()
        if (!pm.includes(methodFilter.toLowerCase())) return false
      }
      return true
    })
  }, [orders, dateFilter, staffFilter, statusFilter, methodFilter])

  const totals = useMemo(() => {
    let rev = 0
    let cost = 0
    let activeCount = 0
    let voidCount = 0
    for (const o of filtered) {
      if (o.status === 'void') {
        voidCount += 1
        continue
      }
      if (o.status !== 'paid') continue
      activeCount += 1
      const amt = Number(o.total_amount) || 0
      rev = roundMoney(rev + amt)
      const items = o.order_items || o.items || []
      if (items.length > 0) {
        for (const it of items) {
          const c = Number(it.cost_price) > 0 ? Number(it.cost_price) : roundMoney((Number(it.unit_price) || 0) * 0.7)
          cost = roundMoney(cost + c * (Number(it.quantity) || 1))
        }
      } else {
        cost = roundMoney(cost + amt * 0.7)
      }
    }
    return { rev, cost, profit: roundMoney(rev - cost), activeCount, voidCount }
  }, [filtered])

  const handleConfirmVoid = async (e) => {
    e.preventDefault()
    if (!voidTarget || !voidReason.trim()) {
      toast.error('Enter a reason for voiding this sale.')
      return
    }
    setVoidBusy(true)
    try {
      if (!supabase) throw new Error('Database not connected.')
      const { error: rpcErr } = await supabase.rpc('void_paid_order', {
        p_order_id: voidTarget.id,
        p_reason: voidReason.trim(),
      })
      if (rpcErr) {
        const msg = String(rpcErr.message || '')
        const rpcMissing = msg.includes('void_paid_order') || rpcErr.code === '42883'
        if (!rpcMissing) throw new Error(msg)
        throw new Error('Please run supabase/migrations/020_mvp_core_upgrade.sql in Supabase SQL Editor to enable atomic void with batch restoration.')
      }
      toast.success(`Order #${voidTarget.order_number} voided and stock restored`)
      setVoidTarget(null)
      setVoidReason('')
      onRefresh?.()
    } catch (err) {
      toast.error(err?.message || 'Could not void sale.')
    } finally {
      setVoidBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-6xl mx-auto">
      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] font-bold text-muted-foreground uppercase block mb-1">Date (WAT)</label>
            <div className="flex gap-1.5">
              <Input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="h-9 text-xs" />
              {dateFilter && (
                <Button type="button" variant="outline" size="sm" onClick={() => setDateFilter('')} className="h-9 text-xs px-2">
                  All
                </Button>
              )}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-bold text-muted-foreground uppercase block mb-1">Staff</label>
            <NativeSelect value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} className="h-9 text-xs">
              <option value="all">All Staff</option>
              {staffNames.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </NativeSelect>
          </div>
          <div>
            <label className="text-[11px] font-bold text-muted-foreground uppercase block mb-1">Payment Method</label>
            <NativeSelect value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className="h-9 text-xs">
              <option value="all">All Methods</option>
              <option value="Cash">Cash</option>
              <option value="POS">POS</option>
              <option value="Transfer">Transfer</option>
              <option value="Credit">Credit</option>
            </NativeSelect>
          </div>
          <div>
            <label className="text-[11px] font-bold text-muted-foreground uppercase block mb-1">Status</label>
            <NativeSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 text-xs">
              <option value="all">All Statuses</option>
              <option value="paid">Paid</option>
              <option value="void">Voided</option>
              <option value="waiting_for_payment">Waiting Payment</option>
              <option value="cancelled">Cancelled</option>
            </NativeSelect>
          </div>
        </div>
      </Card>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Active Revenue</p>
          <Money amount={totals.rev} className="text-xl font-bold text-foreground mt-1 block" />
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Gross Profit</p>
          <Money amount={totals.profit} className="text-xl font-bold text-emerald-600 mt-1 block" />
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Paid Sales</p>
          <p className="text-xl font-bold tabular-nums mt-1">{totals.activeCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Voided</p>
          <p className="text-xl font-bold tabular-nums text-red-600 mt-1">{totals.voidCount}</p>
        </Card>
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="text-xs">Receipt / Time</TableHead>
                <TableHead className="text-xs">Staff</TableHead>
                <TableHead className="text-xs">Items</TableHead>
                <TableHead className="text-xs">Payment</TableHead>
                <TableHead className="text-right text-xs">Amount</TableHead>
                <TableHead className="text-xs">Status</TableHead>
                <TableHead className="text-right text-xs">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 text-center text-xs text-muted-foreground">
                    No sales match the selected filters.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.slice(0, 100).map((o) => {
                  const items = o.order_items || o.items || []
                  const isVoid = o.status === 'void'
                  const summary = items.map((i) => `${i.product_name || i.name} ×${i.quantity}`).join(', ')
                  return (
                    <TableRow key={o.id} className={cn(isVoid && 'opacity-65')}>
                      <TableCell className="text-xs">
                        <div className={cn('font-semibold font-mono', isVoid && 'line-through')}>
                          #{o.order_number} · {o.receipt_ref || 'N/A'}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {formatServerDate(o.paid_at || o.created_at, { day: 'numeric', month: 'short' })} · {formatServerTime(o.paid_at || o.created_at)}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium">{o.attendant_name || 'Staff'}</div>
                        {o.cashier_name && <div className="text-[11px] text-muted-foreground">Cashier: {o.cashier_name}</div>}
                      </TableCell>
                      <TableCell className="text-xs max-w-[240px]">
                        <div className="truncate" title={summary}>{summary || '—'}</div>
                        {o.dispense_note && <div className="text-[11px] text-muted-foreground truncate">Note: {o.dispense_note}</div>}
                        {isVoid && o.void_reason && <div className="text-[11px] text-red-600 truncate">Void: {o.void_reason}</div>}
                      </TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="outline" className="text-[10px]">{o.payment_method || 'Unpaid'}</Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs font-bold tabular-nums">
                        <Money amount={o.total_amount} />
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={isVoid ? 'destructive' : o.status === 'paid' ? 'outline' : 'secondary'}
                          className={cn(
                            'text-[10px] uppercase',
                            o.status === 'paid' && 'border-emerald-500/30 text-emerald-700 bg-emerald-500/10'
                          )}
                        >
                          {o.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Print receipt"
                            onClick={() => printOrderReceipt({ ...o, items })}
                          >
                            <Printer className="h-3.5 w-3.5" />
                          </Button>
                          <a
                            href={whatsappReceiptUrl({ ...o, items })}
                            target="_blank"
                            rel="noreferrer"
                            title="Share via WhatsApp"
                            className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted text-emerald-600"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </a>
                          {o.status === 'paid' && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Void sale & restore stock"
                              className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30"
                              onClick={() => {
                                setVoidTarget(o)
                                setVoidReason('')
                              }}
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Admin Void Dialog */}
      <Dialog open={!!voidTarget} onOpenChange={(open) => !open && setVoidTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-red-600">Void Paid Sale #{voidTarget?.order_number}</DialogTitle>
            <DialogDescription>
              Restores exact FEFO batch stock and excludes <Money amount={voidTarget?.total_amount} className="inline font-semibold text-foreground" /> from revenue while keeping the record visible as VOID.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmVoid} className="space-y-4 mt-2">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">Void Reason *</label>
              <Input
                required
                placeholder="e.g. Wrong drug dispensed, customer returned before leaving"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                className="text-xs"
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setVoidTarget(null)} disabled={voidBusy}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={voidBusy || !voidReason.trim()}>
                {voidBusy ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Ban className="h-4 w-4 mr-1" />}
                Confirm Void & Restore Stock
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════
   2. PRODUCT BATCHES (FEFO), PRICE HISTORY & BIDIRECTIONAL ADJUSTMENT MODAL
   ═══════════════════════════════════════════════════════════════ */
export function ProductBatchesAdjustModal({ product, open, onOpenChange, onUpdated }) {
  const [tab, setTab] = useState('batches')
  const [batches, setBatches] = useState([])
  const [priceHistory, setPriceHistory] = useState([])
  const [loading, setLoading] = useState(false)

  // Adjustment state
  const [direction, setDirection] = useState('remove')
  const [batchId, setBatchId] = useState('')
  const [reason, setReason] = useState('')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const today = getServerTodayStr()

  const loadDetails = useCallback(async () => {
    if (!product?.id || !supabase) return
    setLoading(true)
    try {
      const [bRes, phRes] = await Promise.all([
        supabase.from('product_batches').select('*').eq('product_id', product.id).order('expiry_date', { ascending: true }),
        supabase.from('price_history').select('*').eq('product_id', product.id).order('created_at', { ascending: false }).limit(20),
      ])
      if (!bRes.error && bRes.data) {
        setBatches(bRes.data)
        if (bRes.data.length > 0) {
          setBatchId((prev) => (prev && bRes.data.some((b) => b.id === prev) ? prev : bRes.data[0].id))
        } else {
          setBatchId('')
        }
      }
      if (!phRes.error && phRes.data) {
        setPriceHistory(phRes.data)
      }
    } catch {
      /* tables may not be migrated yet */
    } finally {
      setLoading(false)
    }
  }, [product?.id])

  useEffect(() => {
    if (open && product?.id) {
      setTab('batches')
      setDirection('remove')
      setReason('')
      setQty('')
      setNote('')
      setBatchId('')
      loadDetails()
    }
  }, [open, product?.id, loadDetails])

  const reasons = direction === 'remove' ? REMOVAL_REASONS : ADDITION_REASONS

  const handleAdjust = async (e) => {
    e.preventDefault()
    if (!product?.id || !supabase) return
    const numQty = parseInt(qty, 10)
    if (!batchId) {
      toast.error('Select a batch to adjust.')
      return
    }
    if (!reason) {
      toast.error('A mandatory reason is required for every stock adjustment.')
      return
    }
    if (!Number.isInteger(numQty) || numQty <= 0) {
      toast.error('Enter a whole number quantity greater than zero.')
      return
    }
    const signed = direction === 'remove' ? -numQty : numQty
    setBusy(true)
    try {
      const { error } = await supabase.rpc('adjust_product_stock', {
        p_product_id: product.id,
        p_batch_id: batchId,
        p_signed_quantity: signed,
        p_reason: reason,
        p_note: note.trim() || null,
      })
      if (error) {
        const msg = String(error.message || '')
        if (msg.includes('adjust_product_stock') || error.code === '42883') {
          throw new Error('Please run supabase/migrations/020_mvp_core_upgrade.sql in Supabase SQL Editor first.')
        }
        throw new Error(msg)
      }
      toast.success(`Stock ${direction === 'remove' ? 'removed' : 'added'} (${signed > 0 ? '+' : ''}${signed})`)
      setQty('')
      setReason('')
      setNote('')
      await loadDetails()
      onUpdated?.()
    } catch (err) {
      toast.error(err?.message || 'Stock adjustment failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-brand-700" />
            {product?.name || 'Product Batches & Adjustments'}
          </DialogTitle>
          <DialogDescription>
            FEFO batches (earliest expiry sells first), bidirectional stock adjustments &amp; price history
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 border-b pb-2">
          {[
            { id: 'batches', label: `Batches (${batches.length})`, icon: Layers },
            { id: 'adjust', label: 'Adjust Stock', icon: SlidersHorizontal },
            { id: 'prices', label: `Price History (${priceHistory.length})`, icon: History },
          ].map((t) => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer',
                  tab === t.id ? 'bg-brand-700 text-white' : 'bg-muted text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            )
          })}
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading batches…
          </div>
        ) : tab === 'batches' ? (
          <div className="space-y-2 mt-2">
            {batches.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">
                No individual batches recorded yet. Run migration <code>020_mvp_core_upgrade.sql</code> or click Receive Stock (+) to add batches.
              </p>
            ) : (
              batches.map((b) => {
                const status = classifyExpiry(b.expiry_date, today)
                return (
                  <div key={b.id} className="p-3 rounded-xl border border-border flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold font-mono">{b.batch_number}</div>
                      <div className="text-[11px] text-muted-foreground">
                        Cost {formatNaira(b.cost_price_at_purchase)} · Received {b.quantity_received}
                        {b.supplier_name ? ` · ${b.supplier_name}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-bold tabular-nums">{b.quantity_remaining} left</div>
                      <Badge
                        variant={status === 'expired' || status === 'critical' ? 'destructive' : 'outline'}
                        className={cn(
                          'text-[10px] mt-0.5',
                          status === 'warning' && 'border-amber-500/40 bg-amber-500/10 text-amber-700',
                          status === 'ok' && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
                        )}
                      >
                        {status === 'expired' ? 'EXPIRED · ' : ''}{b.expiry_date}
                      </Badge>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        ) : tab === 'adjust' ? (
          <form onSubmit={handleAdjust} className="space-y-3 mt-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => { setDirection('remove'); setReason('') }}
                className={cn(
                  'h-9 rounded-lg border text-xs font-semibold cursor-pointer',
                  direction === 'remove' ? 'border-red-600 bg-red-50 dark:bg-red-950/40 text-red-700' : 'border-border text-muted-foreground'
                )}
              >
                − Remove / Write-off
              </button>
              <button
                type="button"
                onClick={() => { setDirection('add'); setReason('') }}
                className={cn(
                  'h-9 rounded-lg border text-xs font-semibold cursor-pointer',
                  direction === 'add' ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700' : 'border-border text-muted-foreground'
                )}
              >
                ＋ Add Back / Surplus
              </button>
            </div>
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1">Batch *</label>
              <NativeSelect value={batchId} onChange={(e) => setBatchId(e.target.value)} className="text-xs">
                <option value="">Select batch…</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_number} · {b.quantity_remaining} left · exp {b.expiry_date}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1">Mandatory Reason *</label>
              <NativeSelect value={reason} onChange={(e) => setReason(e.target.value)} className="text-xs">
                <option value="">Select reason…</option>
                {reasons.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">Quantity *</label>
                <Input type="number" min="1" step="1" required value={qty} onChange={(e) => setQty(e.target.value)} className="text-xs" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">Note (optional)</label>
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Details…" className="text-xs" />
              </div>
            </div>
            <Button type="submit" disabled={busy || batches.length === 0} className="w-full bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold">
              {busy ? 'Saving…' : 'Save Stock Adjustment'}
            </Button>
          </form>
        ) : (
          <div className="space-y-2 mt-2">
            {priceHistory.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">No price edits recorded yet.</p>
            ) : (
              priceHistory.map((ph) => (
                <div key={ph.id} className="p-3 rounded-xl border border-border flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold">
                      Retail: {formatNaira(ph.old_selling_price)} → {formatNaira(ph.new_selling_price)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Cost: {formatNaira(ph.old_cost_price)} → {formatNaira(ph.new_cost_price)} · by {ph.changed_by_name}
                    </div>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {formatServerDate(ph.created_at, { day: 'numeric', month: 'short' })}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/* ═══════════════════════════════════════════════════════════════
   3. ACTIVITY LOG (AUDIT TRAIL) PANEL
   ═══════════════════════════════════════════════════════════════ */
export function ActivityLogPanel() {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [actionFilter, setActionFilter] = useState('ALL')

  const loadLog = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('activity_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(150)
      if (!error && data) setEntries(data)
    } catch {
      /* ignore if migration 020 not yet applied */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadLog()
  }, [loadLog])

  const filtered = useMemo(
    () => (actionFilter === 'ALL' ? entries : entries.filter((e) => e.action === actionFilter)),
    [entries, actionFilter]
  )

  return (
    <div className="flex flex-col gap-4 max-w-5xl mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1.5 flex-wrap">
          {['ALL', 'SALE', 'VOID', 'ADD_STOCK', 'ADJUST', 'PRICE', 'CLOSEOUT', 'STAFF', 'LOGIN'].map((act) => (
            <button
              key={act}
              type="button"
              onClick={() => setActionFilter(act)}
              className={cn(
                'px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer',
                actionFilter === act ? 'bg-brand-700 text-white border-brand-700' : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {act}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={loadLog} className="text-xs gap-1.5">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <Card className="p-4">
        {loading ? (
          <div className="py-12 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading audit trail…
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            No audit log entries found yet. Apply migration <code>020_mvp_core_upgrade.sql</code> to start recording all sales, voids, stock adjustments, price edits, and closeouts.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filtered.map((e) => (
              <div key={e.id} className="py-3 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px] font-bold">{e.action}</Badge>
                    <span className="text-xs font-semibold">{e.user_name}</span>
                    <span className="text-[11px] text-muted-foreground">on {e.table_affected}</span>
                  </div>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {formatServerDate(e.created_at, { day: 'numeric', month: 'short' })} · {formatServerTime(e.created_at)}
                  </span>
                </div>
                {(e.before_value || e.after_value) && (
                  <div className="text-[11px] font-mono text-muted-foreground break-all pl-1">
                    {e.before_value && <div>Before: {JSON.stringify(e.before_value)}</div>}
                    {e.after_value && <div>After: {JSON.stringify(e.after_value)}</div>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════
   4. MVP CHECKMATE DIAGNOSTIC PANEL (12 ISOLATED CHECKS)
   ═══════════════════════════════════════════════════════════════ */
export function MvpCheckmatePanel() {
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState(null)

  const runSuite = useCallback(async () => {
    setRunning(true)
    try {
      const res = await runEmmanuelMvpCheckmate()
      setReport(res)
    } finally {
      setRunning(false)
    }
  }, [])

  useEffect(() => {
    runSuite()
  }, [runSuite])

  return (
    <div className="flex flex-col gap-4 max-w-5xl mx-auto">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-5 w-5 text-brand-700" />
              Emmanuel Pharmacy — MVP Checkmate Suite
            </CardTitle>
            <CardDescription className="mt-1">
              Runs 12 isolated end-to-end invariant checks (FEFO, expiry exclusion, frozen cost, overpayment change due, void batch restoration, mandatory-reason adjustments, fuzzy duplicate guard, EOD float/expense reconciliation, day-lock, offline sync schema, and RBAC) without touching live Supabase data.
            </CardDescription>
          </div>
          {report && (
            <Badge
              variant={report.ok ? 'outline' : 'destructive'}
              className={cn('text-xs font-extrabold px-2.5 py-1 shrink-0', report.ok && 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700')}
            >
              {report.ok ? `ALL PASS (${report.passedCount}/${report.totalCount})` : `FAILED (${report.passedCount}/${report.totalCount})`}
            </Badge>
          )}
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3 pt-0">
          <span className="text-xs text-muted-foreground tabular-nums">
            {report ? `Completed in ${report.durationMs} ms` : 'Running verification suite…'}
          </span>
          <Button size="sm" disabled={running} onClick={runSuite} className="bg-brand-700 hover:bg-brand-800 text-white text-xs gap-1.5">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Re-run Checkmate
          </Button>
        </CardContent>
      </Card>

      {report && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {report.checks.map((c, idx) => (
            <Card key={c.id} className={cn('p-4 border-l-4', c.passed ? 'border-l-emerald-600' : 'border-l-red-600')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    {c.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-red-600 shrink-0" />
                    )}
                    <span>{idx + 1}. {c.name}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">{c.detail}</p>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground shrink-0">{c.ms}ms</span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
