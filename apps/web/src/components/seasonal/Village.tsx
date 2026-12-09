import { memo, useId } from 'react'
import type { Season } from '@/lib/seasonal/calendar'

type Scene = { season: Season; stage: number }
const snow = 'var(--snow)'
const gold = '#ffdb87'
const bulbs = ['#ff887d', '#ffec9c', '#84eee1']

function Pine({ x, y, height, winter }: { x: number; y: number; height: number; winter: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${height / 72})`}>
      <path fill="#724957" d="M-3 -18H3V3H-3Z" />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(0 ${-i * 17}) scale(${1 - i * 0.16} 1)`}>
          <path fill={winter ? '#24495d' : '#2c7867'} d="M0 -38Q-9 -16 -22 -3Q0 3 22 -3Q10 -15 0 -38" />
          <path fill={winter ? '#33667a' : '#40947a'} d="M0 -38Q-9 -16 -22 -3L-4 -9Z" />
          {winter && (
            <path fill={snow} d="M0 -39Q-8 -21 -16 -14Q-11 -11 -6 -15Q0 -11 4 -16Q12 -12 16 -14Q6 -24 0 -39" />
          )}
        </g>
      ))}
    </g>
  )
}

function Cottage({ winter, lights }: { winter: boolean; lights: boolean }) {
  return (
    <g>
      <path fill="#a4574d" d="M134 56V33H142V56" />
      <path stroke={winter ? snow : '#754152'} strokeWidth="4" strokeLinecap="round" d="M133 34H143" />
      <path fill="#954850" d="M99 55H156V85H99Z" />
      <path fill="#d47a52" d="M98 59L116 40L135 59V85H98Z" />
      <path fill="#613e54" d="M93 60L115 37H144L162 60H133L116 44L99 61Z" />
      <path fill={winter ? snow : '#ed985e'} d="M92 57L114 35H145L162 56Q158 60 152 57H133L116 41L98 59Q91 62 92 57" />
      <path fill="#63394a" d="M110 85V72A6 6 0 0 1 122 72V85Z" />
      <circle cx="119" cy="76" r="1" fill={gold} />
      <circle cx="116" cy="55" r="4" fill={gold} stroke="#9e5341" strokeWidth="1.5" />
      {[101, 125, 137, 147].map((x) => (
        <g key={x}>
          <rect x={x} y="65" width="7" height="10" rx="1" fill="#ffdb80" />
          <path d={`M${x + 3.5} 65v10m-3.5 -5h7`} stroke="#b86942" strokeWidth=".9" />
          <path d={`M${x - 1} 76h9`} stroke={winter ? snow : '#774051'} strokeWidth="2" />
        </g>
      ))}
      {lights &&
        Array.from({ length: 11 }, (_, i) => (
          <circle key={i} cx={98 + i * 6} cy={60 + 2 * Math.sin(i * 0.8)} r="1.35" fill={bulbs[i % 3]} />
        ))}
    </g>
  )
}

function WinterDetails({ season, stage }: Scene) {
  if (season === 'new-year')
    return (
      <>
        {[
          [54, 23, 18],
          [170, 27, 13],
          [230, 17, 14]
        ].map(([x, y, r], i) => (
          <g key={x} transform={`translate(${x} ${y})`} stroke={[gold, '#ff9ea9', '#8fe7ef'][i]} strokeLinecap="round">
            {Array.from({ length: 12 }, (_, n) => (
              <path
                key={n}
                transform={`rotate(${n * 30})`}
                strokeWidth="1.6"
                d={`M0 5V${n % 2 ? r * 0.7 : r}m0 4v.5`}
              />
            ))}
          </g>
        ))}
      </>
    )
  return (
    <>
      {stage >= 1 && (
        <>
          <path fill={gold} d="M31 7L33 13L40 14L35 18L36 24L31 21L25 24L26 18L21 14L28 13Z" />
          {Array.from({ length: 12 }, (_, i) => (
            <circle
              key={i}
              cx={31 + Math.sin(i * 2.35) * (4 + i * 1.25)}
              cy={33 + i * 4.65}
              r="1.9"
              fill={bulbs[i % 3]}
            />
          ))}
        </>
      )}
      {stage >= 2 &&
        [
          [45, 80],
          [58, 84],
          [186, 81]
        ].map(([x, y], i) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <rect width="14" height="12" rx="1" fill={i === 1 ? '#318f94' : '#db5262'} />
            <path stroke={gold} strokeWidth="2.5" d="M7 0V12M0 4H14" />
            <path stroke={gold} fill="none" d="M7 0Q-2 -7 7 0Q16 -7 7 0" />
          </g>
        ))}
    </>
  )
}

