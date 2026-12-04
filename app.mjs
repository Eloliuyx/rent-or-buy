import { calculate, calculateDownPayment, defaults, projectionYears } from './finance.mjs?v=10';
import { currencyOffset, currencyText, groupCurrency } from './currency.mjs';
import { watchForUpdates } from './updates.mjs';

const form = document.querySelector('#assumptions');
const parentalSupport = document.querySelector('#parental-support');
const supportSliders = [...parentalSupport.querySelectorAll('input[type="range"]')];
const budgetForm = document.querySelector('#budget-form');
const budgetInput = document.querySelector('#monthly-budget');
const budgetError = document.querySelector('#budget-error');
const horizonButtons = [...document.querySelectorAll('button[data-horizon]')];
const projectionSettings = document.querySelector('#projection-settings');
const error = document.querySelector('#form-error');
const errorAnchor = error.previousElementSibling;
const resultsStatus = document.querySelector('#results-status');
const householdForm = document.querySelector('#household-form');
const householdError = document.querySelector('#household-error');
const householdFields = {
  annualIncome: document.querySelector('#household-income'),
  secondEarnerIncome: document.querySelector('#household-second-income'),
  monthlyIncome: document.querySelector('#household-take-home'),
  monthlyExpenditure: document.querySelector('#household-expenditure'),
  availableCash: document.querySelector('#household-cash'),
  reserveTarget: document.querySelector('#household-reserve'),
};
const householdFiling = document.querySelector('#household-filing');
const secondEarnerField = document.querySelector('#household-second-income-field');
const taxError = document.querySelector('#tax-error');
const useHouseholdBudget = document.querySelector('#use-household-budget');
const fundingNote = document.querySelector('#projection-funding-note');
const inputs = new Map([...form.querySelectorAll('input[name]')].map(input => [input.name, input]));
let currentHousehold = null;
let budgetFromHousehold = false;
const draftControls = [...inputs.values(), budgetInput, ...supportSliders];
const refreshDraftKey = 'rent-or-buy-refresh-draft';
const sliders = [...form.querySelectorAll('input[data-slider-for]')].map(control => ({
  control,
  input: inputs.get(control.dataset.sliderFor),
  minimum: Number(control.min),
  maximum: Number(control.max),
}));

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
});
const signedDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0, signDisplay: 'exceptZero',
});
const downPaymentDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const wholeDollars = value => Math.sign(value) * Math.round(Math.abs(value));
const money = value => dollars.format(wholeDollars(value) || 0);
const signedMoney = value => signedDollars.format(value);

const supportColors = [
  [88, 107, 63],
  [30, 118, 109],
  [57, 99, 162],
  [111, 73, 160],
  [168, 44, 97],
];

function show(id, value) {
  document.getElementById(id).textContent = value;
}

function supportColor(value) {
  const position = (supportColors.length - 1) * value / 100;
  const lower = Math.floor(position);
  const start = supportColors[lower];
  const end = supportColors[Math.ceil(position)];
  const channels = start.map((channel, index) =>
    Math.round(channel + (end[index] - channel) * (position - lower)));
  return `rgb(${channels.join(' ')})`;
}

function renderParentalSupport() {
  let combined = 0;
  for (const slider of supportSliders) {
    const value = slider.valueAsNumber;
    const label = `${value}%`;
    show(`${slider.id}-value`, label);
    slider.setAttribute('aria-valuetext', label);
    slider.style.setProperty('--support-progress', label);
    slider.style.setProperty('--support-color', supportColor(value));
    combined += value;
  }
  show('combined-support', `${combined}%`);
}

function showError(message = '', input) {
  const previous = form.querySelector('[aria-errormessage="form-error"]');
  if (previous !== input) {
    previous?.removeAttribute('aria-invalid');
    previous?.removeAttribute('aria-errormessage');
    input?.setAttribute('aria-invalid', 'true');
    input?.setAttribute('aria-errormessage', error.id);
  }
  const field = input?.closest('.field');
  if (field && error.parentElement !== field) field.append(error);
  if (!field && error.parentElement !== form) errorAnchor.after(error);
  if (error.textContent !== message) error.textContent = message;
  error.hidden = resultsStatus.hidden = !message;
}

function inputValue(input) {
  if (!input.hasAttribute('data-currency')) return input.valueAsNumber;
  const amount = currencyText(input.value);
  return amount === null ? NaN : Number(amount);
}

