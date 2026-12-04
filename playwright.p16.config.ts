import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.p16.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results/p16',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report/p16', open: 'never' }]],
  use: {
    baseURL: process.env.P16_BASE_URL ?? 'http://127.0.0.1:3214',
    browserName: 'chromium',
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
})
