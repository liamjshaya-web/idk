import { createServer } from 'node:http';
import { createReadStream, createWriteStream, statSync, existsSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join, basename, extname } from 'node:path';

import { get, run, verifyLedger, UPLOAD_DIR } from './db.js';
import {
  createUser, authenticate, startSession, userForSession, endSession,
  validateSignup, purgeExpiredSessions, SESSION_COOKIE,
} from './auth.js';
import * as store from './store.js';
import { gateway } from './payments/index.js';
import { parsePriceToCents, MIN_PRICE_CENTS } from './money.js';
import { createRouter, readForm, readBody, parseCookies } from './lib/router.js';
import { shortId } from './lib/ids.js';
import * as views from './views/public.js';
import * as dash from './views/dashboard.js';
import { adminPage } from './views/admin.js';

const PORT = Number(process.env.PORT ?? 3000);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const router = createRouter();

/* ------------------------------------------------------------------ helpers */

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(String(body));
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': payload.length,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    ...headers,
  });
  res.end(payload);
}

const sendJson = (res, status, data) =>
  send(res, status, JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8' });

function redirect(res, location, cookie) {
  const headers = { location };
  if (cookie) headers['set-cookie'] = cookie;
  res.writeHead(303, headers);
  res.end();
}

const sessionCookie = (value, expires) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expires).toUTCString()}`;
const clearCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** Flash messages ride the query string so a redirect can carry them. */
const flashFrom = (url) => {
  const ok = url.searchParams.get('ok');
  const err = url.searchParams.get('err');
  if (err) return { kind: 'error', message: err };
  if (ok) return { kind: 'ok', message: ok };
  return null;
};
const withFlash = (path, kind, message) =>
  `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(message)}`;

const originOf = (req) => {
  const proto = req.headers['x-forwarded-proto'] ?? 'http';
  return `${proto}://${req.headers.host ?? `localhost:${PORT}`}`;
};

function requireUser(ctx) {
  if (!ctx.user) {
    redirect(ctx.res, withFlash('/login', 'err', 'Sign in first.'));
    return false;
  }
  return true;
}

/* ------------------------------------------------------------- public routes */

router.get('/', ({ res, user }) => {
  send(res, 200, views.landingPage({ user, products: store.listPublishedProducts(6) }));
});

router.get('/pricing', ({ res, user }) => send(res, 200, views.pricingPage({ user })));

router.get('/browse', ({ res, user, url }) => {
  const query = url.searchParams.get('q')?.trim() ?? '';
  let products = store.listPublishedProducts(100);
  if (query) {
    const needle = query.toLowerCase();
    products = products.filter((p) =>
      `${p.title} ${p.summary} ${p.creator_name}`.toLowerCase().includes(needle)
    );
  }
  send(res, 200, views.browsePage({ user, products, query }));
});

router.get('/p/:id', ({ res, user, params, url }) => {
  const product = store.findProduct(params.id);
  if (!product || !product.published) return notFound(res, user);
  send(res, 200, views.productPage({ user, product, flash: flashFrom(url) }));
});

router.get('/p/:id/buy', ({ res, user, params, url }) => {
  const product = store.findProduct(params.id);
  if (!product || !product.published) return notFound(res, user);
  send(res, 200, views.checkoutPage({
    user, product, flash: flashFrom(url),
    gatewayLabel: gateway.label, isLive: gateway.live,
  }));
});

router.post('/p/:id/buy', async ({ req, res, user, params }) => {
  const product = store.findProduct(params.id);
  if (!product || !product.published) return notFound(res, user);

  const form = await readForm(req);
  const buyerEmail = String(form.buyer_email ?? '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyerEmail)) {
    return redirect(res, withFlash(`/p/${product.id}/buy`, 'err', 'Enter a valid email address.'));
  }

  const charge = await gateway.charge({
    amountCents: product.price_cents,
    buyerEmail,
    cardNumber: form.card_number,
    description: product.title,
    // Live gateways need these; the mock ignores them.
    applicationFeeCents: store.previewPlatformFee(product),
    connectedAccountId: get('SELECT payout_handle FROM users WHERE id = ?', product.creator_id)?.payout_handle,
  });

  if (!charge.ok) {
    return redirect(res, withFlash(`/p/${product.id}/buy`, 'err', charge.error));
  }

  let sale;
  try {
    sale = store.recordSale({
      product, buyerEmail, gateway: gateway.id, gatewayRef: charge.reference,
    });
  } catch (err) {
    // The buyer was charged but we could not record it. Loud, not silent.
    console.error('[ninety] sale recorded failed after charge', charge.reference, err);
    return redirect(res, withFlash(`/p/${product.id}`, 'err',
      'Your payment went through but we could not complete the order. Contact support with reference ' + charge.reference));
  }

  redirect(res, `/receipt/${sale.downloadToken}`);
});

router.get('/receipt/:token', ({ res, user, params }) => {
  const grant = get(
    `SELECT d.token, o.* FROM downloads d JOIN orders o ON o.id = d.order_id WHERE d.token = ?`,
    params.token
  );
  if (!grant) return notFound(res, user);
  const product = store.findProduct(grant.product_id);
  send(res, 200, views.receiptPage({ user, product, order: grant, downloadToken: params.token }));
});

