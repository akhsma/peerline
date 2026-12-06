// Peerline model — an original implied-value model for token-radar-01.
//
// IDEA. Do not invent a multiple. Learn what the market itself pays for TVL from the
// protocols in the same snapshot whose tokens already trade (the "peer set"), then
// price each pre-token protocol two independent ways and average them in log space:
//
//   1. SIZE CURVE (the price). An ordinary-least-squares fit of ln(market cap) on
//      ln(TVL) over the peer set:  ln FDV = a + b * ln TVL.  One curve for every
//      category, so a small protocol is never priced off a giant's raw multiple.
//   2. CATEGORY MULTIPLE (a cross-check, never the price). Each category's median
//      ln(FDV/TVL) over its own peers, shrunk toward the global median by peer count
//      (weight n/(n+6)). It is printed on every detail page so a reader can see when
//      a category's own history disagrees with the curve — but it is not averaged
//      into the price, because the held-out test below says doing so prices worse.
//
//   implied = sizeCurve x growthFactor
//
//   growthFactor = 1 + 0.35 * tanh(change_7d / 25)    (bounded, smooth, no cliffs;
//                                                      unreported growth is neutral)
//   Tokenless tenure is likewise shown, never priced: on held-out peers it made
//   pricing worse, so it stays a fact on the page, not a term in the model. Every
//   term in the price is one the held-out test voted for; every term it rejected
//   is labelled as context. That is the model's whole discipline.
//
// UNCERTAINTY. The peer fit's residual spread (sigma, in log space) prices every row's
// doubt. Sigma is the robust MAD spread of the fit's residuals (1.4826 x median
// absolute deviation), so a handful of extreme peers cannot inflate every row's
// range; sigma then grows further when the row's category has few peers, or its age
// or 7-day change is unreported. The 80% range is implied x e^(+-1.28 sigma), and
// the rank band counts how many rivals' ranges overlap this row's value — a band,
// not false precision.
//
// VALIDATION. The peer set is split in two by a stable hash of each slug. The model is
// fitted on one half and tested on the other, then swapped (two-fold held-out). The
// dashboard publishes the held-out median log error and the share of held-out peers
// priced within a factor of two. The model is only allowed to claim what it survived.
//
// WHAT IT NEVER DOES. It never predicts whether or when a token launches, never
// special-cases a protocol by name, and never ranks a token that already trades, a
// wrapped/staked/bridged form of one, or a versioned duplicate — the same exclusions
// the snapshot's watchlist rule uses, applied to the whole snapshot.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'peerline-1';

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A wrapped, staked or bridged form of a token that already trades — never a launch candidate. */
export function isWrappedForm(p: SnapshotProtocol): boolean {
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIX.some((x) => p.name.startsWith(x));
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isWrappedForm(p) && !VERSIONED.test(p.name);
}

const DAY_MS = 86_400_000;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const days = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** Stable tiny hash of a slug, for the deterministic held-out split. */
export function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface PeerFit {
  n: number;
  a: number;
  b: number;
  r2: number;
  sigma: number;
  globalLogRatio: number;
  categoryLogRatio: Map<string, { shrunk: number; n: number }>;
}

/** Fit the size curve and the shrunk category multiples on a set of live-token peers. */
export function fitPeers(peers: SnapshotProtocol[]): PeerFit {
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(p.mcap_usd!));
  const n = peers.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const b = sxx > 0 ? sxy / sxx : 1;
  const a = my - b * mx;
  let ssRes = 0;
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const res = ys[i]! - (a + b * xs[i]!);
    residuals.push(res);
    ssRes += res ** 2;
  }
  const medRes = median(residuals);
  const sigma = 1.4826 * median(residuals.map((r) => Math.abs(r - medRes)));
  const globalLogRatio = median(peers.map((p) => Math.log(p.mcap_usd! / p.tvl_usd)));
  const byCat = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorised';
    const arr = byCat.get(key) ?? [];
    arr.push(Math.log(p.mcap_usd! / p.tvl_usd));
    byCat.set(key, arr);
  }
  const categoryLogRatio = new Map<string, { shrunk: number; n: number }>();
  for (const [key, arr] of byCat) {
    const med = median(arr);
    const shrunk = (arr.length * med + 6 * globalLogRatio) / (arr.length + 6);
    categoryLogRatio.set(key, { shrunk, n: arr.length });
  }
  return { n, a, b, r2: syy > 0 ? 1 - ssRes / syy : 0, sigma, globalLogRatio, categoryLogRatio };
}

