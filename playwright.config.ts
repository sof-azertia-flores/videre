import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3178';
const all = !!process.env.VIDERE_ALL_BROWSERS;

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  reporter: 'list',
  workers: 1,
  timeout: 30000,
  expect: { timeout: 5000 },
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: { executablePath: process.env.CHROMIUM_PATH },
      },
    },
    ...(all
      ? [
          { name: 'firefox', use: { browserName: 'firefox' as const } },
          {
            name: 'webkit',
            use: {
              browserName: 'webkit' as const,
              launchOptions: { executablePath: process.env.WEBKIT_PATH },
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'node server/main.ts --port 3178 --host 127.0.0.1',
    env: { VIDERE_DB: ':memory:', VIDERE_STARTER: '1', VIDERE_TOKEN: '', VIDERE_ORIGIN: baseURL },
    url: baseURL + '/api/library',
    reuseExistingServer: false,
  },
});
