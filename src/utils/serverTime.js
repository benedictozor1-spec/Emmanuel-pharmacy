import { supabase } from '../lib/supabase.js'

let timeOffsetMs = 0

/**
 * Synchronizes client clock with Supabase database server timestamp.
 * Never falls back to stale historical table rows (which would corrupt the app clock).
 */
export async function syncServerTime() {
  if (!supabase) return
  try {
    const start = Date.now()
    const { data, error } = await supabase.rpc('get_server_time')
    if (!error && data) {
      const serverMs = new Date(data).getTime()
      if (Number.isFinite(serverMs)) {
        const end = Date.now()
        const latency = Math.round((end - start) / 2)
        const offset = serverMs + latency - end
        // Guard against nonsensical offsets (> 30 days)
        if (Math.abs(offset) < 30 * 86400000) {
          timeOffsetMs = offset
        }
      }
    }
  } catch (err) {
    console.warn('Server time sync notice:', err)
  }
}

export function getServerNow() {
  return new Date(Date.now() + timeOffsetMs)
}

/**
 * Returns YYYY-MM-DD string in Africa/Lagos (Nigeria WAT) timezone based on server time.
 */
export function getServerTodayStr() {
  const d = getServerNow()
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
}

export function formatServerDateISO(dateInput) {
  if (!dateInput) return ''
  try {
    const d = typeof dateInput === 'string' || typeof dateInput === 'number' ? new Date(dateInput) : dateInput
    return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  } catch {
    return ''
  }
}

export function formatServerTime(dateInput, options = { hour: '2-digit', minute: '2-digit' }) {
  if (!dateInput) return ''
  try {
    const d = typeof dateInput === 'string' || typeof dateInput === 'number' ? new Date(dateInput) : dateInput
    return d.toLocaleTimeString('en-NG', { ...options, timeZone: 'Africa/Lagos' })
  } catch {
    return String(dateInput)
  }
}

export function formatServerDate(
  dateInput,
  options = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
) {
  if (!dateInput) return ''
  try {
    const d = typeof dateInput === 'string' || typeof dateInput === 'number' ? new Date(dateInput) : dateInput
    return d.toLocaleDateString('en-NG', { ...options, timeZone: 'Africa/Lagos' })
  } catch {
    return String(dateInput)
  }
}
