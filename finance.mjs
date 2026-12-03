const mortgageMonths = 360;

export const projectionYears = Object.freeze([5, 10, 20, 30]);

export const defaults = Object.freeze({
  price: 1_500_000,
  down: 500_000,
  rate: 7.21,
  taxRate: 1.2,
  annualAssessments: 0,
  annualTaxOverride: null,
  hoa: 600,
  insurance: 175,
  maintenance: 325,
  rent: 4_800,
  pmi: 0,
  pmiMonths: null,
  closingCosts: 22_500,
  cashToCloseOffset: 0,
  rentGrowth: 3,
  appreciation: 3,
  investmentReturn: 4,
  ownerCostGrowth: 3,
  assessedValueGrowth: 2,
  saleCostRate: 6,
});

const nonnegative = [
  'price', 'down', 'rate', 'taxRate', 'annualAssessments', 'hoa', 'insurance',
  'maintenance', 'rent', 'pmi', 'closingCosts', 'saleCostRate',
];

const compoundedRates = [
  'rentGrowth', 'appreciation', 'investmentReturn', 'ownerCostGrowth', 'assessedValueGrowth',
];

function validateAmounts(input, keys) {
  const invalidAmount = keys.find(key => !Number.isFinite(input[key]) || input[key] < 0);
  if (invalidAmount) throw new RangeError('Enter a nonnegative number for ' + invalidAmount + '.');
}

function propertyTaxParts(input) {
  const annualOverride = input.annualTaxOverride;
  if (annualOverride !== null && (!Number.isFinite(annualOverride) || annualOverride < 0)) {
    throw new RangeError('Enter a nonnegative annual tax amount or leave it blank.');
  }
  return {
    assessedTax: annualOverride ?? input.price * (input.taxRate / 100),
    assessments: annualOverride === null ? input.annualAssessments : 0,
  };
}

function annuityDiscount(monthlyLog, months) {
  return -Math.expm1(-months * monthlyLog);
}

function paymentFactor(monthlyRate) {
  return monthlyRate === 0
    ? 1 / mortgageMonths
    : monthlyRate / annuityDiscount(Math.log1p(monthlyRate), mortgageMonths);
}

export function calculate(overrides = {}) {
  const input = { ...defaults, ...overrides };

  validateAmounts(input, nonnegative);
  const invalidRate = compoundedRates.find(key => !Number.isFinite(input[key]) || input[key] <= -100);
  if (invalidRate) throw new RangeError('Enter a growth rate above −100% for ' + invalidRate + '.');
  if (input.down > input.price) throw new RangeError('Down payment must be at most the home price.');
  if (input.saleCostRate > 100) throw new RangeError('Selling cost must be at most 100%.');
  const loan = input.price - input.down;
  const hasMortgageInsurance = loan > 0 && input.pmi > 0;
  const validPmiMonths = Number.isInteger(input.pmiMonths) && input.pmiMonths >= 0 && input.pmiMonths <= mortgageMonths;
  if (hasMortgageInsurance && (!validPmiMonths || input.pmiMonths === 0)) {
    throw new RangeError('Enter the number of months of mortgage insurance from 1 to 360.');
  }
  if (!hasMortgageInsurance && input.pmiMonths !== null && !validPmiMonths) {
    throw new RangeError('Enter a whole number from 0 to 360 for months of mortgage insurance.');
  }
  if (!Number.isFinite(input.cashToCloseOffset)) throw new RangeError('Enter a number for the cash adjustment.');

  const loanToValue = input.price === 0 ? 0 : 100 * (loan / input.price);
  const monthlyRate = input.rate / 1200;
  const monthlyLog = Math.log1p(monthlyRate);
  const termDiscount = annuityDiscount(monthlyLog, mortgageMonths);
  const remainingFraction = remainingMonths => monthlyRate === 0
    ? remainingMonths / mortgageMonths
    : annuityDiscount(monthlyLog, remainingMonths) / termDiscount;
  const payment = loan * paymentFactor(monthlyRate);
  const purchaseOutlay = input.down + input.closingCosts;
  const cashToClose = purchaseOutlay + input.cashToCloseOffset;

  const { assessedTax, assessments } = propertyTaxParts(input);
  const monthlyInvestmentFactor = Math.exp(Math.log1p(input.investmentReturn / 100) / 12);
  const projections = [];
  let firstMonth;
  let firstYearRent = 0;
  let firstYearOwn = 0;
  let mortgageBalance = loan;
  let ownerInvestments = 0;
  let renterUpfrontBalance = purchaseOutlay;
  let renterMonthlyBalance = 0;

  for (let year = 0; year < projectionYears.at(-1); year += 1) {
    const ownerCostFactor = (1 + input.ownerCostGrowth / 100) ** year;
    const hoa = input.hoa * ownerCostFactor;
    const insurance = input.insurance * ownerCostFactor;
    const maintenance = input.maintenance * ownerCostFactor;
    const rent = input.rent * (1 + input.rentGrowth / 100) ** year;
    const tax = (assessedTax * (1 + input.assessedValueGrowth / 100) ** year + assessments) / 12;

    for (let month = 0; month < 12; month += 1) {
      const elapsedMonths = year * 12 + month;
      const pmi = hasMortgageInsurance && elapsedMonths < input.pmiMonths ? input.pmi : 0;
      const interest = mortgageBalance * monthlyRate;
      const nextBalance = loan * remainingFraction(mortgageMonths - elapsedMonths - 1);
      const principal = mortgageBalance - nextBalance;
      mortgageBalance = nextBalance;

      const nonPrincipal = interest + tax + hoa + insurance + maintenance + pmi;
      const own = principal + nonPrincipal;
      const difference = own - rent;
      firstMonth ??= { rent, own, difference, principal, interest, tax, hoa, insurance, maintenance, pmi, nonPrincipal };
      if (year === 0) {
        firstYearRent += rent;
        firstYearOwn += own;
      }

      // Each household has the same housing budget. Its cheaper option can invest the monthly savings.
      ownerInvestments = ownerInvestments * monthlyInvestmentFactor + Math.max(0, -difference);
      renterUpfrontBalance *= monthlyInvestmentFactor;
      renterMonthlyBalance = renterMonthlyBalance * monthlyInvestmentFactor + Math.max(0, difference);
    }

    const years = year + 1;
    if (projectionYears.includes(years)) {
      const homeValue = input.price * (1 + input.appreciation / 100) ** years;
      const saleCosts = homeValue * (input.saleCostRate / 100);
      const netSaleProceeds = homeValue - saleCosts - mortgageBalance;
      const ownerNet = netSaleProceeds + ownerInvestments;
      const renterInvestments = renterUpfrontBalance + renterMonthlyBalance;
      const renterNet = renterInvestments;
      const drivers = {
        homePriceChange: homeValue - input.price,
        principalRepaid: loan - mortgageBalance,
        transactionCosts: 0 - (input.closingCosts + saleCosts),
        upfrontInvestmentReturn: purchaseOutlay - renterUpfrontBalance,
        investedMonthlySavings: ownerInvestments - renterMonthlyBalance,
      };
      projections.push({
        years, homeValue, mortgageBalance, saleCosts, netSaleProceeds,
        ownerInvestments, renterUpfrontBalance, renterMonthlyBalance, renterInvestments,
        ownerNet, renterNet, difference: ownerNet - renterNet, drivers,
      });
    }
  }

  const firstYear = { rent: firstYearRent, own: firstYearOwn, difference: firstYearOwn - firstYearRent };
  const result = { loan, loanToValue, payment, purchaseOutlay, cashToClose, month: firstMonth, firstYear, projections };
  const numbers = [loan, loanToValue, payment, purchaseOutlay, cashToClose, ...Object.values(firstMonth), ...Object.values(firstYear)];
  for (const { drivers, ...projection } of projections) numbers.push(...Object.values(projection), ...Object.values(drivers));
  if (!numbers.every(Number.isFinite)) throw new RangeError('Enter amounts within the calculator’s numerical range.');
  return result;
}

