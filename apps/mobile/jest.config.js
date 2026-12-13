/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testTimeout: 15000,
  roots: ['<rootDir>/__tests__', '<rootDir>/components', '<rootDir>/utils', '<rootDir>/services', '<rootDir>/app'],
  maxWorkers: 1,
  testMatch: ['**/__tests__/**/*.test.[jt]s?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '/android/', '/\\.expo/', '\\.mjs$'],
  modulePathIgnorePatterns: ['<rootDir>/android/', '<rootDir>/.expo/', '<rootDir>/dist/'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
    '^@life-os/design-system$': '<rootDir>/../../packages/design-system/index.ts',
    '^@life-os/execution-kernel/contracts$': '<rootDir>/../../packages/execution-kernel/src/contracts/index.ts',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/(?:[^/]+/)*node_modules/)?(?:(?:jest-)?react-native|@react-native(?:-community)?|expo(?:nent)?|@expo(?:nent)?/|@expo-google-fonts/|@react-navigation/|react-native-svg|react-native-reanimated|react-native-worklets|lucide-react-native|nativewind|react-native-css-interop|@life-os/))',
  ],
};