function validValue(input, value) {
  const minimum = input.dataset.min;
  return input.validity.valid && Number.isFinite(value) && (minimum === undefined || value >= Number(minimum));
}

function updateActiveFields() {
  const price = inputs.get('price');
  const down = inputs.get('down');
  const pmi = inputs.get('pmi');
  const override = inputs.get('annualTaxOverride');

  const priceAmount = inputValue(price);
  const allCash = validValue(price, priceAmount) && priceAmount === inputValue(down);
  inputs.get('pmiMonths').disabled = allCash || !(inputValue(pmi) > 0);

  const hasOverride = validValue(override, inputValue(override));
  inputs.get('taxRate').disabled = inputs.get('annualAssessments').disabled = hasOverride;
  return allCash;
}

function inputError(input, value) {
  if (input.name === 'pmiMonths') return 'Enter 1 to 360 whole months for mortgage insurance.';
  const label = input.labels[0].textContent.trim().toLowerCase();
  const minimum = input.dataset.min ?? input.min;
  if (input.validity.rangeUnderflow || (minimum !== '' && value < Number(minimum))) {
    return `Enter at least ${minimum} for ${label}.`;
  }
  if (input.validity.rangeOverflow) return `Enter at most ${input.max} for ${label}.`;
  return `Enter a valid value for ${label}.`;
}

function readAssumptions(allCash) {
  const assumptions = {};

  for (const [name, input] of inputs) {
    if (input.disabled || (allCash && (name === 'rate' || name === 'pmi'))) {
      assumptions[name] = defaults[name];
      continue;
    }
    if (name === 'annualTaxOverride' && input.value.trim() === '') {
      assumptions[name] = null;
      continue;
    }
    const value = inputValue(input);
    if (!validValue(input, value)) {
      showError(inputError(input, value), input);
      return null;
    }
    assumptions[name] = value;
  }

  if (assumptions.down > assumptions.price) {
    showError('Down payment cannot exceed the home price.', inputs.get('down'));
    return null;
  }

  return assumptions;
}

function showBudgetError(message = '', invalidInput = false) {
  budgetError.textContent = message;
  budgetError.hidden = message === '';
  if (invalidInput) {
    budgetInput.setAttribute('aria-invalid', 'true');
    budgetInput.setAttribute('aria-errormessage', budgetError.id);
  } else {
    budgetInput.removeAttribute('aria-invalid');
    budgetInput.removeAttribute('aria-errormessage');
  }
}

function showOptionalError(error, message = '', input) {
  const previous = document.querySelector(`[aria-errormessage="${error.id}"]`);
  if (previous !== input) {
    previous?.removeAttribute('aria-invalid');
    previous?.removeAttribute('aria-errormessage');
    input?.setAttribute('aria-invalid', 'true');
    input?.setAttribute('aria-errormessage', error.id);
  }
  if (error.textContent !== message) error.textContent = message;
  error.hidden = !message;
}

function readHousehold() {
  const filingStatus = householdFiling.value;
  secondEarnerField.hidden = householdFields.secondEarnerIncome.disabled = filingStatus !== 'joint';
  const amounts = {};
  let invalidInput;
  let message;
  for (const [key, input] of Object.entries(householdFields)) {
    const value = input.disabled || input.value.trim() === '' ? null : inputValue(input);
    if (value === null || validValue(input, value)) {
      amounts[key] = value;
    } else if (invalidInput === undefined) {
      invalidInput = input;
      message = inputError(input, value);
    }
  }

  const { annualIncome, monthlyIncome, monthlyExpenditure, availableCash, reserveTarget } = amounts;
  let { secondEarnerIncome } = amounts;
  if (annualIncome != null && secondEarnerIncome != null && secondEarnerIncome > annualIncome) {
    secondEarnerIncome = undefined;
    invalidInput = householdFields.secondEarnerIncome;
    message = "The second earner's wages cannot exceed total household income.";
  }
  showOptionalError(householdError, message, invalidInput);

  const taxProfile = annualIncome != null && secondEarnerIncome !== undefined
    ? { annualIncome, filingStatus, secondEarnerIncome }
    : null;
  const validBudget = [monthlyIncome, monthlyExpenditure, availableCash, reserveTarget]
    .every(amount => amount !== undefined);
  const household = validBudget && (taxProfile !== null || monthlyIncome !== null) ? {
    monthlyIncome,
    monthlyExpenditure: monthlyExpenditure ?? 0,
    availableCash,
    reserveTarget: reserveTarget ?? 0,
  } : null;
  return { household, taxProfile };
}

