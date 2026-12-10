const mongoose = require('mongoose');

const quotationSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', required: true },
    supplierProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierProduct' },
    offer: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer' }, // link to offer (supplier reference)
    /** @deprecated Prefer product duty fields; kept for legacy rows. */
    baseCost: { type: Number },
    /** @deprecated Removed from UI; kept for legacy rows. */
    margin: { type: Number },
    duties: { type: String },
    hsCode: { type: String },
    importDuty: { type: Number },
    incomeTax: { type: Number },
    salesTax: { type: Number },
    finalPrice: { type: Number, required: true },
    notes: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Quotation', quotationSchema);
