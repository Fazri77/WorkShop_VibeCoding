const express = require('express');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.get('/summary', authenticate, async (req, res, next) => {
  try {
    const { start_date, end_date } = req.query;
    const conditions = ["status = 'completed'"];
    const params = [];

    if (start_date) {
      conditions.push('DATE(created_at) >= ?');
      params.push(start_date);
    }
    if (end_date) {
      conditions.push('DATE(created_at) <= ?');
      params.push(end_date);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const [summaryRows] = await pool.query(
      `SELECT
         COUNT(*) AS total_transactions,
         COALESCE(SUM(subtotal), 0) AS total_subtotal,
         COALESCE(SUM(discount), 0) AS total_discount,
         COALESCE(SUM(tax), 0) AS total_tax,
         COALESCE(SUM(total), 0) AS total_revenue
       FROM transactions
       ${whereClause}`,
      params
    );

    const [byPayment] = await pool.query(
      `SELECT
         payment_method,
         COUNT(*) AS count,
         COALESCE(SUM(total), 0) AS total
       FROM transactions
       ${whereClause}
       GROUP BY payment_method`,
      params
    );

    return res.json({
      data: {
        ...summaryRows[0],
        by_payment_method: byPayment,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
