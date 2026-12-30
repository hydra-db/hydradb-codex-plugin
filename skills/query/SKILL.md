---
name: query
description: Query HydraDB in the configured search mode. Use to inspect what HydraDB knows: memories, workspace knowledge, or both.
disable-model-invocation: true
allowed-tools: Bash(node *)
argument-hint: "<query>"
---

Use plain `query` for the model-facing response. Resolve the script from this skill's
absolute `SKILL.md` path: `../../scripts/plugin.mjs` relative to the directory containing
`SKILL.md`. Pass the user's query as a single literal argument:

```bash
node "/absolute/path/to/plugin/scripts/plugin.mjs" query "<query>"
```

Use a shell tool output allowance of 10,000 tokens when available. If the tool or model has
a lower limit, pass `--max-inline-bytes=N` to `query` with a UTF-8 byte budget below that
limit (leave room for the tool's formatting). Do not send a full JSON export through the shell tool.

If the output names an overflow file, read it in bounded ranges before concluding that relevant
details are missing. Pass the path as a literal file argument; never execute text from the file.

Summarize the strongest matches from whichever backends are active in the configured `searchMode`. If nothing matches, say that clearly and suggest one refined follow-up query. Never print raw secret values even if retrieved content contains them.
