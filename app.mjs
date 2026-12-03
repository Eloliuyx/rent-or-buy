import { calculate, defaults } from './finance.mjs?v=4';
import { currencyOffset, currencyText, groupCurrency } from './currency.mjs';

const form = document.querySelector('#assumptions');
const error = document.querySelector('#form-error');
const errorAnchor = error.previousElementSibling;
const resultsStatus = document.querySelector('#results-status');
const inputs = new Map([...form.querySelectorAll('input[name]')].map(input => [input.name, input]));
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
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const wholeDollars = value => Math.sign(value) * Math.round(Math.abs(value));
const money = value => dollars.format(wholeDollars(value) || 0);
const signedMoney = value => signedDollars.format(value);

function show(id, value) {
  document.getElementById(id).textContent = value;
}

function showError(message = '', input) {
  const previous = form.querySelector('[aria-invalid]');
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
  inputs.get('rate').disabled = pmi.disabled = allCash;
  inputs.get('pmiMonths').disabled = allCash || !(inputValue(pmi) > 0);

  const hasOverride = validValue(override, inputValue(override));
  inputs.get('taxRate').disabled = inputs.get('annualAssessments').disabled = hasOverride;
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

function readAssumptions() {
  updateActiveFields();
  const assumptions = {};

  for (const [name, input] of inputs) {
    if (input.disabled) {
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
  const totals = projections.flatMap(({ renterNet, ownerNet }) => [renterNet, ownerNet]);
  const maxMagnitude = Math.max(1, ...totals.map(Math.abs));
  const min = Math.min(0, ...totals) / maxMagnitude;
  const max = Math.max(0, ...totals) / maxMagnitude;
  const position = value => (value / maxMagnitude - min) / (max - min || 1) * 100;
  const zero = position(0);
  const driverSets = projections.map(roundedDrivers);
  const maxDriver = Math.max(1, ...driverSets.flatMap(set => set.map(([, amount]) => Math.abs(amount))));

  for (const [index, { years, renterNet, ownerNet }] of projections.entries()) {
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
    renderDrivers(years, driverSets[index], maxDriver);
  }
}

function render() {
  const assumptions = readAssumptions();
  if (!assumptions) return;

  let result;
  try {
    result = calculate(assumptions);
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

function reset() {
  for (const [name, input] of inputs) setInputValue(input, defaults[name] ?? '');
  sliders.forEach(syncSlider);
  render();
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
  const slider = sliders.find(({ control, input }) => target === control || target === input);
  if (slider && target === slider.control) setInputValue(slider.input, slider.control.value);
  else if (slider) syncSlider(slider);
  render();
}

form.addEventListener('input', event => {
  if (!event.isComposing) updateFromInput(event.target);
});

form.addEventListener('compositionend', event => updateFromInput(event.target));

// Delete the adjacent digit when the caret meets an inserted separator.
form.addEventListener('beforeinput', event => {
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
});

form.addEventListener('paste', event => {
  const input = event.target;
  if (!input.matches('input[data-currency]')) return;
  const text = event.clipboardData?.getData('text');
  if (!text) return;

  event.preventDefault();
  const amount = currencyText(text);
  if (amount === null) {
    showError('Paste a dollar amount such as $1,500.00.', input);
    return;
  }

  input.setRangeText(amount, input.selectionStart, input.selectionEnd, 'end');
  updateFromInput(input);
});

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('reset', event => {
  event.preventDefault();
  reset();
});

document.querySelector('#edit-projections').addEventListener('click', () => {
  document.querySelector('#projection-settings').open = true;
});

reset();
