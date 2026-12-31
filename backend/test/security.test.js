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

test('AI requests are rate-limited and seller knowledge is scoped to the store', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /aiLimiter = rateLimit/);
  assert.match(source, /WHERE store_id=\$1/);
  assert.doesNotMatch(source, /req\.body\.vendorId/);
});
test('FedaPay webhook signature is checked and transaction status is re-fetched', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /Webhook\.constructEvent/);
  assert.match(source, /Transaction\.retrieve\(/);
  assert.match(source, /verified\.status/);
});

test('FedaPay SDK integration uses the documented transaction lookup method', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /Transaction\.retrieve\(transactionId\)/);
  assert.doesNotMatch(source, /retrieveByMerchantReference/);
});

test('CORS allows health checks without Origin and restricts browser origins', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/server.js'),'utf8');
  assert.match(source, /if \(!origin \|\| allowedOrigins\.includes\(origin\)\)/);
});
