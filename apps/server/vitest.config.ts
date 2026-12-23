import { defineConfig } from 'vitest/config'

const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://hum:hum@localhost:5440/hum_test'

export default defineConfig({
  test: {
    globalSetup: 'test/global-setup.ts',
    // Suites share one database.
    fileParallelism: false,
    env: { NODE_ENV: 'test', DATABASE_URL: databaseUrl, APP_ORIGIN: 'http://localhost:5180', LOG_LEVEL: 'error' },
  },
})
