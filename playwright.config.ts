import { defineConfig, devices } from '@playwright/test';

function chromiumMobileProfile(deviceName: 'Pixel 7' | 'iPhone 14') {
  const { defaultBrowserType, ...rest } = devices[deviceName];
  void defaultBrowserType;
  return { ...rest, browserName: 'chromium' as const };
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'https://127.0.0.1:4173',
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'Pixel 7',
      use: chromiumMobileProfile('Pixel 7'),
    },
    {
      name: 'iPhone 14',
      use: chromiumMobileProfile('iPhone 14'),
    },
  ],
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'https://127.0.0.1:4173',
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