router.get('/download/:token', async ({ res, user, params }) => {
  const result = store.redeemDownload(params.token);
  if (!result.ok) {
    return send(res, 410, views.messagePage({
      user, title: 'Link unavailable', message: result.reason,
      action: { href: '/browse', label: 'Browse products' },
    }));
  }

  const { product } = result;
  if (!product?.file_path || !existsSync(product.file_path)) {
    return send(res, 404, views.messagePage({
      user, title: 'File missing',
      message: 'The seller has not uploaded this file. Your download is still valid once they do.',
    }));
  }

  const size = statSync(product.file_path).size;
  const name = basename(product.file_name || 'download');
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': size,
    'content-disposition': `attachment; filename="${name.replace(/["\r\n]/g, '')}"`,
    'x-content-type-options': 'nosniff',
  });
  await pipeline(createReadStream(product.file_path), res);
});

/* ---------------------------------------------------------------- auth routes */

router.get('/signup', ({ res, url }) =>
  send(res, 200, views.authPage({ mode: 'signup', flash: flashFrom(url), referral: url.searchParams.get('ref') })));

router.get('/login', ({ res, url }) =>
  send(res, 200, views.authPage({ mode: 'login', flash: flashFrom(url) })));

router.post('/signup', async ({ req, res }) => {
  const form = await readForm(req);
  const errors = validateSignup(form);
  if (errors.length) return redirect(res, withFlash('/signup', 'err', errors[0]));

  let user;
  try {
    user = createUser({ ...form, referralCode: form.referral || null });
  } catch (err) {
    return redirect(res, withFlash('/signup', 'err', err.message));
  }
  const session = startSession(user.id);
  redirect(res, withFlash('/dashboard', 'ok', 'Your store is live. Add a product to start selling.'),
    sessionCookie(session.value, session.expires));
});

router.post('/login', async ({ req, res }) => {
  const form = await readForm(req);
  const user = authenticate(form.email, form.password);
  if (!user) return redirect(res, withFlash('/login', 'err', 'Wrong email or password.'));
  const session = startSession(user.id);
  redirect(res, '/dashboard', sessionCookie(session.value, session.expires));
});

router.post('/logout', ({ res, sessionToken }) => {
  endSession(sessionToken);
  redirect(res, '/', clearCookie());
});

/* ----------------------------------------------------------- creator routes */

router.get('/dashboard', (ctx) => {
  if (!requireUser(ctx)) return;
  const { res, user, url, req } = ctx;
  send(res, 200, dash.dashboardPage({
    user,
    products: store.listCreatorProducts(user.id),
    stats: store.creatorStats(user.id),
    flash: flashFrom(url),
    origin: originOf(req),
  }));
});

router.get('/dashboard/products/new', (ctx) => {
  if (!requireUser(ctx)) return;
  send(ctx.res, 200, dash.productFormPage({ user: ctx.user, product: null, flash: flashFrom(ctx.url) }));
});

router.post('/dashboard/products/new', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  const priceCents = parsePriceToCents(form.price);
  if (!Number.isInteger(priceCents) || priceCents < MIN_PRICE_CENTS) {
    return redirect(ctx.res, withFlash('/dashboard/products/new', 'err', 'Enter a price of at least $1.00.'));
  }
  try {
    const product = store.createProduct({ creatorId: ctx.user.id, ...form, priceCents });
    redirect(ctx.res, withFlash(`/dashboard/products/${product.id}`, 'ok', 'Created. Upload your file, then publish.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/dashboard/products/new', 'err', err.message));
  }
});

router.get('/dashboard/products/:id', (ctx) => {
  if (!requireUser(ctx)) return;
  const product = get('SELECT * FROM products WHERE id = ? AND creator_id = ?', ctx.params.id, ctx.user.id);
  if (!product) return notFound(ctx.res, ctx.user);
  send(ctx.res, 200, dash.productFormPage({
    user: ctx.user, product, flash: flashFrom(ctx.url),
    uploadTarget: `/dashboard/products/${product.id}/file`,
  }));
});

router.post('/dashboard/products/:id', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  const priceCents = parsePriceToCents(form.price);
  try {
    store.updateProduct(ctx.params.id, ctx.user.id, {
      title: form.title,
      summary: form.summary,
      description: form.description,
      priceCents: Number.isInteger(priceCents) ? priceCents : undefined,
      published: form.published === '1',
    });
    redirect(ctx.res, withFlash(`/dashboard/products/${ctx.params.id}`, 'ok', 'Saved.'));
  } catch (err) {
    redirect(ctx.res, withFlash(`/dashboard/products/${ctx.params.id}`, 'err', err.message));
  }
});

router.post('/dashboard/products/:id/delete', (ctx) => {
  if (!requireUser(ctx)) return;
  const outcome = store.deleteProduct(ctx.params.id, ctx.user.id);
  redirect(ctx.res, withFlash('/dashboard', 'ok',
    outcome === 'deleted' ? 'Product deleted.' : 'Product has sales, so it was unpublished instead of deleted.'));
});

