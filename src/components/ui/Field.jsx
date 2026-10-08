/** Form field shell: small-caps label, optional hint, inline error. */
export default function Field({ id, label, hint, error, optional, icon: Icon, className = '', children }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="flex items-baseline justify-between gap-3">
        <span className="eyebrow text-[0.62rem] text-charcoal">{label}</span>
        {optional && <span className="text-[0.7rem] text-mist">Optional</span>}
      </label>
      <div
        className={`mt-2.5 flex items-center gap-3 border-b bg-transparent pb-2 transition-colors focus-within:border-gold ${
          error ? 'border-danger/70' : 'border-charcoal/20'
        }`}
      >
        {Icon && <Icon aria-hidden size={17} strokeWidth={1.4} className="shrink-0 text-gold-deep" />}
        {children}
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && <p className="mt-2 text-xs text-mist">{hint}</p>
      )}
    </div>
  )
}

export const inputClass =
  'w-full min-w-0 appearance-none bg-transparent py-1 font-sans text-[0.95rem] text-charcoal placeholder:text-mist/80 focus:outline-none'
