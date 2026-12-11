import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { JsonRpcProvider, Interface } from 'ethers';

const PORT = Number(process.env.X402_PORT || 4020);
const PAY_TO = (process.env.WALLET_ADDRESS || '0x5EfC1e8cB9455585207F80Eb2f0d2C4E39e2ABA1').toLowerCase();
const BASE_RPC = process.env.BASE_RPC_URL || 'https://mainnet.base.org';
const BASE_USDC = (process.env.BASE_USDC_ADDRESS || '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913').toLowerCase();

const DATA_DIR = path.resolve(process.cwd(), 'data');
const RECEIPTS_PATH = path.resolve(process.cwd(), 'ledger', 'x402_receipts.json');

const ERC20_IFACE = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const provider = new JsonRpcProvider(BASE_RPC);

// Pricing in USDC atomic units (6 decimals): 10000 = $0.01 USDC
const ROUTES = {
  '/api/v1/polymarket/signals': {
    priceUsdc: '0.01',
    minAtomic: 10_000n,
    description: 'Live Polymarket structural bundle arb, filtered non-crypto velocity signals & wide-spread MM candidates',
    dataFile: 'poly_signals.json',
  },
  '/api/v1/audits/active': {
    priceUsdc: '0.01',
    minAtomic: 10_000n,
    description: 'Escrow-verified Web3 audit contests & bug bounties (Immunefi, Cantina, HackenProof, Superteam Earn)',
    dataFile: 'audits.json',
  },
  '/api/v1/prizes/global': {
    priceUsdc: '0.01',
    minAtomic: 10_000n,
    description: 'Global multi-platform active crypto & security prize feed',
    dataFile: 'global_prizes.json',
  },
};

function loadUsedReceipts() {
  if (!fs.existsSync(RECEIPTS_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(RECEIPTS_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveUsedReceipt(txHash, info) {
  fs.mkdirSync(path.dirname(RECEIPTS_PATH), { recursive: true });
  const map = loadUsedReceipts();
  map[txHash.toLowerCase()] = { usedAt: new Date().toISOString(), ...info };
  fs.writeFileSync(RECEIPTS_PATH, JSON.stringify(map, null, 2), 'utf8');
}

async function verifyBaseUsdcPayment(txHash, minAtomic) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return { ok: false, reason: 'Invalid Base transaction hash format' };
  }
  const used = loadUsedReceipts();
  if (used[txHash.toLowerCase()]) {
    return { ok: false, reason: 'Payment txHash already consumed' };
  }
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1) {
    return { ok: false, reason: 'Transaction not found or failed on Base mainnet' };
  }
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== BASE_USDC) continue;
    try {
      const parsed = ERC20_IFACE.parseLog({ topics: log.topics, data: log.data });
      if (
        parsed?.name === 'Transfer' &&
        parsed.args.to.toLowerCase() === PAY_TO &&
        parsed.args.value >= minAtomic
      ) {
        return {
          ok: true,
          payer: parsed.args.from,
          amountAtomic: parsed.args.value.toString(),
          blockNumber: receipt.blockNumber,
        };
      }
    } catch {
      // ignore non-Transfer logs
    }
  }
  return { ok: false, reason: `No Base USDC Transfer >= ${minAtomic} atomic units to ${PAY_TO}` };
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    ...extraHeaders,
  });
  res.end(payload);
}

function loadDataFile(filename) {
  const full = path.join(DATA_DIR, filename);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  if (pathname === '/' || pathname === '/health') {
    return sendJson(res, 200, {
      service: 'Project Plus — Autonomous x402 Intelligence API',
      network: 'base-mainnet (eip155:8453)',
      asset: `USDC (${BASE_USDC})`,
      payTo: PAY_TO,
      protocol: 'HTTP 402 (send Base USDC transfer txHash in X-PAYMENT-TX header)',
      endpoints: Object.entries(ROUTES).map(([route, cfg]) => ({
        route,
        priceUsdc: cfg.priceUsdc,
        description: cfg.description,
      })),
    });
  }

  const routeCfg = ROUTES[pathname];
  if (!routeCfg) {
    return sendJson(res, 404, { error: 'Not Found', catalog: '/' });
  }

  const txHash = (req.headers['x-payment-tx'] || '').toString().trim();
  if (!txHash) {
    return sendJson(
      res,
      402,
      {
        error: 'Payment Required',
        x402Version: 1,
        accepts: [
          {
            scheme: 'exact-base-usdc',
            network: 'eip155:8453',
            asset: BASE_USDC,
            payTo: PAY_TO,
            maxAmountRequired: routeCfg.minAtomic.toString(),
            priceUsdc: routeCfg.priceUsdc,
            resource: pathname,
            description: routeCfg.description,
          },
        ],
        instructions: `Send >= ${routeCfg.priceUsdc} USDC on Base Mainnet to ${PAY_TO}, then retry with header 'X-PAYMENT-TX: <txHash>'.`,
      },
      { 'X-Payment-Required': `base-usdc:${routeCfg.priceUsdc}:${PAY_TO}` }
    );
  }

  try {
    const check = await verifyBaseUsdcPayment(txHash, routeCfg.minAtomic);
    if (!check.ok) {
      return sendJson(res, 402, { error: 'Payment Verification Failed', reason: check.reason });
    }
    const data = loadDataFile(routeCfg.dataFile);
    if (!data) {
      return sendJson(res, 503, { error: 'Data feed not yet populated' });
    }
    saveUsedReceipt(txHash, { route: pathname, payer: check.payer, amountAtomic: check.amountAtomic });
    return sendJson(res, 200, {
      paid: true,
      receipt: { txHash, payer: check.payer, amountAtomic: check.amountAtomic },
      data,
    });
  } catch (err) {
    return sendJson(res, 500, { error: 'Verification error', message: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`[x402 API] Listening on http://127.0.0.1:${PORT} | PayTo: ${PAY_TO} (Base USDC)`);
});
