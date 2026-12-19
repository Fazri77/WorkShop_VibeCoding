const express = require('express');
const { z } = require('zod');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

const storeSchema = z.object({
  store_name: z.string().min(1).max(120),
  address: z.string().min(1).max(255),
  phone: z.string().max(30).nullable().optional(),
  receipt_footer: z.string().max(200).nullable().optional(),
  tax_percent: z.coerce.number().min(0).max(100).default(0),
});

router.get('/', authenticate, async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM store_settings WHERE id = 1 LIMIT 1');
    return res.json({ data: rows[0] || null });
  } catch (err) {
    return next(err);
  }
});

router.put('/', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const parsed = storeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const { store_name, address, phone = null, receipt_footer = null, tax_percent } = parsed.data;
    await pool.query(
      `INSERT INTO store_settings (id, store_name, address, phone, receipt_footer, tax_percent)
       VALUES (1, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         store_name = VALUES(store_name),
         address = VALUES(address),
         phone = VALUES(phone),
         receipt_footer = VALUES(receipt_footer),
         tax_percent = VALUES(tax_percent)`,
      [store_name, address, phone, receipt_footer, tax_percent]
    );

    const [rows] = await pool.query('SELECT * FROM store_settings WHERE id = 1 LIMIT 1');
    return res.json({ data: rows[0] });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
