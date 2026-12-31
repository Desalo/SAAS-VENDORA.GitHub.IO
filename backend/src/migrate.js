require('dotenv').config();
const { migrate, pool } = require('./db');
migrate().then(()=>console.log('VENDORA schema ready')).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
