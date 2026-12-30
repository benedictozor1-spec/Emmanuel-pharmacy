/**
 * Emmanuel Pharmacy — Thermal POS Receipt Printing, WhatsApp Sharing & VOID Watermark Utility
 */
import { formatNaira, roundMoney } from '../lib/mvpEngine.js'
import { formatServerDate, formatServerTime } from './serverTime.js'

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildReceiptText(order) {
  if (!order) return ''
  const isVoid = order.status === 'void' || order.status === 'cancelled'
  const items = order.items || order.order_items || []
  const timestamp = order.paid_at || order.created_at
  const ref = order.receipt_ref || `ORD-${order.order_number || ''}`

  const lines = [
    'EMMANUEL PHARMACY',
    ...(isVoid ? ['*** VOIDED RECEIPT ***'] : []),
    `Ref: ${ref}`,
    ...(timestamp ? [`Date: ${formatServerDate(timestamp)} ${formatServerTime(timestamp)}`] : []),
    '--------------------------------',
    ...items.map((it) => {
      const name = it.product_name || it.name
      const qty = Number(it.quantity) || 1
      const price = Number(it.unit_price ?? it.selling_price) || 0
      return `${name} x${qty} = ${formatNaira(roundMoney(price * qty))}`
    }),
    '--------------------------------',
    `Total: ${formatNaira(order.total_amount)}`,
    `Status: ${isVoid ? 'VOIDED' : order.status === 'paid' ? 'PAID' : 'UNPAID / PREVIEW'}`,
    ...(order.payment_method ? [`Payment: ${order.payment_method}`] : []),
    ...(order.attendant_name ? [`Served by: ${order.attendant_name}`] : []),
    ...(order.cashier_name ? [`Cashier: ${order.cashier_name}`] : []),
    ...(order.customer_name ? [`Customer: ${order.customer_name}`] : []),
    ...(order.dispense_note ? [`Note: ${order.dispense_note}`] : []),
    ...(isVoid && order.void_reason ? [`Void Reason: ${order.void_reason}`] : []),
    'Thank you for choosing Emmanuel Pharmacy!',
  ]
  return lines.join('\n')
}

export function whatsappReceiptUrl(order) {
  return `https://wa.me/?text=${encodeURIComponent(buildReceiptText(order))}`
}

