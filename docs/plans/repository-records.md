# Repository knowledge handoff

A new contributor should be able to explain what happens to a pending approval when a project folder moves, find the historical reason, and run the regression that verifies the answer.

| Outcome | Decision and evidence |
| --- | --- |
| Historical evidence | Keep dated observations in [history](../history/) and record later regression evidence alongside the original finding. [Archive issue #284](https://github.com/daijinru/continuum/issues/284) |
| Behavior and verification | Use the [developer handoff](../development-handoff.md#find-the-implementation) to reach the implementation and executable tests. [Navigation issue #286](https://github.com/daijinru/continuum/issues/286) |
| Reference checks | Verify that a code-only rename breaks CI when an incoming documentation link still uses the old path. Also exercise a missing heading and its repair. |

The original November 20 specification is unavailable in the checkout. The [November 23 assessment](../history/2026-11-23-spec-assessment.md) preserves the requirements the assessors referenced.
