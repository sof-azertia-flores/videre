import { test } from 'node:test';
import assert from 'node:assert/strict';
import { narration } from '../client/narration.ts';
import type { Layout } from '../shared/model.ts';

test('spoken passages follow reading order across formatting, images, empty pages and long text', () => {
  const long = 'A'.repeat(189) + '🙂' + '漢'.repeat(400);
  const layout: Layout = {
    chapters: [],
    language: 'en',
    pages: [
      [
        { kind: 'heading', runs: [{ text: 'Title' }] },
        { kind: 'paragraph', runs: [{ text: 'Hello, ' }, { text: 'reader! Next sentence.' }] },
      ],
      [{ kind: 'rule', runs: [] }],
      [
        { kind: 'image', runs: [{ text: 'A map.' }] },
        { kind: 'paragraph', runs: [{ text: long }] },
      ],
    ],
  };
  const reader = narration(layout);
  const heading = reader.at({ page: 1, block: 0, offset: 0 })!;
  assert.equal(heading.text, 'Title');
  assert.equal(reader.step(heading, -1), undefined);
  const hello = reader.step(heading, 1)!;
  assert.equal(hello.text, 'Hello, reader!');
  const next = reader.step(hello, 1)!;
  assert.equal(next.text, 'Next sentence.');
  assert.deepEqual(reader.at({ page: 1, block: 1, offset: 18 }), next);
  const image = reader.step(next, 1)!;
  assert.equal(image.text, 'A map.');
  assert.equal(image.page, 3);
  assert.deepEqual(reader.step(image, -1), next);
  let all = '';
  for (let item = reader.step(image, 1); item; item = reader.step(item, 1)) {
    assert.ok(item.text.length <= 190);
    assert.doesNotMatch(item.text, /[\ud800-\udbff]$/);
    all += item.text;
  }
  assert.equal(all, long);
});
