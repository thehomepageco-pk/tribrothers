const mongoose = require('mongoose');

/**
 * Indent lines are product line-items (one client per indent).
 * Legacy rows may still include `client` / `ntnNumber` per line — prefer header `client`.
 */
const indentLineSchema = new mongoose.Schema(
  {
    /** Legacy: per-line client (migrated to indent.client when present). */
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    contractLineId: { type: mongoose.Schema.Types.ObjectId },
    quantity: { type: Number, required: true, min: 0.001 },
    quantityUnit: { type: String, enum: ['KGS', 'MT'], default: 'MT' },
    ntnNumber: { type: String, default: '', trim: true },
    sellingPrice: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'USD', trim: true, uppercase: true },
  },
  { _id: true }
);

const indentSchema = new mongoose.Schema(
  {
    salesContract: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesContract', required: true },
    indentNumber: { type: String, required: true, trim: true },
    indentDate: { type: Date, required: true },
    /** Single client for the whole indent (new structure). */
    client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },
    clientNtnNumber: { type: String, default: '', trim: true },
    broker: { type: mongoose.Schema.Types.ObjectId, ref: 'Broker', default: null },
    /** How the broker is paid: a rate per metric ton, or a percent of indent value. */
    brokerCommissionBasis: { type: String, enum: ['per_ton', 'percentage'], default: 'per_ton' },
    brokerCommissionRate: { type: Number, default: 0, min: 0 },
    brokerCommission: { type: Number, default: 0, min: 0 },
    brokerCommissionCurrency: { type: String, default: 'USD', trim: true, uppercase: true },
    documents: [{ type: String }],
    lines: {
      type: [indentLineSchema],
      validate: [(v) => Array.isArray(v) && v.length > 0, 'At least one product line is required'],
    },
    notes: { type: String, default: '', trim: true },
    remarks: { type: String, default: '', trim: true },
    lastDateOfShipment: { type: Date },
    lastDateOfNegotiation: { type: Date },
    portOfShipment: { type: String, default: '', trim: true },
    portOfDischarge: { type: String, default: '', trim: true },
    /** Header-level selling price (legacy / average); prefer per-line sellingPrice. */
    sellingPricePerMt: { type: Number, default: 0, min: 0 },
    sellingPriceCurrency: { type: String, default: 'USD', trim: true, uppercase: true },
    clientCommissionPerMt: { type: Number, default: 0, min: 0 },
    clientCommissionCurrency: { type: String, default: 'USD', trim: true, uppercase: true },
    commissionPerMt: { type: Number, default: 0, min: 0 },
    commissionCurrency: { type: String, default: 'USD', trim: true, uppercase: true },
  },
  { timestamps: true }
);

indentSchema.index({ indentNumber: 1 }, { unique: true });
indentSchema.index({ salesContract: 1 });

module.exports = mongoose.model('Indent', indentSchema);
