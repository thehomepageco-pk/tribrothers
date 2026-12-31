const { escapeHtml } = require('./escape-html');

function money(amount, currency) {
  const n = Number(amount) || 0;
  return `${escapeHtml(currency || 'USD')} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function day(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function partyName(commission) {
  return (
    commission.partyLabel ||
    commission.client?.companyName ||
    commission.supplier?.companyName ||
    commission.broker?.name ||
    commission.broker?.companyName ||
    '—'
  );
}

function typeLabel(type) {
  if (type === 'supplier') return 'Supplier commission';
  if (type === 'broker') return 'Broker commission';
  return 'Client commission';
}

function directionLabel(type) {
  return type === 'broker' ? 'Payable to broker' : 'Receivable by Tri Brothers';
}

function buildCommissionLetterHtml(commissions, { consolidated = false } = {}) {
  const rows = commissions || [];
  const first = rows[0] || {};
  const currency = first.currency || 'USD';
  const total = rows.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const paid = rows.reduce((sum, c) => sum + (Number(c.paidAmount) || 0), 0);
  const balance = rows.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
  const title = consolidated ? 'Consolidated commission letter' : 'Commission letter';

  const bodyRows = rows
    .map((c) => {
      const source = [
        c.salesContract?.contractNumber ? `Contract ${c.salesContract.contractNumber}` : '',
        c.indent?.indentNumber ? `Indent ${c.indent.indentNumber}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return `<tr>
        <td>${escapeHtml(c.commissionNumber || '—')}</td>
        <td>${escapeHtml(typeLabel(c.type))}</td>
        <td>${escapeHtml(partyName(c))}</td>
        <td>${escapeHtml(source || '—')}</td>
        <td>${escapeHtml(String(c.quantityMt ?? '—'))}</td>
        <td>${money(c.amount, c.currency || currency)}</td>
        <td>${money(c.paidAmount, c.currency || currency)}</td>
        <td>${money(c.balance, c.currency || currency)}</td>
        <td>${escapeHtml(c.status || 'Unpaid')}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #222; max-width: 900px; margin: 32px auto; padding: 0 16px; }
    h1 { font-size: 1.4rem; margin-bottom: 4px; }
    .muted { color: #555; }
    table { width: 100%; border-collapse: collapse; margin-top: 18px; }
    th, td { border: 1px solid #ddd; padding: 8px; text-align: left; font-size: 13px; }
    th { background: #f3f4f6; }
    .totals { margin-top: 16px; line-height: 1.7; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <button onclick="window.print()">Print</button>
  <h1>${escapeHtml(title)}</h1>
  <p class="muted">Tri Brothers · ${escapeHtml(day(new Date()))}</p>
  <p><strong>${escapeHtml(directionLabel(first.type))}</strong><br />
  Party: ${escapeHtml(partyName(first))}<br />
  ${consolidated ? `${rows.length} commission records combined into one letter.` : escapeHtml(first.description || '')}</p>
  <table>
    <thead>
      <tr>
        <th>Commission</th><th>Type</th><th>Party</th><th>Source</th><th>Qty (MT)</th>
        <th>Amount</th><th>Paid</th><th>Balance</th><th>Status</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
  <div class="totals">
    <div>Total: ${money(total, currency)}</div>
    <div>Paid: ${money(paid, currency)}</div>
    <div>Balance: ${money(balance, currency)}</div>
  </div>
  <p class="muted">This letter records the commission due. Payment details, including the receiving account, dollar-to-PKR rate, and tax deduction, are kept with each recorded receipt.</p>
</body>
</html>`;
}

module.exports = { buildCommissionLetterHtml };
