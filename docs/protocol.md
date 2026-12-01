# Codex protocol record

**English** | [简体中文](protocol.zh-CN.md)

The verified baseline is `codex-cli 0.169.1`. The local CLI reported an active ChatGPT login. The original acceptance run also initialized the server, read the account, and completed a model turn.

```sh
codex --version
codex login status
codex app-server generate-ts --out packages/codex-adapter/generated
codex app-server generate-json-schema --out packages/codex-adapter/schema
pnpm typecheck
pnpm test
pnpm test:codex
```

The backend starts `codex app-server --stdio` using an argument array. The client sends `initialize` followed by `initialized` after success. RPC requests time out after 30 seconds. Process exit terminates outstanding client requests. Server-initiated requests use their own ID space. Approval responses preserve the original string or numeric ID type.

| Operation | Method and handling |
| --- | --- |
| Verify account | `account/read`. Inspect the returned account object. |
| Start or resume a thread | `thread/start` or `thread/resume`, followed by `turn/start`. |
| Deliver a reply or ask for material | For the OpenAI provider, `turn/start.outputSchema` carries the complete user-facing message and the question that must be answered before work can proceed. Live events and `thread/read` use the same run ID to decode the reply. Other providers use native questions or the existing final-line marker. |
| Status and evidence | `turn/started`, `thread/status/changed`, `turn/plan/updated`, `item/started`, `item/completed`, `turn/completed`. |
| One-time approval | `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`. Return `accept` or `decline`. |
| User input | `item/tool/requestUserInput`. Return answers keyed by the original question ID. Decline secret input or requests that cannot be fully displayed. |
| Withdraw a pending request | `serverRequest/resolved` closes the active local request. |
| Interrupt | `turn/interrupt`. Wait for the provider to report a final state. |
| Recover | `thread/read` with `includeTurns`. Match the original turn ID and backfill facts the provider can confirm. |

The locally generated types are the compile-time contract. After upgrading the CLI, regenerate the types and rerun the protocol and live task tests. The recorded live acceptance covered file-patch approval, thread continuation, final files, and briefing evidence. [OpenAI App Server documentation](https://learn.chatgpt.com/docs/app-server)
