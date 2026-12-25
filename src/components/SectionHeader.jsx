export default function SectionHeader({
  index,
  section,
  title,
  subtitle,
  accentColor = '#E6C280',
  className = '',
}) {
  return (
    <header
      className={`pointer-events-none fixed top-20 left-6 z-20 flex flex-col items-start select-none sm:top-24 sm:left-9 ${className}`}
      style={{ textShadow: '0 2px 14px rgba(2, 3, 10, 0.92)' }}
    >
      <span className="type-eyebrow tabular-nums" style={{ color: accentColor }}>
        {index} / {section}
      </span>

      {title && <h1 className="type-h1 mt-1.5">{title}</h1>}

      {subtitle && <p className="type-subtitle mt-1.5">{subtitle}</p>}
    </header>
  )
}
