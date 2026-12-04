import assert from 'node:assert/strict';
import test from 'node:test';
import { calculate, calculateDownPayment, defaults, projectionYears } from './finance.mjs';
import { estimateHousingTax } from './tax.mjs?v=10';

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
  near(result.firstYear.afterTaxDifference, result.firstYear.difference);
  assert.ok(!Object.hasOwn(result.firstYear, 'taxEstimate'));
  assert.equal(result.household, null);
  assert.deepEqual(projectionYears, [5, 10, 20, 30]);
  assert.deepEqual(result.projections.map(projection => projection.years), projectionYears);
  near(result.projections[0].difference, -237_945.85878926236);
  near(result.projections[1].difference, -360_659.7462217258);
  for (const { years, mortgageBalance } of result.projections) {
    const discountedRemainingPayments = Array.from({ length: 360 - years * 12 }, (_, i) =>
      payment * (1 + monthlyRate) ** -(i + 1));
    near(mortgageBalance, discountedRemainingPayments.reduce((sum, term) => sum + term, 0));
  }
  for (const { drivers } of result.projections) assert.ok(!Object.hasOwn(drivers, 'estimatedTaxSavings'));
  assert.equal(result.projections.at(-1).mortgageBalance, 0);
  assert.equal(result.projections.at(-1).drivers.principalRepaid, result.loan);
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
  assert.deepEqual(result.firstYear, { rent: 6_000, own: 12_750, difference: 6_750, taxSavings: 0, afterTaxDifference: 6_750 });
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

