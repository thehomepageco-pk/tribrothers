const express = require('express');
const path = require('path');
const LetterOfCredit = require('../models/LetterOfCredit');
const Indent = require('../models/Indent');
const Supplier = require('../models/Supplier');
const Shipment = require('../models/Shipment');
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

  function formatBankLabel(bank) {
    if (bank == null || bank === '') return '';
    if (typeof bank === 'string') {
      const s = bank.trim();
      return !s || s === '[object Object]' ? '' : s;
    }
    if (typeof bank === 'object') {
      return [bank.bankName, bank.accountNumber].filter(Boolean).join(' — ');
    }
    return '';
  }

  function bankFieldsFromAccount(account) {
    if (!account || typeof account !== 'object') {
      return { bankName: '', swiftCode: '', accountNumber: '', bankAddress: '' };
    }
    return {
      bankName: String(account.bankName || '').trim(),
      swiftCode: String(account.swiftCode || '').trim(),
      accountNumber: String(account.accountNumber || '').trim(),
      bankAddress: String(account.bankAddress || '').trim(),
    };
  }

  function defaultSupplierBank(indent) {
    const supplier = indent?.salesContract?.supplier;
    const supplierId = supplier?._id || null;
    const accounts = Array.isArray(supplier?.bankAccounts) ? supplier.bankAccounts : [];
    const empty = {
      supplierId,
      supplierBank: '',
      supplierBankAccountId: null,
      bankAccounts: accounts,
      ...bankFieldsFromAccount(null),
    };
    if (!supplier) return empty;

    const preferredId = indent?.salesContract?.supplierBankAccountId;
    const preferred =
      (preferredId && accounts.find((a) => String(a._id) === String(preferredId))) ||
      accounts.find((a) => a.isDefault) ||
      accounts[0] ||
      null;

    if (preferred) {
      const fields = bankFieldsFromAccount(preferred);
      return {
        supplierId,
        supplierBank: formatBankLabel(preferred),
        supplierBankAccountId: preferred._id,
        bankAccounts: accounts,
        ...fields,
      };
    }

    // Fall back to the contract's embedded bank snapshot (object), never String(object).
    const contractBank = indent?.salesContract?.supplierBank;
    const fields = bankFieldsFromAccount(contractBank);
    const label = formatBankLabel(contractBank);
    return {
      supplierId,
      supplierBank: label,
      supplierBankAccountId: null,
      bankAccounts: accounts,
      ...fields,
    };
  }

  /** Save bank details onto the supplier so sales contracts / future LCs can reuse them. */
  async function upsertBankOnSupplier(supplierId, bankPayload, bankAccountId) {
    const empty = { bankAccountId: bankAccountId || null, bank: bankPayload, label: formatBankLabel(bankPayload) };
    if (!supplierId) return empty;
    if (!bankPayload.bankName && !bankPayload.accountNumber) return empty;
    const supplier = await Supplier.findById(supplierId);
    if (!supplier) return empty;

    let account = bankAccountId ? (supplier.bankAccounts || []).id(bankAccountId) : null;
    if (!account && bankPayload.accountNumber) {
      account = (supplier.bankAccounts || []).find(
        (a) =>
          String(a.accountNumber) === String(bankPayload.accountNumber) &&
          String(a.bankName || '').toLowerCase() === String(bankPayload.bankName || '').toLowerCase(),
      );
    }
    if (account) {
      account.bankName = bankPayload.bankName || account.bankName;
      account.swiftCode = bankPayload.swiftCode || account.swiftCode;
      account.accountNumber = bankPayload.accountNumber || account.accountNumber;
      account.bankAddress = bankPayload.bankAddress || account.bankAddress;
    } else if (bankPayload.bankName && bankPayload.accountNumber) {
      supplier.bankAccounts.push({
        bankName: bankPayload.bankName,
        swiftCode: bankPayload.swiftCode,
        accountNumber: bankPayload.accountNumber,
        bankAddress: bankPayload.bankAddress,
        isDefault: !(supplier.bankAccounts || []).length,
      });
      account = supplier.bankAccounts[supplier.bankAccounts.length - 1];
    }
    if (!account) return empty;
    await supplier.save();
    return {
      bankAccountId: account._id,
      bank: bankFieldsFromAccount(account),
      label: formatBankLabel(account),
    };
  }

  async function shipmentLockIds(lcIds, indentIds) {
    const shipments = await Shipment.find({
      $or: [
        { letterOfCredit: { $in: lcIds } },
        { indent: { $in: indentIds } },
      ],
    })
      .select('letterOfCredit indent')
      .lean();
    const lockedLc = new Set();
    const lockedIndent = new Set(shipments.map((s) => String(s.indent || '')).filter(Boolean));
    for (const shipment of shipments) {
      if (shipment.letterOfCredit) lockedLc.add(String(shipment.letterOfCredit));
    }
    return { lockedLc, lockedIndent };
  }

  async function lcIsLocked(lc) {
    const indentId = lc.indent && (lc.indent._id || lc.indent);
    const shipment = await Shipment.findOne({
      $or: [{ letterOfCredit: lc._id }, ...(indentId ? [{ indent: indentId }] : [])],
    })
      .select('_id')
      .lean();
    return !!shipment;
  }

  router.get('/', requirePermission('quotes'), async (req, res) => {
    try {
      const items = await LetterOfCredit.find()
        .populate({
          path: 'indent',
          select: 'indentNumber client salesContract lastDateOfShipment lastDateOfNegotiation',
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
      const lcIds = items.map((item) => item._id);
      const indentIds = items.map((item) => item.indent && (item.indent._id || item.indent)).filter(Boolean);
      const { lockedLc, lockedIndent } = await shipmentLockIds(lcIds, indentIds);
      res.json(items.map((item) => {
        const indentId = item.indent && (item.indent._id || item.indent);
        return {
          ...item,
          shipmentLocked: lockedLc.has(String(item._id)) || lockedIndent.has(String(indentId || '')),
        };
      }));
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
        lcShipmentDate: indent.lastDateOfShipment || null,
        negotiationDate: indent.lastDateOfNegotiation || null,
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
      res.json({ ...doc, shipmentLocked: await lcIsLocked(doc) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/', requirePermission('quotes'), canEdit, docsUpload, async (req, res) => {
    try {
      const body = req.body || {};
      const indentId = body.indent || body.indentId;
      if (!indentId) return res.status(400).json({ error: 'Indent is required' });
      const indent = await hydrateFromIndent(indentId);
      if (!indent) return res.status(404).json({ error: 'Indent not found' });
      const lcNumber = String(body.lcNumber || '').trim();
      if (!lcNumber) return res.status(400).json({ error: 'LC number is required' });
      if (body.lcValue != null && body.lcValue !== '' && !(Number(body.lcValue) >= 0)) {
        return res.status(400).json({ error: 'LC value cannot be negative' });
      }
      const bank = defaultSupplierBank(indent);
      const documents = applyDocumentUpdates([], req.files, body.removeDocuments, uploadsDir);

      const bankPayload = {
        bankName: String(body.bankName || '').trim(),
        swiftCode: String(body.swiftCode || '').trim(),
        accountNumber: String(body.accountNumber || '').trim(),
        bankAddress: String(body.bankAddress || '').trim(),
      };
      const savedBank = await upsertBankOnSupplier(
        bank.supplierId,
        bankPayload,
        body.supplierBankAccountId || bank.supplierBankAccountId || null,
      );
      const supplierBankLabel =
        savedBank.label || formatBankLabel(body.supplierBank) || bank.supplierBank || '';

      const doc = await LetterOfCredit.create({
        indent: indentId,
        lcNumber,
        lcShipmentDate: indent.lastDateOfShipment || null,
        negotiationDate: indent.lastDateOfNegotiation || null,
        lcValue: Number(body.lcValue) || 0,
        currency: String(body.currency || bank.currency || indent.salesContract?.priceCurrency || 'USD')
          .trim()
          .toUpperCase(),
        openingBank: String(body.openingBank || '').trim(),
        supplierBank: supplierBankLabel,
        supplierBankAccountId: savedBank.bankAccountId || null,
        status: 'Open',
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
      if (err.name === 'ValidationError' || err.name === 'CastError') {
        return res.status(400).json({ error: err.message });
      }
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/:id', requirePermission('quotes'), canEdit, docsUpload, async (req, res) => {
    try {
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
      if (await lcIsLocked(existing)) {
        return res.status(409).json({ error: 'This letter of credit cannot be changed because a shipment has already been made.' });
      }
      const body = req.body || {};
      // Indent is fixed after the LC is created. Dates always follow that indent.
      if (body.lcNumber != null) {
        const lcNumber = String(body.lcNumber).trim();
        if (!lcNumber) return res.status(400).json({ error: 'LC number is required' });
        existing.lcNumber = lcNumber;
      }
      const indentDates = await Indent.findById(existing.indent).select('lastDateOfShipment lastDateOfNegotiation').lean();
      existing.lcShipmentDate = indentDates?.lastDateOfShipment || null;
      existing.negotiationDate = indentDates?.lastDateOfNegotiation || null;
      if (body.lcValue != null && body.lcValue !== '') {
        if (!(Number(body.lcValue) >= 0)) return res.status(400).json({ error: 'LC value cannot be negative' });
        existing.lcValue = Number(body.lcValue);
      }
      if (body.currency != null) existing.currency = String(body.currency).trim().toUpperCase();
      if (body.openingBank != null) existing.openingBank = String(body.openingBank).trim();
      if (body.notes != null) existing.notes = String(body.notes).trim();

      const indentForBank = await hydrateFromIndent(existing.indent);
      const bankMeta = defaultSupplierBank(indentForBank);
      const bankPayload = {
        bankName: String(body.bankName || '').trim(),
        swiftCode: String(body.swiftCode || '').trim(),
        accountNumber: String(body.accountNumber || '').trim(),
        bankAddress: String(body.bankAddress || '').trim(),
      };
      if (body.bankName != null || body.accountNumber != null || body.supplierBankAccountId !== undefined) {
        const savedBank = await upsertBankOnSupplier(
          bankMeta.supplierId,
          bankPayload,
          body.supplierBankAccountId !== undefined
            ? body.supplierBankAccountId || null
            : existing.supplierBankAccountId || null,
        );
        if (savedBank.label || bankPayload.bankName || bankPayload.accountNumber) {
          existing.supplierBank = savedBank.label || formatBankLabel(body.supplierBank) || '';
          existing.supplierBankAccountId = savedBank.bankAccountId || null;
        } else if (body.supplierBank != null) {
          existing.supplierBank = formatBankLabel(body.supplierBank);
        }
      } else if (body.supplierBank != null) {
        existing.supplierBank = formatBankLabel(body.supplierBank);
      }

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
      if (err.name === 'ValidationError' || err.name === 'CastError') {
        return res.status(400).json({ error: err.message });
      }
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', requirePermission('quotes'), canDelete, async (req, res) => {
    try {
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
      if (await lcIsLocked(existing)) {
        return res.status(409).json({ error: 'This letter of credit cannot be deleted because a shipment has already been made.' });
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
      const existing = await LetterOfCredit.findById(req.params.id);
      if (!existing) return res.status(404).json({ error: 'LC not found' });
      if (await lcIsLocked(existing)) {
        return res.status(409).json({ error: 'This letter of credit cannot be changed because a shipment has already been made.' });
      }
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
