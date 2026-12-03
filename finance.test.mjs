import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate, defaults } from './finance.mjs';

const flat = {
  rate: 0, taxRate: 0, hoa: 0, insurance: 0, maintenance: 0, pmi: 0,
  closingCosts: 0, rentGrowth: 0, appreciation: 0, investmentReturn: 0,
  ownerCostGrowth: 0, assessedValueGrowth: 0, saleCostRate: 0,
};

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} vs. ${expected}`);
}

test('legacy monthly totals match an independently discounted mortgage payment', () => {
  const result = calculate();
  const monthlyRate = defaults.rate / 1200;
  const discountSum = Array.from({ length: 360 }, (_, i) => (1 + monthlyRate) ** -(i + 1))
    .reduce((sum, term) => sum + term, 0);
  const payment = 1_000_000 / discountSum;
  near(result.payment, payment);
  near(result.month.own, payment + 2_600);
  near(result.month.principal, payment - 1_000_000 * monthlyRate);
  near(result.month.nonPrincipal, 1_000_000 * monthlyRate + 2_600);
  near(result.firstYear.difference, 12 * result.month.difference);
  assert.deepEqual(result.projections.map(projection => projection.years), [5, 10]);
  for (const { years, mortgageBalance } of result.projections) {
    const discountedRemainingPayments = Array.from({ length: 360 - years * 12 }, (_, i) =>
      payment * (1 + monthlyRate) ** -(i + 1));
    near(mortgageBalance, discountedRemainingPayments.reduce((sum, term) => sum + term, 0));
  }
});

test('zero interest turns the whole mortgage payment into principal and preserves equity', () => {
  const result = calculate({ ...flat, price: 600_000, down: 0, rent: 1_000 });
  near(result.month.principal, 600_000 / 360);
  assert.equal(result.month.interest, 0);
  for (const { years, mortgageBalance, ownerNet, renterNet, difference } of result.projections) {
    const months = years * 12;
    near(ownerNet, months * result.payment);
    near(mortgageBalance, 600_000 - ownerNet);
    near(renterNet, months * (result.payment - 1_000));
    near(difference, months * 1_000);
  }
});

test('cash purchase invests the owner’s monthly savings while the renter invests saved purchase outlay', () => {
  const input = { ...flat, price: 600_000, down: 600_000, rent: 1_000, closingCosts: 10_000, cashToCloseOffset: -5_000, pmi: 300 };
  const result = calculate(input);
  assert.equal(result.loan, 0);
  assert.equal(result.loanToValue, 0);
  assert.equal(result.month.pmi, 0);
  assert.equal(result.cashToClose, 605_000);
  assert.equal(result.purchaseOutlay, 610_000);
  for (const { years, ownerNet, renterNet, difference } of result.projections) {
    assert.equal(ownerNet, 600_000 + years * 12_000);
    assert.equal(renterNet, 610_000);
    assert.equal(difference, years * 12_000 - 10_000);
  }
  assert.deepEqual(result.projections, calculate({ ...input, cashToCloseOffset: 0 }).projections);
});

test('when the cheaper option changes, savings go to each side in the applicable months', () => {
  const { projections: [fiveYears] } = calculate({ ...flat, price: 100, down: 100, hoa: 150, rent: 100, rentGrowth: 100 });
  assert.equal(fiveYears.renterUpfrontBalance, 100);
  assert.equal(fiveYears.renterMonthlyBalance, 12 * 50);
  assert.equal(fiveYears.renterInvestments, 100 + fiveYears.renterMonthlyBalance);
  assert.equal(fiveYears.ownerInvestments, 12 * (50 + 250 + 650 + 1_450));
  assert.equal(fiveYears.drivers.investedMonthlySavings, fiveYears.ownerInvestments - 12 * 50);
});

test('parcel charges stay flat and an all-in annual tax override takes precedence', () => {
  const input = { ...flat, price: 1_000_000, down: 1_000_000, rent: 0, taxRate: 1.2, annualAssessments: 600, assessedValueGrowth: 2 };
  const calculated = calculate(input);
  assert.equal(calculated.month.tax, 1_050);
  const fiveYearTaxes = [0, 1, 2, 3, 4].reduce((sum, year) => sum + 12_000 * 1.02 ** year + 600, 0);
  near(calculated.projections[0].renterNet - input.down, fiveYearTaxes);
  assert.equal(calculate({ ...input, annualTaxOverride: 9_600 }).month.tax, 800);
  assert.equal(calculate({ ...input, annualTaxOverride: 0 }).month.tax, 0);
});

test('PMI drops out after the number of months entered', () => {
  const input = { ...flat, down: 0, rent: 0, pmi: 250, pmiMonths: 65 };
  const without = calculate({ ...input, pmi: 0 });
  const withPmi = calculate(input);
  assert.equal(withPmi.month.pmi, 250);
  for (const [i, projection] of withPmi.projections.entries()) {
    near(projection.renterNet - without.projections[i].renterNet, 250 * Math.min(projection.years * 12, 65));
  }
});

test('first-year recurring totals include only the actual months of PMI', () => {
  const result = calculate({ ...flat, price: 360_000, down: 0, rent: 500, pmi: 250, pmiMonths: 3 });
  assert.equal(result.month.own, 1_250);
  assert.deepEqual(result.firstYear, { rent: 6_000, own: 12_750, difference: 6_750 });
});

test('positive mortgage insurance requires an explicit duration only when there is a loan', () => {
  assert.equal(defaults.pmiMonths, null);
  assert.throws(() => calculate({ pmi: 250 }), /1 to 360/);
  assert.throws(() => calculate({ pmi: 250, pmiMonths: 0 }), /1 to 360/);
  assert.equal(calculate({ pmi: 250, pmiMonths: 1 }).month.pmi, 250);
  assert.equal(calculate({ down: defaults.price, pmi: 250 }).month.pmi, 0);
});

test('compound investment returns and sale estimates use the selected horizon', () => {
  const input = { ...flat, price: 500_000, down: 500_000, rent: 500, investmentReturn: 4, appreciation: 3, saleCostRate: 6 };
  const { projections } = calculate(input);
  const monthlyReturn = 1.04 ** (1 / 12);
  for (const { years, ownerInvestments, renterNet, homeValue, netSaleProceeds, saleCosts, ownerNet } of projections) {
    const savedRent = 500 * (1.04 ** years - 1) / (monthlyReturn - 1);
    near(ownerInvestments, savedRent);
    near(renterNet, input.down * 1.04 ** years);
    near(homeValue, input.price * 1.03 ** years);
    near(saleCosts, homeValue * 0.06);
    near(netSaleProceeds, homeValue * 0.94);
    near(ownerNet, netSaleProceeds + savedRent);
  }
});

test('the signed drivers reconcile to the 5- and 10-year gaps with financed and cash purchases', () => {
  const loan = calculate({ price: 800_000, down: 200_000, appreciation: -3, investmentReturn: 5 });
  const cash = calculate({ price: 800_000, down: 800_000, appreciation: -3, investmentReturn: -5 });
  for (const result of [loan, cash]) {
    for (const projection of result.projections) {
      const { drivers } = projection;
      assert.ok(drivers.homePriceChange < 0);
      near(drivers.homePriceChange, 800_000 * (0.97 ** projection.years - 1));
      near(drivers.principalRepaid, result.loan - projection.mortgageBalance);
      near(drivers.transactionCosts, -(defaults.closingCosts + projection.saleCosts));
      near(projection.renterNet, projection.renterUpfrontBalance + projection.renterMonthlyBalance);
      near(Object.values(drivers).reduce((sum, amount) => sum + amount, 0), projection.difference);
    }
  }
  for (const { drivers } of loan.projections) {
    assert.ok(drivers.principalRepaid > 0);
    assert.ok(drivers.upfrontInvestmentReturn < 0);
  }
  for (const { drivers } of cash.projections) {
    assert.equal(drivers.principalRepaid, 0);
    assert.ok(drivers.upfrontInvestmentReturn > 0);
  }
});

test('validates invalid loan, growth and required/optional numeric inputs', () => {
  assert.throws(() => calculate({ price: 10, down: 11 }), /Down payment/);
  assert.throws(() => calculate({ investmentReturn: -100 }), /growth rate/);
  assert.throws(() => calculate({ pmiMonths: 360.5 }), /mortgage insurance/);
  assert.throws(() => calculate({ annualTaxOverride: -1 }), /annual tax/);
  assert.throws(() => calculate({ rent: Number.NaN }), /rent/);
  assert.throws(() => calculate({ ...flat, price: 1.1e308, down: 0, closingCosts: 1e308, saleCostRate: 100, investmentReturn: -90 }), /numerical range/);
});
