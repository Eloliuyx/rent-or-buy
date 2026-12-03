import { calculate, defaults } from './finance.mjs?v=2';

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

function updateActiveFields() {
  const price = inputs.get('price');
  const down = inputs.get('down');
  const pmi = inputs.get('pmi');
  const override = inputs.get('annualTaxOverride');

  const allCash = price.validity.valid && down.validity.valid && price.valueAsNumber === down.valueAsNumber;
  inputs.get('rate').disabled = pmi.disabled = allCash;
  inputs.get('pmiMonths').disabled = allCash || !(pmi.valueAsNumber > 0);

  const hasOverride = override.validity.valid && Number.isFinite(override.valueAsNumber);
  inputs.get('taxRate').disabled = inputs.get('annualAssessments').disabled = hasOverride;
}

function inputError(input) {
  if (input.name === 'pmiMonths') return 'Enter 1 to 360 whole months for mortgage insurance.';
  const label = input.labels[0].textContent.trim().toLowerCase();
  if (input.validity.rangeUnderflow) return `Enter at least ${input.min} for ${label}.`;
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
    if (name === 'annualTaxOverride' && input.value === '' && !input.validity.badInput) {
      assumptions[name] = null;
      continue;
    }
    if (input.value === '' || !input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
      showError(inputError(input), input);
      return null;
    }
    assumptions[name] = input.valueAsNumber;
  }

  if (assumptions.down > assumptions.price) {
    showError('Down payment cannot exceed the home price.', inputs.get('down'));
    return null;
  }

  return assumptions;
}

function renderBreakdown(month) {
  const items = [
    ['Mortgage principal', month.principal],
    ['Mortgage interest', month.interest],
    ['Property tax and assessments', month.tax],
    ['HOA dues', month.hoa],
    ['Homeowners insurance', month.insurance],
    ['Expected maintenance', month.maintenance],
    ['Mortgage insurance', month.pmi],
  ];

  document.querySelector('#monthly-breakdown').replaceChildren(...items.map(([label, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const amount = document.createElement('dd');
    term.textContent = label;
    amount.textContent = money(value);
    row.append(term, amount);
    return row;
  }));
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
  show('month-difference', signedMoney(wholeDollars(month.own) - wholeDollars(month.rent)));
  show('annual-difference', signedMoney(firstYear.difference));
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

  for (const { years, renterNet, ownerNet } of projections) {
    show(`year-${years}-rent`, money(renterNet));
    show(`year-${years}-buy`, money(ownerNet));
    const gap = wholeDollars(ownerNet) - wholeDollars(renterNet);
    const ahead = gap > 0 ? 'Buying' : 'Renting';
    show(`year-${years}-gap`, gap === 0 ? 'About even' : `${ahead} ahead by ${money(Math.abs(gap))}`);
  }
}

function syncSlider({ control, input, minimum, maximum }) {
  const value = input.valueAsNumber;
  if (!input.validity.valid || !Number.isFinite(value)) return;
  control.min = Math.min(minimum, value);
  control.max = Math.max(maximum, value);
  control.value = value;
}

function reset() {
  for (const [name, input] of inputs) input.value = defaults[name] ?? '';
  sliders.forEach(syncSlider);
  render();
}

function updateFromInput(target) {
  const slider = sliders.find(({ control, input }) => target === control || target === input);
  if (slider && target === slider.control) slider.input.value = slider.control.value;
  else if (slider) syncSlider(slider);
  render();
}

form.addEventListener('input', event => updateFromInput(event.target));

form.addEventListener('paste', event => {
  const input = event.target;
  if (!input.matches('input[data-currency]')) return;
  const text = event.clipboardData?.getData('text').trim();
  if (!text || !/[$,−]/.test(text)) return;

  event.preventDefault();
  const parts = text.replace(/^−/, '-').match(/^(-?)\s*\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)$/);
  if (!parts) {
    showError('Paste a dollar amount such as $1,500.00.', input);
    return;
  }

  input.value = parts[1] + parts[2].replaceAll(',', '');
  updateFromInput(input);
});

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('reset', event => {
  event.preventDefault();
  reset();
});

reset();