function readBudgetCosts() {
  const override = inputs.get('annualTaxOverride');
  const useOverride = override.value.trim() !== '';
  const names = useOverride ? ['annualTaxOverride'] : ['taxRate', 'annualAssessments'];
  const costs = { annualTaxOverride: null };
  for (const name of [...names, 'hoa', 'insurance', 'maintenance', 'pmi']) {
    const input = inputs.get(name);
    const value = inputValue(input);
    if (!validValue(input, value)) return { error: inputError(input, value) };
    costs[name] = value;
  }
  return { costs };
}

function renderBudget() {
  show('budget-loan-down', '—');
  show('budget-loan-detail', '');
  show('budget-allin-down', '—');
  show('budget-allin-detail', '');
  show('budget-fixed', '—');

  const budget = inputValue(budgetInput);
  if (!validValue(budgetInput, budget)) {
    showBudgetError('Enter a monthly budget of $0 or more.', true);
    return;
  }
  const priceInput = inputs.get('price');
  const rateInput = inputs.get('rate');
  const price = inputValue(priceInput);
  const rate = inputValue(rateInput);
  if (!validValue(priceInput, price) || !validValue(rateInput, rate)) {
    showBudgetError('Enter a valid home price and mortgage rate in Your assumptions.');
    return;
  }

  const { costs, error } = readBudgetCosts();
  let result;
  try {
    result = calculateDownPayment({ price, rate, budget, ...costs });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    showBudgetError(error.message);
    return;
  }
  const { fixedCosts, principalInterest, allIn } = result;
  const downShare = amount => percent.format(amount / price);
  show('budget-loan-down', downPaymentDollars.format(principalInterest.downPayment));
  show('budget-loan-detail', `${downShare(principalInterest.downPayment)} down · ${money(principalInterest.payment)}/mo in principal and interest`);

  showBudgetError(error);
  if (error) return;
  show('budget-fixed', money(fixedCosts));
  if (allIn === null) {
    show('budget-allin-down', 'Over budget');
    show('budget-allin-detail', `Even with 100% down, monthly costs are ${money(fixedCosts)}.`);
    return;
  }
  show('budget-allin-down', downPaymentDollars.format(allIn.downPayment));
  show('budget-allin-detail', `${downShare(allIn.downPayment)} down · ${money(allIn.payment)}/mo mortgage + ${money(fixedCosts + allIn.pmi)}/mo other costs`);
}

function renderBreakdown(month) {
  const items = [
    ['principal', 'Mortgage principal'],
    ['interest', 'Mortgage interest'],
    ['tax', 'Property tax and assessments'],
    ['hoa', 'HOA dues'],
    ['insurance', 'Homeowners insurance'],
    ['maintenance', 'Expected maintenance'],
    ['pmi', 'Mortgage insurance'],
  ];

  const segments = [];
  const rows = items.map(([key, label]) => {
    const amount = month[key];
    const share = month.own > 0 ? amount / month.own : 0;
    const shareText = share > 0 && share < 0.001 ? '<0.1%' : percent.format(share);
    if (share > 0) {
      const segment = document.createElement('span');
      segment.dataset.cost = key;
      segment.style.flexBasis = `${share * 100}%`;
      segment.title = `${label} · ${money(amount)} · ${shareText}`;
      segments.push(segment);
    }

    const row = document.createElement('div');
    row.dataset.cost = key;
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    const cost = document.createElement('span');
    const portion = document.createElement('span');
    term.textContent = label;
    cost.className = 'cost-value';
    cost.textContent = money(amount);
    portion.className = 'cost-share';
    portion.textContent = shareText;
    description.append(cost, ' ', portion);
    row.append(term, description);
    return row;
  });
  document.querySelector('#ownership-bar').replaceChildren(...segments);
  document.querySelector('#monthly-breakdown').replaceChildren(...rows);
}

function showCostGap(period, amount, moreLabel, evenLabel) {
  const higher = amount > 0 ? 'Buying' : 'Renting';
  show(`${period}-direction`, amount === 0 ? evenLabel : `${higher} costs more ${moreLabel}`);
  show(period === 'month' ? 'month-difference' : 'annual-difference', money(Math.abs(amount)));
}