export function buildReceiptHtml(order) {
  if (!order) return ''
  const isVoid = order.status === 'void' || order.status === 'cancelled'
  const isPaid = order.status === 'paid'
  const items = order.items || order.order_items || []
  const timestamp = order.paid_at || order.created_at
  const ref = order.receipt_ref || `ORD-${order.order_number || ''}`
  const breakdown = order.payment_breakdown && typeof order.payment_breakdown === 'object' ? order.payment_breakdown : null

  const itemRowsHtml = items
    .map((it) => {
      const name = escapeHtml(it.product_name || it.name)
      const qty = Number(it.quantity) || 1
      const unit = escapeHtml(it.unit || '')
      const price = Number(it.unit_price ?? it.selling_price) || 0
      const lineTotal = formatNaira(roundMoney(price * qty))
      return `
        <div class="row item-row">
          <div class="item-name">${name} <span class="muted">×${qty}${unit ? ' ' + unit : ''}</span></div>
          <div class="item-amt">${escapeHtml(lineTotal)}</div>
        </div>`
    })
    .join('')

  const breakdownHtml =
    breakdown && Object.keys(breakdown).length > 0
      ? Object.entries(breakdown)
          .filter(([, amt]) => Number(amt) > 0)
          .map(
            ([ch, amt]) =>
              `<div class="row small"><span>${escapeHtml(ch)}</span><span>${escapeHtml(formatNaira(amt))}</span></div>`
          )
          .join('')
      : ''

  return `<!DOCTYPE html>
<html>
  <head>
    <base href="${typeof window !== 'undefined' ? window.location.origin : ''}">
    <title>Receipt ${escapeHtml(ref)}</title>
    <style>
      @page { size: 80mm auto; margin: 0mm; }
      html, body {
        margin: 0; padding: 6px; width: 80mm; background: #fff; color: #000;
        font-family: 'Courier New', Courier, monospace; font-size: 11px; line-height: 1.4;
        -webkit-print-color-adjust: exact; print-color-adjust: exact;
      }
      * { box-sizing: border-box; }
      .wrap { width: 76mm; margin: 0 auto; }
      .center { text-align: center; }
      .logo { max-height: 48px; max-width: 100%; object-fit: contain; display: block; margin: 0 auto 4px; }
      .brand { font-size: 14px; font-weight: 800; letter-spacing: 0.04em; margin: 0; }
      .sub { font-size: 10px; color: #333; margin: 2px 0; }
      .void-banner { border: 2px solid #000; padding: 4px; font-weight: 800; text-align: center; margin: 6px 0; font-size: 12px; }
      .hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
      .row { display: flex; justify-content: space-between; gap: 8px; }
      .item-row { margin: 3px 0; }
      .item-name { flex: 1; word-break: break-word; }
      .item-amt { white-space: nowrap; font-weight: 600; }
      .total-row { font-size: 13px; font-weight: 800; margin: 4px 0; }
      .small { font-size: 10px; }
      .muted { color: #333; }
      .note { margin-top: 6px; padding: 4px; border: 1px dashed #000; font-size: 10px; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="center">
        <img class="logo" src="/logo.png" alt="Emmanuel Pharmacy" />
        <p class="brand">EMMANUEL PHARMACY</p>
        <p class="sub">Official Sales Receipt</p>
        <p class="sub">${escapeHtml(ref)}${order.order_number ? ` · Order #${escapeHtml(order.order_number)}` : ''}</p>
        ${timestamp ? `<p class="sub">${escapeHtml(formatServerDate(timestamp))} · ${escapeHtml(formatServerTime(timestamp))}</p>` : ''}
      </div>
      ${isVoid ? `<div class="void-banner">*** VOIDED RECEIPT ***</div>` : ''}
      ${!isPaid && !isVoid ? `<div class="void-banner">UNPAID PROFORMA / PREVIEW</div>` : ''}
      <hr class="hr" />
      ${itemRowsHtml}
      <hr class="hr" />
      <div class="row total-row">
        <span>${isVoid ? 'VOIDED TOTAL' : isPaid ? 'TOTAL PAID' : 'TOTAL DUE'}</span>
        <span>${escapeHtml(formatNaira(order.total_amount))}</span>
      </div>
      ${breakdownHtml}
      ${order.payment_method ? `<div class="row small"><span>Method</span><span>${escapeHtml(order.payment_method)}</span></div>` : ''}
      ${order.attendant_name ? `<div class="row small"><span>Served by</span><span>${escapeHtml(order.attendant_name)}</span></div>` : ''}
      ${order.cashier_name ? `<div class="row small"><span>Cashier</span><span>${escapeHtml(order.cashier_name)}</span></div>` : ''}
      ${order.customer_name ? `<div class="row small"><span>Customer</span><span>${escapeHtml(order.customer_name)}</span></div>` : ''}
      ${order.dispense_note ? `<div class="note"><strong>Dispense Note:</strong> ${escapeHtml(order.dispense_note)}</div>` : ''}
      ${isVoid && order.void_reason ? `<div class="note"><strong>Void Reason:</strong> ${escapeHtml(order.void_reason)}</div>` : ''}
      <hr class="hr" />
      <p class="center small">Thank you for your patronage!<br/>Wishing you good health.</p>
    </div>
  </body>
</html>`
}

function printHtmlInIframe(html) {
  const existingFrame = document.getElementById('thermal-print-iframe')
  if (existingFrame) existingFrame.remove()

  const iframe = document.createElement('iframe')
  iframe.id = 'thermal-print-iframe'
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.style.visibility = 'hidden'
  document.body.appendChild(iframe)

  const doc = iframe.contentWindow.document
  doc.open()
  doc.write(html)
  doc.close()

  const triggerPrint = () => {
    try {
      iframe.contentWindow.focus()
      iframe.contentWindow.print()
    } catch (e) {
      console.error('Print iframe error:', e)
      window.print()
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
      }, 2500)
    }
  }

  const img = doc.querySelector('img')
  if (img && !img.complete) {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      triggerPrint()
    }
    img.onload = finish
    img.onerror = finish
    setTimeout(finish, 800)
  } else {
    setTimeout(triggerPrint, 100)
  }
}

export function printOrderReceipt(order) {
  if (!order) {
    window.print()
    return
  }
  printHtmlInIframe(buildReceiptHtml(order))
}

/**
 * Legacy DOM-element printer preserved for backwards compatibility; prefers
 * structured `order` object when supplied so thermal layout never loses styling.
 */
export const printThermalReceipt = (receiptElementId, order = null) => {
  if (order) {
    printOrderReceipt(order)
    return
  }
  const receiptEl = document.getElementById(receiptElementId)
  if (!receiptEl) {
    window.print()
    return
  }
  printHtmlInIframe(`<!DOCTYPE html>
<html>
  <head>
    <base href="${window.location.origin}">
    <title>Thermal Receipt</title>
    <style>
      @page { size: 80mm auto; margin: 0mm; }
      html, body { margin: 0; padding: 8px; width: 80mm; background: #fff; color: #000; font-family: 'Courier New', monospace; font-size: 11px; line-height: 1.4; }
      * { box-sizing: border-box; color: #000 !important; }
      img { max-height: 48px; display: block; margin: 0 auto 6px; object-fit: contain; }
      .flex { display: flex !important; }
      .justify-between { justify-content: space-between !important; }
      .items-center { align-items: center !important; }
      .text-center { text-align: center !important; }
      .font-bold, .font-semibold { font-weight: 700 !important; }
      .border-b, .border-t { border-color: #000 !important; border-style: dashed !important; }
    </style>
  </head>
  <body><div style="width:76mm;margin:0 auto;">${receiptEl.innerHTML}</div></body>
</html>`)
}
