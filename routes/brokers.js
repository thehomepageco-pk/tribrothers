const express = require('express');
const path = require('path');
const Broker = require('../models/Broker');
const Indent = require('../models/Indent');
const { requirePermission } = require('../middleware/auth');
const { applyDocumentUpdates, safeUnlink } = require('../lib/entity-documents');

module.exports = function createBrokersRouter({ upload, uploadsDir }) {
  const router = express.Router();
  const canEdit = requirePermission('canEdit');
  const canDelete = requirePermission('canDelete');
  const docsUpload = upload.array('documents', 20);

  router.get('/', requirePermission('quotes'), async (req, res) => {
    try {
      const items = await Broker.find().sort({ name: 1 }).lean();
      res.json(items);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id', requirePermission('quotes'), async (req, res) => {
    try {
      const broker = await Broker.findById(req.params.id).lean();
      if (!broker) return res.status(404).json({ error: 'Broker not found' });
      const indents = await Indent.find({ broker: broker._id })
        .select('indentNumber indentDate brokerCommission brokerCommissionCurrency client salesContract')
        .populate('client', 'companyName')
        .populate('salesContract', 'contractNumber')
        .sort({ indentDate: -1 })
        .lean();
      res.json({ ...broker, indents });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/', requirePermission('quotes'), canEdit, docsUpload, async (req, res) => {
    try {
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Broker name is required' });
      const documents = applyDocumentUpdates([], req.files, body.removeDocuments, uploadsDir);
      const doc = await Broker.create({
        name,
        companyName: String(body.companyName || '').trim(),
        contactPerson: String(body.contactPerson || '').trim(),
        phone: String(body.phone || '').trim(),
        email: String(body.email || '').trim(),
        address: String(body.address || '').trim(),
        ntnNumber: String(body.ntnNumber || '').trim(),
        notes: String(body.notes || '').trim(),
        documents,
        showAsNew: body.showAsNew === true || body.showAsNew === 'true',
      });
      res.status(201).json(doc);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/:id', requirePermission('quotes'), canEdit, docsUpload, async (req, res) => {
    try {
      const existing = await Broker.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Broker not found' });
      const body = req.body || {};
      if (body.name != null) {
        const name = String(body.name).trim();
        if (!name) return res.status(400).json({ error: 'Broker name is required' });
        existing.name = name;
      }
      for (const key of ['companyName', 'contactPerson', 'phone', 'email', 'address', 'ntnNumber', 'notes']) {
        if (body[key] != null) existing[key] = String(body[key]).trim();
      }
      if (body.showAsNew != null) existing.showAsNew = body.showAsNew === true || body.showAsNew === 'true';
      existing.documents = applyDocumentUpdates(existing.documents, req.files, body.removeDocuments, uploadsDir);
      await existing.save();
      res.json(existing);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', requirePermission('quotes'), canDelete, async (req, res) => {
    try {
      const existing = await Broker.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Broker not found' });
      const linked = await Indent.countDocuments({ broker: existing._id });
      if (linked > 0) {
        return res.status(400).json({
          error: `Cannot delete broker with ${linked} linked indent(s). Clear the broker on those indents first.`,
        });
      }
      for (const f of existing.documents || []) safeUnlink(uploadsDir, f);
      await existing.deleteOne();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id/documents/:filename', requirePermission('quotes'), canEdit, async (req, res) => {
    try {
      const existing = await Broker.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Broker not found' });
      const filename = path.basename(req.params.filename);
      existing.documents = (existing.documents || []).filter((d) => d !== filename);
      safeUnlink(uploadsDir, filename);
      await existing.save();
      res.json(existing);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
};
