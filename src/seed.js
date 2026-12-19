require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./config/db');

async function seed() {
  const users = [
    { name: 'Administrator', username: 'admin', password: 'admin123', role: 'admin' },
    { name: 'Budi Kasir', username: 'kasir1', password: 'kasir123', role: 'kasir' },
  ];

  for (const user of users) {
    const hash = await bcrypt.hash(user.password, 10);
    await pool.query(
      `INSERT INTO users (name, username, password_hash, role, is_active)
       VALUES (?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         role = VALUES(role)`,
      [user.name, user.username, hash, user.role]
    );
  }

  console.log('Seed users selesai: admin, kasir1');
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Seed gagal:', err);
    process.exit(1);
  });