const driverLabels = {
  homePriceChange: 'Home price change',
  principalRepaid: 'Mortgage principal repaid',
  transactionCosts: 'Buying and selling costs',
  upfrontInvestmentReturn: 'Return on upfront cash invested',
  investedMonthlySavings: 'Invested monthly savings',
  estimatedTaxSavings: 'Estimated tax impact with investment growth',
};

function roundedDrivers({ renterNet, ownerNet, drivers }) {
  const entries = Object.entries(drivers).sort(([, a], [, b]) => Math.abs(b) - Math.abs(a));
  let balance = renterNet;
  let shownBalance = wholeDollars(balance);
  // Round successive balances so the driver amounts add up to the displayed gap.
  return entries.map(([key, amount], index) => {
    balance = index === entries.length - 1 ? ownerNet : balance + amount;
    const nextBalance = wholeDollars(balance);
    const difference = nextBalance - shownBalance;
    shownBalance = nextBalance;
    return [key, difference];
  });
}

function renderDrivers(years, drivers, maxDriver) {
  const rows = drivers.map(([key, amount]) => {
    const side = amount < 0 ? 'favors-rent' : amount > 0 ? 'favors-buy' : '';
    const row = document.createElement('div');
    row.className = side ? `driver-row ${side}` : 'driver-row';
    row.dataset.driver = key;

    const term = document.createElement('dt');
    term.textContent = driverLabels[key];
    const description = document.createElement('dd');
    const value = document.createElement('span');
    value.className = 'driver-value';
    value.textContent = signedMoney(amount);
    const direction = document.createElement('span');
    direction.className = 'driver-direction';
    direction.textContent = amount < 0 ? 'Favors renting' : amount > 0 ? 'Favors buying' : 'No difference';
    description.append(value, ' ', direction);

    const track = document.createElement('dd');
    track.className = 'driver-track';
    track.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.className = side ? `driver-fill ${side}` : 'driver-fill';
    fill.style.width = `${Math.abs(amount) / maxDriver * 50}%`;
    track.append(fill);
    row.append(term, description, track);
    return row;
  });
  document.getElementById(`year-${years}-drivers`).replaceChildren(...rows);
}

function renderProjections(projections) {
  for (const projection of projections) {
    const { years, renterNet, ownerNet } = projection;
    const maxMagnitude = Math.max(1, Math.abs(renterNet), Math.abs(ownerNet));
    const min = Math.min(0, renterNet, ownerNet) / maxMagnitude;
    const max = Math.max(0, renterNet, ownerNet) / maxMagnitude;
    const position = value => (value / maxMagnitude - min) / (max - min || 1) * 100;
    const zero = position(0);
    document.getElementById(`year-${years}-card`).style.setProperty('--zero-position', `${zero}%`);
    for (const [side, balance] of [['rent', renterNet], ['buy', ownerNet]]) {
      show(`year-${years}-${side}`, money(balance));
      const bar = document.getElementById(`year-${years}-${side}-bar`);
      const extent = position(balance);
      bar.style.left = `${Math.min(zero, extent)}%`;
      bar.style.width = `${Math.abs(zero - extent)}%`;
    }
    const gap = wholeDollars(ownerNet) - wholeDollars(renterNet);
    const ahead = gap > 0 ? 'Buying' : 'Renting';
    const outcome = document.getElementById(`year-${years}-gap`);
    outcome.dataset.ahead = gap === 0 ? 'even' : gap > 0 ? 'buy' : 'rent';
    outcome.textContent = gap === 0 ? 'About even' : `${ahead} ahead by ${money(Math.abs(gap))}`;
    const summary = document.getElementById(`year-${years}-summary`);
    summary.dataset.ahead = outcome.dataset.ahead;
    summary.textContent = gap === 0 ? 'About even' : `${gap > 0 ? 'Buy' : 'Rent'} ahead ${money(Math.abs(gap))}`;
    const drivers = roundedDrivers(projection);
    const maxDriver = Math.max(1, ...drivers.map(([, amount]) => Math.abs(amount)));
    renderDrivers(years, drivers, maxDriver);
  }
}

function fundingTiming(month, side) {
  return month === 0 ? (side === 'buy' ? 'at closing' : 'at the start') : `in month ${month}`;
}

