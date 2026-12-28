import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  build: { license: { fileName: 'THIRD_PARTY_LICENSES.md' } },
  plugins: [
    react(),
    {
      name: 'videre-offline-shell',
      apply: 'build',
      closeBundle() {
        // Vite's license report only sees JavaScript dependencies.
        for (const family of ['dm-sans', 'newsreader', 'source-serif-4']) {
          const license = readFileSync(
            'node_modules/@fontsource-variable/' + family + '/LICENSE',
            'utf8',
          );
          appendFileSync(
            'dist/THIRD_PARTY_LICENSES.md',
            '\n## ' + family + ' (OFL-1.1)\n\n' + license + '\n',
          );
        }
        const files = readdirSync('dist', { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== 'sw.js')
          .map((f) => (f.parentPath + '/' + f.name).replaceAll('\\', '/').replace(/^dist\//, ''))
          .sort();
        const hash = createHash('sha256');
        const worker = readFileSync('client/sw.js', 'utf8');
        for (const file of files) hash.update(file).update(readFileSync('dist/' + file));
        const id = hash.update(worker).digest('hex').slice(0, 16);
        const urls = files.map((f) => '/' + f);
        writeFileSync(
          'dist/sw.js',
          `const VERSION = 'videre-shell-${id}';\nconst SHELL = ${JSON.stringify(urls)};\n` +
            worker,
        );
      },
    },
  ],
});
