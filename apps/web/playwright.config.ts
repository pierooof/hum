import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://localhost:3400'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL, locale: 'en-US', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, grep: /@phone/ },
  ],
  webServer: {
    command: 'npx vite build && cd ../server && npx tsx test/e2e-server.ts',
    url: `${baseURL}/health/ready`,
    env: {
      NODE_ENV: 'test',
      PORT: '3400',
      APP_ORIGIN: baseURL,
      LOG_LEVEL: 'warn',
      DEMO_ENABLED: 'true',
      MAX_USERS: '1000000', // Accounts from earlier runs stay in the database.
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgresql://hum:hum@localhost:5440/hum_e2e_test',
    },
  },
})