function renderFundingNote(years) {
  const issues = [
    ['rent', 'Renting', currentHousehold?.rentShortfallMonth],
    ['buy', 'Buying', currentHousehold?.buyShortfallMonth],
  ].filter(([, , month]) => month != null && month <= years * 12);
  fundingNote.hidden = issues.length === 0;
  fundingNote.textContent = issues.length === 0 ? '' : [
    ...issues.map(([side, label, month]) => `${label} has a cash shortfall ${fundingTiming(month, side)}.`),
    'The investment comparison assumes both options stay funded.',
  ].join(' ');
}

function renderHousehold(household, monthlyIncome, estimatedTakeHome) {
  currentHousehold = household;
  const selected = horizonButtons.find(button => button.getAttribute('aria-pressed') === 'true');
  renderFundingNote(Number(selected?.dataset.horizon));
  document.querySelector('#household-output').hidden = household === null;
  if (household === null) return;

  function showBudgetAmount(id, amount) {
    const element = document.getElementById(id);
    element.textContent = money(amount);
    element.dataset.negative = String(wholeDollars(amount) < 0);
  }

  show('household-take-home-label', monthlyIncome === null ? 'Estimated take-home each month' : 'Take-home used each month');
  showBudgetAmount('household-take-home-result', monthlyIncome ?? estimatedTakeHome);
  showBudgetAmount('household-available', household.availableForHousing);
  showBudgetAmount('household-rent-remaining', household.rentMonthlyRemaining);
  showBudgetAmount('household-buy-remaining', household.buyMonthlyRemaining);
  useHouseholdBudget.disabled = household.availableForHousing < 0;

  const hasCash = household.rentStartingCash !== null;
  document.querySelector('#household-liquidity').hidden = !hasCash;
  if (!hasCash) return;

  for (const [side, start, belowReserve, shortfall] of [
    ['rent', household.rentStartingCash, household.rentBelowReserveMonth, household.rentShortfallMonth],
    ['buy', household.buyStartingCash, household.buyBelowReserveMonth, household.buyShortfallMonth],
  ]) {
    showBudgetAmount(`household-${side}-cash`, start);
    const messages = [];
    if (belowReserve !== null && belowReserve !== shortfall) {
      messages.push(`Below reserve target ${fundingTiming(belowReserve, side)}.`);
    }
    if (shortfall !== null) messages.push(`Cash shortfall ${fundingTiming(shortfall, side)}.`);
    if (messages.length === 0) messages.push('No cash shortfall or reserve breach over 30 years.');
    show(`household-${side}-runway`, messages.join(' '));
  }
}

function renderTaxEstimate(firstYear) {
  const estimate = firstYear.taxEstimate;
  document.querySelector('#tax-summary').hidden = !estimate;
  taxError.hidden = Boolean(estimate);
  if (estimate) {
    const totalSavings = wholeDollars(firstYear.taxSavings);
    const federalSavings = wholeDollars(estimate.federalRent - estimate.federalBuy);
    show('tax-federal', signedMoney(federalSavings));
    show('tax-california', signedMoney(totalSavings - federalSavings));
    show('tax-year-one', signedMoney(totalSavings));
    show('tax-monthly-equivalent', signedMoney(firstYear.taxSavings / 12));
    show('tax-after-tax-gap', signedMoney(wholeDollars(firstYear.difference) - totalSavings));
    show('tax-federal-interest', money(estimate.eligibleFederalInterest));
    show('tax-california-interest', money(estimate.eligibleCaliforniaInterest));
  } else {
    show('tax-error', 'Enter valid annual household income and filing details to see the tax estimate.');
  }
  const assumption = 'The renter invests the cash that would go toward a down payment and buying costs. Each month, whichever option costs less invests the difference. Net sale proceeds subtract selling costs and the remaining mortgage. Results are in future dollars.';
  const taxNote = estimate
    ? 'The lower-tax option invests each year’s estimated income tax advantage at year end. The estimate uses 2026 tax brackets and the scheduled federal SALT limits.'
    : 'Results exclude income tax effects until you enter household income.';
  show('projection-note', `${assumption} ${taxNote}`);
}

function selectHorizon(years) {
  for (const button of horizonButtons) {
    const selected = Number(button.dataset.horizon) === years;
    button.setAttribute('aria-pressed', String(selected));
    document.getElementById(`year-${button.dataset.horizon}-card`).hidden = !selected;
  }
  renderFundingNote(years);
}