function Meadow({ season, stage }: Scene) {
  const autumn = season === 'halloween'
  const summer = season === 'summer'
  const leaf = autumn ? '#c36540' : summer ? '#58ae73' : '#ea91ac'
  const petal = autumn ? '#f29e45' : summer ? '#b1db63' : '#ffc9ce'
  return (
    <>
      <path fill="none" stroke="#794c4a" strokeWidth="5" d="M31 88Q35 67 30 45M32 69L48 48M32 62L16 50" />
      {[
        [16, 47, 15],
        [31, 33, 19],
        [48, 46, 15],
        [31, 49, 15]
      ].map(([x, y, r]) => (
        <circle key={x + y} cx={x} cy={y} r={r} fill={leaf} />
      ))}
      {Array.from({ length: 23 }, (_, i) => (
        <ellipse key={i} cx={11 + ((i * 23) % 42)} cy={32 + ((i * 17) % 24)} rx="2.4" ry="1.9" fill={petal} />
      ))}
      {season === 'valentine' &&
        [
          [50, 19],
          [73, 39],
          [172, 27],
          [214, 53],
          [228, 19],
          [57, 74]
        ].map(([x, y]) => (
          <path key={x} transform={`translate(${x} ${y})`} fill="#fc7395" d="M0 6C-16 -4 -3 -10 0 -4C4 -10 16 -4 0 6" />
        ))}
      {season === 'easter' && stage >= 1 && (
        <>
          {stage >= 2 && (
            <g fill="#fff1d7">
              <ellipse cx="227" cy="68" rx="3" ry="10" transform="rotate(-13 227 68)" />
              <ellipse cx="235" cy="68" rx="3" ry="11" transform="rotate(14 235 68)" />
              <ellipse cx="231" cy="81" rx="10" ry="11" />
              <path stroke="#633745" strokeWidth="2" d="M227 78v2m7 -2v2" />
              <circle cx="231" cy="82" r="1.5" fill="#e09194" />
            </g>
          )}
          {[
            [44, 84, -20],
            [60, 81, 10],
            [196, 82, -16],
            [211, 85, 20]
          ].map(([x, y, a], i) => (
            <g key={x} transform={`translate(${x} ${y}) rotate(${a})`}>
              <ellipse rx="8" ry="11" fill={['#f5ac51', '#ba8adf', '#50bdc3', '#f58b91'][i]} />
              <path stroke="#fff1cd" strokeWidth="2" fill="none" d="M-7 -3L-3 0L0 -3L4 0L7 -3M-7 4H7" />
            </g>
          ))}
        </>
      )}
      {summer && (
        <g transform="translate(192 64) rotate(14)">
          <path stroke="#fef4d4" strokeWidth="2" d="M0 -16V27" />
          <path fill="#ff725d" d="M-25 0Q0 -35 25 0Z" />
          <path fill="#fff2cf" d="M-11 0Q0 -35 11 0Z" />
          <circle cx="24" cy="17" r="9" fill="#ffe58c" />
          <path fill="#ef6e57" d="M24 8Q12 17 24 26Q19 17 24 8M24 8Q36 17 24 26Q29 17 24 8" />
        </g>
      )}
      {autumn && (
        <>
          <g className="village-ghost">
            <path fill="#fdebd4" d="M198 85V67A10 10 0 0 1 218 67V85L213 81L208 85L203 81Z" />
            <path stroke="#4e314d" strokeWidth="3" d="M204 66v4m7 -4v4" />
          </g>
          {[
            [38, 85],
            [56, 89],
            [210, 88],
            [228, 84]
          ].map(([x, y]) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <path stroke="#52725c" strokeWidth="3" d="M0 -5L-2 -13" />
              <ellipse rx="12" ry="9" fill="#e57432" />
              <ellipse rx="7" ry="9" fill="#fa9337" />
              <path fill={stage ? gold : '#633548'} d="M-8 0L-5 -5L-2 0ZM2 0L5 -5L8 0ZM-6 2Q0 9 6 2Z" />
            </g>
          ))}
        </>
      )}
      {!autumn &&
        Array.from({ length: 22 }, (_, i) => {
          const x = (i * 47) % 256
          if (x > 92 && x < 163) return null
          return (
            <g key={i} transform={`translate(${x} ${91 + ((i * 3) % 10)})`} fill="#fff1d3">
              <ellipse rx="3" ry="1.3" />
              <ellipse rx="1.3" ry="3" />
              <circle r="1.2" fill="#efa548" />
            </g>
          )
        })}
    </>
  )
}

