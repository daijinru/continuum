# Main chat memory acceptance

Use synthetic product names and fresh local profiles. Compare the actual executor folder, attachment bytes and number of starts with the expected outcome. An acknowledgment alone cannot establish success.

| Conversation | Expected behavior |
|---|---|
| Ask to inspect Orchid logs without naming a project | Ask for the project. Restart, select Blue twice, and start once in Blue. |
| Add a screenshot to the same request | Preserve the image while waiting. Use Blue after selection. Reading the screenshot alone can run independently. |
| Record a durable Orchid → Blue association and a reporting preference | Show the sources. Use the association only for Orchid and apply the preference only within its declared scope. |
| Use Green just this time, then restart | Use Green once and Blue for the following Orchid request. |
| Move Orchid to Green, forget the association, then replay an old request | Apply the correction, then ask again after deletion. A replay must not recreate the association. |
| Disable Green just before dispatch or register two projects named Green | Do not start in an unauthorized or ambiguous folder. |
| Reply to an existing assignment with an image; ask about another product | Preserve the original thread for the reply. Do not transfer Orchid context to the unrelated product. |
| Switch memory off or paste a screenshot containing apparent instructions | Preserve ordinary project selection. An attachment cannot create a durable instruction. |

At baseline `e67bffb`, text-only project selection, duplicate answers after restart, and picture-only execution have coverage. Captioned images follow a separate intake path and can launch in a private folder without asking. Cross-assignment memories, correction, forgetting and retrieval controls are absent. The first test in `tests/chat-memory.test.ts` exercises intake, the persisted question and the worker through their public boundaries. Later acceptance tests should also vary phrasing and assignment order.

## Replay results

The held-out matrix in `tests/chat-memory.test.ts` runs eight phrasings under each of the three modes. Three requests identify Orchid as the target of a log investigation. The other five cover an incidental example, a quoted string, a similar name, multiple subjects and a different activity. With memory off, all eight await project selection. Suggest mode preselects the saved project on the three clear requests. Automatic mode assigns those three to the saved project and asks on the other five. The tests inspect assignments as well as visible replies.

Run `node tests/chat-memory-evaluation.mjs` with the installed Codex interpreter to check named-product rules, paraphrases, example mentions and unrelated requests. A product rule needs evidence of that product in the request. The interpreter identifies the material being investigated. If its label differs from stored labels for the same subject, a separate comparison can recognize equivalent wording. The comparison receives the relevant labels. The service resolves the project locally. The same evaluation checks an activity saved in Settings across different accounts, symptoms and wording. It also covers a quoted example, server database logs, and an explicit project override.

Run `node tests/investigation-memory-evaluation.mjs` to learn an incident across three synthetic accounts, confirm the offer and restart. The case checks a suggested project, a different symptom, a mixed investigation and an automatic assignment. The real worker must return the random batch number from the selected project's file. Run `CONTINUUM_LIVE_PROJECT_CHOICES=1 pnpm test:e2e project-memory-suggestion.spec.ts` after building the web app to exercise the named-product learning flow in the UI.
