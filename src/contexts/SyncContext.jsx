import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import {
  getOfflineQueue,
  addOrderToOfflineQueue,
  addPaymentToOfflineQueue,
  removeOrderFromOfflineQueue,
  removePaymentFromOfflineQueue,
  saveProductsToCache,
  getProductsFromCache,
} from '../utils/offlineQueue'

const SyncContext = createContext(null)

function parseNumericOrderNumber(raw) {
  if (Number.isInteger(raw) && raw > 0) return raw
  const digits = String(raw || '').replace(/\D/g, '')
  const parsed = parseInt(digits, 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : Math.floor(Date.now() % 100000)
}

export function SyncProvider({ children }) {
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [syncStatus, setSyncStatus] = useState(navigator.onLine ? 'synced' : 'offline')
  const [pendingCount, setPendingCount] = useState(0)
  const flushingRef = useRef(false)

  const refreshPendingCount = useCallback(() => {
    const { totalCount } = getOfflineQueue()
    setPendingCount(totalCount)
    if (totalCount > 0) {
      setSyncStatus('offline')
    }
  }, [])

  const checkSupabaseHealth = useCallback(async () => {
    if (!navigator.onLine || !supabase) {
      setIsOnline(false)
      const { totalCount } = getOfflineQueue()
      setPendingCount(totalCount)
      setSyncStatus('offline')
      return false
    }

    try {
      const { error } = await supabase.from('shop_settings').select('id').limit(1)
      const reachable = !error
      setIsOnline(reachable)

      const { totalCount } = getOfflineQueue()
      setPendingCount(totalCount)
      setSyncStatus(!reachable || totalCount > 0 ? 'offline' : 'synced')
      return reachable
    } catch {
      setIsOnline(false)
      const { totalCount } = getOfflineQueue()
      setPendingCount(totalCount)
      setSyncStatus('offline')
      return false
    }
  }, [])

  const flushOfflineQueue = useCallback(async () => {
    if (!supabase || flushingRef.current) return
    flushingRef.current = true

    try {
      const isHealthy = await checkSupabaseHealth()
      if (!isHealthy) return

      const { orders, payments } = getOfflineQueue()
      if (orders.length === 0 && payments.length === 0) {
        setSyncStatus('synced')
        setPendingCount(0)
        return
      }

      setSyncStatus('syncing')

      // 1. Flush Offline Orders with schema-exact integer order_number + required unit & cost_price
      for (const orderEntry of orders) {
        const { payload, offline_id } = orderEntry
        try {
          const { data: existing } = await supabase
            .from('orders')
            .select('id')
            .eq('receipt_ref', payload.receipt_ref)
            .maybeSingle()

          if (!existing) {
            let nextNum = parseNumericOrderNumber(payload.order_number)
            try {
              const { data: rpcNum } = await supabase.rpc('get_next_order_number')
              if (Number.isInteger(rpcNum) && rpcNum > 0) nextNum = rpcNum
            } catch {
              /* fall back to parsed numeric order_number */
            }

            const { data: insertedOrder, error: ordErr } = await supabase
              .from('orders')
              .insert({
                order_number: nextNum,
                receipt_ref: payload.receipt_ref,
                total_amount: Number(payload.total_amount) || 0,
                status: payload.status || 'waiting_for_payment',
                attendant_id: payload.attendant_id || null,
                attendant_name: payload.attendant_name || 'Staff',
                customer_name: payload.customer_name || null,
                customer_phone: payload.customer_phone || null,
                dispense_note: payload.dispense_note || null,
                created_at: payload.created_at || new Date().toISOString(),
              })
              .select('id')
              .single()

            if (ordErr) throw ordErr

            if (insertedOrder && Array.isArray(payload.items) && payload.items.length > 0) {
              const itemRows = payload.items.map((item) => ({
                order_id: insertedOrder.id,
                product_id: item.product_id || (typeof item.id === 'string' && item.id.length > 10 ? item.id : null),
                product_name: item.product_name || item.name,
                unit: item.unit || 'tab',
                quantity: Number(item.quantity) || 1,
                unit_price: Number(item.unit_price ?? item.selling_price) || 0,
                cost_price: Number(item.cost_price) || 0,
                total_price: (Number(item.unit_price ?? item.selling_price) || 0) * (Number(item.quantity) || 1),
              }))
              const { error: itemsErr } = await supabase.from('order_items').insert(itemRows)
              if (itemsErr) {
                // Clean up orphan header so next retry succeeds cleanly
                await supabase.from('orders').delete().eq('id', insertedOrder.id)
                throw itemsErr
              }
            }
          }

          removeOrderFromOfflineQueue(offline_id)
        } catch (err) {
          console.warn('Order queue sync retry needed for', offline_id, err)
        }
      }

      // 2. Flush Offline Payments using finalize_order_payment RPC (or schema-exact payment_breakdown JSONB fallback)
      for (const paymentEntry of payments) {
        const { payload, offline_id } = paymentEntry
        try {
          const breakdown =
            payload.payment_breakdown ||
            Object.fromEntries(
              [
                ['Cash', payload.cash_amount],
                ['POS 1', payload.pos1_amount],
                ['POS 2', payload.pos2_amount],
                ['Transfer', payload.transfer_amount],
                ['Credit', payload.credit_amount],
              ].filter(([, val]) => Number(val) > 0)
            )

          // Prefer atomic FEFO RPC from migration 020
          const { error: rpcErr } = await supabase.rpc('finalize_order_payment', {
            p_order_id: payload.order_id,
            p_payment_method: payload.payment_method,
            p_payment_breakdown: breakdown,
            p_is_credit: Boolean(payload.is_credit),
            p_customer_name: payload.customer_name || null,
            p_customer_phone: payload.customer_phone || null,
            p_cashier_name: payload.cashier_name || null,
          })

          if (rpcErr) {
            const msg = String(rpcErr.message || '')
            const rpcMissing = msg.includes('finalize_order_payment') || rpcErr.code === '42883'
            if (!rpcMissing) {
              // If already paid, clear from queue; otherwise keep for retry
              if (msg.toLowerCase().includes('already paid')) {
                removePaymentFromOfflineQueue(offline_id)
                continue
              }
              throw rpcErr
            }

            // Legacy fallback (pre-020 DB): only send columns guaranteed to exist on public.orders
            const updatePayload = {
              status: 'paid',
              payment_method: payload.payment_method,
              payment_breakdown: breakdown,
              is_credit: Boolean(payload.is_credit),
              paid_at: payload.paid_at || new Date().toISOString(),
            }
            if (payload.customer_name) updatePayload.customer_name = payload.customer_name
            if (payload.customer_phone) updatePayload.customer_phone = payload.customer_phone

            const { error: payErr } = await supabase
              .from('orders')
              .update(updatePayload)
              .eq('id', payload.order_id)

            if (payErr) throw payErr
          }

          removePaymentFromOfflineQueue(offline_id)
        } catch (err) {
          console.warn('Payment queue sync retry needed for', offline_id, err)
        }
      }

      const remaining = getOfflineQueue()
      setPendingCount(remaining.totalCount)
      setSyncStatus(remaining.totalCount === 0 ? 'synced' : 'offline')
    } catch (err) {
      console.error('Offline queue sync failed:', err)
      refreshPendingCount()
    } finally {
      flushingRef.current = false
    }
  }, [checkSupabaseHealth, refreshPendingCount])

  const queueOfflineOrder = useCallback(
    (orderPayload) => {
      const entry = addOrderToOfflineQueue(orderPayload)
      refreshPendingCount()
      setSyncStatus('offline')
      return entry
    },
    [refreshPendingCount]
  )

  const queueOfflinePayment = useCallback(
    (paymentPayload) => {
      const entry = addPaymentToOfflineQueue(paymentPayload)
      refreshPendingCount()
      setSyncStatus('offline')
      return entry
    },
    [refreshPendingCount]
  )

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      flushOfflineQueue()
    }
    const handleOffline = () => {
      setIsOnline(false)
      setSyncStatus('offline')
      refreshPendingCount()
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    checkSupabaseHealth().then((healthy) => {
      if (healthy) flushOfflineQueue()
    })

    const interval = setInterval(() => {
      if (document.hidden) return
      if (navigator.onLine) {
        const { totalCount } = getOfflineQueue()
        if (totalCount > 0) flushOfflineQueue()
        else checkSupabaseHealth()
      } else {
        setIsOnline(false)
        setSyncStatus('offline')
        refreshPendingCount()
      }
    }, 15000)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      clearInterval(interval)
    }
  }, [checkSupabaseHealth, flushOfflineQueue, refreshPendingCount])

  return (
    <SyncContext.Provider
      value={{
        isOnline,
        syncStatus,
        pendingCount,
        queueOfflineOrder,
        queueOfflinePayment,
        flushOfflineQueue,
        saveProductsToCache,
        getProductsFromCache,
        checkSupabaseHealth,
        refreshPendingCount,
      }}
    >
      {children}
    </SyncContext.Provider>
  )
}

export function useSync() {
  const context = useContext(SyncContext)
  if (!context) {
    throw new Error('useSync must be used within a SyncProvider')
  }
  return context
}
