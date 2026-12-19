const express = require('express');
const { z } = require('zod');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

const createTxSchema = z.object({
  items: z
    .array(
      z.object({
        product_id: z.coerce.number().int().positive(),
        qty: z.coerce.number().int().positive(),
      })
    )
    .min(1, 'Minimal 1 item transaksi'),
  discount: z.coerce.number().min(0).default(0),
  payment_method: z.enum(['cash', 'qris', 'debit', 'transfer']).default('cash'),
  paid_amount: z.coerce.number().min(0),
  notes: z.string().max(255).nullable().optional(),
});

function generateInvoiceNo() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `INV-${y}${m}${d}-${Date.now().toString().slice(-4)}${rand}`;
}

router.get('/', authenticate, async (req, res, next) => {
  try {
    const { date, status, limit = 50 } = req.query;
    const conditions = [];
    const params = [];

    if (date) {
      conditions.push('DATE(t.created_at) = ?');
      params.push(date);
    }
    if (status) {
      conditions.push('t.status = ?');
      params.push(status);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT t.*, u.name AS cashier_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       ${whereClause}
       ORDER BY t.created_at DESC
       LIMIT ?`,
      [...params, Math.min(Number(limit) || 50, 200)]
    );

    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const [txRows] = await pool.query(
      `SELECT t.*, u.name AS cashier_name
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.id = ? LIMIT 1`,
      [req.params.id]
    );
    if (!txRows[0]) {
      return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
    }

    const [items] = await pool.query(
      'SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY id ASC',
      [req.params.id]
    );

    return res.json({ data: { ...txRows[0], items } });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authenticate, async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const parsed = createTxSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const { items, discount, payment_method, paid_amount, notes = null } = parsed.data;

    await conn.beginTransaction();

    const [storeRows] = await conn.query('SELECT tax_percent FROM store_settings WHERE id = 1 LIMIT 1');
    const taxPercent = storeRows[0]?.tax_percent ?? 0;

    let subtotal = 0;
    const preparedItems = [];

    for (const item of items) {
      const [prodRows] = await conn.query(
        'SELECT id, name, price, stock, is_active FROM products WHERE id = ? FOR UPDATE',
        [item.product_id]
      );
      const product = prodRows[0];
      if (!product || !product.is_active) {
        await conn.rollback();
        return res.status(400).json({ message: `Produk ID ${item.product_id} tidak tersedia` });
      }
      if (product.stock < item.qty) {
        await conn.rollback();
        return res.status(400).json({ message: `Stok ${product.name} tidak mencukupi (sisa ${product.stock})` });
      }

      const lineTotal = Number((product.price * item.qty).toFixed(2));
      subtotal += lineTotal;
      preparedItems.push({
        product_id: product.id,
        product_name_snapshot: product.name,
        unit_price: product.price,
        qty: item.qty,
        line_total: lineTotal,
      });

      await conn.query('UPDATE products SET stock = stock - ? WHERE id = ?', [item.qty, product.id]);
    }

    const taxable = Math.max(0, subtotal - discount);
    const tax = Number(((taxable * taxPercent) / 100).toFixed(2));
    const total = Number((taxable + tax).toFixed(2));

    if (paid_amount < total) {
      await conn.rollback();
      return res.status(400).json({ message: 'Jumlah bayar kurang dari total transaksi' });
    }

    const changeAmount = Number((paid_amount - total).toFixed(2));
    const invoiceNo = generateInvoiceNo();

    const [txResult] = await conn.query(
      `INSERT INTO transactions
       (invoice_no, user_id, subtotal, discount, tax, total, payment_method, paid_amount, change_amount, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`,
      [invoiceNo, req.user.id, subtotal, discount, tax, total, payment_method, paid_amount, changeAmount, notes]
    );

    const transactionId = txResult.insertId;
    for (const item of preparedItems) {
      await conn.query(
        `INSERT INTO transaction_items
         (transaction_id, product_id, product_name_snapshot, unit_price, qty, line_total)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [transactionId, item.product_id, item.product_name_snapshot, item.unit_price, item.qty, item.line_total]
      );
    }

    await conn.commit();

    return res.status(201).json({
      data: {
        id: transactionId,
        invoice_no: invoiceNo,
        subtotal,
        discount,
        tax,
        total,
        payment_method,
        paid_amount,
        change_amount: changeAmount,
        status: 'completed',
        items: preparedItems,
      },
    });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
});

router.patch('/:id/void', authenticate, authorize('admin'), async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [txRows] = await conn.query('SELECT * FROM transactions WHERE id = ? FOR UPDATE', [req.params.id]);
    const tx = txRows[0];
    if (!tx) {
      await conn.rollback();
      return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
    }
    if (tx.status === 'void') {
      await conn.rollback();
      return res.status(400).json({ message: 'Transaksi sudah di-void' });
    }

    const [items] = await conn.query('SELECT product_id, qty FROM transaction_items WHERE transaction_id = ?', [
      req.params.id,
    ]);
    for (const item of items) {
      if (item.product_id) {
        await conn.query('UPDATE products SET stock = stock + ? WHERE id = ?', [item.qty, item.product_id]);
      }
    }

    await conn.query("UPDATE transactions SET status = 'void' WHERE id = ?", [req.params.id]);
    await conn.commit();

    return res.json({ message: 'Transaksi berhasil di-void dan stok dikembalikan' });
  } catch (err) {
    await conn.rollback();
    return next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
