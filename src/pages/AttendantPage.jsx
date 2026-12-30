import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useCart } from '../hooks/useCart'
import { useSync } from '../contexts/SyncContext'
import { supabase } from '../lib/supabase'
import SellingDesk from '../components/SellingDesk'
import AppShell from '../components/AppShell'
import { Skeleton } from '../components/ui/skeleton'
import { syncServerTime, getServerTodayStr } from '../utils/serverTime'
import { sanitizeUnit, roundMoney } from '../lib/mvpEngine'
import { toast } from 'sonner'

const MOCK_PRODUCTS = [
  { id: '1', name: 'Paracetamol 500mg', brand: 'Emzor', category: 'Analgesic', unit: 'tab', selling_price: 50, stock_quantity: 240, expiry_date: '2027-08-31' },
  { id: '2', name: 'Amoxicillin 500mg', brand: 'Fidson', category: 'Antibiotic', unit: 'cap', selling_price: 120, stock_quantity: 8, expiry_date: '2026-09-30' },
  { id: '3', name: 'Artemether / Lumefantrine', brand: 'Novartis · Coartem', category: 'Antimalarial', unit: 'pack', selling_price: 1800, stock_quantity: 45, expiry_date: '2028-05-31' },
  { id: '4', name: 'Vitamin C 1000mg', brand: 'Emzor', category: 'Supplement', unit: 'tab', selling_price: 30, stock_quantity: 500, expiry_date: '2027-11-30' },
  { id: '5', name: 'Metformin 500mg', brand: 'Swiss Pharma', category: 'Antidiabetic', unit: 'tab', selling_price: 80, stock_quantity: 15, expiry_date: '2026-12-31' },
  { id: '6', name: 'ORS Sachet', brand: 'Generic', category: 'Rehydration', unit: 'sachet', selling_price: 100, stock_quantity: 120, expiry_date: '2027-06-30' },
]

