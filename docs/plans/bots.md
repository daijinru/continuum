# Bots in Continuum

A Bot is a named role with editable notes and a CLI. An assignment owns work and a run records an attempt. Direct chats have their own folder and thread. The existing queue, restart handling and run log remain authoritative. No background Bot conversations run while idle.

1. [Bot profiles and direct chats](https://github.com/daijinru/continuum/issues/398). Verify isolation and resume after restart.
2. [Main chat delegation](https://github.com/daijinru/continuum/issues/399). Keep explicit and automatic routing separate from provider choice.
3. [Coordinated tasks](https://github.com/daijinru/continuum/issues/400). Support parallel tasks and ordered handoffs with one delivery.
4. [Limits and automation](https://github.com/daijinru/continuum/issues/401). Enforce limits at dispatch for direct and triggered work.

Open design question for later work: which decisions can safely be delegated between Bots? Keep collaboration explicit until the user can control the scope and cost of each step.