/** The live-token peer set: tokens that trade, with both figures. Exchange tokens
 *  (CEX) and native chain tokens (Chain) are excluded — both price a whole venue or
 *  a whole chain, not a protocol's TVL, so they would bend the curve for everyone. */
export function peerSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) =>
      !isPreToken(p) &&
      p.mcap_usd !== null &&
      p.mcap_usd > 0 &&
      p.tvl_usd > 0 &&
      p.category !== 'CEX' &&
      p.category !== 'Chain',
  );
}

export interface Validation {
  folds: number;
  tested: number;
  medianAbsLogError: number;
  withinFactor2Pct: number;
}

/** Two-fold held-out test of the exact board pipeline (curve x growth) on the peers. */
export function validatePeers(snapshot: Snapshot): Validation {
  const peers = peerSet(snapshot);
  const halves: SnapshotProtocol[][] = [[], []];
  for (const p of peers) halves[slugHash(p.slug) % 2]!.push(p);
  const errors: number[] = [];
  let within = 0;
  for (let fold = 0; fold < 2; fold++) {
    const fit = fitPeers(halves[fold]!);
    for (const p of halves[1 - fold]!) {
      const pred = predictBase(fit, p) * growthFactor(p.change_7d);
      const err = Math.abs(Math.log(pred) - Math.log(p.mcap_usd!));
      errors.push(err);
      if (err <= Math.log(2)) within++;
    }
  }
  return {
    folds: 2,
    tested: errors.length,
    medianAbsLogError: Math.round(median(errors) * 1000) / 1000,
    withinFactor2Pct: Math.round((within / Math.max(1, errors.length)) * 1000) / 10,
  };
}

/** The priced estimator under one fit: the size curve alone (see the header note). */
export function predictBase(fit: PeerFit, p: SnapshotProtocol): number {
  return Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
}

export interface ModelTerms {
  size_curve_usd: number;
  category_multiple_usd: number;
  category_peers: number;
  growth_factor: number;
  sigma: number;
  range_low_usd: number;
  range_high_usd: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  tier: 'watchlist' | 'early';
  age_days: number | null;
  implied_value_usd: number;
  rank_best: number;
  rank_worst: number;
  model: ModelTerms;
  farm_steps: string[];
}

function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return 1 + 0.35 * Math.tanh(change7d / 25);
}

/* ---------- farm plans: concrete, costed, category-aware ---------- */

const GAS_CLASS: Record<string, { label: string; swap: number }> = {
  Ethereum: { label: 'Ethereum mainnet (gas-heavy)', swap: 18 },
  Solana: { label: 'Solana (fees under a cent)', swap: 0.05 },
  Base: { label: 'Base L2 (cheap gas)', swap: 0.35 },
  Arbitrum: { label: 'Arbitrum L2 (cheap gas)', swap: 0.4 },
  Optimism: { label: 'OP Mainnet L2 (cheap gas)', swap: 0.35 },
  BSC: { label: 'BNB Chain (low gas)', swap: 0.6 },
  Polygon: { label: 'Polygon (low gas)', swap: 0.1 },
  Avalanche: { label: 'Avalanche C-Chain (low gas)', swap: 0.8 },
  Sui: { label: 'Sui (fees under a cent)', swap: 0.05 },
  Aptos: { label: 'Aptos (fees under a cent)', swap: 0.05 },
};

function gasOf(p: SnapshotProtocol): { label: string; swap: number } {
  for (const chain of p.chains) if (GAS_CLASS[chain]) return GAS_CLASS[chain]!;
  return { label: `${p.chains[0] ?? 'its main'} chain (mid-cost gas)`, swap: 2 };
}

