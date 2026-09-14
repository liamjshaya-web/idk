import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'tipoff-http-'));
process.env.TIPOFF_DATA_DIR = scratch;
process.env.TIPOFF_DB = join(scratch, 'h.db');

const { server } = await import('../src/server.js');
const { createUser } = await import('../src/auth.js');
const store = await import('../src/store.js');
const { get } = await import('../src/db.js');

const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const ahead = (h) => new Date(Date.now() + h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

let base, freeCookie, oldOpp, freshOpp;

const text = async (path, init) => {
  const res = await fetch(base + path, { redirect: 'manual', ...init });
  return { res, body: await res.text() };
};

const signUp = async (name, email) => {
  const { res } = await text('/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name, email, password: 'password123' }),
  });
  return res.headers.get('set-cookie').split(';')[0];
};

before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;

  freeCookie = await signUp('Free Member', 'free@t.dev');
  const freeUser = get('SELECT * FROM users WHERE email = ?', 'free@t.dev');
  store.updateProfile(freeUser.id, {
    headline: 'Designer', location: 'Manchester', remoteOk: true, minValueCents: 0,
    tags: 'motion-design, branding', categories: ['gig', 'grant'],
  });

  oldOpp = store.createOpportunity({
    category: 'grant', title: 'Long-standing grant', org: 'Trust', valueCents: 300_000,
    remote: true, postedAt: ago(300), deadlineAt: ahead(300), tags: 'motion-design, branding',
  });
  freshOpp = store.createOpportunity({
    category: 'gig', title: 'Posted minutes ago', org: 'Urgent Ltd', valueCents: 800_000,
    remote: true, postedAt: ago(1), deadlineAt: ahead(200), tags: 'motion-design, branding',
  });
});

after(async () => {
  await new Promise((r) => server.close(r));
  rmSync(scratch, { recursive: true, force: true });
});

test('the landing page states the proposition', async () => {
  const { res, body } = await text('/');
  assert.equal(res.status, 200);
  assert.match(body, /never hear about/i);
});

test('the fee table is public and names who pays', async () => {
  const { res, body } = await text('/how-we-charge');
  assert.equal(res.status, 200);
  assert.match(body, /never charge you to find work/i);
  assert.match(body, /never charge for benefits/i);
  assert.match(body, /The employer/);
});

test('member pages require a session', async () => {
  for (const path of ['/feed', '/missed', '/pipeline', '/profile']) {
    const { res } = await text(path);
    assert.equal(res.status, 303, path);
    assert.match(res.headers.get('location'), /^\/login/);
  }
});

test('a free member sees the old opportunity but not the fresh one', async () => {
  const { res, body } = await text('/feed', { headers: { cookie: freeCookie } });
  assert.equal(res.status, 200);
  assert.match(body, /Long-standing grant/);
  assert.doesNotMatch(body, /Posted minutes ago/);
});

test('the delay cannot be bypassed by going straight to the URL', async () => {
  const { res, body } = await text(`/o/${freshOpp.id}`, { headers: { cookie: freeCookie } });
  assert.equal(res.status, 402);
  assert.match(body, /Not unlocked yet/);
  assert.doesNotMatch(body, /Urgent Ltd/);
});

test('upgrading unlocks it immediately', async () => {
  const upgrade = await text('/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: freeCookie },
    body: new URLSearchParams({ plan: 'pro' }),
  });
  assert.equal(upgrade.res.status, 303);

  const detail = await text(`/o/${freshOpp.id}`, { headers: { cookie: freeCookie } });
  assert.equal(detail.res.status, 200);
  assert.match(detail.body, /Urgent Ltd/);

  const feed = await text('/feed', { headers: { cookie: freeCookie } });
  assert.match(feed.body, /Posted minutes ago/);

  // Put them back on free for the remaining tests.
  await text('/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: freeCookie },
    body: new URLSearchParams({ plan: 'free' }),
  });
});

test('the profile form saves every checked category, not just the last', async () => {
  const body = new URLSearchParams();
  body.append('headline', 'Designer');
  body.append('location', 'Manchester');
  body.append('tags', 'motion-design, branding');
  body.append('remote_ok', '1');
  body.append('min_value', '0');
  for (const c of ['gig', 'grant', 'refund']) body.append('categories', c);

  const { res } = await text('/profile', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: freeCookie },
    body,
  });
  assert.equal(res.status, 303);

  const user = get('SELECT * FROM users WHERE email = ?', 'free@t.dev');
  assert.deepEqual(store.profileCategories(user.id).sort(), ['gig', 'grant', 'refund']);
});

test('tracking a win records it and shows the fee', async () => {
  const refund = store.createOpportunity({
    category: 'refund', title: 'Overpaid rates', org: 'Council', valueCents: 120_000,
    remote: true, postedAt: ago(300), deadlineAt: ahead(300), tags: 'motion-design, branding',
  });
  const { res } = await text(`/o/${refund.id}/track`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: freeCookie },
    body: new URLSearchParams({ status: 'won', realized: '1200' }),
  });
  assert.equal(res.status, 303);

  const pipeline = await text('/pipeline', { headers: { cookie: freeCookie } });
  assert.match(pipeline.body, /Overpaid rates/);
  assert.match(pipeline.body, /\$120\.00/); // 10% of $1,200
});

test('the missed page is evidence, and empty on a paid plan', async () => {
  store.createOpportunity({
    category: 'grant', title: 'Gone before you saw it', org: 'Trust', valueCents: 250_000,
    remote: true, postedAt: ago(40), deadlineAt: ago(10), tags: 'motion-design, branding',
  });

  const free = await text('/missed', { headers: { cookie: freeCookie } });
  assert.equal(free.res.status, 200);
  assert.match(free.body, /Gone before you saw it/);
  assert.match(free.body, /Closed before you saw it/);

  await text('/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: freeCookie },
    body: new URLSearchParams({ plan: 'pro' }),
  });
  const pro = await text('/missed', { headers: { cookie: freeCookie } });
  assert.match(pro.body, /nothing is held back from you/i);
  assert.doesNotMatch(pro.body, /Closed before you saw it/);
});

test('a member cannot reach the admin dashboard', async () => {
  const cookie = await signUp('Nosy', 'nosy@t.dev');
  const { res, body } = await text('/admin', { headers: { cookie } });
  assert.equal(res.status, 403);
  assert.match(body, /platform owner/);
});

test('health check reports a balanced ledger', async () => {
  const { res, body } = await text('/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(body), { ok: true, ledger: true });
});

test('opportunity text is escaped, not executed', async () => {
  const nasty = store.createOpportunity({
    category: 'grant',
    title: '<script>alert(1)</script>',
    org: '"><img src=x onerror=alert(2)>',
    valueCents: 100_000, remote: true,
    postedAt: ago(300), deadlineAt: ahead(300), tags: 'motion-design, branding',
  });
  const { body } = await text(`/o/${nasty.id}`, { headers: { cookie: freeCookie } });
  assert.doesNotMatch(body, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(body, /<img/i);
  assert.match(body, /&lt;script&gt;alert\(1\)/);
});
