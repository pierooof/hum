import { execFileSync } from 'node:child_process'
import type { TestProject } from 'vitest/node'

/** Creates the test database if missing and applies pending migrations. Suites empty their own tables. */
export default function setup(project: TestProject) {
  const url = project.config.env.DATABASE_URL!
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('Tests need a database whose name ends in _test')
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' })
}