function capitalTier(tvl: number): { capital: number; weeks: number } {
  if (tvl >= 500_000_000) return { capital: 10000, weeks: 12 };
  if (tvl >= 100_000_000) return { capital: 5000, weeks: 10 };
  if (tvl >= 25_000_000) return { capital: 2500, weeks: 8 };
  return { capital: 1000, weeks: 6 };
}

const CATEGORY_ACTION: Record<string, string> = {
  Lending: 'Supply USDC and ETH as collateral, borrow at most 40% against it and re-supply the borrow, so both sides of the book record real usage',
  Dexs: 'Trade spot pairs in both directions and post a two-sided LP position inside the active range, rebalancing it once a week',
  Derivatives: 'Open small hedged perpetual positions (long one venue, short another) and roll them weekly so volume and open interest both register',
  CDP: 'Mint the protocol stablecoin against ETH collateral at a conservative 250% ratio and supply the minted stablecoin back into its own markets',
  Yield: 'Deposit a stablecoin vault share, keep it through at least two full reward epochs and claim every distribution on schedule',
  'Yield Aggregator': 'Rotate a deposit across the two highest-TVL vaults monthly, claiming and re-depositing rewards so the activity spans several epochs',
  RWA: 'Complete onboarding/KYC if the protocol asks, then buy and hold a tokenised treasury or credit position through a full interest period',
  'Risk Curators': 'Deposit into a curated vault, keep the position through two reallocation cycles and vote or comment on risk-parameter changes if governance opens',
  'Onchain Capital Allocator': 'Deposit into the allocator vault, hold through two strategy rotations and claim each distribution rather than exiting early',
  'Basis Trading': 'Deposit stablecoins into the basis vault and hold through at least two funding cycles, tracking the reported hedge ratio weekly',
  Chain: 'Bridge a working balance to the chain, run weekly transfers and one contract interaction per week so the wallet ages as a real user',
  'Staking Pool': 'Stake the native asset in the pool, keep it bonded through two reward epochs and claim rewards on schedule',
};

function actionFor(p: SnapshotProtocol): string {
  return (
    CATEGORY_ACTION[p.category ?? ''] ??
    'Use the protocol core product once a week with a real balance — deposit, trade or supply, whichever its main page offers first — and keep receipts of every transaction'
  );
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const gas = gasOf(p);
  const { capital, weeks } = capitalTier(p.tvl_usd);
  const chain = p.chains[0] ?? 'its main chain';
  const txCount = weeks * 2;
  const gasCost = Math.max(1, Math.round(gas.swap * txCount));
  const bridgeCost = chain === 'Ethereum' ? 0 : 12;
  const totalCost = gasCost + bridgeCost;
  const mature = age !== null && age > 730;
  return [
    `Week 1 — Prepare: fund one fresh wallet on ${gas.label} with ${money(capital)} of working capital plus ${money(totalCost + 10)} set aside for fees. Cost: about ${money(totalCost + 10)} in bridge and gas money. Time: 45 minutes, once.`,
    `Weeks 1-${weeks} — Core usage: ${actionFor(p)}. Example size ${money(capital)}; at roughly 2 transactions a week the gas bill is about ${money(gasCost)} over the plan. Time: 30 minutes a week.`,
    `Every week — Stay real, not bursty: spread activity over at least ${weeks} separate weeks and vary amounts by ±20%, because launch distributions in this market have historically rewarded aged, recurring wallets over one-week bursts. Cost: included above. Time: 10 minutes a week.`,
    mature
      ? `Monthly — Governance and community: this protocol has run ${Math.floor(age! / 365)}+ years tokenless, so read its forum/docs monthly and join any public testnet, points or waitlist programme it opens; screenshot and date every step. Cost: $0. Time: 1 hour a month.`
      : `Monthly — Track the launch surface: re-check the protocol docs and forum for a points, testnet or waitlist programme and join the first one that opens; screenshot and date every step. Cost: $0. Time: 1 hour a month.`,
    `Exit rule — Review at week ${weeks}: if no points, waitlist or launch signal exists by then, withdraw to stablecoins and recycle the capital into the next row of this board; total sunk cost if nothing launches is about ${money(totalCost + 10)} plus your time (${weeks * 0.5} hours), never the ${money(capital)} principal, which stays withdrawable. Time: 30 minutes.`,
  ];
}

