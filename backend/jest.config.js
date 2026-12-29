/** @type {import('jest').Config} */
module.exports = {
    testEnvironment: 'node',
    roots: ['<rootDir>/test'],
    testMatch: ['**/*.test.ts'],
    transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.test.json' }] },
    // the Prisma client generated for module=nodenext imports siblings as './x.js'; resolve them to .ts
    moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
    globalSetup: '<rootDir>/test/global-setup.ts',
    setupFiles: ['<rootDir>/test/setup-env.ts'],
    // integration tests share one real PostgreSQL database
    maxWorkers: 1,
    // integration tests talk to a real database; 5 s (the default) is tight on a loaded machine
    testTimeout: 20000,
    collectCoverageFrom: ['src/**/*.ts', '!src/generated/**', '!src/server.ts', '!src/types/**'],
    coverageReporters: ['text-summary', 'lcov'],
    // a floor on the business-critical modules, not a global vanity number
    coverageThreshold: {
        './src/modules/bookings/': { lines: 95, branches: 85, functions: 95 },
        './src/modules/auth/': { lines: 95, branches: 85, functions: 95 },
        './src/modules/availability/': { lines: 95, branches: 85, functions: 95 },
    },
};
