/**
 * CSV export without a library. Values are quoted when needed; cells that a
 * spreadsheet would treat as a formula (= + - @) are prefixed with an apostrophe.
 *   columns: [{ key | value(row), label }]
 */
export function toCSV(rows, columns) {
  const cell = (v) => {
    if (v == null) return ''
    let s = String(v)
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = columns.map((c) => cell(c.label)).join(',')
  const body = rows.map((r) => columns.map((c) => cell(c.value ? c.value(r) : r[c.key])).join(','))
  return [head, ...body].join('\r\n')
}

/** Triggers a download of `text` as a UTF-8 CSV file (with BOM so Excel shows ₹ and names correctly). */
export function downloadCSV(filename, rows, columns) {
  const blob = new Blob(['﻿', toCSV(rows, columns)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
