# Workflow Party MCP Server (`wfp-mcp`)

Zero-dependency, strictly read-only stdio **Model Context Protocol (MCP)** server for `workflow-party`, built solely on Node.js (`>=20`) built-in ESM modules — no external npm packages required.

## Design Invariants

- **Single Source of Truth**: `mcp/server.mjs` imports and delegates directly to `scripts/market.mjs` (`loadCatalog`, `listPlugins`, `searchPlugins`, `normalizeCategory`, `doctorMarket`, `buildReport`) and `scripts/verify-artifacts.mjs` (`verifyAllDetailed`). Discovery ranking, 5-point data health checks, and three-way artifact trust-chain verification stay 100% identical to the CLI.
- **Strictly Read-Only (Zero Side Effects)**: Every tool is pure read-only — it never writes to `stats/` (including `queries.jsonl`, `downloads.json`, `events.jsonl`, `feedback.jsonl`, or `.ledger.lock`) and never mutates marketplace manifests or `provenance.json`.
- **Zero npm Dependencies**: Runs directly with `node mcp/server.mjs`, `npm run mcp`, or `wfp-mcp` (via `package.json` `bin`).
- **Dual Stdio Framing**: Speaks standard JSON-RPC 2.0 over stdio with both newline-delimited JSON (NDJSON) and UTF-8 byte-accurate `Content-Length` framing.

## Quick Configuration

Replace `/path/to/workflow-party` with your local repository path (or use `"command": "wfp-mcp"` if linked globally).

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "workflow-party": {
      "command": "node",
      "args": ["/path/to/workflow-party/mcp/server.mjs"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "workflow-party": {
      "command": "node",
      "args": ["/path/to/workflow-party/mcp/server.mjs"]
    }
  }
}
```

### ZCode (`~/.zcode/settings.json` / `.mcp.json`)

```json
{
  "mcpServers": {
    "workflow-party": {
      "command": "node",
      "args": ["/path/to/workflow-party/mcp/server.mjs"]
    }
  }
}
```

You can override the default marketplace repository root via `--root <path>` or `WFP_ROOT` (defaults to this repository root). Every tool also accepts an optional per-call `root` parameter (rejecting non-strings and `..` traversal segments).

## Exposed Tools (6, All Read-Only)

| Tool | Access | Parameters | Description |
| --- | --- | --- | --- |
| `wfp_market_list` | Read-only | `category?`, `bundled?`, `sort?`, `limit?`, `root?` | List marketplace plugins with optional normalized `category`, `bundled` filter, `sort` (`downloads` \| `name`), and `limit` with `total`/`truncated` accounting. |
| `wfp_market_search` | Read-only | `query`, `category?`, `tag?`, `limit?`, `root?` | Multi-term AND relevance search (`name > category > description` + IDF weighting via `market.mjs`) with optional `category`, `tag`, and `limit` filters. Does not write query logs. |
| `wfp_market_inspect` | Read-only | `name`, `root?` | Inspect one plugin by exact name: full metadata, version, `bundled`/`standalone` type, dual-manifest & source `plugin.json`, install guidance, and provenance verification status. |
| `wfp_market_doctor` | Read-only | `root?` | Run the 5-point marketplace data health check (`marketplace.manifest`, `downloads.key-coverage`, `ledger.rows-parsable`, `events.sequence`, `downloads.counts-vs-events`). |
| `wfp_market_verify` | Read-only | `root?` | Run three-way artifact trust-chain verification (`tgz` sha256 ↔ dual manifests ↔ `provenance.json`, plus bundled directory tree-hash when the source repo is present). |
| `wfp_market_report` | Read-only | `topN?`, `root?` | Build a read-only analytics summary: total downloads, leaderboard with share & version spread, zero-download listings, top search heat, 4-week trend, and ledger health. |

## CLI Flags & Protocol Coverage

- CLI flags: `wfp-mcp [--root <path>] [--version] [--help]` (or `npm run mcp`)
- JSON-RPC 2.0 / MCP methods: `initialize`, `notifications/initialized` (silent, no response), `ping`, `tools/list`, `tools/call`
- Error handling: malformed JSON returns `-32700`, unknown methods return `-32601`, unknown tools / unknown arguments / invalid values / missing plugins return structured `isError: true` payloads without crashing; stdin EOF exits cleanly with code `0`.
