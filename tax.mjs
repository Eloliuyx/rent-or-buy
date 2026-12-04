// 2026 ordinary wage brackets and deductions: https://www.irs.gov/irb/2025-45_IRB
const federal = {
  single: {
    standard: 16_100,
    thresholds: [0, 12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
    amtExemption: 90_100,
    amtPhaseout: 500_000,
    additionalMedicareThreshold: 200_000,
  },
  joint: {
    standard: 32_200,
    thresholds: [0, 24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
    amtExemption: 140_200,
    amtPhaseout: 1_000_000,
    additionalMedicareThreshold: 250_000,
  },
};
const federalRates = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];

// FTB 2026 Form 540 rate schedules and October 2026 indexing. The Schedule CA
// high-income threshold and Schedule P AMT amounts follow the 3.4% indexing.
// https://www.ftb.ca.gov/forms/2026/2026-540-tax-rate-schedules.pdf
// https://www.ftb.ca.gov/about-ftb/newsroom/tax-news/2026/10.html
const california = {
  single: {
    standard: 5_900,
    thresholds: [0, 11_456, 27_157, 42_861, 59_498, 75_197, 384_109, 460_927, 768_213],
    deductionPhaseout: 260_778,
    personalExemptionCredit: 158,
    personalExemptionReduction: 6,
    amtExemption: 95_902,
    amtPhaseout: 359_633,
  },
  joint: {
    standard: 11_800,
    thresholds: [0, 22_912, 54_314, 85_722, 118_996, 150_394, 768_218, 921_854, 1_536_426],
    deductionPhaseout: 521_561,
    personalExemptionCredit: 316,
    personalExemptionReduction: 12,
    amtExemption: 127_872,
    amtPhaseout: 479_512,
  },
};
const californiaRates = [0.01, 0.02, 0.04, 0.06, 0.08, 0.093, 0.103, 0.113, 0.123];
const socialSecurityWageCap = 184_500;
const federalMortgageCap = 750_000;
const californiaMortgageCap = 1_000_000;

// The enacted SALT caps change even when this model holds other 2026 amounts fixed.
// https://uscode.house.gov/us/usc/t26/s164/ and IRS IRM 21.6.4.4.1.5.
const saltCaps = [40_400, 40_804, 41_212, 41_624];
const saltPhaseoutThresholds = [505_000, 510_050, 515_150.5, 520_302.005];

function progressiveTax(income, thresholds, rates) {
  let tax = 0;
  for (let index = 0; index < thresholds.length; index += 1) {
    const upper = thresholds[index + 1] ?? Infinity;
    const bracketIncome = Math.max(0, Math.min(income, upper) - thresholds[index]);
    tax += bracketIncome * rates[index];
  }
  return tax;
}

function saltLimit(annualIncome, yearOffset) {
  const floor = 10_000;
  if (yearOffset >= saltCaps.length) return floor;

  const excessIncome = Math.max(0, annualIncome - saltPhaseoutThresholds[yearOffset]);
  return Math.max(floor, saltCaps[yearOffset] - 0.30 * excessIncome);
}

function federalIncomeTax(income, rules, housingInterest, deductibleSalt) {
  const itemized = housingInterest + deductibleSalt;
  // IRC §68 applies after the individual deductions' limits. IRC §56 excludes
  // §68, SALT, and the standard deduction when computing AMT.
  const aboveTopBracket = Math.max(0, income - rules.thresholds.at(-1));
  const itemizedReduction = (2 / 37) * Math.min(itemized, aboveTopBracket);
  const regularStandard = progressiveTax(income - rules.standard, rules.thresholds, federalRates);
  const regularItemized = progressiveTax(income - itemized + itemizedReduction, rules.thresholds, federalRates);

  function tentativeMinimumTax(amtIncome) {
    const exemption = Math.max(0, rules.amtExemption - 0.50 * Math.max(0, amtIncome - rules.amtPhaseout));
    return progressiveTax(amtIncome - exemption, [0, 244_500], [0.26, 0.28]);
  }

  const standardTax = Math.max(regularStandard, tentativeMinimumTax(income));
  const itemizedTax = Math.max(regularItemized, tentativeMinimumTax(income - housingInterest));
  return Math.min(standardTax, itemizedTax);
}

function californiaIncomeTax(income, rules, housingInterest, propertyTax) {
  const highIncomeExcess = Math.max(0, income - rules.deductionPhaseout);
  const itemized = housingInterest + propertyTax;
  const itemizedReduction = Math.min(0.80 * itemized, 0.06 * highIncomeExcess);
  const personalCredit = Math.max(0, rules.personalExemptionCredit
    - rules.personalExemptionReduction * Math.ceil(highIncomeExcess / 2_500));

  function taxForDeduction(regularDeduction, amtAllowedInterest) {
    const taxableIncome = income - regularDeduction;
    const regularTax = progressiveTax(taxableIncome, rules.thresholds, californiaRates);
    // Schedule P: add back property tax (or the standard deduction), undo the
    // high-income reduction, and retain interest on qualified acquisition debt.
    const amtIncome = income - amtAllowedInterest;
    const amtExemption = Math.max(0, rules.amtExemption - 0.25 * Math.max(0, amtIncome - rules.amtPhaseout));
    const minimumTax = 0.07 * Math.max(0, amtIncome - amtExemption);
    const behavioralHealthTax = 0.01 * Math.max(0, taxableIncome - 1_000_000);
    return Math.max(0, Math.max(regularTax, minimumTax) - personalCredit) + behavioralHealthTax;
  }

  return Math.min(taxForDeduction(rules.standard, 0), taxForDeduction(itemized - itemizedReduction, housingInterest));
}

function requireNonnegativeAmount(value, label) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a nonnegative finite number.`);
  }
}

// All income is ordinary W-2 wages of full-year California residents. No other
// liens, above-the-line deductions, or itemized expenses are modeled. The
// property tax input is the eligible amount for the period, excluding charges
// such as HOA dues or services. State liability proxies state income tax paid.
export function estimateHousingTax({
  annualIncome,
  filingStatus,
  secondEarnerIncome = null,
  yearOffset = 0,
  mortgageInterest = 0,
  averageMortgageBalance = 0,
  propertyTax = 0,
}) {
  if (filingStatus !== 'joint' && filingStatus !== 'single') {
    throw new RangeError('Filing status must be joint or single.');
  }
  requireNonnegativeAmount(annualIncome, 'Annual income');
  requireNonnegativeAmount(mortgageInterest, 'Mortgage interest');
  requireNonnegativeAmount(averageMortgageBalance, 'Average mortgage balance');
  requireNonnegativeAmount(propertyTax, 'Property tax');
  if (!Number.isInteger(yearOffset) || yearOffset < 0) {
    throw new RangeError('Year offset must be a nonnegative integer.');
  }
  if (secondEarnerIncome !== null) {
    requireNonnegativeAmount(secondEarnerIncome, 'Second earner income');
    if (secondEarnerIncome > annualIncome || (filingStatus === 'single' && secondEarnerIncome !== 0)) {
      throw new RangeError('Second earner income requires joint filing and cannot exceed annual income.');
    }
  }
  if (mortgageInterest > 0 && averageMortgageBalance === 0) {
    throw new RangeError('A positive mortgage balance is required to calculate eligible interest.');
  }

  // IRS Pub. 936 Table 1 allocates interest by each cap's share of average debt.
  const eligibleFederalInterest = mortgageInterest * Math.min(1, federalMortgageCap / averageMortgageBalance);
  const eligibleCaliforniaInterest = mortgageInterest * Math.min(1, californiaMortgageCap / averageMortgageBalance);
  const caRules = california[filingStatus];
  const federalRules = federal[filingStatus];
  const californiaRent = californiaIncomeTax(annualIncome, caRules, 0, 0);
  const californiaBuy = californiaIncomeTax(annualIncome, caRules, eligibleCaliforniaInterest, propertyTax);

  // CA SDI is employee-paid, uncapped, and eligible for federal Schedule A SALT.
  // https://edd.ca.gov/en/payroll_taxes/rates_and_withholding/
  // https://www.irs.gov/irb/2025-07_IRB
  const sdi = 0.013 * annualIncome;
  const maxSalt = saltLimit(annualIncome, yearOffset);
  const saltRent = Math.min(maxSalt, californiaRent + sdi);
  const saltBuy = Math.min(maxSalt, californiaBuy + sdi + propertyTax);
  const federalRent = federalIncomeTax(annualIncome, federalRules, 0, saltRent);
  const federalBuy = federalIncomeTax(annualIncome, federalRules, eligibleFederalInterest, saltBuy);

  // Social Security is capped per earner. Additional Medicare uses joint wages
  // and filing status, regardless of what an employer withholds during the year.
  const secondWages = filingStatus === 'joint' ? (secondEarnerIncome ?? annualIncome / 2) : 0;
  const firstWages = annualIncome - secondWages;
  const socialSecurity = 0.062 * (Math.min(firstWages, socialSecurityWageCap) + Math.min(secondWages, socialSecurityWageCap));
  const medicare = 0.0145 * annualIncome;
  const additionalMedicare = 0.009 * Math.max(0, annualIncome - federalRules.additionalMedicareThreshold);
  const payrollTax = socialSecurity + medicare + additionalMedicare + sdi;

  return {
    federalRent,
    federalBuy,
    californiaRent,
    californiaBuy,
    payrollTax,
    monthlyTakeHome: (annualIncome - federalRent - californiaRent - payrollTax) / 12,
    taxSavings: (federalRent - federalBuy) + (californiaRent - californiaBuy),
    eligibleFederalInterest,
    eligibleCaliforniaInterest,
  };
}
