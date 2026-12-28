import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Book } from '../shared/model.ts';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

async function swipe(page: Page, from: number, to: number) {
  // Chromium supports native touch sequences over CDP, which lets us catch
  // compatibility-click suppression after a fling. Exercise the same DOM
  // gesture path on engines where Playwright only exposes individual taps.
  if (page.context().browser()?.browserType().name() === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: from, y: 345 }],
      });
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: from + ((to - from) * i) / 8, y: 345 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach();
    }
  } else {
    await page.locator('.stage').evaluate(
      (el, [from, to]) => {
        for (const name of ['touchstart', 'touchmove', 'touchend']) {
          const point = { clientX: name === 'touchstart' ? from : to, clientY: 345 };
          el.dispatchEvent(
            Object.assign(new Event(name, { bubbles: true, cancelable: true }), {
              touches: name === 'touchend' ? [] : [point],
              changedTouches: [point],
            }),
          );
        }
      },
      [from, to],
    );
  }
}

test('an illustrated book works offline with swipes and the first subsequent tap', async ({
  page,
  context,
  request,
}) => {
  const image = 'data:image/png;base64,' + readFileSync('public/icon-192.png').toString('base64');
  const response = await request.post('/api/books', {
    data: {
      format: 'html',
      title: 'An illustrated field guide',
      tags: ['Test'],
      content:
        '<h1>Trail</h1><p>Follow the river.</p><h2>Valley</h2><img alt="A map" src="' +
        image +
        '">',
    },
  });
  const { id } = (await response.json()) as Book;
  try {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page
      .locator('.book')
      .filter({ hasText: 'An illustrated field guide' })
      .locator('.cover-link')
      .tap();
    await expect(page.locator('.running-head')).toBeVisible();
    const asset = await page.locator('.page-track img').getAttribute('src');
    await expect
      .poll(() => page.evaluate(async (src) => !!(await caches.match(src!)), asset))
      .toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('.running-head')).toBeVisible();
    await swipe(page, 315, 65);
    await expect(page).toHaveURL(/\/1\/2$/);
    const map = page.getByRole('img', { name: 'A map' });
    await expect(map).toBeInViewport();
    await expect.poll(() => map.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBe(192);
    await swipe(page, 65, 315);
    await expect(page).toHaveURL(/\/1\/1$/);
    await page.getByRole('button', { name: 'Back to library' }).tap();
    await expect(page.locator('.collection')).toBeVisible();
    await page.getByRole('link', { name: 'Resume reading' }).tap();
    await expect(page).toHaveURL('/read/' + id + '/1/1');
  } finally {
    await context.setOffline(false);
    await request.delete('/api/books/' + id);
  }
});