export const Village = memo(function Village({ season, stage }: Scene) {
  const sky = useId()
  const winter = season === 'christmas' || season === 'new-year'
  const autumn = season === 'halloween'
  const summer = season === 'summer'
  const haze = winter ? 'var(--sky)' : autumn ? '#87559e' : summer ? '#62cddc' : '#eda4ad'
  return (
    <svg className="village" viewBox="0 0 256 100" data-season={season} aria-hidden="true">
      <defs>
        <linearGradient id={sky} x2="0" y2="1">
          <stop stopColor={haze} stopOpacity="0" />
          <stop offset="1" stopColor={haze} stopOpacity=".72" />
        </linearGradient>
      </defs>
      <path fill={`url(#${sky})`} d="M0 0H256V100H0Z" />
      <circle cx="195" cy="34" r="19" fill={gold} opacity=".13" />
      <circle cx="195" cy="34" r="13" fill={autumn ? '#ffb26d' : gold} />
      {!summer &&
        Array.from({ length: 30 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 73 + 11) % 256}
            cy={10 + ((i * 29) % 59)}
            r={i % 4 ? 0.9 : 1.55}
            fill={winter ? 'var(--flakes)' : '#ffd2ab'}
          />
        ))}
      <path
        fill={winter ? '#486584' : autumn ? '#564061' : '#6aa79a'}
        d="M0 73L33 43L63 66L99 40L163 71L213 40L256 70V100H0Z"
      />
      {winter && (
        <path fill="#aac6df" d="M83 51L99 40L122 51L104 48L99 51L95 47ZM199 49L213 40L228 50L216 47L211 50L209 46Z" />
      )}
      <path
        fill={winter ? '#83a7c7' : autumn ? '#764957' : summer ? '#54abc5' : '#88bf82'}
        d="M0 65Q65 49 150 73Q216 53 256 61V100H0Z"
      />
      {[
        [3, 84, 39],
        [55, 79, 31],
        [77, 78, 24],
        [171, 81, 30],
        [228, 79, 34],
        [251, 83, 52]
      ].map(([x, y, height]) => (
        <Pine key={x} {...{ x, y, height, winter }} />
      ))}
      <Cottage winter={winter} lights={winter || season === 'valentine'} />
      <path
        fill={winter ? snow : autumn ? '#a95b42' : summer ? '#ffe098' : '#73b27a'}
        d="M0 83Q46 73 113 83Q201 70 256 81V100H0Z"
      />
      <path
        fill={winter ? '#9ebedc' : autumn ? '#633c53' : summer ? '#eeb975' : '#518c69'}
        d="M0 98Q50 84 128 95Q198 72 256 87V100H0Z"
      />
      <path
        fill={winter ? '#f1f8ff' : '#f3bf85'}
        d="M111 83H121Q151 88 135 93Q128 95 153 100H115Q107 96 124 92Q137 89 111 83"
      />
      {winter ? (
        <>
          <Pine x={31} y={94} height={76} winter />
          <Pine x={211} y={90} height={44} winter />
          <WinterDetails season={season} stage={stage} />
        </>
      ) : (
        <Meadow season={season} stage={stage} />
      )}
    </svg>
  )
})
