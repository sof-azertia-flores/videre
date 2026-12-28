import { expect, test, type Page } from '@playwright/test';
import { type Book, type Library } from '../shared/model.ts';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function openPage(p: Page, number = 1) {
  await p.goto('/read/moby-dick/1/' + number);
  await expect(p.locator('.page-track')).toBeVisible();
  await p.evaluate(() => document.fonts.ready);
  await expect(p.locator('.running-head').first()).toBeVisible();
}

test('one page on a phone and two on desktop have the same text, links and page numbers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page);
  const text = await page.locator('[data-page="1"]').innerText();
  expect(text).toContain('Call me Ishmael');
  await expect(page.locator('.location')).toContainText('1–2');
  await expect(page.locator('.spine')).toHaveCSS('width', '1px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('[data-page="2"]')).toBeInViewport();
  await expect(page.locator('.location')).toContainText('1–2');
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\/1\/3$/);
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/\/1\/1$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.location')).toContainText('Page 1 of');
  expect(await page.locator('[data-page="1"]').innerText()).toEqual(text);
  await button(page, 'Next page').click();
  await expect(page).toHaveURL(/\/1\/2$/);
  await button(page, 'Previous page').click();
  await expect(page).toHaveURL(/\/1\/1$/);
  await button(page, 'Contents').click();
  await page.locator('.chapter-list button').nth(1).click();
  await expect(
    page.locator('.page-track h2').filter({ hasText: 'The Carpetbag' }),
  ).toBeInViewport();
  await button(page, 'Search in book').click();
  await page.getByLabel('Find text').fill('Call me Ishmael');
  await page.locator('.chapter-list button').first().click();
  await expect(page.locator('.page-track mark').first()).toBeInViewport();
  await button(page, 'Dismiss').click();
  await page.getByRole('button', { name: /Go to page/ }).click();
  await page.getByRole('spinbutton').fill('57');
  await page.getByRole('dialog').getByText('Go to page', { exact: true }).last().click();
  await expect(page).toHaveURL(/\/1\/57$/);
  await button(page, 'Reading settings').click();
  await button(page, 'Night').click();
  await button(page, 'Increase text size').click();
  await button(page, 'Done').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page).toHaveURL(/\/1\/57/);
  await page.reload();
  await expect(page.locator('[data-page="57"]')).toBeInViewport();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('oversized type fragments stay fully reachable in order and backward on a small phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openPage(page);
  await button(page, 'Reading settings').click();
  for (let i = 0; i < 6; i++) await button(page, 'Increase text size').click();
  await button(page, 'Done').click();
  const count = await page
    .locator('[data-page="1"]')
    .evaluate((el) => Number(getComputedStyle(el).columnCount));
  expect(count).toBeGreaterThan(1);
  for (let i = 0; i < count; i++) {
    await expect(page.locator('.part-label')).toContainText(i + 1 + '/' + count);
    const left = await page.locator('[data-page="1"]').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = Array.from(range.getClientRects()).filter(
        (r) => r.left >= 0 && r.left < innerWidth,
      );
      return Math.min(...rects.map((r) => r.left));
    });
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(31);
    await button(page, 'Next page').click();
  }
  await expect(page).toHaveURL(/\/1\/2$/);
  await button(page, 'Previous page').click();
  await expect(page.locator('.part-label')).toContainText(count + '/' + count);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('[data-page="1"]')).toBeInViewport();
  await expect(page.locator('.page-track')).toBeVisible();
});

test('phone navigation, tag filter and saved library views work without horizontal overflow', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.collection')).toBeVisible();
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [540, 750],
    [690, 900],
    [800, 700],
    [1024, 768],
    [1280, 720],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Tags', exact: true }).click();
  await page.locator('.tag-item a').filter({ hasText: 'Romance' }).click();
  await expect(page.locator('.book')).toHaveCount(2);
  await button(page, 'List view').click();
  await page.reload();
  await expect(page.locator('.collection.list')).toBeVisible();
  await button(page, 'Search').click();
  await page.getByRole('textbox', { name: 'Search library' }).fill('brontë');
  await expect(page.locator('.collection .book')).toHaveCount(1);
  await expect(page.locator('.collection .book h3')).toHaveText('Jane Eyre');
  await button(page, 'Clear search').first().click();
  await button(page, 'Grid view').click();
  await expect(page.locator('.collection.grid')).toBeVisible();
});

test('a new publication, bookmark, tag changes, new edition and archived edition all work in the GUI', async ({
  page,
  request,
  browserName,
}) => {
  const title = 'Test voyage ' + browserName;
  await page.goto('/');
  await button(page, 'Add book').click();
  await button(page, 'Paste text').click();
  await page.getByLabel('Format').selectOption('html');
  await page
    .getByLabel('Content', { exact: true })
    .fill(
      '<h1>The start</h1><p>Our trip begins <a href="#coast">by the coast</a>.</p><h2 id="coast">The shore</h2><p>Sea glass.</p>',
    );
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Author', { exact: true }).fill('Test Author');
  await page.getByLabel('Tags', { exact: true }).fill('Voyage, Travel, voyage');
  await page.getByRole('dialog').getByRole('button', { name: 'Add book' }).click();
  const card = page.locator('.collection .book').filter({ hasText: title });
  await expect(card.locator('.tag')).toHaveCount(2);
  await card.locator('.cover-link').click();
  await page.getByText('by the coast', { exact: true }).click();
  await expect(page).toHaveURL(/\/1\/2$/);
  await button(page, 'Add bookmark').click();
  const url = page.url();
  await button(page, 'Back to library').click();
  await page.getByRole('link', { name: 'Bookmarks', exact: true }).click();
  await expect(page.locator('.saved-page').filter({ hasText: title })).toContainText('Sea glass.');
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await button(page, 'Manage ' + title).click();
  await page.getByLabel('Tags', { exact: true }).fill('Private');
  await button(page, 'Save tags').click();
  await expect(card.locator('.tag')).toHaveText(['Private']);
  await button(page, 'Manage ' + title).click();
  await button(page, 'New edition').click();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'revised.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# A new edition\n\nA longer journey.'),
    });
  await button(page, 'Publish edition').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await card.locator('h3 a').click();
  await expect(page).toHaveURL(/\/2\/1$/);
  await expect(page.locator('.page-track')).toContainText('A longer journey.');
  await button(page, 'Book editions').click();
  await page.locator('.edition a').filter({ hasText: 'Edition 1' }).click();
  await expect(page).toHaveURL(url);
  await expect(button(page, 'Remove bookmark')).toBeVisible();
  const list = (await request.get('/api/books').then((r) => r.json())) as Book[];
  const book = list.find((b) => b.editions[0].title === title)!;
  expect(book.editions.length).toBe(2);
  await request.delete('/api/books/' + book.id);
});

