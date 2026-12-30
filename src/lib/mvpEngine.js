/**
 * Emmanuel Pharmacy — Core MVP Business Logic Engine
 * Pure, deterministic helpers shared across Attendant, Cashier, Admin, and the
 * isolated MVP Checkmate verification suite.
 */

export const REMOVAL_REASONS = [
  'Damaged',
  'Expired Write-Off',
  'Stock Miscount',
  'Returned to Supplier',
  'Spillage / Breakage',
]

export const ADDITION_REASONS = [
  'Stock Recount Surplus',
  'Customer Return',
  'Supplier Bonus / Correction',
]

const moneyFormatter = new Intl.NumberFormat('en-NG', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const wholeMoneyFormatter = new Intl.NumberFormat('en-NG', {
  maximumFractionDigits: 0,
})

export function roundMoney(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return 0
  const rounded = Math.round(n * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatNaira(amount, { decimals = true } = {}) {
  const rounded = roundMoney(amount)
  const sign = rounded < 0 ? '-' : ''
  const fmt = decimals ? moneyFormatter : wholeMoneyFormatter
  return `${sign}₦${fmt.format(Math.abs(rounded))}`
}

export function formatNairaAscii(amount) {
  const rounded = roundMoney(amount)
  const sign = rounded < 0 ? '-' : ''
  return `${sign}NGN ${moneyFormatter.format(Math.abs(rounded))}`
}

export function addDaysISO(isoDate, days) {
  const [y, m, d] = String(isoDate).split('-').map(Number)
  const utc = new Date(Date.UTC(y, m - 1, d + days))
  return utc.toISOString().slice(0, 10)
}

export function daysUntilISO(targetISO, fromISO) {
  if (!targetISO || !fromISO) return null
  const [ty, tm, td] = String(targetISO).slice(0, 10).split('-').map(Number)
  const [fy, fm, fd] = String(fromISO).slice(0, 10).split('-').map(Number)
  if (!ty || !fy) return null
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000)
}

export function isDateExpired(expiryISO, asOfISO) {
  if (!expiryISO || !asOfISO) return false
  return String(expiryISO).slice(0, 10) < String(asOfISO).slice(0, 10)
}

export function classifyExpiry(expiryISO, asOfISO, warningDays = 30) {
  if (!expiryISO) return 'ok'
  if (isDateExpired(expiryISO, asOfISO)) return 'expired'
  const days = daysUntilISO(expiryISO, asOfISO)
  if (days <= 7) return 'critical'
  if (days <= warningDays) return 'warning'
  return 'ok'
}

/**
 * Pure FEFO (First-Expired, First-Out) batch allocator.
 * Strictly excludes expired batches (expiry_date < asOfISO) and sorts by
 * earliest expiry_date, then date_received, then id.
 */
export function allocateFefoBatches(batches, qtyNeeded, asOfISO) {
  if (!Number.isInteger(qtyNeeded) || qtyNeeded <= 0) {
    throw new Error('Quantity must be a positive whole number.')
  }
  const sellable = (batches || [])
    .filter((b) => Number(b.quantity_remaining) > 0 && !isDateExpired(b.expiry_date, asOfISO))
    .sort((a, b) => {
      const expCmp = String(a.expiry_date).localeCompare(String(b.expiry_date))
      if (expCmp !== 0) return expCmp
      const recCmp = String(a.date_received || '').localeCompare(String(b.date_received || ''))
      if (recCmp !== 0) return recCmp
      return String(a.id || '').localeCompare(String(b.id || ''))
    })

  let remaining = qtyNeeded
  const allocations = []
  let totalCost = 0

  for (const batch of sellable) {
    if (remaining <= 0) break
    const take = Math.min(remaining, Number(batch.quantity_remaining))
    const unitCost = roundMoney(batch.cost_price_at_purchase)
    allocations.push({
      batch_id: batch.id,
      batch_number: batch.batch_number,
      expiry_date: batch.expiry_date,
      quantity: take,
      cost_price_at_purchase: unitCost,
    })
    totalCost = roundMoney(totalCost + take * unitCost)
    remaining -= take
  }

  if (remaining > 0) {
    const available = sellable.reduce((s, b) => s + Number(b.quantity_remaining), 0)
    throw new Error(`Only ${available} unexpired unit(s) available (${qtyNeeded} requested).`)
  }

  return {
    allocations,
    totalCost,
    weightedUnitCost: roundMoney(totalCost / qtyNeeded),
  }
}

/**
 * Computes sellable vs expired stock summary from product batches.
 */
export function summarizeProductBatches(batches, asOfISO) {
  let sellable = 0
  let expired = 0
  let soonestSellableExpiry = null
  let soonestAnyExpiry = null

  for (const b of batches || []) {
    const rem = Math.max(0, Number(b.quantity_remaining) || 0)
    if (rem <= 0) continue
    const exp = String(b.expiry_date || '').slice(0, 10)
    if (exp && (!soonestAnyExpiry || exp < soonestAnyExpiry)) {
      soonestAnyExpiry = exp
    }
    if (isDateExpired(exp, asOfISO)) {
      expired += rem
    } else {
      sellable += rem
      if (exp && (!soonestSellableExpiry || exp < soonestSellableExpiry)) {
        soonestSellableExpiry = exp
      }
    }
  }

  return {
    sellable,
    expired,
    soonestExpiry: soonestSellableExpiry || soonestAnyExpiry,
    soonestSellableExpiry,
  }
}

/**
 * Cashier payment settlement validation & change calculation.
 * Allows cash tendered > order total (returning exact changeDue) while rejecting
 * underpayments or non-cash overpayment.
 */
export function evaluatePaymentSettlement({
  orderTotal,
  selectedMethods = [],
  amounts = {},
  isCredit = false,
  customerName = '',
  customerPhone = '',
}) {
  const total = roundMoney(orderTotal)
  const rawCash = selectedMethods.includes('Cash') ? Number(amounts.Cash || 0) : 0
  const rawPos1 = selectedMethods.includes('POS 1') ? Number(amounts['POS 1'] || 0) : 0
  const rawPos2 = selectedMethods.includes('POS 2') ? Number(amounts['POS 2'] || 0) : 0
  const rawTransfer = selectedMethods.includes('Transfer') ? Number(amounts.Transfer || 0) : 0
  const rawCredit = isCredit ? Number(amounts.Credit || 0) : 0

  const hasNegative = [rawCash, rawPos1, rawPos2, rawTransfer, rawCredit].some((v) => !Number.isFinite(v) || v < 0)

  const cashTendered = roundMoney(Math.max(0, rawCash))
  const pos1 = roundMoney(Math.max(0, rawPos1))
  const pos2 = roundMoney(Math.max(0, rawPos2))
  const transfer = roundMoney(Math.max(0, rawTransfer))
  const credit = roundMoney(Math.max(0, rawCredit))

  const nonCashTotal = roundMoney(pos1 + pos2 + transfer + credit)
  const enteredTotal = roundMoney(cashTendered + nonCashTotal)

  // Non-cash channels cannot exceed order total on their own
  const nonCashOverpaid = nonCashTotal > roundMoney(total + 0.009)
  const cashRequired = roundMoney(Math.max(0, total - nonCashTotal))
  const changeDue = cashTendered > cashRequired ? roundMoney(cashTendered - cashRequired) : 0
  const appliedCash = roundMoney(Math.min(cashTendered, cashRequired))
  const shortfall = enteredTotal < total ? roundMoney(total - enteredTotal) : 0

  const creditValid = !isCredit || (Boolean(customerName.trim()) && Boolean(customerPhone.trim()))
  const canConfirm =
    selectedMethods.length > 0 &&
    !hasNegative &&
    !nonCashOverpaid &&
    shortfall === 0 &&
    creditValid &&
    total > 0

  return {
    total,
    cashTendered,
    appliedCash,
    changeDue,
    pos1,
    pos2,
    transfer,
    credit,
    nonCashTotal,
    enteredTotal,
    shortfall,
    nonCashOverpaid,
    creditValid,
    canConfirm,
    breakdown: {
      ...(appliedCash > 0 ? { Cash: appliedCash } : {}),
      ...(pos1 > 0 ? { 'POS 1': pos1 } : {}),
      ...(pos2 > 0 ? { 'POS 2': pos2 } : {}),
      ...(transfer > 0 ? { Transfer: transfer } : {}),
      ...(credit > 0 ? { Credit: credit } : {}),
    },
  }
}

/**
 * Consistent EOD Close-Day cash, float, and expense reconciliation.
 * Expected cash in drawer (excluding float) = Cash Sales - Cash Expenses.
 * Net counted cash = Counted Cash - Change Float.
 * Variance per channel sums cleanly to totalDifference!
 */
export function computeCloseDayReconciliation({
  systemCash = 0,
  systemPos1 = 0,
  systemPos2 = 0,
  systemTransfer = 0,
  systemCredit = 0,
  cashExpenses = 0,
  nonCashExpenses = 0,
  countedCash = 0,
  countedPos1 = 0,
  countedPos2 = 0,
  countedTransfer = 0,
  changeFloat = 0,
}) {
  const expectedCashNet = roundMoney(systemCash - cashExpenses)
  const countedCashNet = roundMoney(countedCash - changeFloat)
  const cashVariance = roundMoney(countedCashNet - expectedCashNet)
  const pos1Variance = roundMoney(countedPos1 - systemPos1)
  const pos2Variance = roundMoney(countedPos2 - systemPos2)
  const transferVariance = roundMoney(countedTransfer - systemTransfer)

  const totalExpenses = roundMoney(cashExpenses + nonCashExpenses)
  const expectedNonCreditTotal = roundMoney(expectedCashNet + systemPos1 + systemPos2 + systemTransfer)
  const countedTotalNet = roundMoney(countedCashNet + countedPos1 + countedPos2 + countedTransfer)
  const totalDifference = roundMoney(countedTotalNet - expectedNonCreditTotal)

  return {
    expectedCashNet,
    countedCashNet,
    cashVariance,
    pos1Variance,
    pos2Variance,
    transferVariance,
    totalExpenses,
    expectedNonCreditTotal,
    countedTotalNet,
    totalDifference,
    grossSalesIncludingCredit: roundMoney(systemCash + systemPos1 + systemPos2 + systemTransfer + systemCredit),
  }
}

/**
 * Case-insensitive fuzzy near-duplicate detector for product names.
 */
function normalizeName(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function levenshtein(a, b) {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const prev = Array.from({ length: n + 1 }, (_, j) => j)
  const curr = new Array(n + 1)
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j]
  }
  return prev[n]
}

export function findNearDuplicateProducts(candidateName, products, { excludeId = null, maxResults = 3 } = {}) {
  const target = normalizeName(candidateName)
  if (target.length < 3) return []
  const matches = []
  for (const p of products || []) {
    if (excludeId && p.id === excludeId) continue
    const norm = normalizeName(p.name)
    if (!norm) continue
    if (norm === target) {
      matches.push({ product: p, exact: true, score: 1 })
      continue
    }
    const maxLen = Math.max(target.length, norm.length)
    const dist = levenshtein(target, norm)
    const sim = 1 - dist / maxLen
    if (sim >= 0.78 || (target.length >= 5 && (norm.includes(target) || target.includes(norm)))) {
      matches.push({ product: p, exact: false, score: sim })
    }
  }
  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults)
}

/**
 * Clean unit sanitizer preventing recursive "1 pack = 10 1 pack = 10 tabss" corruption.
 */
export function sanitizeUnit(rawUnit) {
  const raw = String(rawUnit || '').trim()
  if (!raw) return 'tab'
  // If previously corrupted like "1 pack = 10 tabss", extract the clean base unit
  const match = raw.match(/=\s*\d+\s+([a-zA-Z]+)/)
  if (match) return match[1].replace(/s+$/i, '').toLowerCase() || 'tab'
  if (raw.length > 24) return raw.slice(0, 24)
  return raw
}
