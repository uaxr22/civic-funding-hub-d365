# Campaign Finance Hub (Dynamics 365 / Dataverse)

A working Dynamics 365 model-driven app for a **fictitious** political finance regulator, the *Civic Funding Regulator (CFR)*. It is a practice build of the design in the case study doc. Every organisation, person, figure and threshold in it is made up.

[![CI](https://github.com/uaxr22/civic-funding-hub-d365/actions/workflows/ci.yml/badge.svg)](https://github.com/uaxr22/civic-funding-hub-d365/actions/workflows/ci.yml)

## What gets deployed

| Area | What is built in Dataverse |
| --- | --- |
| Solution | Publisher `cfr` (option prefix 10450), unmanaged solution `CampaignFinanceHub` |
| Tables | 14 custom tables (returns, donations, donors, loans, spend items, permissibility checks, sanctions, publication batches and records, rule configuration, mock register, reporting periods, elections, officer appointments) plus new columns on Account, Contact and Case |
| Choices | 19 global choices (return status, donor type, case category, ...) |
| UI | Main forms with sub-grids, default views, two custom forms (CFR Regulated Entity, CFR Case), and the **Campaign Finance Hub** model-driven app with its site map |
| Security | 7 security roles (Registration Officer, Case Officer, Investigator, Team Manager, Publication Officer, Read Only, System Admin) and a field security profile for investigation notes |
| Business rules | 9 C# plugins on 26 steps (see below) |
| Jobs | Late-return chasing and publication (redaction, approval, release, CSV export), run nightly by GitHub Actions |
| Data | Rule configuration, a mock electoral/company register, 2026 reporting periods, an election, and test parties, donors and returns |

### Plugins and the rules they enforce

| Plugin | Trigger | Rules |
| --- | --- | --- |
| `TransactionLockPlugin` | Pre Create/Update/Delete of donation, loan, spend item | BR-12: transactions on a submitted return are locked |
| `DonationRelevancePlugin` | Pre Create/Update of donation | BR-01: relevant only above £500; no future dates |
| `DonationAggregationPlugin` | Post Create/Update/Delete of donation | BR-02 to BR-04: adds up a donor's donations per entity per year and flags reportable ones (lower threshold for accounting units) |
| `PermissibilityCheckPlugin` | Async post Create of donation | BR-05 to BR-07: checks the mock register, records a check, opens a case if impermissible |
| `ReturnPrePlugin` | Pre Create/Update of return | BR-08, BR-09, BR-12 to BR-14: due dates, lock after submit, declaration and nil-return validation, late flag |
| `ReturnPostPlugin` | Post Update of return status | Opens a Return Review case; supersedes the previous version |
| `SpendTotalPlugin` | Post Create/Update/Delete of spend item | BR-10: totals spend, warns at 90%, opens a case above the limit |
| `PermissibilityOverridePlugin` | Pre/Post Update of check result | BR-17: override needs a reason; records who overrode it |
| `SanctionPlugin` | Pre Create/Update of sanction | BR-16: sanctions over £1,000 need a Team Manager to approve before issue |

Thresholds live in the **Rule Configuration** table with effective dates, so they can be changed without a code release.

## Repository layout

```
schema/cfh-schema.json        Single source of truth for tables, columns, choices, app, roles
deploy/cfh-engine.js          Idempotent deployment engine (Dataverse Web API); runs in Node or the browser
deploy/cli.js                 Node CLI used by GitHub Actions (service principal auth)
plugins/Cfh.Plugins           C# plugins (net462, strong-name signed)
plugins/Cfh.Plugins/Rules     Pure business rules, no SDK dependency
plugins/Cfh.Plugins.Tests     xUnit tests for the rules (+ schema consistency checks)
plugins/registration.json     Plugin types and steps to register
dist/Cfh.Plugins.dll          Built by CI on every push to main
tests/logic.test.js           Node tests for the engine's pure logic
.github/workflows             CI, Deploy to Dataverse, Scheduled regulatory jobs
docs/                         Setup and test guides
```

## CI/CD

- **CI** (every push and pull request): runs the Node tests, builds the signed plugin assembly, runs the xUnit tests, and commits the DLL to `dist/`.
- **Deploy to Dataverse** (manual): runs `deploy/cli.js` against your environment with a service principal. Choose `deploy-all`, `schema`, `ui`, `security`, `seed`, `seed-sample` or `plugins`.
- **Scheduled regulatory jobs** (nightly at 02:17 UTC): chases late returns, prepares publication batches, releases approved batches and uploads `public-register.csv` as an artifact.

Deploy and the scheduled jobs need four repository secrets. See [docs/SETUP.md](docs/SETUP.md).

## Deploying without a service principal

You can run the same engine from your browser, using your own Dynamics sign-in. See [docs/SETUP.md](docs/SETUP.md#option-b-deploy-from-your-browser).

## Testing

[docs/TESTING.md](docs/TESTING.md) walks through the main test cases in the app (TC-214 aggregation, TC-231 locking, TC-302 permissibility, TC-420 spending, TC-510 sanctions, TC-601 redaction).

## Not included

- **Power Pages portal** for external filers. The tables, roles and rules are ready for it, but the site itself is created in Power Pages design studio.
- **Business process flows**, **SLAs** and **unified routing**. These are configured in the maker portal and Customer Service admin centre.
- **Real register integrations.** `cfr_registerentry` is a mock register that the permissibility plugin reads.
- **Email sending.** The late-return job writes reminder notes and opens cases; it does not send email.
