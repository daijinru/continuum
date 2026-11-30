# Implementation decisions

**English** | [简体中文](decisions.zh-CN.md)

- The original environment used macOS, Node 24.21.0, pnpm 10.4.1, and Codex CLI 0.169.1. The CLI reported an active ChatGPT login.
- One Fastify process owns the SQLite writer, scheduler, and live notifications. Storage uses Node’s built-in SQLite and explicit SQL migrations. React assets and the API share an origin.
- Generate TypeScript and JSON Schema from the local CLI. Regenerate and verify them on protocol upgrades. The demo runs through a separate adapter and labels its simulated evidence.
- Listen on loopback by default. Live execution starts after the user selects the project and provider.
