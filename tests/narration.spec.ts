import { test, expect, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const current = (page: Page) => page.evaluate(() => window.testSpeech.current?.text);
const finish = (page: Page) =>
  page.evaluate(() =>
    window.testSpeech.current?.onend?.(
      new SpeechSynthesisEvent('end', { utterance: window.testSpeech.current }),
    ),
  );

declare global {
  interface Window {
    testSpeech: { current?: SpeechSynthesisUtterance; cancelled: number };
  }
}

async function speech(page: Page) {
  await page.addInitScript(() => {
    // Use deterministic utterance events on CI with no installed speech engine.
    const test: Window['testSpeech'] = (window.testSpeech = { cancelled: 0 });
    // The browser's native setter only accepts OS-provided Voice objects.
    Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', {
      writable: true,
      value: null,
    });
    const engine = Object.assign(new EventTarget(), {
      getVoices: () => [
        { voiceURI: 'device', lang: 'en-US', localService: true, name: 'Local' },
        { voiceURI: 'second', lang: 'en-GB', localService: true, name: 'Second' },
      ],
      speak: (utterance: SpeechSynthesisUtterance) => {
        test.current = utterance;
        utterance.onstart?.(new SpeechSynthesisEvent('start', { utterance }));
      },
      cancel: () => {
        test.cancelled++;
        delete test.current;
      },
    });
    Object.defineProperty(window, 'speechSynthesis', { value: engine });
  });
}

for (const width of [320, 1280])
  test('listen, pause, resume and follow pages at ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 740 });
    await speech(page);
    const response = await request.post('/api/books', {
      data: {
        format: 'markdown',
        title: 'Listen',
        content: '# First\n\nListen **here**. Another sentence.\n\n## Second\n\nThe end.',
      },
    });
    const { id } = await response.json();
    try {
      await page.goto('/read/' + id + '/1/1');
      await button(page, 'Read aloud').click();
      const tray = page.getByRole('region', { name: 'Read aloud player' });
      await expect(tray).toBeVisible();
      expect(await tray.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(
        await page.locator('.reader-bar').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await button(page, 'Play reading').click();
      await expect.poll(() => current(page)).toBe('First');
      await finish(page);
      await expect.poll(() => current(page)).toBe('Listen here.');
      await expect(page.locator('mark').first()).toBeInViewport();
      await page.evaluate(() => {
        const utterance = window.testSpeech.current!;
        utterance.onboundary?.(new SpeechSynthesisEvent('boundary', { utterance, charIndex: 7 }));
      });
      await button(page, 'Pause reading').click();
      expect(await current(page)).toBeUndefined();
      await button(page, 'Play reading').click();
      expect(await current(page)).toBe('here.');
      await page.getByLabel('Playback speed').selectOption('1.5');
      expect(await page.evaluate(() => window.testSpeech.current?.rate)).toBe(1.5);
      await button(page, 'Listening options').click();
      await page.getByLabel('Reading voice').selectOption('second');
      await button(page, 'Done').click();
      expect(await page.evaluate(() => window.testSpeech.current?.voice?.name)).toBe('Second');
      await button(page, 'Next passage').click();
      expect(await current(page)).toBe('Another sentence.');
      await button(page, 'Stop listening').click();
      expect(await current(page)).toBeUndefined();
      await page.reload();
      await button(page, 'Read aloud').click();
      await button(page, 'Play reading').click();
      expect(await current(page)).toBe('Another sentence.');
      await finish(page);
      await expect(page).toHaveURL('/read/' + id + '/1/2');
      await expect.poll(() => current(page)).toBe('Second');
      await button(page, 'Previous passage').click();
      await expect(page).toHaveURL('/read/' + id + '/1/1');
      await button(page, 'Next passage').click();
      await finish(page);
      await expect.poll(() => current(page)).toBe('The end.');
      await finish(page);
      await expect(button(page, 'Replay book')).toBeVisible();
      await button(page, 'Replay book').click();
      await button(page, 'Back to library').click();
      await expect.poll(() => current(page)).toBeUndefined();
    } finally {
      await request.delete('/api/books/' + id);
    }
  });

test('speech follows phone columns and stops on navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await speech(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      'videre:reading',
      JSON.stringify({ size: 160, leading: 1.8, font: 'serif', layout: 'single' }),
    ),
  );
  await page.goto('/read/moby-dick/1/1');
  await button(page, 'Read aloud').click();
  await button(page, 'Play reading').click();
  for (let i = 0; i < 12 && !page.url().includes('part='); i++) {
    await finish(page);
    await page.waitForTimeout(50);
  }
  await expect(page).toHaveURL(/part=[1-9]/);
  await expect(page.locator('mark').first()).toBeInViewport();
  await button(page, 'Next page').click();
  await expect.poll(() => current(page)).toBeUndefined();
  await expect(page.getByRole('region', { name: 'Read aloud player' })).toHaveCount(0);
});

test('unavailable speech gives a clear fallback and leaves the reader usable', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'speechSynthesis', { value: undefined }),
  );
  await page.goto('/read/moby-dick/1/1');
  await button(page, 'Read aloud').click();
  await expect(page.getByText(/Read aloud is unavailable/)).toBeVisible();
  await button(page, 'Stop listening').click();
  await expect(page.locator('.page-track')).toContainText('Call me Ishmael');
});
