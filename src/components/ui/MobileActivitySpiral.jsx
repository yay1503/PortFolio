import { useMemo, useState } from 'react'
import githubActivity from '../../data/githubActivity.json'
import { portfolioData } from '../../data/portfolioData'
import { spaceAudio } from '../../utils/spaceAudio'

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

function formatActivityDate(isoDate) {
  if (!isoDate) return ''
  const [y, m, d] = isoDate.split('-').map(Number)
  const mon = SHORT_MONTHS[(m || 1) - 1] ?? ''
  return `${mon} ${d}, ${y}`
}

function getStarColor(count, maxCount) {
  if (count <= 0) return '#334155'
  const norm = Math.min(1, count / Math.max(1, maxCount * 0.62))
  if (norm < 0.35) return '#7c3aed'
  if (norm < 0.78) return '#38bdf8'
  return '#e0f2fe'
}

export default function MobileActivitySpiral({
  scrubProgress,
  onScrubChange,
}) {
  const [selectedIdx, setSelectedIdx] = useState(() => {
    const days = githubActivity.days ?? []
    const busiest = days.findIndex(
      (d) => d.date === githubActivity.busiestDay?.date,
    )
    return busiest >= 0 ? busiest : Math.max(0, days.length - 1)
  })

  const spiral = useMemo(() => {
    const days = githubActivity.days ?? []
    const total = days.length
    const cx = 170
    const cy = 170
    const rOuter = 136
    const rInner = 16
    const turns = 3.0

    let maxCount = 1
    for (const day of days) {
      if ((day.count ?? 0) > maxCount) maxCount = day.count
    }

    const points = days.map((day, i) => {
      const p = total > 1 ? i / (total - 1) : 1
      const angle = p * Math.PI * 2 * turns - Math.PI / 2
      const r = rInner + (rOuter - rInner) * Math.pow(1 - p, 0.85)
      const x = cx + Math.cos(angle) * r
      const y = cy + Math.sin(angle) * r
      const count = day.count ?? 0
      const radius =
        count === 0
          ? 1.1
          : 1.9 + Math.min(1, count / Math.max(1, maxCount * 0.62)) * 2.5
      return {
        idx: i,
        date: day.date,
        count,
        monthLabel: day.monthLabel?.toUpperCase() ?? '',
        x,
        y,
        r: radius,
        color: getStarColor(count, maxCount),
      }
    })

    const streaks = []
    for (let i = 1; i < points.length; i++) {
      if (points[i].count > 0 && points[i - 1].count > 0) {
        streaks.push({
          idx: i,
          x1: points[i - 1].x,
          y1: points[i - 1].y,
          x2: points[i].x,
          y2: points[i].y,
        })
      }
    }

    const seenMonths = new Set()
    const months = []
    for (let i = 0; i < points.length; i++) {
      const m = points[i].monthLabel
      if (m && !seenMonths.has(m)) {
        seenMonths.add(m)
        const p = total > 1 ? i / (total - 1) : 0
        const angle = p * Math.PI * 2 * turns - Math.PI / 2
        const labelR =
          rInner + (rOuter - rInner) * Math.pow(1 - p, 0.85) + 12
        months.push({
          label: m,
          x: cx + Math.cos(angle) * labelR,
          y: cy + Math.sin(angle) * labelR,
        })
      }
    }

    return { points, streaks, months: months.slice(0, 12), total }
  }, [])

  const maxVisibleIdx = Math.max(
    0,
    Math.min(
      spiral.total - 1,
      Math.round(scrubProgress * (spiral.total - 1)),
    ),
  )

  const runningCount = useMemo(() => {
    let sum = 0
    for (let i = 0; i <= maxVisibleIdx; i++) {
      sum += spiral.points[i]?.count ?? 0
    }
    return sum
  }, [maxVisibleIdx, spiral.points])

  const activePoint =
    spiral.points[Math.min(selectedIdx, maxVisibleIdx)] ??
    spiral.points[maxVisibleIdx]

  return (
    <div
      className="pointer-events-auto flex h-full w-full flex-col justify-between overflow-y-auto px-4 pt-28 pb-5"
      onTouchStart={(e) => e.stopPropagation()}
    >
      {/* Top-left header */}
      <div>
        <p className="text-[10px] font-medium uppercase tracking-[0.3em] text-[#38bdf8]">
          04 / ACTIVITY
        </p>
        <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[#f8fafc]">
          Orbit of Work — 365 days of commits
        </h2>
      </div>

      {/* Top-down 2D flat spiral */}
      <div className="mx-auto my-2 flex w-full max-w-[330px] flex-col items-center">
        <svg
          viewBox="0 0 340 340"
          className="h-auto w-full touch-manipulation select-none"
          role="img"
          aria-label="2D top-down 365-day GitHub contribution spiral"
        >
          <defs>
            <radialGradient id="mobileTodayCore" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="1" />
              <stop offset="45%" stopColor="#38bdf8" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Center Today glow */}
          <circle cx="170" cy="170" r="14" fill="url(#mobileTodayCore)" />
          <circle cx="170" cy="170" r="3.5" fill="#e0f2fe" />
          <text
            x="170"
            y="186"
            textAnchor="middle"
            className="fill-[#38bdf8] text-[7px] font-semibold tracking-[0.22em]"
          >
            TODAY
          </text>

          {/* Streak lines */}
          {spiral.streaks.map(
            (seg) =>
              seg.idx <= maxVisibleIdx && (
                <line
                  key={`s-${seg.idx}`}
                  x1={seg.x1}
                  y1={seg.y1}
                  x2={seg.x2}
                  y2={seg.y2}
                  stroke="#38bdf8"
                  strokeOpacity="0.38"
                  strokeWidth="1.05"
                  strokeLinecap="round"
                />
              ),
          )}

          {/* Month labels */}
          {spiral.months.map((m) => (
            <text
              key={m.label}
              x={m.x}
              y={m.y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-slate-400/80 text-[7.5px] font-medium tracking-[0.16em]"
            >
              {m.label}
            </text>
          ))}

          {/* Interactive stars (tap target >= 9px radius via transparent hit circle) */}
          {spiral.points.map((pt) => {
            if (pt.idx > maxVisibleIdx) return null
            const isSelected = activePoint?.idx === pt.idx
            return (
              <g key={pt.date}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={pt.r}
                  fill={pt.color}
                  fillOpacity={pt.count === 0 ? 0.5 : 0.95}
                />
                {isSelected && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={pt.r + 4}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.2"
                  />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={9}
                  fill="transparent"
                  onClick={() => {
                    spaceAudio.playChime(660, 0.14)
                    setSelectedIdx(pt.idx)
                  }}
                />
              </g>
            )
          })}
        </svg>

        {/* Tapped star readout */}
        {activePoint && (
          <div className="mt-1 rounded-full border border-[#38bdf8]/35 bg-[#03050c]/80 px-3.5 py-1 text-center text-[11px] font-medium text-slate-100 backdrop-blur-md">
            {formatActivityDate(activePoint.date)} · {activePoint.count}{' '}
            {activePoint.count === 1 ? 'contribution' : 'contributions'}
          </div>
        )}
      </div>

      {/* Bottom controls: Scrubber + compact stats + GitHub link */}
      <div className="space-y-2.5">
        <div className="rounded-xl border border-slate-200/10 bg-[#03050c]/75 px-3.5 py-2.5 backdrop-blur-md">
          <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-[0.18em] text-slate-300/85">
            <span>Timeline</span>
            <span className="tabular-nums text-[#38bdf8]">
              {Math.round(scrubProgress * 100)}% · {runningCount} commits
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(scrubProgress * 100)}
            aria-label="Scrub 365 days of GitHub activity"
            onChange={(e) => onScrubChange(Number(e.target.value) / 100)}
            className="h-1.5 w-full cursor-pointer accent-[#38bdf8]"
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/10 bg-[#03050c]/75 px-3.5 py-2.5 backdrop-blur-md">
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-slate-400">
              Total
            </p>
            <p className="text-sm font-semibold tabular-nums text-[#f8fafc]">
              {githubActivity.totalContributions || portfolioData.githubStats.yearlyCommits}
            </p>
          </div>
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-slate-400">
              Peak
            </p>
            <p className="text-sm font-semibold tabular-nums text-[#38bdf8]">
              {githubActivity.busiestDay.count}
            </p>
          </div>
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-slate-400">
              Streak
            </p>
            <p className="text-sm font-semibold tabular-nums text-[#f8fafc]">
              {githubActivity.longestStreak}d
            </p>
          </div>
          <a
            href="https://github.com/yay1503"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium text-[#38bdf8] transition-colors hover:text-white"
          >
            View on GitHub ↗
          </a>
        </div>
      </div>
    </div>
  )
}
