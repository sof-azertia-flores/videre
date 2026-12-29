import { once } from 'node:events';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createApp } from '../server/http.ts';
import { Store } from '../server/store.ts';

test('a private, empty library supports sign-in, import and sign-out on a small phone', async ({
  page,
}) => {
  const store = new Store(':memory:');
  await store.initialize(false);
  const server = createApp(store, {
    origin: 'http://127.0.0.1',
    password: 'reader password',
    apiKey: 'agent-key',
    feedKey: 'feed-key',
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Missing web server address');
  const url = 'http://127.0.0.1:' + addr.port;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  async function check() {
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect.soft(result.violations.map((v) => v.id)).toEqual([]);
  }
  try {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(url);
    await expect(button('Unlock')).toBeVisible();
    await check();
    const key = page.getByLabel('Library password');
    await key.fill('incorrect');
    await button('Unlock').click();
    await expect(page.getByRole('alert')).toContainText('incorrect');
    await key.fill('reader password');
    await button('Unlock').click();
    await expect(button('Add your first book')).toBeVisible();
    await check();
    await button('Add your first book').click();
    await button('Paste text').click();
    await page.getByLabel('Content', { exact: true }).fill('# A secret journal\n\nFirst entry.');
    await page.getByRole('dialog').getByRole('button', { name: 'Add book' }).click();
    await expect(page.locator('.collection .book')).toHaveCount(1);
    await check();
    await page.locator('.collection .cover-link').click();
    await expect(page.locator('.page-track')).toContainText('First entry.');
    await button('Add bookmark').click();
    await button('Back to library').click();
    await button('Settings').click();
    await expect(page.getByText(url + '/api/mcp', { exact: true })).toBeVisible();
    await check();
    await button('Sign out and clear offline books').click();
    await expect(button('Unlock')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('videre:pending'))).toBe('[]');
    const copies = await page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const open = indexedDB.open('videre');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const count = db.transaction('books').objectStore('books').count();
            count.onsuccess = () => {
              resolve(count.result);
              db.close();
            };
            count.onerror = () => reject(count.error);
          };
        }),
    );
    expect(copies).toBe(0);
    expect(store.books()).toHaveLength(1);
    expect((await page.request.get(url + '/api/library')).status()).toBe(401);
  } finally {
    server.close();
    server.closeAllConnections();
    store.close();
  }
});
