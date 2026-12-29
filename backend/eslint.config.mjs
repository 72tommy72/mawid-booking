// @ts-check
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        // deploy/ holds shell and Node scripts for the image build (plain JavaScript, outside the TS project)
        ignores: [
            'dist/',
            'coverage/',
            'src/generated/',
            'node_modules/',
            'deploy/',
            'jest.config.js',
            'eslint.config.mjs',
        ],
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            globals: globals.node,
            parserOptions: { project: ['./tsconfig.test.json'], tsconfigRootDir: import.meta.dirname },
        },
        rules: {
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
            ],
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/switch-exhaustiveness-check': 'error',
            '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
            eqeqeq: ['error', 'always'],
            'no-console': 'error',
        },
    },
    {
        // tests exercise untyped JSON bodies from supertest
        files: ['test/**/*.ts'],
        rules: {
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/no-require-imports': 'off',
            '@typescript-eslint/unbound-method': 'off',
            'no-console': 'off',
        },
    },
    {
        files: ['prisma/**/*.ts', 'perf/**/*.ts', 'src/server.ts', 'src/core/logger.ts'],
        rules: { 'no-console': 'off' },
    },
    prettier,
);
