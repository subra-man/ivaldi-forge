import { chromium } from 'playwright-core';

const targetUrl = process.env.E2E_URL || 'http://127.0.0.1:4173/';
const executablePath =
  process.env.CHROMIUM_PATH ||
  undefined;

async function main() {
  const launchOpts = {
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  };

  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (err) {
    // Fallback to installed macOS Chrome when Playwright browser bundle is absent
    browser = await chromium.launch({
      headless: true,
      channel: 'chrome',
    }).catch(() => {
      throw err;
    });
  }

  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      badResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(targetUrl, { waitUntil: 'networkidle' });

  // Verify initial shell and native dialog attributes
  await page.waitForSelector('[data-testid="traceparent-pill"]');
  const dialogHasRedundantRole = await page.$eval(
    '[data-testid="settings-dialog"]',
    (el) => el.hasAttribute('role') || el.hasAttribute('aria-modal'),
  );
  if (dialogHasRedundantRole) {
    throw new Error('Native <dialog> must not carry redundant role="dialog" or aria-modal.');
  }

  // Submit a diagnostic prompt and verify trajectory & citations update
  await page.fill('#agent-prompt', 'Verify Helm EKS /health probe and zero ACL leakage');
  await page.click('[data-testid="run-stream-btn"]');
  await page.waitForSelector('[data-testid="trajectory-list"] li');
  await page.waitForSelector('[data-testid="citation-chip"]');

  const stepCount = await page.locator('[data-testid="trajectory-list"] li').count();
  const citationCount = await page.locator('[data-testid="citation-chip"]').count();
  if (stepCount < 4) {
    throw new Error(`Expected >= 4 trajectory steps, got ${stepCount}`);
  }
  if (citationCount < 1) {
    throw new Error(`Expected >= 1 citation chip, got ${citationCount}`);
  }

  // Open and close native <dialog>
  await page.click('[data-testid="open-settings-btn"]');
  const isOpen = await page.$eval('[data-testid="settings-dialog"]', (el) => el.open);
  if (!isOpen) {
    throw new Error('Expected native <dialog> to be open after clicking Endpoint Settings.');
  }
  await page.click('[data-testid="close-settings-btn"]');
  const isStillOpen = await page.$eval('[data-testid="settings-dialog"]', (el) => el.open);
  if (isStillOpen) {
    throw new Error('Expected native <dialog> to be closed after clicking Close.');
  }

  await browser.close();

  if (consoleErrors.length > 0 || pageErrors.length > 0 || badResponses.length > 0) {
    throw new Error(
      `E2E errors detected:\nconsoleErrors=${JSON.stringify(consoleErrors)}\npageErrors=${JSON.stringify(pageErrors)}\nbadResponses=${JSON.stringify(badResponses)}`,
    );
  }

  console.log(`E2E passed against ${targetUrl} (steps=${stepCount}, citations=${citationCount})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
