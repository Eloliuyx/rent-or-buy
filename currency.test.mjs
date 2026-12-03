import assert from 'node:assert/strict';
import test from 'node:test';
import { currencyOffset, currencyText, groupCurrency } from './currency.mjs';

test('currency parsing accepts correctly grouped and plain U.S. amounts', () => {
  for (const [text, expected] of [
    ['1500000', '1500000'],
    ['  $1,500,000.00  ', '1500000.00'],
    ['$ 2,500,000.75', '2500000.75'],
    ['-$22,500.2750', '-22500.2750'],
    ['$−1,000', '-1000'],
    ['−.05', '-.05'],
    ['1,234.', '1234.'],
    ['0', '0'],
  ]) {
    assert.equal(currencyText(text), expected, text);
  }
});

test('currency parsing does not reinterpret malformed or incomplete amounts', () => {
  for (const text of ['', '  ', '-', '.', '-.', '$', '1,5', '12,34', '1,234,56', '1.234,00', '1e6', '123abc']) {
    assert.equal(currencyText(text), null, text);
  }
});

test('currency grouping preserves signs, decimal precision, and incomplete drafts', () => {
  for (const [text, expected] of [
    ['1500000', '1,500,000'],
    ['500000', '500,000'],
    ['-22500.2750', '-22,500.2750'],
    ['1234.', '1,234.'],
    ['999', '999'],
    ['.05', '.05'],
    ['', ''],
    ['-', '-'],
    ['.', '.'],
    ['-.', '-.'],
  ]) {
    assert.equal(groupCurrency(text), expected, text);
  }
});

test('caret mapping preserves character position when commas move or are added or removed', () => {
  assert.equal(currencyOffset('1000', '1,000', 0), 0);
  assert.equal(currencyOffset('1000', '1,000', 1), 1);
  assert.equal(currencyOffset('1000', '1,000', 3), 4);
  assert.equal(currencyOffset('1000', '1,000', 4), 5);
  assert.equal(currencyOffset('1,000', '1000', 2), 1);
  assert.equal(currencyOffset('1,000', '1,000', 1), 1);
  assert.equal(currencyOffset('1,000', '1,000', 2), 2);
  assert.equal(currencyOffset('1,0000', '10,000', 2), 1);
  assert.equal(currencyOffset('-1234.50', '-1,234.50', 7), 8);
});
