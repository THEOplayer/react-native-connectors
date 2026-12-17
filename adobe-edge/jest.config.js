/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts'],
  moduleNameMapper: {
    '^@theoplayer/react-native-analytics-adobe-edge$': '<rootDir>/src/index',
  },
  // Alloy and its dependencies ship ES modules only; the tracker tests run Alloy's real media modules.
  transform: {
    'node_modules/(@adobe|uuid)/.+\\.js$': 'babel-jest',
  },
  transformIgnorePatterns: ['/node_modules/(?!(@adobe|uuid)/)'],
};