router.put('/dashboard/products/:id/file', async (ctx) => {
  if (!ctx.user) return sendJson(ctx.res, 401, { ok: false, error: 'Sign in first.' });
  const product = get('SELECT * FROM products WHERE id = ? AND creator_id = ?', ctx.params.id, ctx.user.id);
  if (!product) return sendJson(ctx.res, 404, { ok: false, error: 'Product not found.' });

  const rawName = decodeURIComponent(String(ctx.req.headers['x-file-name'] ?? 'file'));
  // Never trust a client-supplied filename as a path.
  const safeName = basename(rawName).replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'file';
  const storedPath = join(UPLOAD_DIR, `${shortId('f', 16)}${extname(safeName).slice(0, 12)}`);

  try {
    const body = await readBody(ctx.req, MAX_UPLOAD_BYTES);
    if (body.length === 0) return sendJson(ctx.res, 400, { ok: false, error: 'Empty file.' });
    await pipeline([body], createWriteStream(storedPath));
    store.attachFile(product.id, ctx.user.id, {
      fileName: safeName, filePath: storedPath, fileSize: body.length,
    });
    sendJson(ctx.res, 200, { ok: true, fileName: safeName, size: body.length });
  } catch (err) {
    sendJson(ctx.res, err.statusCode ?? 500, {
      ok: false,
      error: err.statusCode === 413 ? 'File is larger than the 50 MB limit.' : 'Upload failed.',
    });
  }
});

router.get('/dashboard/earnings', (ctx) => {
  if (!requireUser(ctx)) return;
  send(ctx.res, 200, dash.earningsPage({
    user: ctx.user,
    stats: store.creatorStats(ctx.user.id),
    orders: store.creatorOrders(ctx.user.id),
    payouts: store.listPayouts(ctx.user.id),
    flash: flashFrom(ctx.url),
  }));
});

router.post('/dashboard/payout', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  try {
    const payout = store.requestPayout(ctx.user.id, form.destination);
    run('UPDATE users SET payout_handle = ? WHERE id = ?', String(form.destination ?? '').trim(), ctx.user.id);
    await gateway.payout({ amountCents: payout.amount_cents, destination: payout.destination });
    redirect(ctx.res, withFlash('/dashboard/earnings', 'ok', 'Withdrawal sent.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/dashboard/earnings', 'err', err.message));
  }
});

router.post('/dashboard/plan', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  try {
    store.changePlan(ctx.user.id, form.plan);
    redirect(ctx.res, withFlash('/dashboard/earnings', 'ok', 'Plan updated. It applies to your next sale.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/dashboard/earnings', 'err', err.message));
  }
});

/* -------------------------------------------------------------- admin routes */

function requireAdmin(ctx) {
  if (!requireUser(ctx)) return false;
  if (ctx.user.role !== 'admin') {
    send(ctx.res, 403, views.messagePage({
      user: ctx.user, title: 'Not your dashboard',
      message: 'This page is for the platform owner.',
      action: { href: '/dashboard', label: 'Your store' },
    }));
    return false;
  }
  return true;
}

router.get('/admin', (ctx) => {
  if (!requireAdmin(ctx)) return;
  send(ctx.res, 200, adminPage({
    user: ctx.user,
    stats: store.platformStats(),
    orders: store.recentOrders(30),
    integrity: verifyLedger(),
    flash: flashFrom(ctx.url),
    gatewayLabel: gateway.label,
    isLive: gateway.live,
  }));
});

router.post('/admin/orders/:id/refund', (ctx) => {
  if (!requireAdmin(ctx)) return;
  try {
    store.refundOrder(ctx.params.id);
    redirect(ctx.res, withFlash('/admin', 'ok', 'Order refunded and balances reversed.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/admin', 'err', err.message));
  }
});

router.get('/healthz', ({ res }) => sendJson(res, 200, { ok: true, ledger: verifyLedger().balanced }));

/* ------------------------------------------------------------------- plumbing */

function notFound(res, user) {
  send(res, 404, views.messagePage({
    user, title: 'Not here',
    message: 'That page does not exist, or it is no longer published.',
    action: { href: '/', label: 'Go home' },
  }));
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, originOf(req));
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies[SESSION_COOKIE];
  const user = userForSession(sessionToken);

  const route = router.match(req.method, url.pathname);
  if (!route) return notFound(res, user);

  try {
    await route.handler({ req, res, url, params: route.params, user, sessionToken });
  } catch (err) {
    console.error('[ninety]', req.method, url.pathname, err);
    if (!res.headersSent) {
      send(res, 500, views.messagePage({
        user, title: 'Something broke',
        message: 'That did not work. Nothing was charged.',
        action: { href: '/', label: 'Go home' },
      }));
    } else {
      res.end();
    }
  }
});

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  purgeExpiredSessions();
  setInterval(purgeExpiredSessions, 6 * 3600_000).unref();
  server.listen(PORT, () => {
    console.log(`Ninety running at http://localhost:${PORT}`);
    console.log(`Payments: ${gateway.label}${gateway.live ? '' : ' (test mode)'}`);
  });
}
