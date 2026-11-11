/** @type {import('jest').Config} */
const config = {
  testEnvironment: 'jest-environment-jsdom',
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          // ts-jest does not support moduleResolution: bundler; override to node
          moduleResolution: 'node',
          // preserve → react-jsx so JSX in test files is compiled correctly
          jsx: 'react-jsx',
          // Keep all other settings from the project tsconfig
        },
      },
    ],
  },
  moduleNameMapper: {
    // Support the @/* path alias defined in tsconfig
    '^@/(.*)$': '<rootDir>/$1',
  },
  // Only look in __tests__ directories and *.test.ts(x) files; exclude node_modules
  testMatch: [
    '**/__tests__/**/*.test.{ts,tsx}',
    '**/*.test.{ts,tsx}',
  ],
  testPathIgnorePatterns: ['/node_modules/', '/.next/'],
  setupFilesAfterEnv: ['@testing-library/jest-dom'],
};

module.exports = config;
