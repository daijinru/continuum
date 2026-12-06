# GitHub issue events

## Browser authorization

Continuum ships with the public client ID for [Continuum Workbench](https://github.com/apps/continuum-workbench), owned by `daijinru`. Users install this app on the repositories they choose.

The Mac starts GitHub's device flow and displays the user code. After authorization, it lists the app's installations visible to the user and their repositories. Continuum saves one renewable credential in macOS Keychain per GitHub user and app in this local profile. The manager applies the selected additions and removals. Each watch refers to the account and its repository installation, with its own cursor and subscriptions. Each sync verifies the selected repository still belongs to the installation. Removing repository access stops the read, including for public repositories. Stopping a watch drops its account reference and pauses its subscriptions. The account remains available to manage other watches, including after the last watch is stopped. The [account store](accounts.ts) serializes refreshes shared by concurrent watches. Users can also change or revoke the installation on GitHub.

For a separately distributed build, register a GitHub App under the maintainer's account, use the project's public homepage, enable Device Flow and expiring user tokens, disable webhooks and allow installation on any account. Request Issues read and the required Metadata read permission. Leave the callback URL empty. Set `CONTINUUM_GITHUB_CLIENT_ID` and `CONTINUUM_GITHUB_APP_SLUG` together on the local service to use that registration. The desktop flow uses the public client ID and installation slug. See [GitHub's device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-device-flow-to-generate-a-user-access-token) and the [authorization regression](../../../../../tests/github-device.test.ts).

## Event reads

On startup, Continuum upgrades early version-37 profiles before reading sources. It keeps the connection IDs used by Keychain, saved cursors, subscriptions and event decisions. Older decisions show the expected label only when their original rule revision is still available.

The Mac reads repository metadata to verify the stable repository ID, then pages through `GET /repos/{owner}/{repo}/issues/events`. Existing Keychain entries from earlier releases remain readable. Reauthorizing the same repository through the app replaces its credential while preserving its subscriptions and cursor. The provider emits label additions on issues. The [sample payload](issue-labeled.json) uses synthetic values and the same shape as the [GitHub labeled event](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types#labeled).

A null cursor establishes a baseline from the newest event. An empty cursor denotes a previously empty repository. On subsequent reads, compare source event IDs and read through the saved boundary. Return matching events oldest first, together with the new head. A missing boundary or a backlog beyond 100 pages raises a visible gap. A rate limit schedules a later read. Changed repository identity or lost access requires user attention.

To add another event, extend the metadata and decoder in [the provider](index.ts), add a sanitized fixture here, then run the [intake regression](../../../../../tests/connectors.test.ts). The [subscription intake](../intake.ts) owns decisions and commits the ordinary commission. [User setup](../../../../../README.md#start-an-investigation-from-a-github-label)
