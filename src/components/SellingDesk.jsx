import { useState, useMemo, useEffect } from 'react'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Badge } from './ui/badge'
import { Card, CardContent } from './ui/card'
import Money from './ui/money'
import { cn } from '../lib/utils'
import { toast } from 'sonner'
import { isDateExpired, sanitizeUnit } from '../lib/mvpEngine'
import { getServerTodayStr } from '../utils/serverTime'
import {
  Search,
  ScanBarcode,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  ChevronRight,
  ChevronLeft,
  ArrowRight,
  Check,
  Loader2,
  PackageOpen,
  Lock,
  FileText,
} from 'lucide-react'

export default function SellingDesk({
  products = [],
  cart,
  onSendToCashier,
  submitting = false,
  confirmedOrder = null,
  isOfflineOrder = false,
  onStartNewSale,
  attendantName = '',
  dayLocked = false,
  bottomPaddingClass = 'pb-20 lg:pb-4',
}) {
  const [view, setView] = useState('sell')
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [displayLimit, setDisplayLimit] = useState(50)
  const [dispenseNote, setDispenseNote] = useState('')
  const [showNoteInput, setShowNoteInput] = useState(false)

  const todayISO = getServerTodayStr()

  useEffect(() => {
    if (confirmedOrder) {
      setView('confirmation')
      setDispenseNote('')
      setShowNoteInput(false)
    }
  }, [confirmedOrder])

  useEffect(() => {
    setDisplayLimit(50)
  }, [searchQuery, categoryFilter])

  // Only products with price > 0 are sellable (show in-stock by default, or all products if searching)
  const sellableProducts = useMemo(() => {
    return (products || []).filter((p) => {
      if (!p || p.active === false) return false
      const stock = p.stock_quantity !== undefined ? p.stock_quantity : p.stock || 0
      const price = p.selling_price !== undefined ? p.selling_price : p.price || 0
      if (price <= 0) return false
      return stock > 0 || searchQuery.trim().length > 0
    })
  }, [products, searchQuery])

  // Dynamic category chips derived from actual inventory
  const categories = useMemo(() => {
    const counts = new Map()
    for (const p of products || []) {
      const cat = String(p?.category || '').trim()
      if (cat && cat.toLowerCase() !== 'general') {
        counts.set(cat, (counts.get(cat) || 0) + 1)
      }
    }
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([cat]) => cat)
    return ['all', ...sorted]
  }, [products])

  // Barcode auto-scan — strictly blocks expired & out-of-stock medications and locked days
  useEffect(() => {
    if (!searchQuery.trim()) return
    const q = searchQuery.trim()
    const matched = sellableProducts.find((p) => p.barcode && p.barcode === q)
    if (!matched) return

    if (dayLocked) {
      toast.error('Today is closed and locked. No new sales can be started.')
      setSearchQuery('')
      return
    }

    const stock = matched.stock_quantity !== undefined ? matched.stock_quantity : matched.stock || 0
    const exp = matched.expiry_date || matched.expiry
    if (exp && isDateExpired(exp, todayISO)) {
      toast.error(`Blocked: ${matched.name} is EXPIRED (${exp}) and cannot be dispensed.`)
      setSearchQuery('')
      return
    }
    if (stock <= 0) {
      toast.error(`${matched.name} is out of stock.`)
      setSearchQuery('')
      return
    }

    cart.addItem({
      id: matched.id,
      name: matched.name,
      brand: matched.brand,
      unit: sanitizeUnit(matched.unit || matched.unitChain),
      selling_price: matched.selling_price || matched.price || 0,
      cost_price: matched.cost_price || matched.cost || 0,
      expiry_date: exp || null,
      stock_quantity: stock,
    })
    setSearchQuery('')
  }, [searchQuery, sellableProducts, cart, dayLocked, todayISO])

  const filteredProducts = useMemo(() => {
    let list = sellableProducts
    if (categoryFilter && categoryFilter !== 'all') {
      list = list.filter((p) => (p.category || '').toLowerCase() === categoryFilter.toLowerCase())
    }
    if (!searchQuery.trim()) return list
    const q = searchQuery.toLowerCase().trim()
    return list.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q))
    )
  }, [sellableProducts, searchQuery, categoryFilter])

  const visibleProducts = useMemo(() => filteredProducts.slice(0, displayLimit), [filteredProducts, displayLimit])

  const handleResetSale = () => {
    setView('sell')
    setSearchQuery('')
    setDispenseNote('')
    setShowNoteInput(false)
    if (onStartNewSale) onStartNewSale()
  }

  const handleSend = () => {
    if (dayLocked) {
      toast.error('Today is closed and locked. No further sales can be sent.')
      return
    }
    if (onSendToCashier) {
      onSendToCashier(dispenseNote.trim() || null)
    }
  }

  /* ─── VIEW: CONFIRMATION ─── */
  if (view === 'confirmation') {
    return (
      <Card className="w-full border-0 shadow-xl bg-[#1F45B8] text-white rounded-2xl overflow-hidden">
        <CardContent className="p-6 sm:p-10 flex flex-col items-center justify-center min-h-[420px]">
          <div className="my-auto py-8 text-center flex flex-col items-center max-w-md mx-auto">
            <div className="w-20 h-20 rounded-full bg-white/20 backdrop-blur flex items-center justify-center mb-5 shadow-xl border border-white/20">
              <Check className="h-10 w-10 text-white" strokeWidth={3} />
            </div>

            <Badge variant="outline" className="border-white/30 bg-white/10 text-white text-[10px] font-bold tracking-widest uppercase mb-3">
              {isOfflineOrder ? 'Saved locally (offline)' : 'Sent to cashier queue'}
            </Badge>

            <h1 className="text-3xl sm:text-4xl font-bold text-white tracking-tight mb-3 tabular-nums">
              Order #{confirmedOrder}
            </h1>

            <p className="text-sm text-white/80 max-w-xs mt-2 leading-relaxed">
              Customer can proceed to cashier desk to make payment.
              {attendantName && (
                <span className="block mt-1.5 text-xs text-white/70">Recorded under <strong>{attendantName}</strong></span>
              )}
            </p>
          </div>

          <div className="w-full max-w-md pt-4">
            <Button
              onClick={handleResetSale}
              variant="secondary"
              size="xl"
              className="w-full bg-white text-[#1F45B8] hover:bg-white/90 font-bold"
              id="selling-desk-new-sale-button"
            >
              <Plus className="h-5 w-5" />
              Start New Sale
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  /* ─── VIEW: CART (Mobile) ─── */
  if (view === 'cart') {
    return (
      <Card className="w-full rounded-2xl border shadow-xs">
        <CardContent className="p-4 sm:p-6 flex flex-col min-h-[460px]">
          <div className="flex items-center justify-between pb-4 mb-4 border-b">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon-sm" onClick={() => setView('sell')} id="selling-desk-back-button" aria-label="Back to products">
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <div>
                <h2 className="text-base font-semibold text-foreground">Cart overview</h2>
                <p className="text-xs text-muted-foreground">{cart.totalItems} item{cart.totalItems === 1 ? '' : 's'}</p>
              </div>
            </div>
            {cart.totalItems > 0 && (
              <Button variant="ghost" size="sm" className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/20" onClick={() => cart.clearCart()}>
                Clear cart
              </Button>
            )}
          </div>

          <div className="space-y-2 overflow-y-auto max-h-[calc(100dvh-340px)] flex-1 custom-scroll">
            {cart.items.length === 0 ? (
              <div className="py-16 text-center border border-dashed rounded-xl p-6">
                <ShoppingCart className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
                <p className="text-sm font-medium text-foreground">Cart is empty</p>
                <p className="text-xs text-muted-foreground mt-1 mb-4">Scan or search to add items</p>
                <Button variant="outline" size="sm" onClick={() => setView('sell')}>
                  Add items
                </Button>
              </div>
            ) : (
              cart.items.map((item) => (
                <div key={item.id} className="p-3 rounded-xl border bg-card hover:bg-muted/30 transition-colors flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium text-sm text-foreground truncate">{item.name}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {item.brand || 'Generic'} · <Money amount={item.selling_price || item.price || 0} className="text-foreground font-medium" /> / {sanitizeUnit(item.unit)}
                    </p>

                    <div className="flex items-center gap-1.5 mt-2.5">
                      <Button variant="outline" size="icon-sm" onClick={() => cart.updateQuantity(item.id, -1)} aria-label="Decrease quantity">
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="font-semibold text-xs text-foreground min-w-[24px] text-center tabular-nums">
                        {item.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={item.stock_quantity !== undefined && item.quantity >= item.stock_quantity}
                        onClick={() => cart.updateQuantity(item.id, 1)}
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col items-end justify-between self-stretch gap-2">
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600" onClick={() => cart.removeItem(item.id)} aria-label="Remove item">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <Money amount={(item.selling_price || item.price || 0) * item.quantity} className="font-semibold text-sm text-foreground" />
                  </div>
                </div>
              ))
            )}
          </div>

          {cart.items.length > 0 && (
            <div className="pt-4 border-t mt-3 space-y-3">
              <div>
                <button
                  type="button"
                  onClick={() => setShowNoteInput((v) => !v)}
                  className="text-xs font-medium text-brand-700 dark:text-brand-400 flex items-center gap-1.5 hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {showNoteInput ? 'Hide dispense / dosage note' : '+ Add dispense / dosage note (optional)'}
                </button>
                {showNoteInput && (
                  <Input
                    type="text"
                    value={dispenseNote}
                    onChange={(e) => setDispenseNote(e.target.value)}
                    placeholder="e.g. 2 tabs 3x daily after meals"
                    className="mt-2 h-9 text-xs"
                  />
                )}
              </div>

              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-medium text-muted-foreground">Total amount</span>
                <Money amount={cart.totalAmount} className="text-xl font-semibold text-foreground" />
              </div>

              <Button
                onClick={handleSend}
                disabled={submitting || dayLocked}
                size="xl"
                className="w-full"
                id="selling-desk-send-cashier-button"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Send to Cashier
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  /* ─── VIEW: PRODUCT LIST ─── */
  return (
    <div className={cn('w-full flex flex-col gap-4 min-w-0 overflow-x-hidden', bottomPaddingClass)}>
      {dayLocked && (
        <div className="p-3.5 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive flex items-center gap-2.5 text-xs font-medium">
          <Lock className="h-4 w-4 shrink-0" />
          <span>Today ({todayISO}) has been closed and locked. No new sales can be recorded until the next trading day.</span>
        </div>
      )}

      <div className="w-full flex flex-col lg:flex-row gap-6 min-w-0">
        {/* LEFT PANE: Search + Categories + Products List */}
        <div className="flex-1 min-w-0 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="flex-1 relative min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                type="text"
                placeholder="Search drug name, brand or scan barcode"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={dayLocked}
                className="h-11 pl-10 text-sm rounded-lg border-input bg-card shadow-2xs"
                id="selling-desk-search-input"
              />
            </div>

            <Button
              variant="outline"
              size="icon"
              disabled={dayLocked}
              className="shrink-0 h-11 w-11 rounded-lg border-input shadow-2xs"
              onClick={() => {
                const el = document.getElementById('selling-desk-search-input')
                if (el) el.focus()
              }}
              aria-label="Scan barcode"
            >
              <ScanBarcode className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>

          <div className="relative">
            <div className="flex gap-2 overflow-x-auto scrollbar-none py-1 px-1 -mx-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={cn(
                    'rounded-full border px-3 h-8 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0',
                    categoryFilter === cat
                      ? 'bg-brand-700 text-white border-brand-700 shadow-2xs'
                      : 'bg-transparent border-border text-muted-foreground hover:text-foreground hover:bg-muted'
                  )}
                >
                  {cat === 'all' ? 'All categories' : cat}
                </button>
              ))}
            </div>
            <div className="absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-background to-transparent pointer-events-none" />
          </div>

          <div className="flex justify-end px-1">
            <span className="text-[13px] text-muted-foreground">
              {filteredProducts.length} product{filteredProducts.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="overflow-y-auto max-h-[calc(100dvh-320px)] lg:max-h-[calc(100dvh-220px)] custom-scroll rounded-2xl border border-border bg-card divide-y divide-border/70 surface-card">
            {products.length === 0 ? (
              <div className="py-16 text-center p-6 flex flex-col items-center justify-center">
                <Loader2 className="h-8 w-8 text-brand-700 animate-spin mb-3" />
                <p className="text-sm font-semibold text-foreground">Loading pharmacy inventory...</p>
                <p className="text-[13px] text-muted-foreground mt-1">Fetching live products from database...</p>
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="py-16 text-center p-6">
                <PackageOpen className="h-8 w-8 mx-auto text-muted-foreground mb-3 stroke-[1.5]" />
                <p className="text-sm font-medium text-foreground">No matching products found</p>
                <p className="text-[13px] text-muted-foreground mt-1">
                  {searchQuery.trim() ? `No drugs matching "${searchQuery}"` : 'All products have price ₦0.'}
                </p>
              </div>
            ) : (
              <>
                {visibleProducts.map((product) => {
                  const stock = product.stock_quantity !== undefined ? product.stock_quantity : product.stock || 0
                  const lowLevel = product.low_stock_threshold || product.lowLevel || 15
                  const isLow = stock <= lowLevel
                  const price = product.selling_price || product.price || 0
                  const unit = sanitizeUnit(product.unit || product.unitChain)
                  const exp = product.expiry_date || product.expiry
                  const isExpired = exp ? isDateExpired(exp, todayISO) : false
                  const expDate = exp ? new Date(`${String(exp).slice(0, 10)}T00:00:00`) : null
                  const expLabel =
                    expDate && !Number.isNaN(expDate.getTime())
                      ? `Exp ${String(expDate.getMonth() + 1).padStart(2, '0')}/${String(expDate.getFullYear()).slice(2)}`
                      : ''

                  const cartItem = cart.items.find((i) => i.id === product.id)
                  const isAtStockLimit = cartItem && stock > 0 && cartItem.quantity >= stock
                  const isUnsellable = dayLocked || stock === 0 || isExpired || isAtStockLimit

                  return (
                    <div
                      key={product.id}
                      className={cn(
                        'grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 px-4 min-h-[68px] py-2.5 hover:bg-muted/45 transition-colors min-w-0',
                        cartItem && 'bg-[#EDF2FE]/55 dark:bg-[#1F45B8]/10'
                      )}
                    >
                      <div className="min-w-0 pr-1">
                        <p className="text-[14px] font-medium text-foreground truncate leading-snug" title={product.name}>{product.name}</p>
                        <p className="text-[12px] text-muted-foreground truncate mt-0.5">
                          {product.brand || 'Generic'}
                          {product.category && product.category !== 'General' ? ` · ${product.category}` : ''}
                          {expLabel ? ` · ${expLabel}` : ''}
                          <span className={cn(
                            'sm:hidden font-medium',
                            isExpired || stock === 0 ? ' text-red-600 dark:text-red-400' : isLow ? ' text-amber-700 dark:text-amber-400' : ''
                          )}>
                            {' · '}{isExpired ? 'Expired' : stock === 0 ? 'Out' : `${stock} left`}
                          </span>
                        </p>
                      </div>

                      <div className="text-right shrink-0 px-1.5">
                        <Money amount={price} className="text-[14px] font-semibold text-foreground whitespace-nowrap" />
                      </div>

                      <div className="shrink-0 px-1 hidden sm:block">
                        <Badge
                          variant={isExpired ? 'destructive' : stock === 0 ? 'destructive' : isLow ? 'warning' : 'success'}
                          className="text-[11px] font-medium tabular-nums"
                        >
                          {isExpired ? 'Expired' : stock === 0 ? 'Out of stock' : `${stock} in stock`}
                        </Badge>
                      </div>

                      <div className="shrink-0">
                        <Button
                          size="sm"
                          disabled={isUnsellable}
                          onClick={() =>
                            cart.addItem({
                              id: product.id,
                              name: product.name,
                              brand: product.brand,
                              unit,
                              selling_price: price,
                              cost_price: product.cost_price || product.cost || 0,
                              expiry_date: exp || null,
                              stock_quantity: stock,
                            })
                          }
                          id={`selling-desk-add-${product.id}`}
                          className={cn(
                            'h-9 px-3 rounded-xl font-medium',
                            isUnsellable && 'opacity-50 cursor-not-allowed bg-muted text-muted-foreground hover:bg-muted shadow-none'
                          )}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>
                            {isExpired ? 'Expired' : stock === 0 ? 'Out' : isAtStockLimit ? `Max (${cartItem.quantity})` : cartItem ? `Add (${cartItem.quantity})` : 'Add'}
                          </span>
                        </Button>
                      </div>
                    </div>
                  )
                })}

                {filteredProducts.length > visibleProducts.length && (
                  <div className="py-3 text-center">
                    <Button variant="ghost" size="sm" onClick={() => setDisplayLimit((prev) => prev + 50)} className="text-[13px] text-muted-foreground">
                      Load more ({visibleProducts.length} of {filteredProducts.length})
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* RIGHT PANE: DESKTOP PERSISTENT CART (380px) */}
        <div className="hidden lg:flex w-[380px] shrink-0 flex-col rounded-2xl border border-border bg-card surface-card min-h-[500px]">
          <div className="p-4 border-b flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-foreground">Cart</h2>
              <p className="text-[13px] text-muted-foreground">{cart.totalItems} item{cart.totalItems === 1 ? '' : 's'}</p>
            </div>
            {cart.totalItems > 0 && (
              <Button variant="ghost" size="sm" className="text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/20" onClick={() => cart.clearCart()}>
                Clear cart
              </Button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2.5 custom-scroll max-h-[calc(100dvh-340px)]">
            {cart.items.length === 0 ? (
              <div className="py-20 text-center border border-dashed rounded-lg p-6">
                <ShoppingCart className="h-8 w-8 mx-auto text-muted-foreground mb-3 stroke-[1.5]" />
                <p className="text-sm font-medium text-foreground">Cart is empty</p>
                <p className="text-[13px] text-muted-foreground mt-1">Scan or search to add items</p>
              </div>
            ) : (
              cart.items.map((item) => (
                <div key={item.id} className="p-3 rounded-lg border border-border bg-card hover:bg-muted/30 transition-colors flex items-start justify-between gap-3 shadow-2xs">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium text-sm text-foreground truncate" title={item.name}>{item.name}</h3>
                    <p className="text-[13px] text-muted-foreground mt-0.5">
                      {item.brand || 'Generic'} · <Money amount={item.selling_price || item.price || 0} className="text-foreground font-medium" /> / {sanitizeUnit(item.unit)}
                    </p>

                    <div className="flex items-center gap-2 mt-2">
                      <Button variant="outline" size="icon-sm" onClick={() => cart.updateQuantity(item.id, -1)} aria-label="Decrease quantity" className="h-7 w-7">
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="font-semibold text-xs text-foreground min-w-[24px] text-center tabular-nums">
                        {item.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={item.stock_quantity !== undefined && item.quantity >= item.stock_quantity}
                        onClick={() => cart.updateQuantity(item.id, 1)}
                        aria-label="Increase quantity"
                        className="h-7 w-7"
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col items-end justify-between self-stretch gap-2">
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-red-600 h-6 w-6" onClick={() => cart.removeItem(item.id)} aria-label="Remove item">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <Money amount={(item.selling_price || item.price || 0) * item.quantity} className="font-semibold text-sm text-foreground" />
                  </div>
                </div>
              ))
            )}
          </div>

          {cart.items.length > 0 && (
            <div className="p-4 border-t space-y-3 bg-muted/20 rounded-b-xl">
              <div>
                <button
                  type="button"
                  onClick={() => setShowNoteInput((v) => !v)}
                  className="text-xs font-medium text-brand-700 dark:text-brand-400 flex items-center gap-1.5 hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {showNoteInput ? 'Hide dispense note' : '+ Add dispense / dosage note'}
                </button>
                {showNoteInput && (
                  <Input
                    type="text"
                    value={dispenseNote}
                    onChange={(e) => setDispenseNote(e.target.value)}
                    placeholder="e.g. 2 tabs 3x daily after meals"
                    className="mt-2 h-9 text-xs bg-card"
                  />
                )}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Total amount</span>
                <Money amount={cart.totalAmount} className="text-xl font-semibold text-foreground" />
              </div>

              <Button
                onClick={handleSend}
                disabled={submitting || dayLocked}
                size="lg"
                className="w-full bg-brand-700 hover:bg-brand-800 text-white font-medium shadow-2xs"
                id="selling-desk-send-cashier-button"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Send to Cashier
                    <ArrowRight className="h-4 w-4 ml-1.5" />
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* MOBILE STICKY CART BAR (<1024px) */}
      <div className="lg:hidden fixed bottom-16 left-0 right-0 z-40 px-4 flex justify-center pointer-events-none">
        <Card className="w-full max-w-xl border border-border bg-card/95 backdrop-blur-md shadow-lg pointer-events-auto rounded-xl">
          <CardContent className="p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="relative">
                <ShoppingCart className="h-5 w-5 text-muted-foreground" />
                {cart.totalItems > 0 && (
                  <span className="absolute -top-2 -right-2 bg-red-600 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                    {cart.totalItems}
                  </span>
                )}
              </div>
              <div>
                <p className="text-[13px] text-muted-foreground">
                  {cart.totalItems === 0 ? 'Cart empty' : `${cart.totalItems} item${cart.totalItems === 1 ? '' : 's'}`}
                </p>
                {cart.totalAmount > 0 && (
                  <Money amount={cart.totalAmount} className="text-sm font-semibold text-foreground" />
                )}
              </div>
            </div>

            <Button
              onClick={() => setView('cart')}
              disabled={cart.totalItems === 0 || dayLocked}
              size="sm"
              className="bg-brand-700 hover:bg-brand-800 text-white font-medium"
              id="selling-desk-view-cart-button"
            >
              View cart
              <ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