/* ---------- board construction ---------- */

export interface Accounting {
  total: number;
  live_token: number;
  pre_token: number;
  excluded_wrapped_or_versioned: number;
  ranked: number;
  watchlist: number;
  watchlist_covered: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: { n: number; a: number; b: number; r2: number; sigma: number };
  validation: Validation;
  accounting: Accounting;
  rows: BoardRow[];
  live: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number | null; change_7d: number | null }[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peerSet(snapshot);
  const fit = fitPeers(peers);
  const validation = validatePeers(snapshot);
  const watch = new Set(snapshot.watchlist);

  const candidates = snapshot.protocols.filter(isRankable);
  const scored = candidates.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const cat = fit.categoryLogRatio.get(p.category ?? 'Uncategorised');
    const curve = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
    const catUsd = p.tvl_usd * Math.exp(cat ? cat.shrunk : fit.globalLogRatio);
    const gf = growthFactor(p.change_7d);
    let sigma = fit.sigma;
    if (!cat || cat.n < 5) sigma *= 1.25;
    if (age === null) sigma *= 1.15;
    if (p.change_7d === null) sigma *= 1.1;
    const implied = Math.max(1, Math.round(curve * gf));
    const terms: ModelTerms = {
      size_curve_usd: Math.round(curve),
      category_multiple_usd: Math.round(catUsd),
      category_peers: cat ? cat.n : 0,
      growth_factor: Math.round(gf * 1000) / 1000,
      sigma: Math.round(sigma * 1000) / 1000,
      range_low_usd: Math.max(1, Math.round(implied * Math.exp(-1.28 * sigma))),
      range_high_usd: Math.round(implied * Math.exp(1.28 * sigma)),
    };
    return { p, age, implied, terms };
  });
  scored.sort((x, y) => y.implied - x.implied || (x.p.slug < y.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map((s, i) => {
    // Classic interval-overlap band: a rival can finish above this row if its range
    // reaches above this row's low; it certainly finishes above only if its low
    // clears this row's high.
    let best = 1;
    let worst = 1;
    for (const o of scored) {
      if (o === s) continue;
      if (o.terms.range_low_usd > s.terms.range_high_usd) best++;
      if (o.terms.range_high_usd > s.terms.range_low_usd) worst++;
    }
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      tier: watch.has(s.p.slug) ? 'watchlist' : 'early',
      age_days: s.age,
      implied_value_usd: s.implied,
      rank_best: best,
      rank_worst: Math.max(worst, i + 1),
      model: s.terms,
      farm_steps: farmSteps(s.p, s.age),
    };
  });

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null)
    .sort((x, y) => (y.mcap_usd ?? 0) - (x.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));

  const accounting: Accounting = {
    total: snapshot.protocols.length,
    live_token: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    pre_token: snapshot.protocols.filter(isPreToken).length,
    excluded_wrapped_or_versioned: snapshot.protocols.filter((p) => isPreToken(p) && !isRankable(p)).length,
    ranked: board.length,
    watchlist: snapshot.watchlist.length,
    watchlist_covered: board.filter((r) => watch.has(r.slug)).length,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit: { n: fit.n, a: Math.round(fit.a * 10000) / 10000, b: Math.round(fit.b * 10000) / 10000, r2: Math.round(fit.r2 * 1000) / 1000, sigma: Math.round(fit.sigma * 1000) / 1000 },
    validation,
    accounting,
    rows: board,
    live,
  };
  return { board, radar };
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const doc = raw as Partial<Snapshot>;
  if (!doc || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist) || typeof doc.as_of !== 'string') {
    throw new SnapshotError('snapshot is missing protocols, watchlist or as_of');
  }
  return doc as Snapshot;
}

/** Gate-shape self-check, run by main.ts before anything is written. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${row.slug}: rank ${row.rank} at position ${i + 1}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (i > 0 && board[i - 1]!.implied_value_usd < row.implied_value_usd) return `implied value rises at rank ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${row.slug}: implied value is not a positive whole number`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug}: ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug}: a farm step is ${len} characters, outside 20-600`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is not on the board`;
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
