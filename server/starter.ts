import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Publication } from '../shared/model.ts';

const titles: [string, string, string, string[]][] = [
  ['pride-and-prejudice', 'Pride and Prejudice', 'Jane Austen', ['Romance', 'Fiction']],
  ['walden', 'Walden', 'Henry David Thoreau', ['Nature', 'Essays']],
  ['the-metamorphosis', 'The Metamorphosis', 'Franz Kafka', ['Fiction', 'German']],
  ['the-great-gatsby', 'The Great Gatsby', 'F. Scott Fitzgerald', ['Fiction', 'Modernism']],
  ['the-odyssey', 'The Odyssey', 'Homer', ['Poetry', 'Adventure']],
  ['frankenstein', 'Frankenstein', 'Mary Shelley', ['Gothic', 'Science fiction']],
  ['moby-dick', 'Moby-Dick', 'Herman Melville', ['Adventure', 'Fiction']],
  ['meditations', 'Meditations', 'Marcus Aurelius', ['Philosophy']],
  ['jane-eyre', 'Jane Eyre', 'Charlotte Brontë', ['Romance', 'Gothic']],
  ['the-time-machine', 'The Time Machine', 'H. G. Wells', ['Science fiction']],
  [
    'the-picture-of-dorian-gray',
    'The Picture of Dorian Gray',
    'Oscar Wilde',
    ['Gothic', 'Fiction'],
  ],
  ['the-art-of-war', 'The Art of War', 'Sun Tzu', ['Strategy', 'Philosophy']],
];

export function* starter() {
  const now = Date.now();
  for (const [index, [id, title, author, tags]] of titles.entries()) {
    const source = readFileSync(new URL(`../starter/${id}.html.gz`, import.meta.url));
    const input: Publication = {
      title,
      author,
      tags,
      format: 'html',
      content: gunzipSync(source).toString('utf8'),
    };
    yield { id, input, added: now - index };
  }
}
