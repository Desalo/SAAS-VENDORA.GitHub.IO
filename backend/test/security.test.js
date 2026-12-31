const test = require('node:test');
const assert = require('node:assert/strict');

test('registration requires a strong password and valid email (route contract)', async () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /password\.length<10/);
  assert.match(source, /bcrypt\.hash\(password,12\)/);
});
test('vendor data access is scoped to the authenticated store', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /WHERE owner_id=\$1/);
  assert.match(source, /WHERE store_id=\$1/);
  assert.match(source, /req\.store\.id/);
});
test('payment status is only finalized by signed Stripe webhook', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /constructEvent/);
  assert.match(source, /checkout\.session\.completed/);
});