test('the signed drivers reconcile at every horizon with financed and cash purchases', () => {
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

test('the final mortgage installment and insurance month are included in the 30-year horizon', () => {
  const input = { ...flat, price: 360_000, down: 0, rent: 0, pmi: 100 };
  const full = calculate({ ...input, pmiMonths: 360 });
  const oneLess = calculate({ ...input, pmiMonths: 359 });
  for (const { years, renterMonthlyBalance, mortgageBalance } of full.projections) {
    near(renterMonthlyBalance, years * 12 * 1_100);
    near(mortgageBalance, (30 - years) * 12 * 1_000);
  }
  assert.equal(full.projections.at(-1).mortgageBalance, 0);
  assert.equal(full.projections.at(-1).renterNet - oneLess.projections.at(-1).renterNet, 100);
});

test('signed annual tax advantages are invested separately at the end of each year', () => {
  const original = calculate();
  const afterTax = calculate({ firstYearTaxSavings: 12_000, laterYearTaxSavings: -1_000 });
  assert.deepEqual(afterTax.month, original.month);
  assert.equal(afterTax.firstYear.taxSavings, 12_000);
  near(afterTax.firstYear.afterTaxDifference, original.firstYear.difference - 12_000);
  for (const [i, projection] of afterTax.projections.entries()) {
    const { years, ownerTaxBalance, renterTaxBalance, drivers } = projection;
    const earlier = original.projections[i];
    const yearsWithRenterSavings = years - 1;
    near(ownerTaxBalance, 12_000 * 1.04 ** (years - 1));
    near(renterTaxBalance, 1_000 * (1.04 ** yearsWithRenterSavings - 1) / 0.04);
    near(drivers.estimatedTaxSavings, ownerTaxBalance - renterTaxBalance);
    near(drivers.investedMonthlySavings, earlier.drivers.investedMonthlySavings);
    near(projection.ownerInvestments, earlier.ownerInvestments + ownerTaxBalance);
    near(projection.renterInvestments, earlier.renterInvestments + renterTaxBalance);
    near(projection.difference, earlier.difference + drivers.estimatedTaxSavings);
    near(Object.values(drivers).reduce((sum, value) => sum + value, 0), projection.difference);
  }
});

test('automatic tax uses the annual mortgage schedule and excludes separate fixed assessments', () => {
  const taxProfile = { annualIncome: 300_000, filingStatus: 'joint', secondEarnerIncome: 120_000 };
  const input = { annualAssessments: 2_400, taxProfile };
  const automatic = calculate({ ...input, firstYearTaxSavings: 1, laterYearTaxSavings: 1 });
  const beforeTax = calculate({ annualAssessments: input.annualAssessments });
  const rate = defaults.rate / 1200;
  const loan = defaults.price - defaults.down;
  const factor = Array.from({ length: 360 }, (_, index) => (1 + rate) ** -(index + 1)).reduce((sum, value) => sum + value, 0);
  const payment = loan / factor;
  let balance = loan;
  const annualEstimates = [];

  for (let year = 0; year < 30; year += 1) {
    let mortgageInterest = 0;
    let averageMortgageBalance = 0;
    for (let month = 0; month < 12; month += 1) {
      const interest = balance * rate;
      mortgageInterest += interest;
      averageMortgageBalance += balance / 12;
      balance -= payment - interest;
    }
    const propertyTax = defaults.price * (defaults.taxRate / 100) * (1 + defaults.assessedValueGrowth / 100) ** year;
    annualEstimates.push(estimateHousingTax({ ...taxProfile, yearOffset: year, mortgageInterest, averageMortgageBalance, propertyTax }));
  }

  for (const [key, value] of Object.entries(annualEstimates[0])) near(automatic.firstYear.taxEstimate[key], value);
  assert.ok(automatic.firstYear.taxSavings > 1);
  near(automatic.firstYear.taxSavings, annualEstimates[0].taxSavings);
  near(automatic.firstYear.afterTaxDifference, beforeTax.firstYear.difference - annualEstimates[0].taxSavings);
  near(automatic.month.tax, defaults.price * defaults.taxRate / 1200 + 200);
  near(calculate({ taxProfile }).firstYear.taxSavings, automatic.firstYear.taxSavings);

  for (const [i, projection] of automatic.projections.entries()) {
    const { years, drivers } = projection;
    const taxFutureValue = annualEstimates.slice(0, years).reduce((total, { taxSavings }, year) =>
      total + taxSavings * (1 + defaults.investmentReturn / 100) ** (years - year - 1), 0);
    near(drivers.estimatedTaxSavings, taxFutureValue);
    near(projection.difference, beforeTax.projections[i].difference + taxFutureValue);
    near(Object.values(drivers).reduce((sum, amount) => sum + amount, 0), projection.difference);
  }
});

test('automatic take-home supplies the household income only when the override is blank', () => {
  const taxProfile = { annualIncome: 240_000, filingStatus: 'single', secondEarnerIncome: null };
  const household = { monthlyIncome: null, monthlyExpenditure: 6_000, availableCash: null, reserveTarget: 0 };
  const estimate = calculate({ taxProfile, household });
  const { monthlyTakeHome } = estimate.firstYear.taxEstimate;
  near(estimate.household.availableForHousing, monthlyTakeHome - 6_000);
  near(estimate.household.buyMonthlyRemaining, monthlyTakeHome - 6_000 - estimate.month.own);
  const withOverride = calculate({ taxProfile, household: { ...household, monthlyIncome: 15_000 } });
  assert.equal(withOverride.household.availableForHousing, 9_000);
  assert.deepEqual(withOverride.projections, estimate.projections);
});

test('automatic tax arrives in year-end buyer cash before the reserve is checked', () => {
  const input = { ownerCostGrowth: 0, rentGrowth: 0, assessedValueGrowth: 0 };
  const beforeTax = calculate(input);
  const household = {
    monthlyIncome: beforeTax.month.own - 100, monthlyExpenditure: 0,
    availableCash: beforeTax.cashToClose + 1_200, reserveTarget: 100,
  };
  assert.equal(calculate({ ...input, household }).household.buyBelowReserveMonth, 12);
  const taxProfile = { annualIncome: 300_000, filingStatus: 'joint' };
  const automatic = calculate({ ...input, household, taxProfile });
  assert.ok(automatic.firstYear.taxSavings > 100);
  const { buyBelowReserveMonth } = automatic.household;
  assert.ok(buyBelowReserveMonth === null || buyBelowReserveMonth > 12);
});

test('later renter tax changes affect both cash forecasts without affecting their first-year budget or relative wealth', () => {
  const taxProfile = { annualIncome: 240_000, filingStatus: 'single' };
  const firstYear = estimateHousingTax(taxProfile);
  for (let yearOffset = 1; yearOffset < 4; yearOffset += 1) {
    assert.equal(estimateHousingTax({ ...taxProfile, yearOffset }).monthlyTakeHome, firstYear.monthlyTakeHome);
  }
  const fifthYear = estimateHousingTax({ ...taxProfile, yearOffset: 4 });
  const availableCash = Math.floor(6 * (firstYear.monthlyTakeHome - fifthYear.monthlyTakeHome));
  assert.ok(availableCash > 1);
  const household = { monthlyIncome: 100, monthlyExpenditure: 0, availableCash, reserveTarget: 0 };
  const input = { ...flat, price: 1, down: 1, hoa: 100, rent: 100, household };
  const withoutTax = calculate(input);
  const withTax = calculate({ ...input, taxProfile });

  assert.equal(withTax.household.availableForHousing, 100);
  assert.equal(withTax.household.rentMonthlyRemaining, 0);
  assert.equal(withTax.household.buyMonthlyRemaining, 0);
  for (const path of ['rent', 'buy']) {
    assert.equal(withoutTax.household[`${path}ShortfallMonth`], null);
    assert.equal(withTax.household[`${path}BelowReserveMonth`], 60);
    assert.equal(withTax.household[`${path}ShortfallMonth`], 60);
  }
  assert.deepEqual(withTax.projections.map(p => p.difference), withoutTax.projections.map(p => p.difference));
});

test('household cash tracks recurring shortfalls and cash to close independently of wealth', () => {
  const input = { ...flat, price: 1_200, down: 1_200, closingCosts: 100, cashToCloseOffset: -50, hoa: 300, rent: 100 };
  const household = { monthlyIncome: 600, monthlyExpenditure: 400, availableCash: 1_500, reserveTarget: 300 };
  const result = calculate({ ...input, household });
  assert.deepEqual(result.household, {
    availableForHousing: 200, rentMonthlyRemaining: 100, buyMonthlyRemaining: -100,
    rentStartingCash: 1_500, buyStartingCash: 250, rentBelowReserveMonth: null, buyBelowReserveMonth: 0,
    rentShortfallMonth: null, buyShortfallMonth: 3,
  });
  assert.deepEqual(result.projections, calculate(input).projections);
  const immediate = calculate({ ...input, household: { ...household, availableCash: 1_000 } }).household;
  assert.equal(immediate.buyShortfallMonth, 0);
  const noSavingsEstimate = calculate({ ...input, household: { ...household, availableCash: null } }).household;
  assert.deepEqual(noSavingsEstimate, {
    availableForHousing: 200, rentMonthlyRemaining: 100, buyMonthlyRemaining: -100,
    rentStartingCash: null, buyStartingCash: null, rentBelowReserveMonth: null, buyBelowReserveMonth: null,
    rentShortfallMonth: null, buyShortfallMonth: null,
  });
});

test('household reserves apply tax adjustments only to year-end buyer cash before checking the month', () => {
  const input = { ...flat, price: 100, down: 100, hoa: 100, rent: 100 };
  const household = { monthlyIncome: 200, monthlyExpenditure: 110, availableCash: 220, reserveTarget: 10 };
  const noTaxDifference = calculate({ ...input, household }).household;
  assert.equal(noTaxDifference.buyBelowReserveMonth, 12);
  assert.equal(noTaxDifference.buyShortfallMonth, 13);
  const buyerRefund = calculate({ ...input, household, firstYearTaxSavings: 100 }).household;
  assert.equal(buyerRefund.buyBelowReserveMonth, 22);
  assert.equal(buyerRefund.buyShortfallMonth, 23);
  assert.equal(buyerRefund.rentBelowReserveMonth, noTaxDifference.rentBelowReserveMonth);
  assert.equal(buyerRefund.rentShortfallMonth, noTaxDifference.rentShortfallMonth);

  const steadyHousing = { ...household, monthlyExpenditure: 100, reserveTarget: 20 };
  const buyerOwesTaxes = calculate({ ...input, household: steadyHousing, firstYearTaxSavings: -130 }).household;
  assert.equal(buyerOwesTaxes.buyBelowReserveMonth, 12);
  assert.equal(buyerOwesTaxes.buyShortfallMonth, 12);
  const buyerOwesLater = calculate({ ...input, household: steadyHousing, laterYearTaxSavings: -130 }).household;
  assert.equal(buyerOwesLater.buyBelowReserveMonth, 24);
  assert.equal(buyerOwesLater.buyShortfallMonth, 24);
});

test('exactly break-even rent does not draw down cash or breach a reserve', () => {
  const household = { monthlyIncome: 12_000.05, monthlyExpenditure: 7_200.01, availableCash: 0, reserveTarget: 0 };
  const { household: forecast } = calculate({ ...flat, rent: 4_800.04, household });
  near(forecast.rentMonthlyRemaining, 0);
  assert.equal(forecast.rentBelowReserveMonth, null);
  assert.equal(forecast.rentShortfallMonth, null);
});

test('household cash coverage remains valid through month 360', () => {
  const input = { ...flat, price: 500, down: 500, hoa: 1, rent: 1 };
  const household = { monthlyIncome: 0, monthlyExpenditure: 0, availableCash: 859, reserveTarget: 0 };
  const { household: forecast } = calculate({ ...input, household });
  assert.equal(forecast.buyBelowReserveMonth, 360);
  assert.equal(forecast.buyShortfallMonth, 360);
  assert.equal(forecast.rentShortfallMonth, null);
});

test('down payment planner finds the least whole-dollar amount for each $4,800 budget', () => {
  const result = calculateDownPayment({ price: 1_800_000, rate: 7.21, budget: 4_800, hoa: 200 });
  assert.equal(result.fixedCosts, 2_500);
  assert.equal(result.principalInterest.downPayment, 1_093_563);
  assert.equal(result.allIn.downPayment, 1_461_499);

  const monthlyRate = 7.21 / 1200;
  const discountSum = Array.from({ length: 360 }, (_, i) => (1 + monthlyRate) ** -(i + 1))
    .reduce((sum, term) => sum + term, 0);
  for (const [offer, fixedCosts] of [[result.principalInterest, 0], [result.allIn, result.fixedCosts]]) {
    assert.equal(offer.loan + offer.downPayment, 1_800_000);
    near(offer.payment, offer.loan / discountSum);
    near(offer.monthly, offer.payment + fixedCosts);
    assert.ok(offer.monthly <= 4_800);
    assert.ok((offer.loan + 1) / discountSum + fixedCosts > 4_800);
  }
});

test('fixed expenses below and at the budget threshold support cash only when affordable', () => {
  const input = { price: 1_800_000, rate: 7.21, hoa: 200 };
  assert.equal(calculateDownPayment({ ...input, budget: 2_499 }).allIn, null);
  assert.deepEqual(calculateDownPayment({ ...input, budget: 2_500 }).allIn, {
    downPayment: 1_800_000, loan: 0, payment: 0, monthly: 2_500, pmi: 0,
  });
  const noBudget = calculateDownPayment({ ...flat, price: 360_000.25, budget: 0, pmi: 100 });
  assert.deepEqual(noBudget.allIn, noBudget.principalInterest);
  assert.deepEqual(noBudget.allIn, { downPayment: 360_000.25, loan: 0, payment: 0, monthly: 0, pmi: 0 });
});

test('the planner models the PMI threshold and ignores it in the P&I budget', () => {
  const input = { ...flat, price: 360_000, pmi: 100 };
  const atCliff = calculateDownPayment({ ...input, budget: 850 });
  assert.deepEqual(atCliff.principalInterest, { downPayment: 54_000, loan: 306_000, payment: 850, monthly: 850, pmi: 0 });
  assert.deepEqual(atCliff.allIn, { downPayment: 72_000, loan: 288_000, payment: 800, monthly: 800, pmi: 0 });
  const aboveCliff = calculateDownPayment({ ...input, budget: 901 });
  assert.deepEqual(aboveCliff.allIn, { downPayment: 71_640, loan: 288_360, payment: 801, monthly: 901, pmi: 100 });
});

test('the planner uses the same all-in annual tax override as the monthly calculation', () => {
  const input = { ...flat, price: 360_000, budget: 1_000, taxRate: 1.2, annualAssessments: 1_200 };
  const calculated = calculateDownPayment(input);
  assert.equal(calculated.fixedCosts, 460);
  const overridden = calculateDownPayment({ ...input, annualTaxOverride: 2_400 });
  assert.equal(overridden.fixedCosts, 200);
  assert.equal(overridden.principalInterest.downPayment, 0);
  assert.equal(overridden.allIn.downPayment, 72_000);
  assert.equal(calculateDownPayment({ ...input, annualTaxOverride: 0 }).allIn.downPayment, 0);
});

test('validates invalid loan, growth and required/optional numeric inputs', () => {
  assert.throws(() => calculate({ price: 10, down: 11 }), /Down payment/);
  assert.throws(() => calculate({ investmentReturn: -100 }), /growth rate/);
  assert.throws(() => calculate({ pmiMonths: 360.5 }), /mortgage insurance/);
  assert.throws(() => calculate({ annualTaxOverride: -1 }), /annual tax/);
  assert.throws(() => calculate({ rent: Number.NaN }), /rent/);
  assert.throws(() => calculate({ firstYearTaxSavings: Number.NaN }), /tax difference/);
  assert.throws(() => calculate({ taxProfile: { annualIncome: 150_000, filingStatus: 'unsupported' } }), RangeError);
  const household = { monthlyIncome: 1_000, monthlyExpenditure: 100, availableCash: null, reserveTarget: 0 };
  assert.throws(() => calculate({ household: { ...household, monthlyIncome: -1 } }), /monthlyIncome/);
  assert.throws(() => calculate({ household: { ...household, availableCash: Infinity } }), /availableCash/);
  assert.throws(() => calculate({ ...flat, price: 1.1e308, down: 0, closingCosts: 1e308, saleCostRate: 100, investmentReturn: -90 }), /numerical range/);
});
