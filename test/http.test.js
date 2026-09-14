import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'ninety-http-'));
process.env.NINETY_DATA_DIR = scratch;
process.env.NINETY_DB = join(scratch, 'http.db');
delete process.env.STRIPE_SECRET_KEY; // force the mock gateway

const { server } = await import('../src/server.js');
const { createUser } = await import('../src/auth.js');
const { UPLOAD_DIR, get } = await import('../src/db.js');
const store = await import('../src/store.js');

let base;
let product;

before(async () => {
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const creator = createUser({ email: 'seller@test.dev', password: 'password123', name: 'Seller' });
  product = store.createProduct({
    creatorId: creator.id, title: 'Sample Kit', summary: 'A sample.', priceCents: 2500,
  });
  const filePath = join(UPLOAD_DIR, 'sample.txt');
  writeFileSync(filePath, 'the goods');
  store.attachFile(product.id, creator.id, { fileName: 'sample.txt', filePath, fileSize: 9 });
  store.updateProduct(product.id, creator.id, { published: true });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(scratch, { recursive: true, force: true });
});

const text = async (path, init) => {
  const res = await fetch(base + path, { redirect: 'manual', ...init });
  return { res, body: await res.text() };
};

test('the landing page sells the product', async () => {
  const { res, body } = await text('/');
  assert.equal(res.status, 200);
  assert.match(body, /Sell your work/);
  assert.match(body, /You keep/);
});

test('pricing shows every plan and its take rate', async () => {
  const { res, body } = await text('/pricing');
  assert.equal(res.status, 200);
  for (const name of ['Free', 'Pro', 'Scale']) assert.match(body, new RegExp(name));
  assert.match(body, /10%/);
});

test('browse lists the published product and search filters it', async () => {
  const listed = await text('/browse');
  assert.match(listed.body, /Sample Kit/);
  const miss = await text('/browse?q=nothingmatches');
  assert.doesNotMatch(miss.body, /Sample Kit/);
});

test('an unknown product is a 404, not a crash', async () => {
  const { res } = await text('/p/prod_doesnotexist');
  assert.equal(res.status, 404);
});

test('the dashboard requires a session', async () => {
  const { res } = await text('/dashboard');
  assert.equal(res.status, 303);
  assert.match(res.headers.get('location'), /^\/login/);
});

test('a declined card does not create an order', async () => {
  const before = get(`SELECT COUNT(*) AS n FROM orders`).n;
  const { res } = await text(`/p/${product.id}/buy`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ buyer_email: 'buyer@test.dev', card_number: '4242424242420002' }),
  });
  assert.equal(res.status, 303);
  assert.match(decodeURIComponent(res.headers.get('location')), /declined/i);
  assert.equal(get(`SELECT COUNT(*) AS n FROM orders`).n, before);
});

test('a bad email is rejected before any charge', async () => {
  const { res } = await text(`/p/${product.id}/buy`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ buyer_email: 'not-an-email', card_number: '4242424242424242' }),
  });
  assert.match(decodeURIComponent(res.headers.get('location')), /valid email/i);
});

test('a real purchase issues a receipt and a working download', async () => {
  const { res } = await text(`/p/${product.id}/buy`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ buyer_email: 'buyer@test.dev', card_number: '4242424242424242' }),
  });
  assert.equal(res.status, 303);

  const receiptPath = res.headers.get('location');
  assert.match(receiptPath, /^\/receipt\//);

  const receipt = await text(receiptPath);
  assert.equal(receipt.res.status, 200);
  assert.match(receipt.body, /You're all set/);

  const token = receiptPath.split('/').pop();
  const download = await fetch(`${base}/download/${token}`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /sample\.txt/);
  assert.equal(await download.text(), 'the goods');
});

test('signing up creates a session that reaches the dashboard', async () => {
  const signup = await text('/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'New Creator', email: 'new@test.dev', password: 'password123' }),
  });
  assert.equal(signup.res.status, 303);
  const cookie = signup.res.headers.get('set-cookie').split(';')[0];

  const dashboard = await text('/dashboard', { headers: { cookie } });
  assert.equal(dashboard.res.status, 200);
  assert.match(dashboard.body, /New Creator/);
  assert.match(dashboard.body, /signup\?ref=/); // their referral link
});

test('a creator cannot reach the admin dashboard', async () => {
  const signup = await text('/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'Nosy', email: 'nosy@test.dev', password: 'password123' }),
  });
  const cookie = signup.res.headers.get('set-cookie').split(';')[0];
  const { res, body } = await text('/admin', { headers: { cookie } });
  assert.equal(res.status, 403);
  assert.match(body, /platform owner/);
});

test('a creator cannot edit another creator\'s product', async () => {
  const signup = await text('/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'Thief', email: 'thief@test.dev', password: 'password123' }),
  });
  const cookie = signup.res.headers.get('set-cookie').split(';')[0];
  const { res } = await text(`/dashboard/products/${product.id}`, { headers: { cookie } });
  assert.equal(res.status, 404);
});

test('an upload without a session is refused', async () => {
  const res = await fetch(`${base}/dashboard/products/${product.id}/file`, {
    method: 'PUT',
    headers: { 'x-file-name': 'evil.txt' },
    body: 'nope',
  });
  assert.equal(res.status, 401);
});

test('health check reports a balanced ledger', async () => {
  const { res, body } = await text('/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(body), { ok: true, ledger: true });
});

test('page output escapes user-supplied content', async () => {
  const creator = createUser({ email: 'xss@test.dev', password: 'password123', name: 'XSS' });
  const nasty = store.createProduct({
    creatorId: creator.id,
    title: '<script>alert(1)</script>',
    summary: '"><img src=x onerror=alert(2)>',
    priceCents: 1000,
  });
  const filePath = join(UPLOAD_DIR, 'x.txt');
  writeFileSync(filePath, 'x');
  store.attachFile(nasty.id, creator.id, { fileName: 'x.txt', filePath, fileSize: 1 });
  store.updateProduct(nasty.id, creator.id, { published: true });

  const { body } = await text(`/p/${nasty.id}`);
  // What matters is that no live tag or attribute breakout survives. The inner
  // text "onerror=alert(2)" is inert once its angle brackets are entities.
  assert.doesNotMatch(body, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(body, /<img/i);
  assert.match(body, /&lt;script&gt;alert\(1\)/);
  assert.match(body, /&lt;img src=x onerror=alert\(2\)&gt;/);
});
