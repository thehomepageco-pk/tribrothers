const mongoose = require('mongoose');

const taskMessageSchema = new mongoose.Schema(
  {
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

taskMessageSchema.index({ task: 1, createdAt: 1 });

module.exports = mongoose.model('TaskMessage', taskMessageSchema);
