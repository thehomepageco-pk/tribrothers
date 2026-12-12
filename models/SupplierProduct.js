const mongoose = require('mongoose');

const priceHistorySchema = new mongoose.Schema(
  {
    price: { type: Number, required: true },
    currency: { type: String, default: 'USD' },
    effectiveDate: { type: Date, required: true, default: Date.now },
    note: { type: String, default: '', trim: true },
  },
  { _id: true }
);

const supplierProductSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    /** Latest / current price (kept in sync with newest priceHistory entry). */
    supplierPrice: { type: Number },
    currency: { type: String, default: 'USD' },
    priceHistory: { type: [priceHistorySchema], default: [] },
    MOQ: { type: String },
    leadTime: { type: String },
    notes: { type: String },
    /** Primary product specification for this supplier link — stored as [ProductName]-[SupplierName].ext */
    productInfoFile: { type: String },
    /** Packing image — stored as [ProductName]-[SupplierName]-Packing.ext */
    packingImage: { type: String },
    /** Extra specification docs — stored as [ProductName]-[SupplierName]-Spec-N.ext */
    documents: [{ type: String }],
    lastUpdated: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

supplierProductSchema.index({ productId: 1, supplierId: 1 }, { unique: true });

module.exports = mongoose.model('SupplierProduct', supplierProductSchema);
