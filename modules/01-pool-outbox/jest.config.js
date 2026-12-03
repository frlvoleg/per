/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  transform: { '^.+\\.ts$': '@swc/jest' },
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  globalSetup: '<rootDir>/test/globalSetup.ts',
  // all test files share one DB schema → run them one by one
  maxWorkers: 1,
  testTimeout: 20000,
  // unfinished learner code may leak connections; never let that hang the run
  forceExit: true,
  verbose: true,
};
