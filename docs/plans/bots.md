# Bots in Continuum

A Bot is a named role with editable notes and a CLI. An assignment owns work and a run records an attempt. Direct chats have their own folder and thread. The existing queue, restart handling and run log remain authoritative. No background Bot conversations run while idle.

1. [Bot profiles and direct chats](https://github.com/daijinru/continuum/issues/398). Verify isolation and resume after restart.
2. [Main chat delegation](https://github.com/daijinru/continuum/issues/399). Keep explicit and automatic routing separate from provider choice.
3. [Coordinated tasks](https://github.com/daijinru/continuum/issues/400). Support parallel tasks and ordered handoffs with one delivery.
4. [Limits and automation](https://github.com/daijinru/continuum/issues/401). Enforce limits at dispatch for direct and triggered work.

[Explicit handoffs](../../apps/api/src/bot-tasks.ts) keep the number of steps under user control. A worker reply never schedules more Bots. Daily thresholds use reported usage, so the run count provides a second control when a CLI omits token data. [Tests](../../tests/bots.test.ts) cover restarts, isolation, handoffs and limits.
