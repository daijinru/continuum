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