function downPaymentForBudget(price, factor, budget, fixedCosts, mortgageInsurance) {
  const budgetForLoan = Math.max(0, budget - fixedCosts);
  const noInsuranceLimit = price - price / 5;
  const borrowingWithoutInsurance = Math.min(noInsuranceLimit, budgetForLoan / factor);
  const borrowingWithInsurance = (budgetForLoan - mortgageInsurance) / factor;
  const borrowing = Math.min(price, Math.max(borrowingWithoutInsurance, borrowingWithInsurance));
  const minimumDown = Math.min(price, Math.ceil(price - borrowing));

  function offer(downPayment) {
    const loan = price - downPayment;
    const payment = loan * factor;
    const pmi = loan > noInsuranceLimit ? mortgageInsurance : 0;
    return { downPayment, loan, payment, monthly: payment + fixedCosts + pmi, pmi };
  }

  // Verify the previous dollar in case reversing the payment formula rounded the threshold up.
  const previousDown = Math.ceil(minimumDown) - 1;
  if (previousDown >= 0) {
    const previous = offer(previousDown);
    if (previous.monthly - budget <= Number.EPSILON * Math.max(1, budget)) return previous;
  }
  return offer(minimumDown);
}

export function calculateDownPayment(overrides = {}) {
  const input = { ...defaults, budget: defaults.rent, ...overrides };
  validateAmounts(input, ['price', 'rate', 'budget', 'taxRate', 'annualAssessments', 'hoa', 'insurance', 'maintenance', 'pmi']);
  const { assessedTax, assessments } = propertyTaxParts(input);
  const fixedCosts = (assessedTax + assessments) / 12 + input.hoa + input.insurance + input.maintenance;
  const factor = paymentFactor(input.rate / 1200);
  const principalInterest = downPaymentForBudget(input.price, factor, input.budget, 0, 0);
  const allIn = fixedCosts - input.budget <= Number.EPSILON * Math.max(1, input.budget)
    ? downPaymentForBudget(input.price, factor, input.budget, fixedCosts, input.pmi)
    : null;
  const numbers = [fixedCosts, ...Object.values(principalInterest), ...Object.values(allIn ?? {})];
  if (!numbers.every(Number.isFinite)) throw new RangeError('Enter amounts within the calculator’s numerical range.');
  return { fixedCosts, principalInterest, allIn };
}
