/**
 * Project Plus — Cloudflare Workers x402 Base Mainnet USDC Edge API
 * Zero-dependency Web-Standard Worker (100,000 free requests/day on Cloudflare Free Tier).
 * Verifies Base Mainnet USDC ERC-20 Transfer receipts via JSON-RPC before serving live alpha feeds.
 */

const BASE_RPC = 'https://mainnet.base.org';
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const DEFAULT_PAY_TO = '0x5efc1e8cb9455585207f80eb2f0d2c4e39e2aba1';
const PRICE_ATOMIC = 10_000n; // $0.01 USDC (6 decimals)

const GAMMA_EVENTS_URL =
  'https://gamma-api.polymarket.com/events?active=true&closed=false&limit=40&order=volume24hr&ascending=false';
const IMMUNEFI_API = 'https://immunefi.com/public-api/bounties.json';
const CRYPTO_PRICE_TRAP_RE =
  /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|doge)\b.*(\$|\bprice\b|\breach\b|\babove\b|\bbelow\b)/i;

// In-isolate replay guard (bind a Cloudflare KV namespace `RECEIPTS_KV` for global persistence)
const usedLocal = new Set();

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT-TX',
      ...extraHeaders,
    },
  });
}

function parsePrices(v) {
  try {
    const a = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(a) ? a.map(Number) : [];
  } catch {
    return [];
  }
}

