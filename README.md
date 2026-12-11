# polymarket-web3-intel-mcp

[![polymarket-web3-intel-mcp MCP server](https://glama.ai/mcp/servers/tomyjong-001/polymarket-web3-intel-mcp/badges/score.svg)](https://glama.ai/mcp/servers/tomyjong-001/polymarket-web3-intel-mcp)

> **Zero-dependency Model Context Protocol (MCP) server & HTTP 402 (`x402`) Base USDC API** giving AI agents (Claude Desktop, Cursor, Windsurf, Antigravity) live access to:
> 1. **Polymarket Alpha Signals** — Multi-outcome `negRisk` structural bundle arbitrage, filtered non-crypto high-velocity near-certainty opportunities (automatically blocking volatile short-gamma crypto price traps), and wide-spread market-making candidates.
> 2. **Verified Web3 Security Bounties** — Live, spam-filtered smart contract audit competitions & bug bounties from Immunefi (170+ active programs).
> 3. **x402 Autonomous Payments** — Built-in HTTP 402 (`x402`) Base Mainnet USDC pay-per-call gateway for agent-to-agent monetization.

---

## Quick Start (MCP Server — Zero Dependencies)

Requires **Node.js 20+**. No API keys required.

```bash
git clone https://github.com/tomyjong-001/polymarket-web3-intel-mcp.git
cd polymarket-web3-intel-mcp
node ./bin/mcp.mjs
```

### Add to Claude Desktop / Cursor / Windsurf / Antigravity
Add to your `mcp_config.json` (or `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "polymarket-web3-intel": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/polymarket-web3-intel-mcp/bin/mcp.mjs"]
    }
  }
}
```

---

## Available MCP Tools

| Tool | Description |
| :--- | :--- |
| `get_polymarket_alpha` | Live Polymarket structural bundle arb (`YES` sum deviation), filtered near-certainty velocity yield (short-gamma crypto brackets excluded by default), and wide-spread MM markets. |
| `get_verified_web3_bounties` | Live active smart contract security bounties & audit competitions (filterable by `noKycOnly`). |
| `get_x402_api_info` | Discovery metadata for x402 Base Mainnet USDC pay-per-call endpoints. |

---

## Run Your Own x402 Base USDC Pay-Per-Call Server
Monetize live agent queries directly to your Base Mainnet wallet (`$0.01 USDC/call`, no KYC, no Stripe):

### Local Node.js
```bash
WALLET_ADDRESS=0xYourBaseAddress node ./src/x402_server.mjs
```

### Live Hosted x402 Edge Endpoint (Ready to Call Now)
* **Catalog:** `https://polymarket-web3-intel-x402.tomyjong001.workers.dev/`
* **Free Preview:** `https://polymarket-web3-intel-x402.tomyjong001.workers.dev/api/v1/preview`
* **Paid Polymarket Signals (`$0.01 Base USDC`):** `https://polymarket-web3-intel-x402.tomyjong001.workers.dev/api/v1/polymarket/signals`
* **Paid Verified Web3 Bounties (`$0.01 Base USDC`):** `https://polymarket-web3-intel-x402.tomyjong001.workers.dev/api/v1/bounties/verified`

### Deploy Your Own on Cloudflare Workers (100,000 Free Requests/Day)
```bash
cd cloudflare
npx wrangler deploy
```

---

## Support / Tips (Base / Ethereum / Polygon USDC)
If this MCP server saves you time or finds alpha, tips in USDC/ETH on Base, Ethereum, or Polygon are welcome:
`0x5EfC1e8cB9455585207F80Eb2f0d2C4E39e2ABA1`

## License
MIT
