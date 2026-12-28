import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';

test('library, publication dialogs and reader pass automated accessibility checks', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const check = async (screen: string) => {
    await page.evaluate(() => document.fonts.ready);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect
      .soft(
        result.violations.map(({ id, nodes }) => ({
          id,
          nodes: nodes.map((n) => [n.target, n.failureSummary]),
        })),
        screen,
      )
      .toEqual([]);
  };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.collection')).toBeVisible();
  await check('library');
  await button('Manage Pride and Prejudice').click();
  await check('details');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 740 });
  await button('Add book').click();
  await check('add book');
  await page.keyboard.press('Escape');
  await button('Settings').click();
  await button('Night').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await check('night library');
  await page.getByRole('link', { name: 'Tags', exact: true }).click();
  await check('tags');
  await page.goto('/read/moby-dick/1/1');
  await expect(page.locator('.page-track')).toBeVisible();
  await check('reader');
  await button('Reading settings').click();
  await check('reading settings');
});
