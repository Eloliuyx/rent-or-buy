import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateHousingTax } from './tax.mjs';

function closeTo(actual, expected, tolerance = 0.005) {
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${expected}, got ${actual}`);
}

test('estimates take-home for a $100,000 single California wage earner', () => {
  const result = estimateHousingTax({ annualIncome: 100_000, filingStatus: 'single' });
  // Federal: $5,800 + 22% of $33,500 above the second bracket.
  // California: $3,310.88 + 9.3% of $18,903, less the $158 exemption credit.
  closeTo(result.federalRent, 13_170);
  closeTo(result.californiaRent, 4_910.859);
  closeTo(result.payrollTax, 8_950);
  closeTo(result.monthlyTakeHome, 6_080.76175);
  assert.equal(result.taxSavings, 0);
  assert.equal(result.federalRent, result.federalBuy);
  assert.equal(result.californiaRent, result.californiaBuy);
});

test('compares itemizing against both rental baselines and estimates eligible mortgage interest', () => {
  const result = estimateHousingTax({
    annualIncome: 450_000,
    filingStatus: 'joint',
    mortgageInterest: 72_000,
    averageMortgageBalance: 1_000_000,
    propertyTax: 18_000,
  });
  assert.equal(result.eligibleFederalInterest, 54_000);
  assert.equal(result.eligibleCaliforniaInterest, 72_000);

  // Rental CA tax plus $5,850 of SDI gives $38,921.718 of eligible SALT,
  // above the joint federal standard deduction. Owner SALT hits the $40,400 cap.
  closeTo(result.federalRent, 84_457.05024);
  closeTo(result.federalBuy, 70_540);
  closeTo(result.californiaRent, 33_071.718);
  closeTo(result.californiaBuy, 25_799.118);
  closeTo(result.taxSavings, 21_189.65024);

  const jumbo = estimateHousingTax({
    annualIncome: 450_000,
    filingStatus: 'joint',
    mortgageInterest: 84_000,
    averageMortgageBalance: 1_200_000,
  });
  closeTo(jumbo.eligibleFederalInterest, 52_500);
  closeTo(jumbo.eligibleCaliforniaInterest, 70_000);
});

test('applies the SALT cap in each projection year, including the 2030 reset', () => {
  const inputs = {
    annualIncome: 300_000,
    filingStatus: 'joint',
    propertyTax: 40_000,
  };
  for (const [yearOffset, cap] of [40_400, 40_804, 41_212, 41_624, 10_000, 10_000].entries()) {
    const result = estimateHousingTax({ ...inputs, yearOffset });
    closeTo(result.federalRent, 49_468);
    closeTo(result.federalRent - result.federalBuy, Math.max(0, cap - 32_200) * 0.24);
    closeTo(result.californiaRent - result.californiaBuy, (40_000 - 11_800) * 0.093);
  }
});

test('phases out federal SALT and California itemized deductions as wages rise', () => {
  const result = estimateHousingTax({
    annualIncome: 550_000,
    filingStatus: 'joint',
    mortgageInterest: 60_000,
    averageMortgageBalance: 750_000,
    propertyTax: 20_000,
  });
  // Federal owner itemizes $60,000 plus $26,900 of phased-down SALT.
  closeTo(result.federalBuy, 82_048 + (463_100 - 403_550) * 0.32);
  // CA owner starts with $80,000 and loses 6% of $28,439 above its threshold.
  const taxableCaliforniaIncome = 550_000 - (80_000 - 28_439 * 0.06);
  const exemptionCredit = 316 - Math.ceil(28_439 / 2_500) * 12;
  closeTo(result.californiaBuy, 6_621.76 + (taxableCaliforniaIncome - 150_394) * 0.093 - exemptionCredit);
});

test('California AMT can limit the benefit of a large real property deduction', () => {
  const result = estimateHousingTax({ annualIncome: 200_000, filingStatus: 'single', propertyTax: 150_000 });
  closeTo(result.californiaBuy, (200_000 - 95_902) * 0.07 - 158);
  assert.equal(result.eligibleFederalInterest, 0);
  assert.equal(result.eligibleCaliforniaInterest, 0);
});

test('caps Social Security by earner and applies Additional Medicare to combined wages', () => {
  const inputs = { annualIncome: 300_000, filingStatus: 'joint' };
  const equalSplit = estimateHousingTax(inputs);
  const oneEarner = estimateHousingTax({ ...inputs, secondEarnerIncome: 0 });
  const unevenSplit = estimateHousingTax({ ...inputs, secondEarnerIncome: 75_000 });
  const medicareAndSdi = 4_350 + 450 + 3_900;
  closeTo(equalSplit.payrollTax, 18_600 + medicareAndSdi);
  closeTo(oneEarner.payrollTax, 11_439 + medicareAndSdi);
  closeTo(unevenSplit.payrollTax, 16_089 + medicareAndSdi);
  assert.equal(equalSplit.federalRent, oneEarner.federalRent);
  assert.equal(equalSplit.californiaRent, oneEarner.californiaRent);
  closeTo(oneEarner.monthlyTakeHome - equalSplit.monthlyTakeHome, (18_600 - 11_439) / 12);
});

test('reports zero tax on no income and no interest deduction for a zero-rate mortgage', () => {
  const zero = estimateHousingTax({ annualIncome: 0, filingStatus: 'joint', averageMortgageBalance: 1_000_000 });
  assert.ok(Object.values(zero).every((value) => value === 0));

  const inputs = { annualIncome: 100_000, filingStatus: 'single', propertyTax: 15_000 };
  const cash = estimateHousingTax(inputs);
  const financedAtZero = estimateHousingTax({ ...inputs, averageMortgageBalance: 1_000_000 });
  assert.deepEqual(cash, financedAtZero);
  assert.ok(cash.taxSavings > 0);
});

test('rejects invalid statuses, amounts, wage splits, projection years and missing debt', () => {
  const inputs = { annualIncome: 100_000, filingStatus: 'joint' };
  const cases = [
    { filingStatus: 'separate' },
    { annualIncome: '100000' },
    { annualIncome: -1 },
    { annualIncome: Infinity },
    { secondEarnerIncome: -1 },
    { secondEarnerIncome: 100_001 },
    { secondEarnerIncome: 1, filingStatus: 'single' },
    { yearOffset: 0.5 },
    { yearOffset: -1 },
    { mortgageInterest: 40_000 },
    { averageMortgageBalance: -1 },
    { propertyTax: NaN },
  ];
  for (const invalid of cases) {
    assert.throws(() => estimateHousingTax({ ...inputs, ...invalid }), RangeError);
  }
});
