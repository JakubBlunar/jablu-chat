import { useSeason } from '@/hooks/useSeason'
import { Village } from './Village'

export function VillageSpace() {
  const day = useSeason()
  return (
    day && (
      <div className="village-space" aria-hidden="true">
        <Village {...day} />
      </div>
    )
  )
}

export function RailDivider() {
  const day = useSeason(true)
  return (
    <div className="relative my-1 h-0.5 w-8 shrink-0 rounded-full bg-white/15" aria-hidden="true">
      {day && (
        <span className="absolute inset-0 flex items-center justify-center gap-1">
          {['#ef8a86', '#ffd77e', '#79cec2'].map(color => (
            <span key={color} className="h-1 w-1 rounded-full" style={{ backgroundColor: color }} />
          ))}
        </span>
      )}
    </div>
  )
}

export function SeasonalAccent({ small = false }: { small?: boolean }) {
  const day = useSeason(true)
  if (!day) return null
  return (
    <svg
      aria-hidden="true"
      data-accent-season={day.season}
      viewBox="0 0 32 26"
      className={`pointer-events-none absolute ${small ? '-top-1 -left-1 h-3 w-4' : '-top-2 -left-1 h-6 w-7'}`}
    >
      <g transform="rotate(-20 16 13)">
        {day.season === 'christmas' && (
          <>
            <path fill="#f35151" d="M3 19Q8 1 19 4Q25 5 28 15L22 16L18 11L24 21Z" />
            <path fill="#bf3249" d="M17 8L24 20H13Q19 16 17 8" />
            <circle cx="27" cy="16" r="4" fill="#fff6e8" />
            <rect x="1" y="17" width="25" height="7" rx="3.5" fill="#fff6e8" />
          </>
        )}
        {day.season === 'new-year' && (
          <>
            <path fill="#b494ff" d="M3 22L15 3L24 22Z" />
            <path stroke="#ffe596" strokeWidth="3" d="M7 17L20 13M11 10L17 8" />
            <circle cx="15" cy="4" r="3" fill="#ffd47a" />
          </>
        )}
        {day.season === 'easter' &&
          [9, 21].map((x) => (
            <g key={x} transform={`rotate(${x - 15} ${x} 12)`}>
              <ellipse cx={x} cy="13" rx="5" ry="12" fill="#fff2db" />
              <ellipse cx={x} cy="13" rx="2.4" ry="8" fill="#f39caa" />
            </g>
          ))}
        {day.season === 'valentine' && (
          <path fill="#fa6486" stroke="#ffd1ca" strokeWidth="2" d="M15 23C-10 9 10 -2 15 9C20 -2 40 9 15 23Z" />
        )}
        {day.season === 'summer' && (
          <>
            <path fill="#ffcd69" d="M6 19Q7 1 15 6Q24 1 25 19Z" />
            <path stroke="#dc7155" strokeWidth="4" d="M6 16H25" />
            <rect x="1" y="18" width="30" height="5" rx="2.5" fill="#ffe198" />
          </>
        )}
        {day.season === 'halloween' && (
          <>
            <path fill="#9468d7" d="M5 21L14 3L26 5L19 9L25 21Z" />
            <path stroke="#ffac59" strokeWidth="4" d="M7 17H23" />
            <ellipse cx="15" cy="21" rx="15" ry="3" fill="#6843a8" />
          </>
        )}
      </g>
    </svg>
  )
}
