const mongoose = require('mongoose');
const { PAYMENT_METHODS } = require('./Payment');

const commissionPaymentSchema = new mongoose.Schema(
  {
    commission: { type: mongoose.Schema.Types.ObjectId, ref: 'Commission', required: true },
    amount: { type: Number, required: true, min: 0.01 },
    currency: { type: String, default: 'USD', trim: true, uppercase: true },
    paymentDate: { type: Date, required: true },
    method: { type: String, enum: PAYMENT_METHODS, default: 'TT' },
    reference: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    /** Bank account the commission was received into, or paid from. */
    account: { type: String, default: '', trim: true },
    /** PKR per 1 unit of the commission currency. */
    fxRate: { type: Number, default: 0, min: 0 },
    amountPkr: { type: Number, default: 0, min: 0 },
    taxDeduction: { type: Number, default: 0, min: 0 },
    document: { type: String, default: null },
    /** Shared id when one receipt covers several commission records. */
    groupId: { type: String, default: '', trim: true },
  },
  { timestamps: true }
);

commissionPaymentSchema.index({ commission: 1 });

module.exports = mongoose.model('CommissionPayment', commissionPaymentSchema);
