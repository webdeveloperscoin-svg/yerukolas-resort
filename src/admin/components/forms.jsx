/* Form building blocks shared by the admin editors (Settings, Rooms). */

export const inputCls = (error) =>
  `mt-1.5 h-11 w-full rounded-[3px] bg-paper px-3 text-sm text-charcoal ring-1 placeholder:text-mist focus:ring-gold focus:outline-none disabled:bg-ivory disabled:text-stone ${
    error ? 'ring-danger/60' : 'ring-charcoal/15'
  }`

export const textareaCls = (error) =>
  `mt-1.5 w-full rounded-[3px] bg-paper px-3 py-2.5 text-sm leading-relaxed text-charcoal ring-1 placeholder:text-mist focus:ring-gold focus:outline-none ${
    error ? 'ring-danger/60' : 'ring-charcoal/15'
  }`

export function Switch({ id, checked, onChange, label, disabled }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-1 focus-visible:outline-gold disabled:opacity-50 ${
        checked ? 'bg-forest' : 'bg-charcoal/20'
      }`}
    >
      <span aria-hidden className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  )
}

/** Label + control + error/hint. `children(props)` receives the id and aria props for the control. */
export function Field({ id, label, optional, hint, error, className = '', children }) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <div className={className}>
      <label htmlFor={id} className="text-[0.8rem] font-semibold text-charcoal">
        {label} {optional && <span className="font-normal text-mist">(optional)</span>}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy })}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="mt-1 text-xs text-mist">
            {hint}
          </p>
        )
      )}
    </div>
  )
}

/** A labelled on/off row. */
export function SwitchRow({ id, label, hint, checked, onChange, disabled, className = '' }) {
  return (
    <div className={`flex items-start justify-between gap-6 rounded-[3px] bg-ivory px-4 py-3 ring-1 ring-charcoal/8 ${className}`}>
      <div>
        <label htmlFor={id} className="text-sm font-semibold text-charcoal">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-stone">{hint}</p>}
      </div>
      <div className="flex items-center gap-2.5">
        <span className="text-xs font-semibold text-stone" aria-hidden>
          {checked ? 'ON' : 'OFF'}
        </span>
        <Switch id={id} checked={checked} onChange={onChange} label={label} disabled={disabled} />
      </div>
    </div>
  )
}
