import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'sitespeed-result/'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node
    }
  },
  {
    // Contains functions that are serialised and executed inside the page.
    files: ['lib/userTiming.mjs'],
    languageOptions: {
      globals: globals.browser
    }
  }
];
