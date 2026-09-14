/**
 * Fills the database with a believable platform so the dashboards have
 * something to show. Safe to re-run: it starts from a clean database.
 */
import { rmSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = process.env.NINETY_DATA_DIR ?? join(import.meta.dirname, '..', 'data');
const dbPath = process.env.NINETY_DB ?? join(dataDir, 'ninety.db');
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
}

const { createUser } = await import('../src/auth.js');
const store = await import('../src/store.js');
const { verifyLedger, run, UPLOAD_DIR } = await import('../src/db.js');
const { formatCents } = await import('../src/money.js');

const admin = createUser({
  email: 'owner@ninety.test', password: 'ownerpass1', name: 'Platform Owner', role: 'admin',
});
run("UPDATE users SET role = 'admin' WHERE id = ?", admin.id);

const CREATORS = [
  { name: 'Mara Vance',   email: 'mara@ninety.test',  plan: 'scale' },
  { name: 'Dev Okafor',   email: 'dev@ninety.test',   plan: 'pro' },
  { name: 'Sunny Studio', email: 'sunny@ninety.test', plan: 'free' },
];

const CATALOG = [
  ['Film Emulation Preset Pack', 'Forty Lightroom presets built from scanned 35mm stock.', 3900],
  ['The Freelance Contract Kit', 'Six lawyer-reviewed contract templates you can send today.', 8900],
  ['Notion Second Brain OS',     'A complete Notion workspace for notes, projects and reading.', 2900],
  ['SwiftUI Component Library',  '60 production-ready SwiftUI components with source.', 12900],
  ['Ambient Loops Vol. 1',       'Twenty royalty-free ambient loops for video and podcasts.', 1900],
  ['Brand Identity Workbook',    'The 90-page workbook I use with every branding client.', 4900],
];

const creators = [];
for (const [index, spec] of CREATORS.entries()) {
  // The second and third creators were referred by the first, so the referral
  // engine has something to show.
  const user = createUser({
    email: spec.email, password: 'password123', name: spec.name,
    referralCode: index > 0 ? creators[0].referral_code : null,
  });
  if (spec.plan !== 'free') store.changePlan(user.id, spec.plan);
  creators.push(user);
}

const products = [];
for (const [index, [title, summary, priceCents]] of CATALOG.entries()) {
  const creator = creators[index % creators.length];
  const product = store.createProduct({
    creatorId: creator.id, title, summary,
    description: `${summary}\n\nDelivered as an instant download. Free updates for a year.`,
    priceCents,
  });
  // Write a real placeholder file so the whole buy-and-download path works.
  const fileName = `${product.slug}.txt`;
  const filePath = join(UPLOAD_DIR, `seed-${product.id}.txt`);
  const contents = `${title}\n\n${summary}\n\nThis is a seeded placeholder file.\n`;
  writeFileSync(filePath, contents);
  store.attachFile(product.id, creator.id, {
    fileName, filePath, fileSize: Buffer.byteLength(contents),
  });
  store.updateProduct(product.id, creator.id, { published: true });
  products.push(store.findProduct(product.id));
}

// A spread of sales, weighted toward the cheaper products the way real
// catalogues behave.
let sales = 0;
for (let i = 0; i < 64; i++) {
  const product = products[Math.floor(Math.sqrt(Math.random()) * products.length) % products.length];
  store.recordSale({
    product,
    buyerEmail: `buyer${i}@example.com`,
    gateway: 'mock',
    gatewayRef: `seed_ch_${i}`,
  });
  sales++;
}

const stats = store.platformStats();
const integrity = verifyLedger();

console.log(`
Seeded Ninety
  ${creators.length} creators, ${products.length} products, ${sales} sales

  GMV                ${formatCents(stats.gmvCents)}
  Platform revenue   ${formatCents(stats.revenueCents)}
  Effective take     ${(stats.effectiveTakeBps / 100).toFixed(2)}%
  MRR                ${formatCents(stats.mrrCents)}
  Owed to creators   ${formatCents(stats.owedToCreatorsCents)}
  Ledger             ${integrity.balanced ? 'balanced' : 'OUT OF BALANCE by ' + integrity.drift}

Sign in as the platform owner:  owner@ninety.test / ownerpass1
Sign in as a creator:           mara@ninety.test  / password123
`);
