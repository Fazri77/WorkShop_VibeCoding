const express = require('express');
const { z } = require('zod');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');

const router = express.Router();

const productSchema = z.object({
  category_id: z.coerce.number().int().positive().nullable().optional(),
  sku: z.string().min(1, 'SKU wajib diisi').max(40),
  name: z.string().min(1, 'Nama produk wajib diisi').max(150),
  price: z.coerce.number().min(0),
  stock: z.coerce.number().int().min(0).default(0),
  is_active: z.coerce.number().int().min(0).max(1).default(1),
});

router.get('/', authenticate, async (req, res, next) => {
  try {
    const { search, category_id, active_only } = req.query;
    const conditions = [];
    const params = [];

    if (search) {
      conditions.push('(p.name LIKE ? OR p.sku LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (category_id) {
      conditions.push('p.category_id = ?');
      params.push(Number(category_id));
    }
    if (active_only === 'true' || active_only === '1') {
      conditions.push('p.is_active = 1');
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT p.*, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       ${whereClause}
       ORDER BY p.name ASC`,
      params
    );

    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.*, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.id = ? LIMIT 1`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ message: 'Produk tidak ditemukan' });
    }
    return res.json({ data: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authenticate, authorize('admin'), upload.single('image'), async (req, res, next) => {
  try {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const { category_id = null, sku, name, price, stock, is_active } = parsed.data;
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

    const [result] = await pool.query(
      `INSERT INTO products (category_id, sku, name, price, stock, image_url, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [category_id, sku, name, price, stock, imageUrl, is_active]
    );

    const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [result.insertId]);
    return res.status(201).json({ data: rows[0] });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'SKU produk sudah terdaftar' });
    }
    return next(err);
  }
});

router.put('/:id', authenticate, authorize('admin'), upload.single('image'), async (req, res, next) => {
  try {
    const parsed = productSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const [existingRows] = await pool.query('SELECT * FROM products WHERE id = ? LIMIT 1', [req.params.id]);
    const existing = existingRows[0];
    if (!existing) {
      return res.status(404).json({ message: 'Produk tidak ditemukan' });
    }

    const data = parsed.data;
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : existing.image_url;

    await pool.query(
      `UPDATE products
       SET category_id = ?, sku = ?, name = ?, price = ?, stock = ?, image_url = ?, is_active = ?
       WHERE id = ?`,
      [
        data.category_id !== undefined ? data.category_id : existing.category_id,
        data.sku ?? existing.sku,
        data.name ?? existing.name,
        data.price ?? existing.price,
        data.stock ?? existing.stock,
        imageUrl,
        data.is_active ?? existing.is_active,
        req.params.id,
      ]
    );

    const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [req.params.id]);
    return res.json({ data: rows[0] });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'SKU produk sudah terdaftar' });
    }
    return next(err);
  }
});

router.delete('/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM products WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Produk tidak ditemukan' });
    }
    return res.json({ message: 'Produk berhasil dihapus' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
