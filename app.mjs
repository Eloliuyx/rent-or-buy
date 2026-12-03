import { calculate, defaults } from './finance.mjs';

const form = document.querySelector('#assumptions');
const error = document.querySelector('#form-error');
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
const money = value => dollars.format(Math.round(value) || 0);
const signedMoney = value => signedDollars.format(Math.round(value) || 0);

function show(id, value) {
  document.getElementById(id).textContent = value;
}

function invalid(message, input) {
  error.hidden = false;
  error.textContent = message;
  input?.setAttribute('aria-invalid', 'true');
}

function readAssumptions() {
  const assumptions = {};
  for (const input of inputs.values()) input.removeAttribute('aria-invalid');

  for (const [name, input] of inputs) {
    if (name === 'annualTaxOverride' && input.value === '' && !input.validity.badInput) {
      assumptions[name] = null;
      continue;
    }
    if (input.value === '' || !input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
      const label = input.labels[0].textContent.trim();
      invalid(`Enter a valid value for ${label.toLowerCase()}. Results show your last valid inputs.`, input);
      return null;
    }
    assumptions[name] = input.valueAsNumber;
  }

  if (assumptions.down > assumptions.price) {
    invalid('Down payment cannot exceed the home price. Results show your last valid inputs.', inputs.get('down'));
    return null;
  }

  error.hidden = true;
  error.textContent = '';
  return assumptions;
}

function renderBreakdown(month) {
  const items = [
    ['Mortgage principal', month.principal],
    ['Mortgage interest', month.interest],
    ['Property tax and assessments', month.tax],
    ['HOA dues', month.hoa],
    ['Homeowners insurance', month.insurance],
    ['Maintenance reserve', month.maintenance],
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
    invalid(`${error.message} Results show your last valid inputs.`);
    return;
  }

  const { loan, cashToClose, month, projections } = result;
  if (!Number.isFinite(month.difference * 12)) {
    invalid('These assumptions are too large to calculate. Results show your last valid inputs.');
    return;
  }

  show('rent-monthly', money(month.rent));
  show('own-monthly', money(month.own));
  show('month-difference', signedMoney(month.difference));
  show('annual-difference', signedMoney(month.difference * 12));
  show('loan-amount', money(loan));
  show('nonprincipal', money(month.nonPrincipal));
  renderBreakdown(month);

  const maxOutflow = Math.max(month.own, month.rent, 1);
  document.querySelector('#rent-bar').style.width = `${month.rent / maxOutflow * 100}%`;
  document.querySelector('#own-bar').style.width = `${month.own / maxOutflow * 100}%`;

  show('cash-to-close', money(cashToClose));
  show('cash-down', money(assumptions.down));
  show('cash-closing', money(assumptions.closingCosts));
  show('cash-adjustment', signedMoney(assumptions.cashToCloseOffset));
  document.querySelector('#cash-adjustment-row').hidden = assumptions.cashToCloseOffset === 0;

  for (const { years, renterNet, ownerNet, difference } of projections) {
    show(`year-${years}-rent`, money(renterNet));
    show(`year-${years}-buy`, money(ownerNet));
    const gap = Math.round(Math.abs(difference));
    const ahead = difference > 0 ? 'Buying' : 'Renting';
    show(`year-${years}-gap`, gap === 0 ? 'About even' : `${ahead} ahead by ${money(gap)}`);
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

form.addEventListener('input', event => {
  const slider = sliders.find(({ control, input }) => event.target === control || event.target === input);
  if (slider && event.target === slider.control) slider.input.value = slider.control.value;
  else if (slider) syncSlider(slider);
  render();
});

form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('reset', event => {
  event.preventDefault();
  reset();
});

reset();
