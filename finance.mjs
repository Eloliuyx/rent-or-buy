const mortgageMonths = 360;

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

export function calculate(overrides = {}) {
  const input = { ...defaults, ...overrides };

  const invalidAmount = nonnegative.find(key => !Number.isFinite(input[key]) || input[key] < 0);
  if (invalidAmount) throw new RangeError('Enter a nonnegative number for ' + invalidAmount + '.');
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
  if (input.annualTaxOverride !== null && (!Number.isFinite(input.annualTaxOverride) || input.annualTaxOverride < 0)) {
    throw new RangeError('Enter a nonnegative annual tax amount or leave it blank.');
  }

  const loanToValue = input.price === 0 ? 0 : 100 * (loan / input.price);
  const monthlyRate = input.rate / 1200;
  const payment = monthlyRate === 0
    ? loan / mortgageMonths
    : loan * (monthlyRate / -Math.expm1(-mortgageMonths * Math.log1p(monthlyRate)));
  const purchaseOutlay = input.down + input.closingCosts;
  const cashToClose = purchaseOutlay + input.cashToCloseOffset;

  const assessedTax = input.annualTaxOverride ?? input.price * (input.taxRate / 100);
  const assessments = input.annualTaxOverride === null ? input.annualAssessments : 0;
  const monthlyInvestmentFactor = Math.exp(Math.log1p(input.investmentReturn / 100) / 12);
  const projections = [];
  let firstMonth;
  let firstYearRent = 0;
  let firstYearOwn = 0;
  let mortgageBalance = loan;
  let ownerInvestments = 0;
  let renterUpfrontBalance = purchaseOutlay;
  let renterMonthlyBalance = 0;

  for (let year = 0; year < 10; year += 1) {
    const ownerCostFactor = (1 + input.ownerCostGrowth / 100) ** year;
    const hoa = input.hoa * ownerCostFactor;
    const insurance = input.insurance * ownerCostFactor;
    const maintenance = input.maintenance * ownerCostFactor;
    const rent = input.rent * (1 + input.rentGrowth / 100) ** year;
    const tax = (assessedTax * (1 + input.assessedValueGrowth / 100) ** year + assessments) / 12;

    for (let month = 0; month < 12; month += 1) {
      const pmi = hasMortgageInsurance && year * 12 + month < input.pmiMonths ? input.pmi : 0;
      const interest = mortgageBalance * monthlyRate;
      const principal = Math.min(mortgageBalance, Math.max(0, payment - interest));
      mortgageBalance -= principal;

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
    if (years === 5 || years === 10) {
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
