# Repository knowledge handoff

A new contributor should be able to explain what happens to a pending approval when a project folder moves, find the historical reason, and run the regression that verifies the answer.

| Outcome | Decision and evidence |
| --- | --- |
| Historical evidence | Keep dated observations in [history](../history/) and record later regression evidence alongside the original finding. [Archive issue #284](https://github.com/daijinru/continuum/issues/284) |
| Behavior and verification | Use the [developer handoff](../development-handoff.md#find-the-implementation) to reach the implementation and executable tests. [Navigation issue #286](https://github.com/daijinru/continuum/issues/286) |
| Reference checks | Every PR checks incoming links from all tracked Markdown. The [regression fixture](../../tests/doc-links.sh) verifies a code-only rename, a changed heading and both repairs. [Verification and CI results in issue #288](https://github.com/daijinru/continuum/issues/288) |

The original November 20 specification is unavailable in the checkout. The [November 23 assessment](../history/2026-11-23-spec-assessment.md) preserves the requirements the assessors referenced.
