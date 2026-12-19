const express = require('express');
const { z } = require('zod');
const pool = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

const categorySchema = z.object({
  name: z.string().min(1, 'Nama kategori wajib diisi').max(80),
});

router.get('/', authenticate, async (_req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, name, created_at FROM categories ORDER BY name ASC');
    return res.json({ data: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const [result] = await pool.query('INSERT INTO categories (name) VALUES (?)', [parsed.data.name]);
    return res.status(201).json({
      data: { id: result.insertId, name: parsed.data.name },
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Nama kategori sudah ada' });
    }
    return next(err);
  }
});

router.put('/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0].message });
    }

    const [result] = await pool.query('UPDATE categories SET name = ? WHERE id = ?', [
      parsed.data.name,
      req.params.id,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Kategori tidak ditemukan' });
    }
    return res.json({ data: { id: Number(req.params.id), name: parsed.data.name } });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'Nama kategori sudah ada' });
    }
    return next(err);
  }
});

router.delete('/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM categories WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Kategori tidak ditemukan' });
    }
    return res.json({ message: 'Kategori berhasil dihapus' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
