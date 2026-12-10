const mongoose = require('mongoose');

const brokerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    companyName: { type: String, default: '', trim: true },
    contactPerson: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    address: { type: String, default: '', trim: true },
    ntnNumber: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    documents: [{ type: String }],
    showAsNew: { type: Boolean, default: false },
  },
  { timestamps: true }
);

brokerSchema.index({ name: 1 });
brokerSchema.index({ companyName: 1 });

module.exports = mongoose.model('Broker', brokerSchema);
