const express = require('express');
const path = require('path');
const LetterOfCredit = require('../models/LetterOfCredit');
const Indent = require('../models/Indent');
const { requirePermission } = require('../middleware/auth');
const { applyDocumentUpdates, safeUnlink } = require('../lib/entity-documents');

module.exports = function createLcRouter({ upload, uploadsDir }) {
  const router = express.Router();
  const canEdit = requirePermission('canEdit');
  const canDelete = requirePermission('canDelete');
  const docsUpload = upload.array('documents', 30);

  async function hydrateFromIndent(indentId) {
    const indent = await Indent.findById(indentId)
      .populate('client', 'companyName ntnNumber')
      .populate({
        path: 'salesContract',
        select: 'contractNumber supplier supplierBank supplierBankAccountId priceCurrency',
        populate: { path: 'supplier', select: 'companyName bankAccounts' },
      })
      .lean();
    return indent;
  }

  function defaultSupplierBank(indent) {
    const supplier = indent?.salesContract?.supplier;
    if (!supplier) return { supplierBank: '', supplierBankAccountId: null };
    const accounts = supplier.bankAccounts || [];
    const preferredId = indent?.salesContract?.supplierBankAccountId;
    const preferred =
      (preferredId && accounts.find((a) => String(a._id) === String(preferredId))) ||
      accounts.find((a) => a.isDefault) ||
      accounts[0];
    if (!preferred) {
      return {
        supplierBank: indent?.salesContract?.supplierBank || '',
        supplierBankAccountId: null,
      };
    }
    const label = [preferred.bankName, preferred.accountNumber].filter(Boolean).join(' — ');
    return { supplierBank: label, supplierBankAccountId: preferred._id };
  }

  router.get('/', requirePermission('quotes'), async (req, res) => {
    try {
      const items = await LetterOfCredit.find()
        .populate({
          path: 'indent',
          select: 'indentNumber client salesContract',
          populate: [
            { path: 'client', select: 'companyName' },
            {
              path: 'salesContract',
              select: 'contractNumber supplier',
              populate: { path: 'supplier', select: 'companyName' },
            },
          ],
        })
        .sort({ createdAt: -1 })
        .lean();
      res.json(items);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/meta/from-indent/:indentId', requirePermission('quotes'), async (req, res) => {
    try {
      const indent = await hydrateFromIndent(req.params.indentId);
      if (!indent) return res.status(404).json({ error: 'Indent not found' });
      const bank = defaultSupplierBank(indent);
      res.json({
        indent,
        client: indent.client || null,
        supplier: indent.salesContract?.supplier || null,
        contractNumber: indent.salesContract?.contractNumber || '',
        currency: indent.salesContract?.priceCurrency || indent.sellingPriceCurrency || 'USD',
        ...bank,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/:id', requirePermission('quotes'), async (req, res) => {
    try {
      const doc = await LetterOfCredit.findById(req.params.id)
        .populate({
          path: 'indent',
          populate: [
            { path: 'client' },
            {
              path: 'salesContract',
              populate: { path: 'supplier' },
            },
            { path: 'lines.product', select: 'name' },
          ],
        })
        .lean();
      if (!doc) return res.status(404).json({ error: 'LC not found' });
      res.json(doc);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/', canEdit, docsUpload, async (req, res) => {
    try {
      const body = req.body || {};
      const indentId = body.indent || body.indentId;
      if (!indentId) return res.status(400).json({ error: 'Indent is required' });
      const indent = await hydrateFromIndent(indentId);
      if (!indent) return res.status(404).json({ error: 'Indent not found' });
      const lcNumber = String(body.lcNumber || '').trim();
      if (!lcNumber) return res.status(400).json({ error: 'LC number is required' });
      const bank = defaultSupplierBank(indent);
      const documents = applyDocumentUpdates([], req.files, body.removeDocuments, uploadsDir);
      const doc = await LetterOfCredit.create({
        indent: indentId,
        lcNumber,
        lcShipmentDate: body.lcShipmentDate || null,
        negotiationDate: body.negotiationDate || null,
        lcValue: Number(body.lcValue) || 0,
        currency: String(body.currency || bank.currency || indent.salesContract?.priceCurrency || 'USD')
          .trim()
          .toUpperCase(),
        openingBank: String(body.openingBank || '').trim(),
        supplierBank: String(body.supplierBank || bank.supplierBank || '').trim(),
        supplierBankAccountId: body.supplierBankAccountId || bank.supplierBankAccountId || null,
        status: body.status || 'Draft',
        notes: String(body.notes || '').trim(),
        documents,
      });
      const populated = await LetterOfCredit.findById(doc._id)
        .populate({
          path: 'indent',
          populate: [
            { path: 'client', select: 'companyName' },
            { path: 'salesContract', populate: { path: 'supplier', select: 'companyName' } },
          ],
        })
        .lean();
      res.status(201).json(populated);
    } catch (err) {
      if (err.code === 11000) return res.status(400).json({ error: 'LC number already exists' });
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/:id', canEdit, docsUpload, async (req, res) => {
    try {
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
      const body = req.body || {};
      if (body.indent || body.indentId) existing.indent = body.indent || body.indentId;
      if (body.lcNumber != null) {
        const lcNumber = String(body.lcNumber).trim();
        if (!lcNumber) return res.status(400).json({ error: 'LC number is required' });
        existing.lcNumber = lcNumber;
      }
      if (body.lcShipmentDate !== undefined) existing.lcShipmentDate = body.lcShipmentDate || null;
      if (body.negotiationDate !== undefined) existing.negotiationDate = body.negotiationDate || null;
      if (body.lcValue != null) existing.lcValue = Number(body.lcValue) || 0;
      if (body.currency != null) existing.currency = String(body.currency).trim().toUpperCase();
      if (body.openingBank != null) existing.openingBank = String(body.openingBank).trim();
      if (body.supplierBank != null) existing.supplierBank = String(body.supplierBank).trim();
      if (body.supplierBankAccountId !== undefined) {
        existing.supplierBankAccountId = body.supplierBankAccountId || null;
      }
      if (body.status != null) existing.status = body.status;
      if (body.notes != null) existing.notes = String(body.notes).trim();
      existing.documents = applyDocumentUpdates(existing.documents, req.files, body.removeDocuments, uploadsDir);
      await existing.save();
      const populated = await LetterOfCredit.findById(existing._id)
        .populate({
          path: 'indent',
          populate: [
            { path: 'client', select: 'companyName' },
            { path: 'salesContract', populate: { path: 'supplier', select: 'companyName' } },
          ],
        })
        .lean();
      res.json(populated);
    } catch (err) {
      if (err.code === 11000) return res.status(400).json({ error: 'LC number already exists' });
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', canDelete, async (req, res) => {
    try {
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
      for (const f of existing.documents || []) safeUnlink(uploadsDir, f);
      await existing.deleteOne();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id/documents/:filename', canEdit, async (req, res) => {
    try {
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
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