test('a cold offline launch reopens a saved book and syncs changes after reconnecting', async ({
  page,
  context,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const prefix = '/api/books/walden/versions/1';
  await request.delete(prefix + '/progress');
  await request.delete(prefix + '/bookmarks/2');
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.locator('.book').filter({ hasText: 'Walden' }).locator('.cover-link').click();
  await expect(page.locator('[data-page="1"]')).toBeInViewport();
  await expect
    .poll(async () => await page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('[data-page="1"]')).toBeInViewport();
  await button(page, 'Next page').click();
  await expect(page).toHaveURL(/\/1\/2$/);
  await button(page, 'Add bookmark').click();
  await page.reload();
  await expect(button(page, 'Remove bookmark')).toBeVisible();
  await context.setOffline(false);
  async function snapshot(): Promise<Library> {
    return request.get('/api/library').then((r) => r.json());
  }
  await expect
    .poll(async () =>
      (await snapshot()).bookmarks.some((b) => b.bookId === 'walden' && b.page === 2),
    )
    .toBe(true);
  expect((await snapshot()).books.find((b) => b.id === 'walden')!.editions[0].progress?.page).toBe(
    2,
  );
});

test('links and search find the correct continuation at 160% scale', async ({ page, request }) => {
  const data = await request.post('/api/books', {
    data: {
      format: 'html',
      title: 'A journey',
      content:
        '<h1>Origins</h1><p><a href="#later">Find the bridge</a>. ' +
        'We walk along the river. '.repeat(23) +
        '<strong id="later">Blue bridge</strong> beside us.</p>',
    },
  });
  const book = (await data.json()) as Book;
  expect(book.editions[0].pageCount).toBe(1);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/read/' + book.id + '/1/1');
  await button(page, 'Reading settings').click();
  for (let i = 0; i < 6; i++) await button(page, 'Increase text size').click();
  await button(page, 'Done').click();
  const target = page.locator('.page-track strong');
  await expect(target).not.toBeInViewport();
  await page.getByRole('link', { name: 'Find the bridge' }).click();
  await expect(target).toBeInViewport();
  await expect(page).toHaveURL(/part=[1-9]/);
  await button(page, 'Page 1').click();
  await expect(target).not.toBeInViewport();
  await button(page, 'Search in book').click();
  await page.getByLabel('Find text').fill('bridge beside');
  await page.locator('.chapter-list button').first().click();
  await expect(page.locator('.page-track mark').first()).toBeInViewport();
  await expect(page.locator('.page-track mark')).toHaveCount(2);
  await request.delete('/api/books/' + book.id);
});

test('a library bookmark has an immediate excerpt and search survives reading and returning', async ({
  page,
  request,
  browserName,
}) => {
  const title = 'Sand dunes ' + browserName;
  const response = await request.post('/api/books', {
    data: {
      title,
      author: 'Ruth',
      tags: ['Sand'],
      format: 'markdown',
      content: '# The coast\n\nSalt water.\n\n## Night\n\nThe moon rose over the dunes.',
    },
  });
  const { id } = (await response.json()) as Book;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/read/' + id + '/1/2');
    await expect(page.locator('.page-track')).toBeVisible();
    await button(page, 'Back to library').click();
    await expect(page.locator('.hero h1')).toHaveText(title);
    await button(page, 'Bookmark page 2').click();
    await expect(page.locator('.hero .mark')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', { name: 'Bookmarks', exact: true }).click();
    await expect(page.locator('.saved-page').filter({ hasText: title })).toContainText(
      'The moon rose over the dunes.',
    );
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.keyboard.press('/');
    await page.getByLabel('Search library').fill('dunes');
    await expect(page.locator('.book')).toHaveCount(1);
    await page.locator('.book .cover-link').click();
    await expect(page).toHaveURL(/\/1\/2$/);
    await button(page, 'Back to library').click();
    await expect(page.getByLabel('Search library')).toHaveValue('dunes');
    await page.getByRole('link', { name: 'Videre home' }).click();
    await expect(page.getByLabel('Search library')).toHaveValue('');
    await button(page, 'Manage ' + title).click();
    await button(page, 'Mark finished').click();
    await expect(page.locator('.hero h1')).not.toHaveText(title);
    await button(page, 'Manage ' + title).click();
    await page.getByRole('link', { name: 'Read again' }).click();
    await expect(page).toHaveURL(/\/1\/1$/);
  } finally {
    await request.delete('/api/books/' + id);
  }
});