function initializeHorizons() {
  const container = document.getElementById('horizon-grid');
  const template = document.getElementById('horizon-template');
  for (const years of projectionYears) {
    const content = template.content.cloneNode(true);
    for (const part of content.querySelectorAll('[data-part]')) part.id = `year-${years}-${part.dataset.part}`;
    const card = content.querySelector('[data-part="card"]');
    card.setAttribute('aria-labelledby', `year-${years}-heading`);
    content.querySelector('[data-part="heading"]').textContent = `After ${years} years`;
    container.append(content);
  }
  for (const button of horizonButtons) {
    const years = Number(button.dataset.horizon);
    button.setAttribute('aria-controls', `year-${years}-card`);
    button.addEventListener('click', () => selectHorizon(years));
  }
}

function render() {
  const allCash = updateActiveFields();
  renderBudget();
  const assumptions = readAssumptions(allCash);
  if (!assumptions) return;

  const { household, taxProfile } = readHousehold();
  let result;
  try {
    result = calculate({ ...assumptions, taxProfile, household });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    showError(error.message);
    return;
  }

  const { loan, cashToClose, month, firstYear, projections } = result;
  showError();

  show('rent-monthly', money(month.rent));
  show('own-monthly', money(month.own));
  showCostGap('month', wholeDollars(month.own) - wholeDollars(month.rent), 'per month', 'Same monthly cost');
  showCostGap('year', wholeDollars(firstYear.difference), 'in year one', 'Same first-year cost');
  show('down-share', `${percent.format(assumptions.down / assumptions.price)} of the purchase price`);
  show('loan-summary', loan === 0 ? 'All-cash purchase.' : `Initial monthly budget on a ${money(loan)} loan.`);
  show('nonprincipal', money(month.nonPrincipal));
  renderBreakdown(month);

  const maxOutflow = Math.max(month.own, month.rent, 1);
  document.querySelector('#rent-bar').style.width = `${month.rent / maxOutflow * 100}%`;
  document.querySelector('#own-bar').style.width = `${month.own / maxOutflow * 100}%`;

  const cashBack = cashToClose <= -0.5;
  show('closing-heading', cashBack ? 'Estimated cash back at closing' : 'Estimated cash due at closing');
  show('cash-to-close', money(Math.abs(cashToClose)));
  show('cash-down', money(assumptions.down));
  show('cash-closing', money(assumptions.closingCosts));
  show('cash-adjustment', signedMoney(assumptions.cashToCloseOffset));
  document.querySelector('#cash-adjustment-row').hidden = assumptions.cashToCloseOffset === 0;

  show('assumed-return', `${assumptions.investmentReturn.toLocaleString('en-US', { maximumFractionDigits: 4 })}%`);
  renderHousehold(result.household, household?.monthlyIncome, firstYear.taxEstimate?.monthlyTakeHome);
  renderTaxEstimate(firstYear);
  renderProjections(projections);
}

function syncSlider({ control, input, minimum, maximum }) {
  const value = inputValue(input);
  if (!validValue(input, value)) return;
  control.min = Math.min(minimum, value);
  control.max = Math.max(maximum, value);
  control.value = value;
}

function setInputValue(input, value) {
  input.value = input.hasAttribute('data-currency') ? groupCurrency(String(value)) : value;
}

function reset(draft) {
  for (const [name, input] of inputs) setInputValue(input, defaults[name] ?? '');
  householdForm.reset();
  budgetFromHousehold = false;
  setInputValue(budgetInput, defaults.rent);
  for (const slider of supportSliders) slider.value = slider.defaultValue;
  if (draft?.fields) {
    for (const control of draftControls) {
      const value = draft.fields[control.id];
      if (typeof value === 'string') control.value = value;
    }
    projectionSettings.open = draft.settingsOpen === true;
  }
  renderParentalSupport();
  sliders.forEach(syncSlider);
  selectHorizon(projectionYears.includes(draft?.horizon) ? draft.horizon : projectionYears[0]);
  render();
}

function takeRefreshDraft() {
  try {
    const draft = sessionStorage.getItem(refreshDraftKey);
    sessionStorage.removeItem(refreshDraftKey);
    return JSON.parse(draft);
  } catch {
    return null;
  }
}

