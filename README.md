# HydraDB Codex Plugin

Persistent, cross-session memory for [Codex](https://developers.openai.com/plugins/build/plugins),
powered by [HydraDB](https://hydradb.com).

It connects Codex to the hosted HydraDB MCP server at `https://mcp.hydradb.com`,
so Codex can search and recall saved notes and workspace docs and save new
memories with the MCP tools. Bundled skills cover recall, search, ingest, setup,
and diagnostics. This plugin ships no lifecycle hooks, so nothing runs
automatically at prompt time.

## Prerequisites

- Node.js >= 18 and npm
- A HydraDB account (API key + database) - [hydradb.com](https://hydradb.com)
- Codex

## Quick start

```bash
make bootstrap
export HYDRADB_API_KEY="your-api-key"
export HYDRADB_DATABASE="your-database"
```

`make bootstrap` also creates `config.json` in this folder. The plugin reads that file only when
`HYDRADB_PLUGIN_CONFIG` names it: `export HYDRADB_PLUGIN_CONFIG="$PWD/config.json"`.

Add a local marketplace entry in your project's `.agents/plugins/marketplace.json`
pointing at this folder, then enable the plugin in `.codex/config.toml`. See the
[Codex plugin docs](https://developers.openai.com/plugins/build/plugins) for the
current install flow.

## Configuration & usage

Config keys, environment overrides, capture/search/ingest modes, and the slash
commands are identical to the Claude Code plugin - see [docs/usage.md](docs/usage.md)
and `config.example.json`.

## HydraDB API

The plugin calls the HydraDB v2 API. For the API reference, see
[docs.hydradb.com/api-reference/v2](https://docs.hydradb.com/api-reference/v2).

## License

[Apache 2.0](LICENSE) - Copyright (c) 2026 HydraDB
