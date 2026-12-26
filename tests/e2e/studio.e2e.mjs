import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { localApp } from '../support/local-app.mjs';

function detectExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return undefined;
}

const capture = process.env.LUMORA_CAPTURE_SCREENSHOTS === '1';
const captureDir = join(process.cwd(), 'docs', 'capturas');
if (capture) mkdirSync(captureDir, { recursive: true });

async function saveScreenshot(page, name) {
  if (!capture) return;
  const png = await page.screenshot({ fullPage: false });
  // Sharp strips EXIF/XMP metadata when re-encoding to WebP
  await sharp(png).webp({ quality: 86 }).toFile(join(captureDir, name));
}

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 2, `${label}: horizontal overflow detected (${overflow}px)`);
}

const app = localApp();
let browser;

try {
  app.migrate();
  await app.start();

  const probe = app.client();
  const meRes = await probe.request('/api/me');
  assert.equal(meRes.status, 200);
  const origin = new URL(meRes.url).origin;

  const executablePath = detectExecutable();
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!text.includes('favicon.ico')) errors.push(`console.error: ${text}`);
    }
  });

  // 1. Desktop Dashboard (Dark)
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.waitForSelector('.studio-hero h1');
  assert.equal(await page.title(), 'Apertelis — AI Creative Studio');
  assert.equal(await page.getByRole('button', { name: 'Apertelis, ir al inicio' }).count(), 1);
  await page.waitForTimeout(250);
  await assertNoOverflow(page, 'desktop-dashboard-dark');
  await saveScreenshot(page, 'inicio.webp');

  // 2. Chat View: clean demo streaming message + Markdown screenshot first
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.waitForSelector('.studio-chat-workspace');
  const textarea = page.getByLabel('Mensaje para Apertelis');
  await textarea.fill('Resume las ventajas de trabajar con prompts estructurados y añade un ejemplo en `JSON`.');
  await page.getByRole('button', { name: 'Enviar mensaje' }).click();
  await page.waitForSelector('.studio-message[data-own="false"] .chat-markdown', { timeout: 10_000 });
  await page.waitForFunction(() => !document.querySelector('[aria-label="Cancelar envío"]'), { timeout: 10_000 });
  await page.waitForSelector('.studio-badge-inline:has-text("Simulación")');
  await page.waitForTimeout(200);
  await assertNoOverflow(page, 'desktop-chat');
  await saveScreenshot(page, 'chat.webp');

  // 2b. XSS neutralization check (in separate message after clean screenshot)
  await textarea.fill('Comprobación XSS <script>window.__xss=1</script> [enlace](javascript:alert(1))');
  await page.getByRole('button', { name: 'Enviar mensaje' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.studio-message[data-own="true"]').length >= 2, { timeout: 10_000 });
  await page.waitForFunction(() => !document.querySelector('[aria-label="Cancelar envío"]'), { timeout: 10_000 });
  const xssState = await page.evaluate(() => ({
    executed: Boolean(window.__xss),
    hasJsLink: Boolean(document.querySelector('a[href^="javascript:"]')),
  }));
  assert.equal(xssState.executed, false, 'XSS payload must never execute');
  assert.equal(xssState.hasJsLink, false, 'javascript: links must be neutralized');

  // 3. Imagine View: persistent job submission & completion
  await page.getByRole('button', { name: 'Imagine', exact: true }).click();
  await page.waitForSelector('.studio-imagine');
  await page.getByPlaceholder('Describe la imagen que quieres crear…').fill('Un observatorio minimalista sobre una montaña al anochecer');
  await page.getByRole('button', { name: /Generar imagen/i }).click();
  await page.waitForSelector('.studio-image-render img', { timeout: 15_000 });
  await page.waitForTimeout(200);
  await assertNoOverflow(page, 'desktop-imagine');
  await saveScreenshot(page, 'imagine.webp');

  // 4. Biblioteca View: gallery + prompt templates
  await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  await page.waitForSelector('.studio-gallery-grid');
  await page.waitForTimeout(200);
  await assertNoOverflow(page, 'desktop-biblioteca');
  await saveScreenshot(page, 'biblioteca.webp');

  // The deterministic mock uses zero. Preserve that as a known valid seed,
  // then emulate legacy unknown metadata only inside this disposable store.
  await page.getByRole('button', { name: /Ampliar imagen:/ }).click();
  await page.getByText(/Semilla 0(?: ·|$)/).waitFor();
  await page.getByRole('button', { name: 'Cerrar ventana' }).click();
  assert.match(app.storagePath, /^\.lumora\/test-[a-f0-9]{12}\.sqlite$/);
  const legacyDb = new DatabaseSync(app.storagePath);
  try {
    assert.equal(legacyDb.prepare("UPDATE images SET metadata = json_set(metadata, '$.result.seed', NULL)").run().changes, 1);
  } finally { legacyDb.close(); }
  await page.getByRole('button', { name: 'Imagine', exact: true }).click();
  await page.getByText(/Semilla desconocida/).waitFor();
  await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  await page.getByRole('button', { name: /Ampliar imagen:/ }).click();
  await page.getByText(/Semilla desconocida/).waitFor();
  await page.getByRole('button', { name: 'Reutilizar parámetros' }).click();
  const advanced = page.getByRole('button', { name: 'Ajustes avanzados' });
  if (await advanced.getAttribute('aria-expanded') === 'false') await advanced.click();
  const seed = page.getByPlaceholder('Aleatoria', { exact: true });
  await seed.waitFor();
  assert.equal(await seed.inputValue(), '', 'An unknown legacy seed must be reused as automatic, not zero');
  await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();

  // Switch to Prompt Templates tab and create one
  await page.getByRole('tab', { name: /Plantillas/i }).click();
  await page.getByRole('button', { name: 'Nueva plantilla' }).click();
  await page.getByLabel('Título').fill('Escena nórdica');
  await page.getByLabel('Prompt', { exact: true }).fill('Minimalist Nordic fjord at dawn, soft mist');
  await page.getByRole('button', { name: 'Guardar plantilla' }).click();
  await page.waitForSelector('.studio-prompt-card:has-text("Escena nórdica")');

  // 5. Proveedores View: run diagnostics & check no secret leakage
  await page.getByRole('button', { name: 'Proveedores', exact: true }).click();
  await page.waitForSelector('.studio-providers-grid');
  await page.getByRole('button', { name: 'Ejecutar diagnóstico' }).click();
  await page.waitForSelector('.studio-diag-box.ok');
  await page.waitForTimeout(200);
  await assertNoOverflow(page, 'desktop-proveedores');
  await saveScreenshot(page, 'proveedores.webp');

  // 6. Switch to Light theme and capture Dashboard after full settle
  await page.getByRole('button', { name: /Usar tema claro/i }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
  await page.getByRole('button', { name: 'Inicio', exact: true }).click();
  await page.waitForSelector('.studio-nav button[aria-current="page"]:has-text("Inicio")');
  await page.waitForSelector('.studio-hero h1');
  await page.waitForFunction(() => {
    const countText = document.querySelector('.studio-activity-count strong')?.textContent ?? '—';
    return countText !== '—';
  }, { timeout: 10_000 });
  await page.waitForTimeout(350);
  await assertNoOverflow(page, 'desktop-dashboard-light');
  await saveScreenshot(page, 'inicio-claro.webp');

  // 7. Mobile Viewport (390×844, dark theme)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Usar tema oscuro/i }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await page.waitForSelector('.studio-hero h1');
  await page.waitForTimeout(350);
  await assertNoOverflow(page, 'mobile-dashboard');
  await saveScreenshot(page, 'movil.webp');

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.waitForSelector('.studio-chat-workspace');
  await assertNoOverflow(page, 'mobile-chat');

  await page.getByRole('button', { name: 'Imagine', exact: true }).click();
  await page.waitForSelector('.studio-imagine');
  await assertNoOverflow(page, 'mobile-imagine');

  await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  await page.waitForSelector('.studio-library-tabs');
  await assertNoOverflow(page, 'mobile-biblioteca');

  await page.getByRole('button', { name: 'Proveedores', exact: true }).click();
  await page.waitForSelector('.studio-providers-grid');
  await assertNoOverflow(page, 'mobile-proveedores');

  assert.equal(errors.length, 0, `Browser errors found:\n${errors.join('\n')}`);
  console.log(`E2E passed cleanly (${capture ? 'screenshots saved to docs/capturas/' : 'no screenshots'}).`);
} finally {
  await browser?.close();
  await app.dispose();
}