export default function AttendantPage() {
  const { user, fullName, username } = useAuth()
  const { saveProductsToCache, getProductsFromCache, queueOfflineOrder, pendingCount } = useSync()
  const cart = useCart()

  const [products, setProducts] = useState([])
  const [loadingProducts, setLoadingProducts] = useState(false)
  const [dayLocked, setDayLocked] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [completedOrderNumber, setCompletedOrderNumber] = useState(null)
  const [isOfflinePendingOrder, setIsOfflinePendingOrder] = useState(false)

  // RBAC: Never fetch or cache cost_price on the Attendant desk
  const fetchProducts = useCallback(
    async (showLoading = false) => {
      if (showLoading) setLoadingProducts(true)
      try {
        if (supabase && navigator.onLine) {
          let all = []
          let from = 0
          const pageSize = 1000
          while (true) {
            const { data, error } = await supabase
              .from('products')
              .select('id, name, brand, category, unit, selling_price, stock_quantity, low_stock_threshold, expiry_date, barcode')
              .order('name')
              .range(from, from + pageSize - 1)
            if (error || !data || data.length === 0) break
            all.push(...data)
            if (data.length < pageSize) break
            from += pageSize
          }
          if (all.length > 0) {
            setProducts(all)
            saveProductsToCache(all)
            if (showLoading) setLoadingProducts(false)
            return
          }
        }
      } catch (err) {
        console.warn('Network error loading products, falling back to cache:', err)
      }

      const cached = getProductsFromCache()
      if (cached && cached.length > 0) {
        // Strip both cost_price and cost defensively and normalize shape in case another role wrote cache
        setProducts(
          cached.map(({ cost_price: _cp, cost: _c, ...safe }) => ({
            ...safe,
            selling_price: safe.selling_price ?? safe.price ?? 0,
            stock_quantity: safe.stock_quantity ?? safe.stock ?? 0,
            low_stock_threshold: safe.low_stock_threshold ?? safe.lowLevel ?? 15,
            expiry_date: safe.expiry_date ?? safe.expiry ?? null,
          }))
        )
      } else {
        setProducts(MOCK_PRODUCTS)
      }
      if (showLoading) setLoadingProducts(false)
    },
    [saveProductsToCache, getProductsFromCache]
  )

  const checkDayLock = useCallback(async () => {
    if (!supabase || !navigator.onLine) return
    try {
      const today = getServerTodayStr()
      const { data } = await supabase
        .from('day_closes')
        .select('id')
        .eq('close_date', today)
        .limit(1)
      setDayLocked(Boolean(data && data.length > 0))
    } catch {
      /* ignore */
    }
  }, [])

  useEffect(() => {
    syncServerTime().finally(() => {
      checkDayLock()
      fetchProducts(true)
    })
  }, [fetchProducts, checkDayLock])

  const handleSendToCashier = async (dispenseNote = null) => {
    if (cart.items.length === 0) return
    if (dayLocked) {
      toast.error('Today is closed and locked. No new sales can be recorded.')
      return
    }
    setSubmitting(true)
    setIsOfflinePendingOrder(false)

    const todayCompact = getServerTodayStr().replace(/-/g, '')
    let orderNum = Math.floor(100 + Math.random() * 900)
    const receiptRef = `EP-${todayCompact}-${String(Date.now()).slice(-4)}${Math.floor(Math.random() * 10)}`
    const attendantName = fullName || username || 'Attendant'

    try {
      if (supabase && navigator.onLine) {
        // Re-verify day lock before writing
        const { data: lockRows } = await supabase
          .from('day_closes')
          .select('id')
          .eq('close_date', getServerTodayStr())
          .limit(1)
        if (lockRows && lockRows.length > 0) {
          setDayLocked(true)
          toast.error('Today has been closed and locked. Order blocked.')
          setSubmitting(false)
          return
        }

        const { data: numData, error: numError } = await supabase.rpc('get_next_order_number')
        if (!numError && numData) {
          orderNum = numData
        }

        const insertBody = {
          order_number: orderNum,
          receipt_ref: receiptRef,
          attendant_id: user?.id || null,
          attendant_name: attendantName,
          total_amount: roundMoney(cart.totalAmount),
          is_credit: false,
          customer_name: null,
          customer_phone: null,
          status: 'waiting_for_payment',
        }
        if (dispenseNote) insertBody.dispense_note = dispenseNote

        let { data: orderData, error: orderErr } = await supabase
          .from('orders')
          .insert(insertBody)
          .select()
          .single()

        // Graceful fallback if dispense_note column isn't migrated yet
        if (orderErr && dispenseNote && String(orderErr.message || '').includes('dispense_note')) {
          delete insertBody.dispense_note
          const retry = await supabase.from('orders').insert(insertBody).select().single()
          orderData = retry.data
          orderErr = retry.error
        }

        if (!orderErr && orderData) {
          const itemsToInsert = cart.items.map((item) => {
            const unitPrice = roundMoney(item.selling_price || item.price)
            return {
              order_id: orderData.id,
              product_id: typeof item.id === 'string' && item.id.length > 10 ? item.id : null,
              product_name: item.name,
              unit: sanitizeUnit(item.unit),
              unit_price: unitPrice,
              quantity: item.quantity,
              total_price: roundMoney(unitPrice * item.quantity),
            }
          })

          const { error: itemsErr } = await supabase.from('order_items').insert(itemsToInsert)
          if (itemsErr) {
            await supabase.from('orders').delete().eq('id', orderData.id)
            throw itemsErr
          }

          setCompletedOrderNumber(orderNum)
          cart.clearCart()
          setSubmitting(false)
          fetchProducts()
          toast.success(`Order #${orderNum} sent to cashier queue`)
          return
        }
      }
    } catch (err) {
      console.warn('Network error during order creation, falling back to offline queue:', err)
    }

    // Schema-exact Offline Queue Fallback (integer order_number + required unit)
    const offlineOrderNum = 9000 + (pendingCount || 0) + 1
    const offlineOrderPayload = {
      order_number: offlineOrderNum,
      receipt_ref: receiptRef,
      attendant_id: user?.id || null,
      attendant_name: attendantName,
      total_amount: roundMoney(cart.totalAmount),
      dispense_note: dispenseNote || null,
      status: 'waiting_for_payment',
      created_at: new Date().toISOString(),
      items: cart.items.map((i) => ({
        product_id: i.id,
        product_name: i.name,
        unit: sanitizeUnit(i.unit),
        quantity: i.quantity,
        unit_price: roundMoney(i.selling_price || i.price),
      })),
    }

    if (queueOfflineOrder) queueOfflineOrder(offlineOrderPayload)
    setCompletedOrderNumber(offlineOrderNum)
    setIsOfflinePendingOrder(true)
    cart.clearCart()
    setSubmitting(false)
    toast.info(`Order #${offlineOrderNum} saved offline — will sync automatically`)
  }

  const handleStartNewSale = () => {
    setCompletedOrderNumber(null)
  }

  return (
    <AppShell
      activeTab="sell"
      onTabChange={(key) => {
        if (key === 'sell') handleStartNewSale()
      }}
      onOpenCommandPalette={() => {
        const el = document.getElementById('selling-desk-search-input')
        if (el) el.focus()
      }}
      onOpenNotifications={() => {
        toast.info(dayLocked ? 'Trading day is closed and locked.' : 'All stock counts are synced.')
      }}
      pageTitle="New Sale"
      role="attendant"
    >
      <div className="w-full max-w-4xl mx-auto min-w-0 overflow-x-hidden">
        {loadingProducts ? (
          <div className="space-y-3">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-8 w-3/4" />
            <div className="space-y-2">
              {[...Array(6)].map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          </div>
        ) : (
          <SellingDesk
            products={products}
            cart={cart}
            onSendToCashier={handleSendToCashier}
            submitting={submitting}
            confirmedOrder={completedOrderNumber}
            isOfflineOrder={isOfflinePendingOrder}
            onStartNewSale={handleStartNewSale}
            attendantName={fullName || username}
            dayLocked={dayLocked}
            bottomPaddingClass="pb-20 lg:pb-4"
          />
        )}
      </div>
    </AppShell>
  )
}
