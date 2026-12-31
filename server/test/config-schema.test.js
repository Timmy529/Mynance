import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCategories } from '../src/configSchema.js';

test('category validation preserves reimbursement exclusion setting', () => {
  const result = validateCategories({
    expense: [
      { name: 'Travel', subcategories: ['Airfare'], excludeFromCore: false, excludeFromReimbursements: true },
      { name: 'Groceries', subcategories: ['Food'], excludeFromReimbursements: false },
    ],
    activity: [],
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.expense[0].excludeFromReimbursements, true);
  assert.equal(result.value.expense[1].excludeFromReimbursements, false);
});

test('budget validation preserves the separate investment plan', async () => {
  const { validateBudgets } = await import('../src/configSchema.js');
  const result = validateBudgets({
    2026: {
      items: [{ category: 'Housing', annual: 12000, kind: 'fixed' }],
      investmentItems: [
        { accountType: 'brokerage', annual: 2400 },
        { accountType: 'roth_ira', annual: 7000 },
      ],
    },
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.value['2026'].investmentItems, [
    { accountType: 'brokerage', annual: 2400 },
    { accountType: 'roth_ira', annual: 7000 },
  ]);
});


test('monthly expense presets validate as a single month-keyed configuration', async () => {
  const { validateExpensePresets } = await import('../src/configSchema.js');
  const result = validateExpensePresets({
    '01': { items: [{ amount: 125.5, vendor: 'Power Co', payment_method: 'Checking', category: 'Utilities', subcategory: 'Electric', notes: 'Monthly bill', day: 15 }] },
    '12': { items: [{ amount: 50, vendor: 'Internet', payment_method: 'Checking', category: 'Utilities', day: 1 }] },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value['01'].items[0].day, 15);
  assert.equal(result.value['01'].items[0].amount, 125.5);
  assert.equal(validateExpensePresets({ '13': { items: [] } }).errors.length, 1);
});


test('budget validation persists annual cash goals per year', async () => {
  const { validateBudgets } = await import('../src/configSchema.js');
  const result = validateBudgets({
    2026: { items: [], cashGoal: 25000.129 },
    2027: { items: [], cashGoal: null },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value['2026'].cashGoal, 25000.13);
  assert.equal(result.value['2027'].cashGoal, null);
  assert.equal(validateBudgets({ 2026: { items: [], cashGoal: -1 } }).errors.length, 1);
});
