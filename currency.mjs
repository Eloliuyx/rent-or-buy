const amountPattern = /^(-?\s*\$?\s*|\$\s*-\s*)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/;

export function currencyText(text) {
  const match = amountPattern.exec(text.trim().replace('−', '-'));
  if (!match) return null;
  const [, prefix, amount] = match;
  return (prefix.includes('-') ? '-' : '') + amount.replaceAll(',', '');
}

export function groupCurrency(text) {
  const [integer, fraction] = text.split('.');
  const grouped = integer.replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : grouped + '.' + fraction;
}

export function currencyOffset(source, formatted, offset) {
  const before = source.slice(0, Math.max(0, offset));
  let remaining = before.replaceAll(',', '').length;
  if (remaining === 0) return 0;

  for (let index = 0; index < formatted.length; index += 1) {
    if (formatted[index] === ',') continue;
    remaining -= 1;
    if (remaining === 0) {
      const next = index + 1;
      // Stay on the same side of a separator when it remains in the same place.
      return before.endsWith(',') && formatted[next] === ',' ? next + 1 : next;
    }
  }

  return formatted.length;
}
