import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUTPUT_PATH = path.join(ROOT_DIR, 'src', 'data', 'githubActivity.json')

const GITHUB_USERNAME = 'yay1503'
const ENV_PATH = path.join(ROOT_DIR, '.env')

try {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(ENV_PATH)
  }
} catch {
  // .env is optional; builds without a token fall back to local data
}

const MONTH_NAMES = [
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

function loadLocalEnv() {
  for (const envName of ['.env', '.env.local']) {
    const envPath = path.join(ROOT_DIR, envName)
    if (!fs.existsSync(envPath)) continue
    const raw = fs.readFileSync(envPath, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eqIdx = trimmed.indexOf('=')
      if (eqIdx === -1) continue
      const key = trimmed.slice(0, eqIdx).trim()
      let val = trimmed.slice(eqIdx + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val
      }
    }
  }
}

function getMonthLabel(isoDate) {
  const monthIdx = Number(isoDate.slice(5, 7)) - 1
  return MONTH_NAMES[monthIdx] ?? ''
}

function computeStats(days) {
  let totalContributions = 0
  let longestStreak = 0
  let currentStreak = 0
  let busiestDay = { date: days[0]?.date ?? '', count: 0 }

  for (const day of days) {
    totalContributions += day.count
    if (day.count > 0) {
      currentStreak += 1
      if (currentStreak > longestStreak) {
        longestStreak = currentStreak
      }
    } else {
      currentStreak = 0
    }
    if (day.count >= busiestDay.count) {
      busiestDay = { date: day.date, count: day.count }
    }
  }

  return { totalContributions, longestStreak, busiestDay }
}

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function generateDeterministicFallback() {
  const rand = createSeededRandom(15032026)
  const endDate = new Date(Date.UTC(2026, 10, 30)) // 2026-11-30
  const startDate = new Date(endDate)
  startDate.setUTCDate(startDate.getUTCDate() - 364)

  // Build 365 days with light Dec-Apr baseline and heavy May-Nov 2026 project bursts
  const days = []
  for (let i = 0; i < 365; i++) {
    const d = new Date(startDate)
    d.setUTCDate(startDate.getUTCDate() + i)
    const iso = d.toISOString().slice(0, 10)
    const weekday = d.getUTCDay()
    const monthLabel = getMonthLabel(iso)
    const monthNum = d.getUTCMonth() + 1 // 1..12
    const year = d.getUTCFullYear()

    let count = 0
    if (year === 2025 || monthNum <= 4) {
      // Quiet early foundation months
      const roll = rand()
      if (roll > 0.72) count = 1 + Math.floor(rand() * 2)
    } else if (monthNum === 5 || monthNum === 6) {
      // Ramp up into DSA, Flutter & Backend
      const roll = rand()
      if (roll > 0.42) count = 1 + Math.floor(rand() * 3)
    } else if (monthNum >= 7 && monthNum <= 11) {
      // Intense summer/autumn ship streak (GPT, BackendBase, Sentiment-Predictor, GENESIS)
      const isBurstMonth = monthNum === 8 || monthNum === 10 || monthNum === 11
      const activeThreshold = isBurstMonth ? 0.16 : 0.28
      const roll = rand()
      if (roll > activeThreshold) {
        const base = isBurstMonth ? 2 : 1
        const peak = isBurstMonth ? 6 : 4
        count = base + Math.floor(Math.pow(rand(), 1.35) * peak)
      }
    }

    days.push({ date: iso, count, weekday, monthLabel })
  }

  // Carve a realistic 21-day streak & clear peak day in Oct/Nov 2026, then hit exact 652 total
  const streakStart = 315 // mid-Oct 2026
  for (let k = 0; k < 21; k++) {
    if (days[streakStart + k].count === 0) {
      days[streakStart + k].count = 2
    }
  }
  days[332].count = Math.max(days[332].count, 14)

  const TARGET_TOTAL = 652
  let currentSum = days.reduce((acc, day) => acc + day.count, 0)

  // Deterministically normalize sum to exact 652 across May-Nov 2026 active days
  let cursor = 364
  while (currentSum > TARGET_TOTAL) {
    if (days[cursor].count > 1 && cursor !== 332 && (cursor < streakStart || cursor >= streakStart + 21)) {
      days[cursor].count -= 1
      currentSum -= 1
    }
    cursor = cursor > 160 ? cursor - 1 : 364
  }
  cursor = 180
  while (currentSum < TARGET_TOTAL) {
    if (days[cursor].count > 0) {
      days[cursor].count += 1
      currentSum += 1
    }
    cursor = cursor < 364 ? cursor + 1 : 180
  }

  const stats = computeStats(days)

  const otherRepos = [
    {
      name: 'Merismos',
      description:
        'Modular decomposition and algorithmic experimentation workspace.',
      language: 'Python',
      stargazerCount: 2,
      url: 'https://github.com/yay1503/Merismos',
    },
    {
      name: 'Hybrid-UMamba-Diffusion',
      description:
        'Hybrid U-Mamba and diffusion architecture for high-fidelity biomedical image modeling.',
      language: 'Python',
      stargazerCount: 3,
      url: 'https://github.com/yay1503/Hybrid-UMamba-Diffusion',
    },
    {
      name: 'AST-Plagiarism-Detector',
      description:
        'Structural source-code similarity analyzer built on Abstract Syntax Tree comparisons.',
      language: 'Python',
      stargazerCount: 2,
      url: 'https://github.com/yay1503/AST-Plagiarism-Detector',
    },
    {
      name: 'ResearchGraph',
      description:
        'Interactive citation and concept-linking graph explorer for technical papers.',
      language: 'JavaScript',
      stargazerCount: 1,
      url: 'https://github.com/yay1503/ResearchGraph',
    },
    {
      name: 'PacmanIOI',
      description:
        'Competitive-programming and heuristic pathfinding agent inspired by classic Pacman.',
      language: 'C++',
      stargazerCount: 1,
      url: 'https://github.com/yay1503/PacmanIOI',
    },
    {
      name: 'IML_project',
      description:
        'End-to-end applied machine learning pipeline, feature engineering, and evaluation.',
      language: 'Jupyter Notebook',
      stargazerCount: 1,
      url: 'https://github.com/yay1503/IML_project',
    },
  ]

  return {
    username: GITHUB_USERNAME,
    source: 'fallback',
    totalContributions: stats.totalContributions,
    longestStreak: stats.longestStreak,
    busiestDay: stats.busiestDay,
    days,
    otherRepos,
  }
}

async function fetchLiveGitHubActivity(token) {
  const to = new Date()
  const from = new Date(to)
  from.setUTCFullYear(from.getUTCFullYear() - 1)

  const query = /* GraphQL */ `
    query ($from: DateTime!, $to: DateTime!) {
      viewer {
        login
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                weekday
              }
            }
          }
        }
        pinnedItems(first: 6, types: [REPOSITORY]) {
          nodes {
            ... on Repository {
              name
            }
          }
        }
        repositories(
          first: 30
          privacy: PUBLIC
          ownerAffiliations: OWNER
          isFork: false
          orderBy: { field: STARGAZERS, direction: DESC }
        ) {
          nodes {
            name
            description
            url
            stargazerCount
            primaryLanguage {
              name
            }
          }
        }
      }
    }
  `

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'yay1503-portfolio-build',
    },
    body: JSON.stringify({
      query,
      variables: {
        from: from.toISOString(),
        to: to.toISOString(),
      },
    }),
  })

  if (!res.ok) {
    throw new Error(`GitHub GraphQL responded with HTTP ${res.status}`)
  }

  const json = await res.json()
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '))
  }

  const profile = json.data?.viewer
  const collection = profile?.contributionsCollection
  if (!collection?.contributionCalendar) {
    throw new Error('Missing contributionsCollection in GitHub response')
  }

  const rawDays = collection.contributionCalendar.weeks
    .flatMap((week) => week.contributionDays)
    .map((day) => ({
      date: day.date,
      count: day.contributionCount,
      weekday: day.weekday,
      monthLabel: getMonthLabel(day.date),
    }))

  const days = rawDays.length > 365 ? rawDays.slice(-365) : rawDays
  const stats = computeStats(days)
  const calendarTotal = collection.contributionCalendar.totalContributions
  const totalCommitContributions = collection.totalCommitContributions ?? 0
  const restrictedContributionsCount =
    collection.restrictedContributionsCount ?? 0
  const totalContributions = calendarTotal ?? stats.totalContributions

  const pinnedNames = new Set(
    (profile.pinnedItems?.nodes ?? [])
      .map((repo) => repo?.name)
      .filter(Boolean),
  )

  const otherRepos = (profile.repositories?.nodes ?? [])
    .filter((repo) => repo && !pinnedNames.has(repo.name))
    .map((repo) => ({
      name: repo.name,
      description: repo.description || 'Public repository on GitHub.',
      language: repo.primaryLanguage?.name || 'Code',
      stargazerCount: repo.stargazerCount ?? 0,
      url: repo.url,
    }))

  return {
    username: profile.login || GITHUB_USERNAME,
    source: 'live',
    totalContributions,
    totalCommitContributions,
    restrictedContributionsCount,
    longestStreak: stats.longestStreak,
    busiestDay: stats.busiestDay,
    days,
    otherRepos,
  }
}

async function main() {
  if (typeof process.loadEnvFile !== 'function') {
    loadLocalEnv()
  }
  const token = process.env.GITHUB_TOKEN?.trim()

  let payload
  if (token) {
    try {
      payload = await fetchLiveGitHubActivity(token)
      console.log(
        `[fetch-github-activity] LIVE GitHub data fetched for ${payload.username}: ${payload.totalContributions} totalContributions (${payload.totalCommitContributions} commits, ${payload.restrictedContributionsCount} private/restricted, ${payload.otherRepos.length} non-pinned repos).`,
      )
    } catch (err) {
      console.warn(
        `[fetch-github-activity] Live fetch failed (${err.message}); falling back to local mock dataset.`,
      )
      payload = generateDeterministicFallback()
    }
  } else {
    payload = generateDeterministicFallback()
    console.log(
      `[fetch-github-activity] GITHUB_TOKEN not set; fell back to local mock dataset (${payload.totalContributions} contributions, ${payload.otherRepos.length} extra repos).`,
    )
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true })
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
}

main()
