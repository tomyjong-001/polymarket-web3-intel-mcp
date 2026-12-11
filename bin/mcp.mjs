#!/usr/bin/env node
/**
 * Project Plus — Open-Source MCP Server (JSON-RPC 2.0 over stdio)
 * Exposes live Polymarket arbitrage/velocity intelligence & verified Web3 audit/bounty feeds.
 * Companion x402 Base USDC API: src/x402_api_server.mjs
 */
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';

const PAY_TO = process.env.WALLET_ADDRESS || '0x5EfC1e8cB9455585207F80Eb2f0d2C4E39e2ABA1';
const GAMMA_EVENTS_URL =
  'https://gamma-api.polymarket.com/events?active=true&closed=false&limit=40&order=volume24hr&ascending=false';
const IMMUNEFI_API = 'https://immunefi.com/public-api/bounties.json';
const CRYPTO_PRICE_TRAP_RE =
  /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|doge)\b.*(\$|\bprice\b|\breach\b|\babove\b|\bbelow\b)/i;

const TOOLS = [
  {
    name: 'get_polymarket_alpha',
    description:
      'Fetch live Polymarket structural bundle arbitrage, filtered non-crypto near-certainty velocity opportunities, and wide-spread market-making candidates.',
    inputSchema: {
      type: 'object',
      properties: {
        includeCryptoPriceBrackets: {
          type: 'boolean',
          description: 'Include volatile short-expiry crypto price brackets (default false — filtered out as short-gamma traps).',
        },
        limit: {
          type: 'number',
          description: 'Max items per category (default 8).',
        },
      },
    },
  },
  {
    name: 'get_verified_web3_bounties',
    description:
      'Fetch live active Web3 smart contract audit competitions and high-value bug bounties from Immunefi (spam-filtered).',
    inputSchema: {
      type: 'object',
      properties: {
        noKycOnly: {
          type: 'boolean',
          description: 'Return only No-KYC programs (default false).',
        },
        limit: {
          type: 'number',
          description: 'Max programs to return (default 10).',
        },
      },
    },
  },
  {
    name: 'get_x402_api_info',
    description:
      'Get Project Plus x402 Base Mainnet USDC pay-per-call API endpoints, pricing, and on-chain payment instructions.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function parsePrices(v) {
  try {
    const a = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(a) ? a.map(Number) : [];
  } catch {
    return [];
  }
}

async function fetchPolymarketAlpha({ includeCryptoPriceBrackets = false, limit = 8 } = {}) {
  const res = await fetch(GAMMA_EVENTS_URL, {
    headers: { 'User-Agent': 'ProjectPlus-MCP/1.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Gamma API HTTP ${res.status}`);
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

      if (m.endDate && liq >= 5000 && vol24 >= 2000) {
        if (!includeCryptoPriceBrackets && CRYPTO_PRICE_TRAP_RE.test(m.question || '')) continue;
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

async function fetchVerifiedBounties({ noKycOnly = false, limit = 10 } = {}) {
  const res = await fetch(IMMUNEFI_API, {
    headers: { 'User-Agent': 'ProjectPlus-MCP/1.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Immunefi API HTTP ${res.status}`);
  const list = await res.json();
  const filtered = list
    .filter((b) => !b.is_paused && !b.inviteOnly && (b.programType || []).includes('Smart Contract'))
    .filter((b) => (!noKycOnly ? true : !b.kyc))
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

  return {
    scannedAt: new Date().toISOString(),
    totalReturned: filtered.length,
    programs: filtered,
  };
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params } = req;
  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'project-plus-intel-mcp', version: '1.0.0' },
        },
      });
    }
    if (method === 'notifications/initialized') return;
    if (method === 'tools/list') {
      return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }
    if (method === 'tools/call') {
      const { name, arguments: args = {} } = params || {};
      let data;
      if (name === 'get_polymarket_alpha') {
        data = await fetchPolymarketAlpha(args);
      } else if (name === 'get_verified_web3_bounties') {
        data = await fetchVerifiedBounties(args);
      } else if (name === 'get_x402_api_info') {
        data = {
          protocol: 'x402 (HTTP 402 Payment Required)',
          network: 'Base Mainnet (eip155:8453)',
          asset: 'USDC (0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)',
          payTo: PAY_TO,
          pricePerCallUsdc: '0.01',
          supportDonationsWelcome: true,
        };
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
      return send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      });
    }
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch {
    // ignore malformed json lines
  }
});
