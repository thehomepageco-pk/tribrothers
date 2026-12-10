const mongoose = require('mongoose');

const LC_STATUSES = ['Draft', 'Open', 'Negotiated', 'Closed', 'Cancelled'];

const letterOfCreditSchema = new mongoose.Schema(
  {
    indent: { type: mongoose.Schema.Types.ObjectId, ref: 'Indent', required: true },
    lcNumber: { type: String, required: true, trim: true },
    lcShipmentDate: { type: Date },
    negotiationDate: { type: Date },
    lcValue: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'USD', trim: true, uppercase: true },
    openingBank: { type: String, default: '', trim: true },
    supplierBank: { type: String, default: '', trim: true },
    supplierBankAccountId: { type: mongoose.Schema.Types.ObjectId },
    status: { type: String, enum: LC_STATUSES, default: 'Draft' },
    notes: { type: String, default: '', trim: true },
    documents: [{ type: String }],
  },
  { timestamps: true }
);

letterOfCreditSchema.index({ lcNumber: 1 }, { unique: true });
letterOfCreditSchema.index({ indent: 1 });
letterOfCreditSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('LetterOfCredit', letterOfCreditSchema);
module.exports.LC_STATUSES = LC_STATUSES;
