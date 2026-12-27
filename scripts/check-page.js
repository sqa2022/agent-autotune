import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { retryPage } from './retry-page.js'
import { inspectLog } from '../src/retry-budget.js'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
})
const temp = mkdtempSync(join(tmpdir(), 'autotune-offline-'))
try {
  const path = join(temp, 'index.html')
  writeFileSync(path, retryPage())
  for (const width of [1080, 768, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 990 }, offline: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith('file:') && !r.url().startsWith('blob:')) errors.push(r.url())
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(pathToFileURL(path).href)
    const text = (id) => page.locator('#' + id).innerText()
    const click = (id) => page.locator('#' + id).click()
    const cap = (n) =>
      page
        .locator('#options button')
        .nth(n - 1)
        .click()
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        'Layout overflow at ' + width,
      )
    assert.equal(await text('saved'), '384,052', errors.join(' '))
    assert.equal(await text('position'), '1 / 9')
    assert.equal(await page.locator('#models option').count(), 8)
    await fits()
    if (width === 1080 && process.env.RETRY_SCREENSHOT) {
      const { x, y, width: w, height } = await page.locator('#overview').boundingBox()
      await page.screenshot({
        path: process.env.RETRY_SCREENSHOT,
        clip: { x: x - 24, y: y - 20, width: w + 48, height: height + 40 },
      })
    }
    await click('next')
    assert.match(await text('identity'), /437/)
    await click('back')
    await click('back')
    assert.match(await text('position'), /9 \/ 9/)
    await page.locator('#goal').selectOption({ label: '90%' })
    assert.match(await text('comparison'), /Llama-4-Scout/)
    await page.locator('#goal').selectOption({ label: '100%' })
    assert.match(await text('comparison'), /saved no tokens/)
    await page.locator('#goal').selectOption({ label: '95%' })
    assert.match(await text('comparison'), /378 of 387/)
    for (const n of [1, 2, 3, 4, 5]) {
      await cap(n)
      assert.equal(
        await text('saved'),
        inspectLog({ limit: n }).evaluation.saved.toLocaleString('en-US'),
      )
      await fits()
    }
    await cap(4)
    await page.locator('#models').selectOption('Gemini-2.5-Pro')
    assert.equal(await text('lost'), '0')
    assert.ok(await page.locator('#case').isHidden())
    await page.locator('#method').evaluate((d) => (d.open = true))
    const download = page.waitForEvent('download')
    await click('download')
    const file = await download
    assert.deepEqual(readFileSync(await file.path()), readFileSync('examples/retries/mbpp.jsonl'))
    await click('open')
    const upload = (body) =>
      page.locator('#file').setInputFiles({
        name: 'trace.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from(body),
      })
    await upload('{"id":"<img src=x>"}')
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.match(await text('error'), /Line 1/)
    await fits()
    const row = {
      id: 'local-identifier',
      model: 'local-model',
      steps: [
        { event: 'failure', tokens: 20, error: 'private' },
        { event: 'pass', tokens: 130 },
      ],
    }
    await upload(JSON.stringify(row))
    await page.locator('#dialog').waitFor({ state: 'hidden' })
    assert.equal(await text('saved'), '130')
    assert.equal(await text('lost'), '1')
    assert.doesNotMatch(await page.locator('body').innerText(), /private/)
    await page.evaluate(() =>
      Object.defineProperty(globalThis.navigator, 'clipboard', { value: undefined, configurable: true }),
    )
    await click('share')
    const report = await page.locator('#manual').inputValue()
    assert.match(report, /130 tokens/)
    assert.doesNotMatch(report, /local-identifier|local-model|private|trace.jsonl/)
    assert.doesNotMatch(page.url(), /local|private|trace\.jsonl/)
    await fits()
    await click('open')
    await upload(JSON.stringify({ ...row, steps: Array.from({ length: 10 }, () => row.steps[0]) }))
    await page.locator('#dialog').waitFor({ state: 'hidden' })
    await page.locator('#limit').selectOption('3')
    assert.equal(await text('saved'), '140')
    await click('reset')
    assert.equal(await text('lost'), '9')
    await fits()
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      width,
      'px · limits, model filter, policy targets, local import, Markdown and downloads passed offline',
    )
  }
} finally {
  await browser.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
}
