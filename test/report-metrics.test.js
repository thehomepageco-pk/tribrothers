const { test } = require('node:test');
const assert = require('node:assert/strict');
const { amountInUsd } = require('../lib/report-metrics');

test('USD amounts stay in USD', () => {
  assert.equal(amountInUsd(25, 'USD', 280), 25);
});

test('PKR amounts convert with the configured rate', () => {
  assert.equal(amountInUsd(560, 'PKR', 280), 2);
});

test('currencies without a conversion rate are excluded from USD totals', () => {
  assert.equal(amountInUsd(100, 'CNY', 280), 0);
  assert.equal(amountInUsd(100, 'EUR', 280), 0);
});
