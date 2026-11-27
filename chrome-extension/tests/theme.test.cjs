const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

test('theme is applied synchronously from cache, then follows saved settings in every page', async () => {
  const classes = new Set();
  const style = {};
  let change;
  let storedTheme;
  let cached = 'light';
  runInNewContext(readFileSync(resolve(__dirname, '../public/theme.js'), 'utf8'), {
    document: {
      documentElement: {
        style,
        classList: {
          toggle(name, enabled) {
            if (enabled) classes.add(name);
            else classes.delete(name);
          },
        },
      },
    },
    localStorage: {
      getItem: () => cached,
      setItem: (_, value) => {
        cached = value;
      },
    },
    chrome: {
      storage: {
        local: {
          get: () =>
            new Promise(resolve => {
              storedTheme = resolve;
            }),
          onChanged: {
            addListener: fn => {
              change = fn;
            },
          },
        },
      },
    },
  });
  assert.equal(style.backgroundColor, '#fafbfc');
  assert.equal(classes.has('light'), true);
  storedTheme({ 'theme-storage-key': { theme: 'dark' } });
  await Promise.resolve();
  assert.equal(style.backgroundColor, '#0b0d12');
  assert.equal(classes.has('light'), false);
  assert.equal(cached, 'dark');
  change({ 'theme-storage-key': { newValue: { theme: 'light' } } });
  assert.equal(style.backgroundColor, '#fafbfc');
  assert.equal(classes.has('dark'), false);
});
