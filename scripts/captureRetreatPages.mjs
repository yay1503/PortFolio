import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')
const OUTPUT_DIR = path.join(PROJECT_ROOT, 'public', 'retreat')
const DEV_URL = 'http://localhost:5173'
const VIEWPORT = { width: 1440, height: 900 }

async function loadPlaywright() {
  try {
    return await import('playwright')
  } catch {
    const require = createRequire(import.meta.url)
    const localAppData = process.env.LOCALAPPDATA || ''
    const npxCacheDir = path.join(localAppData, 'npm-cache', '_npx')
    if (fs.existsSync(npxCacheDir)) {
      for (const entry of fs.readdirSync(npxCacheDir)) {
        const candidate = path.join(npxCacheDir, entry, 'node_modules', 'playwright')
        if (fs.existsSync(candidate)) {
          return require(candidate)
        }
      }
    }
    throw new Error(
      'Playwright package not found in project node_modules or npx cache.',
    )
  }
}

async function isServerUp(url) {
  try {
    const res = await fetch(url)
    return res.ok
  } catch {
    return false
  }
}

async function ensureDevServer() {
  if (await isServerUp(DEV_URL)) {
    return { spawned: null }
  }

  const command = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const child = spawn(command, ['vite', '--port', '5173', '--strictPort'], {
    cwd: PROJECT_ROOT,
    stdio: 'ignore',
    shell: process.platform === 'win32',
    detached: false,
  })

  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    if (await isServerUp(DEV_URL)) {
      return { spawned: child }
    }
    await new Promise((r) => setTimeout(r, 250))
  }

  child.kill()
  throw new Error(`Timed out waiting for Vite dev server at ${DEV_URL}`)
}

async function stopSpawnedServer(child) {
  if (!child || child.killed) return
  if (process.platform === 'win32' && child.pid) {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      })
      killer.on('close', () => resolve())
      killer.on('error', () => resolve())
    })
  } else {
    child.kill('SIGTERM')
  }
}

async function setTopNavHidden(page, hidden) {
  await page.evaluate((hide) => {
    const header = document.querySelector('header[aria-label="Primary portfolio navigation"]')
    if (header) {
      header.style.display = hide ? 'none' : ''
    }
    const audioBtn = document.querySelector('button[aria-label="Mute audio"], button[aria-label="Unmute audio"]')
    if (audioBtn) {
      audioBtn.style.display = hide ? 'none' : ''
    }
  }, hidden)
}

async function clickNavStop(page, label) {
  await setTopNavHidden(page, false)
  const navBtn = page.getByRole('button', { name: new RegExp(`^${label}$`, 'i') })
  await navBtn.waitFor({ state: 'visible', timeout: 25000 })
  await page.waitForFunction(
    (targetLabel) => {
      const btn = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent?.trim().toLowerCase() === targetLabel.toLowerCase(),
      )
      return Boolean(btn && !btn.disabled)
    },
    label,
    { timeout: 25000 },
  )
  await navBtn.click()
}

async function captureSection(page, fileName) {
  await setTopNavHidden(page, true)
  await page.waitForTimeout(180)
  const outPath = path.join(OUTPUT_DIR, fileName)
  await page.screenshot({ path: outPath })
  await setTopNavHidden(page, false)
  const stats = fs.statSync(outPath)
  console.log(`[captureRetreatPages] Saved ${fileName} (${stats.size} bytes)`)
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true })
  const { playwright, chromium } = await loadPlaywright()
  const engine = chromium || playwright?.chromium
  const { spawned } = await ensureDevServer()

  let browser
  try {
    browser = await engine.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl'],
    })

    const page = await browser.newPage({ viewport: VIEWPORT })
    await page.goto(DEV_URL, { waitUntil: 'networkidle' })

    // 1. Opening ("JAY PATIL" stardust title & cosmic horizon) -> Act 3 via Skip Intro
    const skipBtn = page.getByRole('button', { name: /skip intro/i })
    await skipBtn.waitFor({ state: 'visible', timeout: 10000 })
    await skipBtn.click()

    // Wait for "JAY PATIL" stardust text + role + CTA to coalesce cleanly (~3.0s)
    const travelBtn = page.getByRole('button', { name: /click to travel/i })
    await travelBtn.waitFor({ state: 'visible', timeout: 10000 })
    await page.waitForTimeout(2600)
    await captureSection(page, 'opening.png')

    // 2. Galaxy view from the intro -> Click Travel and wait until HeroGalaxy Arrival hold (~7.0s)
    await travelBtn.click()
    await page.waitForTimeout(7000)
    await captureSection(page, 'galaxy.png')

    // 3. About (Stop 0) -> Wait until Act 5 TopNav enables and camera settles on About Planet + Overlay
    const aboutNav = page.getByRole('button', { name: /^about$/i })
    await aboutNav.waitFor({ state: 'visible', timeout: 25000 })
    await page.waitForFunction(
      () => {
        const btn = Array.from(document.querySelectorAll('button')).find(
          (b) => b.textContent?.trim().toLowerCase() === 'about',
        )
        return Boolean(btn && !btn.disabled)
      },
      null,
      { timeout: 25000 },
    )
    await page.waitForTimeout(2500)
    await captureSection(page, 'about.png')

    // 4. Skills (Stop 1) -> Self-drawing constellations illuminated
    await clickNavStop(page, 'Skills')
    await page.waitForTimeout(3400)
    await captureSection(page, 'skills.png')

    // 5. Projects (Stop 2) -> Solar System of worlds
    await clickNavStop(page, 'Projects')
    await page.waitForTimeout(3400)
    await captureSection(page, 'projects.png')

    // 6. Activity (Stop 3) -> Orbit of Work & full contributions counter
    await clickNavStop(page, 'Activity')
    await page.waitForTimeout(4400)
    await captureSection(page, 'activity.png')

    // 7. Education (Stop 4) -> Stellar Nursery with all 3 cards + CGPA 8.85 settled
    await clickNavStop(page, 'Education')
    await page.waitForFunction(
      () => {
        const txt = document.body.innerText || ''
        return (
          txt.includes('8.85') &&
          txt.includes('IIT Jodhpur') &&
          txt.includes('Deep Global School') &&
          txt.includes('Anand Ashram English High School')
        )
      },
      null,
      { timeout: 20000 },
    )
    await page.waitForTimeout(1800)
    await captureSection(page, 'education.png')
  } finally {
    if (browser) {
      await browser.close()
    }
    await stopSpawnedServer(spawned)
  }
}

main().catch((err) => {
  console.error('[captureRetreatPages] Failed:', err)
  process.exit(1)
})