async function verifyBaseUsdcTx(txHash, payTo, env) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return { ok: false, reason: 'Invalid Base transaction hash format' };
  }
  const key = txHash.toLowerCase();
  if (usedLocal.has(key)) return { ok: false, reason: 'Payment txHash already consumed' };
  if (env?.RECEIPTS_KV) {
    const prior = await env.RECEIPTS_KV.get(key);
    if (prior) return { ok: false, reason: 'Payment txHash already consumed' };
  }

  const rpcRes = await fetch(env?.BASE_RPC_URL || BASE_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    }),
  });
  const rpc = await rpcRes.json();
  const receipt = rpc?.result;
  if (!receipt || receipt.status !== '0x1') {
    return { ok: false, reason: 'Transaction not found or failed on Base mainnet' };
  }

  const expectedToTopic = '0x000000000000000000000000' + payTo.replace(/^0x/, '').toLowerCase();
  for (const log of receipt.logs || []) {
    if ((log.address || '').toLowerCase() !== BASE_USDC) continue;
    if ((log.topics?.[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
    if ((log.topics?.[2] || '').toLowerCase() !== expectedToTopic) continue;
    const value = BigInt(log.data || '0x0');
    if (value >= PRICE_ATOMIC) {
      usedLocal.add(key);
      if (env?.RECEIPTS_KV) {
        await env.RECEIPTS_KV.put(key, new Date().toISOString());
      }
      return {
        ok: true,
        payer: '0x' + (log.topics?.[1] || '').slice(-40),
        amountAtomic: value.toString(),
      };
    }
  }
  return { ok: false, reason: `No Base USDC Transfer >= ${PRICE_ATOMIC} atomic units to ${payTo}` };
}

async function fetchPolymarketSignals(limit = 12) {
  const res = await fetch(GAMMA_EVENTS_URL, { headers: { 'User-Agent': 'ProjectPlus-x402-Edge/1.0' } });
  if (!res.ok) throw new Error(`Polymarket Gamma HTTP ${res.status}`);
  const events = await res.json();

  const bundleArb = [];
  const nearCertainty = [];
  const wideSpread = [];

  for (const ev of events) {
    const markets = (ev.markets || []).filter((m) => m.active && !m.closed);
    if (ev.negRisk && markets.length >= 3) {
      let yesSum = 0;
      let valid = 0;
      for (const m of markets) {
        const p = parsePrices(m.outcomePrices);
        if (p.length >= 2 && p[0] > 0) {
          yesSum += p[0];
          valid++;
        }
      }
      if (valid === markets.length && (yesSum < 0.985 || yesSum > 1.03)) {
        bundleArb.push({
          title: ev.title,
          type: yesSum < 1 ? 'UNDERPRICED_YES_BUNDLE' : 'OVERPRICED_YES_BUNDLE',
          yesSum: Number(yesSum.toFixed(4)),
          edgePct: Number((Math.abs(1 - yesSum) * 100).toFixed(2)),
          outcomes: markets.length,
          volume24hr: Math.round(Number(ev.volume24hr || 0)),
          url: `https://polymarket.com/event/${ev.slug}`,
        });
      }
    }

    for (const m of markets) {
      const p = parsePrices(m.outcomePrices);
      if (p.length < 2) continue;
      const [yes, no] = p;
      const vol24 = Number(m.volume24hr || 0);
      const liq = Number(m.liquidityNum || m.liquidity || 0);
      const bestBid = Number(m.bestBid || 0);
      const bestAsk = Number(m.bestAsk || 0);
      const spread = bestAsk > bestBid && bestBid > 0 ? bestAsk - bestBid : 0;

      if (m.endDate && liq >= 5000 && vol24 >= 2000 && !CRYPTO_PRICE_TRAP_RE.test(m.question || '')) {
        const days = (new Date(m.endDate).getTime() - Date.now()) / 86400000;
        const top = Math.max(yes, no);
        const side = yes >= no ? 'YES' : 'NO';
        if (days > 0.2 && days <= 14 && top >= 0.93 && top <= 0.985) {
          const rawYieldPct = ((1 - top) / top) * 100;
          nearCertainty.push({
            question: m.question,
            side,
            price: Number(top.toFixed(4)),
            daysToEnd: Number(days.toFixed(1)),
            rawYieldPct: Number(rawYieldPct.toFixed(2)),
            annualizedPct: Math.round((rawYieldPct / days) * 365),
            volume24hr: Math.round(vol24),
            url: `https://polymarket.com/event/${ev.slug}`,
          });
        }
      }

      if (spread >= 0.025 && vol24 >= 5000 && liq >= 5000 && yes >= 0.15 && yes <= 0.85) {
        wideSpread.push({
          question: m.question,
          bestBid: Number(bestBid.toFixed(3)),
          bestAsk: Number(bestAsk.toFixed(3)),
          spreadPct: Number((spread * 100).toFixed(2)),
          volume24hr: Math.round(vol24),
          url: `https://polymarket.com/event/${ev.slug}`,
        });
      }
    }
  }

  bundleArb.sort((a, b) => b.edgePct - a.edgePct);
  nearCertainty.sort((a, b) => b.annualizedPct - a.annualizedPct);
  wideSpread.sort((a, b) => b.spreadPct - a.spreadPct);

  return {
    scannedAt: new Date().toISOString(),
    eventsScanned: events.length,
    bundleArb: bundleArb.slice(0, limit),
    nearCertainty: nearCertainty.slice(0, limit),
    wideSpread: wideSpread.slice(0, limit),
  };
}

async function fetchVerifiedBounties(limit = 20) {
  const res = await fetch(IMMUNEFI_API, { headers: { 'User-Agent': 'ProjectPlus-x402-Edge/1.0' } });
  if (!res.ok) throw new Error(`Immunefi HTTP ${res.status}`);
  const list = await res.json();
  const programs = list
    .filter((b) => !b.is_paused && !b.inviteOnly && (b.programType || []).includes('Smart Contract'))
    .sort((a, b) => (b.maximum_reward || 0) - (a.maximum_reward || 0))
    .slice(0, limit)
    .map((b) => ({
      project: b.project,
      maxBountyUsd: b.maximum_reward,
      kyc: Boolean(b.kyc),
      launchDate: b.launchDate,
      endDate: b.endDate || null,
      languages: b.language || [],
      url: `https://immunefi.com/bug-bounty/${b.id || b.slug}/`,
    }));
  return { scannedAt: new Date().toISOString(), count: programs.length, programs };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ ok: true }, 204);
    const url = new URL(request.url);
    const payTo = (env?.WALLET_ADDRESS || DEFAULT_PAY_TO).toLowerCase();

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({
        service: 'polymarket-web3-intel-x402',
        network: 'eip155:8453 (Base Mainnet)',
        asset: BASE_USDC,
        payTo,
        priceUsdc: '0.01',
        endpoints: {
          freePreview: '/api/v1/preview',
          paidPolymarket: '/api/v1/polymarket/signals',
          paidBounties: '/api/v1/bounties/verified',
        },
      });
    }

    if (url.pathname === '/api/v1/preview') {
      const sample = await fetchPolymarketSignals(2);
      return json({
        preview: true,
        note: 'Top 2 items preview. Use /api/v1/polymarket/signals ($0.01 Base USDC via X-PAYMENT-TX) for full live feed.',
        data: sample,
      });
    }

    if (url.pathname === '/api/v1/polymarket/signals' || url.pathname === '/api/v1/bounties/verified') {
      const txHash = (request.headers.get('x-payment-tx') || '').trim();
      if (!txHash) {
        return json(
          {
            error: 'Payment Required',
            x402Version: 1,
            accepts: [
              {
                scheme: 'exact-base-usdc',
                network: 'eip155:8453',
                asset: BASE_USDC,
                payTo,
                maxAmountRequired: PRICE_ATOMIC.toString(),
                priceUsdc: '0.01',
                resource: url.pathname,
              },
            ],
            instructions: `Send >= 0.01 USDC on Base Mainnet to ${payTo}, then retry with header 'X-PAYMENT-TX: <txHash>'.`,
          },
          402,
          { 'X-Payment-Required': `base-usdc:0.01:${payTo}` }
        );
      }

      const check = await verifyBaseUsdcTx(txHash, payTo, env);
      if (!check.ok) return json({ error: 'Payment Verification Failed', reason: check.reason }, 402);

      const data =
        url.pathname === '/api/v1/polymarket/signals'
          ? await fetchPolymarketSignals(15)
          : await fetchVerifiedBounties(25);
      return json({ paid: true, receipt: { txHash, ...check }, data });
    }

    return json({ error: 'Not Found', catalog: '/' }, 404);
  },
};
