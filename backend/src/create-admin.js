require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('./db');

(async()=>{
  const email=String(process.env.ADMIN_EMAIL||'').trim().toLowerCase();
  const password=String(process.env.ADMIN_PASSWORD||'');
  const fullName=String(process.env.ADMIN_NAME||'Administrateur VENDORA').trim();
  if(!/^\S+@\S+\.\S+$/.test(email)||password.length<14) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (14 characters minimum) before running this one-time command');
  const hash=await bcrypt.hash(password,12);
  const result=await pool.query("INSERT INTO users(email,password_hash,full_name,role) VALUES($1,$2,$3,'admin') ON CONFLICT(email) DO NOTHING RETURNING id,email,role",[email,hash,fullName]);
  if(!result.rowCount) throw new Error('This email already exists. Do not overwrite an existing account.');
  console.log('Administrator created:',result.rows[0].email);
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>pool.end());