function refreshCalculator(version) {
  const selected = horizonButtons.find(button => button.getAttribute('aria-pressed') === 'true');
  const draft = {
    fields: Object.fromEntries(draftControls
      .filter(control => control !== budgetInput || !budgetFromHousehold)
      .map(control => [control.id, control.value])),
    horizon: Number(selected?.dataset.horizon),
    settingsOpen: projectionSettings.open,
  };

  try {
    sessionStorage.setItem(refreshDraftKey, JSON.stringify(draft));
  } catch {
    show('version-message', 'This browser could not keep your entries automatically. Copy them before refreshing.');
    return;
  }

  const nextPage = new URL(window.location.href);
  nextPage.searchParams.set('version', String(version));
  window.location.replace(nextPage);
}

function formatCurrencyInput(input) {
  const source = input.value;
  const ungrouped = source.replaceAll(',', '');
  if (!/^-?\d*(?:\.\d*)?$/.test(ungrouped)) return;

  const formatted = groupCurrency(ungrouped);
  if (formatted === source) return;
  const { selectionStart, selectionEnd, selectionDirection } = input;
  input.value = formatted;
  input.setSelectionRange(
    currencyOffset(source, formatted, selectionStart),
    currencyOffset(source, formatted, selectionEnd),
    selectionDirection,
  );
}

function updateFromInput(target) {
  if (target.hasAttribute('data-currency')) formatCurrencyInput(target);
  if (target === budgetInput) {
    renderBudget();
    return;
  }
  const slider = sliders.find(({ control, input }) => target === control || target === input);
  if (slider && target === slider.control) setInputValue(slider.input, slider.control.value);
  else if (slider) syncSlider(slider);
  render();
}

// Delete the adjacent digit when the caret meets an inserted separator.
function deleteAcrossComma(event) {
  const input = event.target;
  if (!input.hasAttribute('data-currency') || !event.cancelable) return;
  const { selectionStart: caret, selectionEnd, value } = input;
  if (caret !== selectionEnd) return;

  let start;
  if (event.inputType === 'deleteContentBackward' && value[caret - 1] === ',') start = caret - 2;
  if (event.inputType === 'deleteContentForward' && value[caret] === ',') start = caret;
  if (start === undefined || currencyText(value) === null) return;

  event.preventDefault();
  input.setRangeText('', start, start + 2, 'start');
  updateFromInput(input);
}

function pasteCurrency(event) {
  const input = event.target;
  if (!input.matches('input[data-currency]')) return;
  const text = event.clipboardData?.getData('text');
  if (!text) return;

  event.preventDefault();
  const amount = currencyText(text);
  if (amount === null) {
    const message = 'Paste a dollar amount such as $1,500.00.';
    if (input === budgetInput) showBudgetError(message, true);
    else if (householdForm.contains(input)) showOptionalError(householdError, message, input);
    else showError(message, input);
    return;
  }

  input.setRangeText(amount, input.selectionStart, input.selectionEnd, 'end');
  updateFromInput(input);
}

for (const inputForm of [form, budgetForm, householdForm]) {
  inputForm.addEventListener('input', event => {
    if (!event.isComposing) updateFromInput(event.target);
  });
  inputForm.addEventListener('compositionend', event => updateFromInput(event.target));
  inputForm.addEventListener('beforeinput', deleteAcrossComma);
  inputForm.addEventListener('paste', pasteCurrency);
  inputForm.addEventListener('submit', event => event.preventDefault());
}

parentalSupport.addEventListener('input', event => {
  event.stopPropagation();
  renderParentalSupport();
});

form.addEventListener('reset', event => {
  event.preventDefault();
  reset();
});

useHouseholdBudget.addEventListener('click', () => {
  const available = currentHousehold?.availableForHousing;
  if (available == null || available < 0) return;
  budgetFromHousehold = true;
  setInputValue(budgetInput, Number(available.toFixed(2)));
  renderBudget();
  budgetInput.focus();
});

document.querySelector('#edit-projections').addEventListener('click', () => {
  projectionSettings.open = true;
});

initializeHorizons();
reset(takeRefreshDraft());

watchForUpdates({
  version: Number(new URL(import.meta.url).searchParams.get('v')),
  onUpdate(version) {
    document.getElementById('version-notice').hidden = false;
    show('version-message', 'A new version of the calculator is available. Private household entries reset to the example on refresh.');
    document.getElementById('refresh-calculator').addEventListener('click', () => refreshCalculator(version));
  },
});
