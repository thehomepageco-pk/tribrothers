const fs = require('fs');
const path = require('path');
const Client = require('../models/Client');
const Supplier = require('../models/Supplier');
const Product = require('../models/Product');
const SalesContract = require('../models/SalesContract');
const Settings = require('../models/Settings');

const DEFAULT_ADDRESS =
  'Room No.B2, 2nd Floor, Noor Centre, Muhammad Feroz Street, Jodia Bazar, Karachi 74000, PAKISTAN.';
const DEFAULT_PHONE = '+ 92-21-32439909/+92-21-32439930';

const AUTHORIZATION =
  'We the buyers authorize you to buy or instruct your Supplier on our behalf, account and risk the whole or part thereof the goods as under noted and have no right to cancel the indent unless with your sanction, subject to the following particulars. The agent shall extend every possible cooperation to the buyers / sellers for the smooth execution of this order. However in case of any dispute arising due to non shipment / short shipment / wrong shipment and/or any discrepancy in letters of credit and shipping documents the agents shall not be responsible for any losses to either buyers or sellers. Any claim in this respect will be settled between respective buyers or sellers.';

const INSURANCE = 'To be covered in Pakistan by the Buyers.';

const IMPORTANT =
  'Please make insurance of your cargo right after the shipment. Tri Brothers will not be responsible in case of any incident during transit of the cargo.';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function imageDataUri(filename, mime) {
  const file = path.join(__dirname, '..', 'public', 'img', filename);
  const buf = fs.readFileSync(file);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function formatDocDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const utcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  const day = utcMidnight ? d.getUTCDate() : d.getDate();
  const month = (utcMidnight ? d.getUTCMonth() : d.getMonth()) + 1;
  const year = utcMidnight ? d.getUTCFullYear() : d.getFullYear();
  return `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;
}

function upper(value) {
  return String(value || '').trim().toUpperCase();
}

function refId(value) {
  if (!value) return '';
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString();
    if (value._id && value._id !== value) return refId(value._id);
    if (value.id) return String(value.id);
  }
  const text = String(value);
  return text === '[object Object]' ? '' : text;
}

function formatPartyAddress(party) {
  if (!party) return '';
  const address = String(party.address || '').trim();
  const extras = [party.city, party.province, party.postCode, party.country]
    .map((part) => String(part || '').trim())
    .filter((part) => part && !address.toLowerCase().includes(part.toLowerCase()));
  return upper([address, ...extras].filter(Boolean).join(', '));
}

function qtyUnitLabel(unit) {
  return String(unit || 'MT').toUpperCase() === 'KGS' ? 'KGS' : 'MTS';
}

function priceUnitLabel(unit) {
  return String(unit || 'MT').toUpperCase() === 'KGS' ? 'KG' : 'MT';
}

function formatPrice(amount) {
  return (Number(amount) || 0).toFixed(2);
}

function formatValue(amount) {
  const n = Number(amount) || 0;
  const rounded = Math.round(n * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) return `${Math.round(rounded)}/-`;
  return `${rounded.toFixed(2)}/-`;
}

function contractTermsLabel(contract) {
  if (!contract) return 'CNF';
  if (contract.contractTerms === 'Custom') return upper(contract.contractTermsCustom || 'CNF') || 'CNF';
  return upper(contract.contractTerms || 'CNF') || 'CNF';
}

function paymentTermsLabel(contract) {
  if (!contract) return '';
  const pt = String(contract.paymentTerms || '').trim();
  if (!pt) return '';
  if (pt === 'Custom') return upper(contract.paymentTermsCustom || 'CUSTOM');
  if (pt === 'CAD' && contract.cadDays) return `CAD (${contract.cadDays} DAYS)`;
  if (pt === 'CAD') return 'CAD AT SIGHT';
  if (pt === 'DA' && contract.daDays) return `DA (${contract.daDays} DAYS)`;
  return upper(pt);
}

function findContractLine(contract, line) {
  const lines = Array.isArray(contract?.productLines) ? contract.productLines : [];
  if (line?.contractLineId) {
    const match = lines.find((cl) => String(cl._id) === String(line.contractLineId));
    if (match) return match;
  }
  const productId = refId(line?.product);
  const matches = lines.filter((cl) => String(refId(cl.product)) === productId);
  return matches.length === 1 ? matches[0] : null;
}

function remarkLines(indent, origin, hsCodes, paymentLabel) {
  const custom = String(indent.remarks || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[•\-\*]\s*/, '').trim())
    .filter(Boolean);

  const lines = custom.length
    ? custom.map((text) => ({ text, bold: false }))
    : [
        {
          text: `${String(paymentLabel || 'CAD').split(' ')[0]} to allow PARTSHIPMENT/TRANSHIPMENT`,
          bold: true,
        },
        {
          text:
            upper(origin) === 'CHINA'
              ? 'CERTIFICATE OF ORIGIN CHINA-PAKISTAN FTA ISSUED BY COMPETENT AUTHORITY MENTIONING THE NAME OF MANUFACTURER MUST ACCOMPANY THE ORIGINAL DOCUMENTS'
              : 'CERTIFICATE OF ORIGIN ISSUED BY COMPETENT AUTHORITY MENTIONING THE NAME OF MANUFACTURER MUST ACCOMPANY THE ORIGINAL DOCUMENTS',
          bold: true,
        },
        {
          text: 'One set of N/N Duplicate Documents must be sent to M/S TRI BROTHERS Immediately After shipment by E-mail.',
          bold: false,
        },
      ];

  const joined = lines.map((line) => line.text.toUpperCase()).join(' ');
  for (const hs of hsCodes) {
    if (!hs) continue;
    if (joined.includes(String(hs).toUpperCase())) continue;
    lines.push({ text: `H.S. CODE NO: ${hs}`, bold: true });
  }
  return lines;
}

async function loadPrintData(indent, options = {}) {
  const settings = await Settings.getGlobal();
  const contractId = refId(indent.salesContract);
  const contract = contractId ? await SalesContract.findById(contractId).lean() : null;
  const supplier = contract?.supplier ? await Supplier.findById(contract.supplier).lean() : null;

  const clientId = refId(indent.client) || refId(indent.lines?.[0]?.client);
  const client = clientId ? await Client.findById(clientId).lean() : null;

  let lines = Array.isArray(indent.lines) ? indent.lines : [];
  if (options.lineId) {
    const one = lines.find((line) => String(line._id) === String(options.lineId));
    if (one) lines = [one];
  }

  const productIds = [...new Set(lines.map((line) => refId(line.product)).filter(Boolean))];
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds } }).select('name hsCode packing').lean()
    : [];
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  return { settings, contract, supplier, client, lines, productMap };
}

function productBlock(indent, contract, line, productMap) {
  const product = productMap.get(refId(line.product)) || {};
  const contractLine = findContractLine(contract, line);
  const unit = line.quantityUnit || contractLine?.quantityUnit || 'MT';
  const qty = Number(line.quantity) || 0;
  const linePrice = Number(line.sellingPrice) || 0;
  const headerPrice = Number(indent.sellingPricePerMt) || 0;
  const contractPrice = Number(contractLine?.price) || 0;
  const price = linePrice > 0 ? linePrice : headerPrice > 0 ? headerPrice : contractPrice;
  const currency = upper(
    (linePrice > 0 && line.currency) ||
      (headerPrice > 0 && indent.sellingPriceCurrency) ||
      contract?.priceCurrency ||
      line.currency ||
      'USD'
  );
  const packing = contractLine?.packing || product.packing || '';
  const terms = contractTermsLabel(contract);
  const shipment = contract?.shipmentType ? ` (${upper(contract.shipmentType)})` : '';
  const value = qty * price;

  return `
    <div class="goods">
      <div class="g-row"><span class="g-label">PRODUCT</span><span class="g-colon">:</span><span class="g-value">${esc(upper(product.name || '—'))}</span></div>
      <div class="g-row"><span class="g-label">ORIGIN</span><span class="g-colon">:</span><span class="g-value">${esc(upper(contract?.originCountry || '—'))}</span></div>
      <div class="g-row"><span class="g-label">PACKING</span><span class="g-colon">:</span><span class="g-value">${esc(upper(packing || '—'))}</span></div>
      <div class="g-row"><span class="g-label">${esc(terms)} PRICE</span><span class="g-colon">:</span><span class="g-value">${esc(currency)} ${esc(formatPrice(price))}/${esc(priceUnitLabel(unit))}</span></div>
      <div class="g-row"><span class="g-label">QUANTITY</span><span class="g-colon">:</span><span class="g-value">${esc(qty.toFixed(2))} ${esc(qtyUnitLabel(unit))}${esc(shipment)}</span></div>
      <div class="g-row"><span class="g-label">${esc(terms)} VALUE</span><span class="g-colon">:</span><span class="g-value">${esc(currency)} ${esc(formatValue(value))}</span></div>
    </div>`;
}

function renderIndentPrintHtml(indent, loaded, options = {}) {
  const { settings, contract, supplier, client, lines, productMap } = loaded;
  const mark = imageDataUri('tri-brothers-mark.jpg', 'image/jpeg');
  const signature = imageDataUri('tri-brothers-signature.jpg', 'image/jpeg');

  const address = String(settings.companyAddress || '').trim() || DEFAULT_ADDRESS;
  const phone = String(settings.companyPhone || '').trim() || DEFAULT_PHONE;
  const tel = phone.toUpperCase().startsWith('TEL') ? phone : `TEL:${phone.startsWith('+') ? phone : ` ${phone}`}`;

  const buyerName = upper(client?.companyName || '—');
  const sellerName = upper(supplier?.companyName || '—');
  const buyerAddress = formatPartyAddress(client) || '—';
  const sellerAddress = formatPartyAddress(supplier) || '—';

  const origin = contract?.originCountry || '';
  const hsCodes = lines.map((line) => productMap.get(refId(line.product))?.hsCode || '').filter(Boolean);
  const payment = paymentTermsLabel(contract) || '—';
  const remarks = remarkLines(indent, origin, hsCodes, payment === '—' ? '' : payment);

  const shipDate = formatDocDate(indent.lastDateOfShipment);
  const negoDate = formatDocDate(indent.lastDateOfNegotiation);
  const portShip = String(indent.portOfShipment || contract?.portOfShipment || '').trim();
  const portDischarge = String(indent.portOfDischarge || contract?.portOfDischarge || '').trim();

  const goods = lines.map((line) => productBlock(indent, contract, line, productMap)).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Indent ${esc(indent.indentNumber || '')}</title>
  <style>
    @page { size: A4; margin: 12mm 12mm 10mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body {
      font-family: "Times New Roman", Times, serif;
      font-size: 12.5px;
      line-height: 1.28;
    }
    .sheet { width: 186mm; max-width: 100%; margin: 0 auto; padding: 8mm 2mm 4mm; }
    .brand { display: flex; align-items: center; justify-content: center; gap: 8px; }
    .brand img { height: 52px; width: auto; }
    .brand-name { font-size: 28px; font-weight: 700; letter-spacing: 0.4px; line-height: 1; }
    .agents { text-align: center; font-style: italic; font-weight: 700; font-size: 14px; margin-top: 1px; }
    .addr, .tel { text-align: center; font-size: 11.5px; }
    .rule { border: 0; border-top: 1.5px solid #000; margin: 8px 0 6px; }
    .ids { display: flex; justify-content: space-between; font-weight: 700; font-size: 13px; }
    .date { font-weight: 700; font-size: 13px; margin-top: 10px; }
    table.parties { width: 100%; border-collapse: collapse; margin-top: 8px; table-layout: fixed; }
    table.parties th {
      background: #000; color: #fff; font-size: 13px; font-weight: 700;
      text-align: center; padding: 3px 6px; border: 1.5px solid #000;
    }
    table.parties td {
      border: 1.5px solid #000; vertical-align: top; height: 148px; padding: 6px 8px 8px;
    }
    .party { display: flex; flex-direction: column; height: 132px; }
    .party-name { font-weight: 700; font-size: 13px; }
    .party-address { margin-top: auto; font-weight: 700; font-size: 12.5px; }
    .legal { margin: 7px 0 8px; text-align: justify; font-size: 11px; line-height: 1.28; }
    .goods { margin: 2px 0 6px; }
    .g-row { display: grid; grid-template-columns: 92px 10px 1fr; font-weight: 700; font-size: 13px; line-height: 1.35; }
    .split { display: flex; justify-content: space-between; gap: 16px; font-weight: 700; font-size: 12.5px; margin-top: 2px; }
    .pay {
      margin: 8px 0; background: #000; color: #fff; text-align: center;
      font-weight: 700; font-size: 16px; letter-spacing: 0.3px; padding: 4px 6px;
    }
    .ins { display: grid; grid-template-columns: 92px 10px 1fr; font-weight: 700; font-size: 13px; }
    .remarks-label { font-weight: 700; font-size: 13px; margin-top: 1px; }
    .remark { font-size: 12.5px; margin: 1px 0; }
    .remark.bold { font-weight: 700; }
    .important {
      margin-top: 12px; border: 1.4px solid #000; padding: 6px 8px; font-size: 12.5px;
    }
    .important strong { font-weight: 700; }
    .agree-rule { border: 0; border-top: 3px solid #000; margin: 12px 0 4px; }
    .agree { font-weight: 700; font-size: 12.5px; }
    .signs { display: flex; justify-content: space-between; margin-top: 28px; padding: 0 8px 0 18px; }
    .sign { width: 210px; text-align: center; }
    .sign-space { height: 62px; }
    .sign img { height: 58px; width: auto; display: block; margin: 0 auto 2px; }
    .for-tb { text-align: right; font-weight: 700; font-size: 12.5px; margin: 18px 28px 0 0; }
    .sign-line { border-top: 1.4px solid #000; margin-top: 2px; padding-top: 3px; font-size: 12.5px; }
    @media print {
      .sheet { width: auto; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="brand">
      <img src="${mark}" alt="" />
      <div class="brand-name">TRI BROTHERS</div>
    </div>
    <div class="agents">The Indenting Agents</div>
    <div class="addr">${esc(address)}</div>
    <div class="tel">${esc(tel)}</div>
    <hr class="rule" />
    <div class="ids">
      <div>INDENT NO: ${esc(indent.indentNumber || '')}</div>
      <div>SC# ${esc(contract?.contractNumber || '')}</div>
    </div>
    <div class="date">DATE: ${esc(formatDocDate(indent.indentDate))}</div>

    <table class="parties">
      <thead>
        <tr><th>BUYER</th><th>SELLER</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div class="party">
              <div class="party-name">${esc(buyerName)}</div>
              <div class="party-address">${esc(buyerAddress)}</div>
            </div>
          </td>
          <td>
            <div class="party">
              <div class="party-name">${esc(sellerName)}</div>
              <div class="party-address">${esc(sellerAddress)}</div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <p class="legal">${esc(AUTHORIZATION)}</p>

    ${goods}

    <div class="split">
      <div>LAST DATE OF SHIPMENT: ${esc(shipDate)}</div>
      <div>LAST DATE OF NEGOTIATION: ${esc(negoDate)}</div>
    </div>
    <div class="split">
      <div>PORT OF SHIPMENT: ${esc(portShip)}</div>
      <div>PORT OF DISCHARGE: ${esc(portDischarge)}</div>
    </div>

    <div class="pay">&gt;&gt;&gt;&gt;&gt;PAYMENT TERMS:${esc(payment)}&lt;&lt;&lt;&lt;&lt;</div>

    <div class="ins"><span>INSURANCE</span><span>:</span><span>${esc(INSURANCE)}</span></div>
    <div class="remarks-label">REMARKS :</div>
    ${remarks
      .map((line) => `<div class="remark${line.bold ? ' bold' : ''}">•${esc(line.text)}</div>`)
      .join('')}

    <div class="important"><strong>IMPORTANT!</strong> ${esc(IMPORTANT)}</div>
    <hr class="agree-rule" />
    <div class="agree">We agree to the above terms, which we have read and understood.</div>

    <div class="for-tb">For TRI BROTHERS</div>
    <div class="signs">
      <div class="sign">
        <div class="sign-space"></div>
        <div class="sign-line">Buyer’s Stamp &amp; Signature</div>
      </div>
      <div class="sign">
        <img src="${signature}" alt="" />
        <div class="sign-line">For Suppliers</div>
      </div>
    </div>
  </div>
  ${options.autoPrint ? '<script>window.onload=function(){window.print()}</script>' : ''}
</body>
</html>`;
}

async function buildIndentPrintHtml(indent, options = {}) {
  const loaded = await loadPrintData(indent, options);
  return renderIndentPrintHtml(indent, loaded, options);
}

module.exports = { buildIndentPrintHtml, renderIndentPrintHtml };
