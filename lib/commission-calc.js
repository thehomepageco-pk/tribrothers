/** Quantity in metric tons for commission / weight-based reporting */
function lineQtyInMt(line) {
  const q = Number(line.quantity) || 0;
  return line.quantityUnit === 'KGS' ? q / 1000 : q;
}

function contractLinesFromDoc(contract) {
  if (!contract) return [];
  if (contract.productLines && contract.productLines.length) return contract.productLines;
  if (contract.product || contract.quantity != null) {
    return [{
      product: contract.product,
      quantity: contract.quantity,
      price: contract.price,
      quantityUnit: contract.quantityUnit || 'MT',
    }];
  }
  return [];
}

function linePricePerMt(price, unit) {
  const p = Number(price) || 0;
  return unit === 'KGS' ? p * 1000 : p;
}

function indentQtyInMt(indent) {
  return (indent.lines || []).reduce((sum, line) => sum + lineQtyInMt(line), 0);
}

function findContractLineForIndentLine(contractLines, indentLine) {
  if (indentLine.contractLineId) {
    const byId = contractLines.find((l) => l._id && String(l._id) === String(indentLine.contractLineId));
    if (byId) return byId;
  }
  const pid = indentLine.product && indentLine.product._id ? indentLine.product._id : indentLine.product;
  return contractLines.find((l) => String(l.product) === String(pid)) || null;
}

/** Client margin commission from indent selling price vs contract buy price */
function computeIndentCommissionDetails(indent, contract) {
  const sell = Number(indent.sellingPricePerMt) || 0;
  const currency = String(
    indent.sellingPriceCurrency || indent.clientCommissionCurrency || indent.commissionCurrency || 'USD'
  ).trim().toUpperCase();
  const contractLines = contract ? contractLinesFromDoc(contract) : [];
  const hasLinePrices = (indent.lines || []).some((l) => Number(l.sellingPrice) > 0);

  if ((sell > 0 || hasLinePrices) && contractLines.length && (indent.lines || []).length) {
    let quantityMt = 0;
    let totalCommission = 0;
    for (const line of indent.lines || []) {
      const qtyMt = lineQtyInMt(line);
      if (qtyMt <= 0) continue;
      const cl = findContractLineForIndentLine(contractLines, line);
      const buy = cl ? linePricePerMt(cl.price, cl.quantityUnit) : 0;
      const lineSell = Number(line.sellingPrice) > 0
        ? linePricePerMt(line.sellingPrice, line.quantityUnit)
        : sell;
      quantityMt += qtyMt;
      totalCommission += (lineSell - buy) * qtyMt;
    }
    return {
      quantityMt,
      amount: Math.max(0, totalCommission),
      ratePerMt: quantityMt > 0 ? totalCommission / quantityMt : 0,
      currency,
    };
  }

  const rate = Number(indent.clientCommissionPerMt != null ? indent.clientCommissionPerMt : indent.commissionPerMt) || 0;
  const quantityMt = indentQtyInMt(indent);
  return {
    quantityMt,
    amount: Math.max(0, quantityMt * rate),
    ratePerMt: rate,
    currency: String(indent.clientCommissionCurrency || indent.commissionCurrency || 'USD').trim().toUpperCase(),
  };
}

function indentCommissionTotal(indent, contract) {
  return computeIndentCommissionDetails(indent, contract).amount;
}

function contractQtyInMt(contract) {
  return contractLinesFromDoc(contract).reduce((sum, l) => sum + lineQtyInMt(l), 0);
}

/** Supplier commission from sales contract rate × contract MT */
function computeSupplierCommissionDetails(contract) {
  const rate = Number(contract.supplierCommissionPerMt) || 0;
  const quantityMt = contractQtyInMt(contract);
  const currency = String(contract.supplierCommissionCurrency || contract.priceCurrency || 'USD').trim().toUpperCase();
  return {
    quantityMt,
    ratePerMt: rate,
    amount: Math.max(0, quantityMt * rate),
    currency,
  };
}

function indentSellingValue(indent) {
  return (indent.lines || []).reduce((sum, line) => {
    const qty = Number(line.quantity) || 0;
    const price = Number(line.sellingPrice) || Number(indent.sellingPricePerMt) || 0;
    return sum + qty * price;
  }, 0);
}

/** Broker pay: per metric ton, or a percent of the indent selling value. */
function computeBrokerCommission(indent) {
  const basis = indent.brokerCommissionBasis === 'percentage' ? 'percentage' : 'per_ton';
  const rate = Math.max(0, Number(indent.brokerCommissionRate != null ? indent.brokerCommissionRate : indent.brokerCommission) || 0);
  const quantityMt = indentQtyInMt(indent);
  const currency = String(indent.brokerCommissionCurrency || indent.sellingPriceCurrency || 'USD').trim().toUpperCase();
  let amount = 0;
  if (basis === 'percentage') {
    amount = indentSellingValue(indent) * (rate / 100);
  } else {
    amount = quantityMt * rate;
  }
  return {
    basis,
    rate,
    quantityMt,
    amount: Math.max(0, Math.round(amount * 100) / 100),
    ratePerMt: quantityMt > 0 ? amount / quantityMt : 0,
    currency,
  };
}

module.exports = {
  lineQtyInMt,
  contractLinesFromDoc,
  linePricePerMt,
  indentQtyInMt,
  computeIndentCommissionDetails,
  indentCommissionTotal,
  contractQtyInMt,
  computeSupplierCommissionDetails,
  computeBrokerCommission,
  indentSellingValue,
};
