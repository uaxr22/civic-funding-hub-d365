# Test walkthrough

Run these tests in the **Campaign Finance Hub** app after the `deploy-all`, `plugins` and `seed-sample` steps have run. The test data is in the *Filing* area. Returns are numbered RET-000001 onwards: open them from Returns, and filter by entity and period.

| ID | Steps | Expected result |
| --- | --- | --- |
| TC-214-1 | Open the Forward Together Party **2026 Q2** return. Add a donation from **Harbour Holdings Ltd** of **£5,000.01**, received 20 May 2026. The seeded Q1 return already has £6,000 from the same donor. | Both donations show **Reportable = Yes** and **Donor Year Total = £11,000.01**. |
| TC-214-2 | Change the Q2 donation to **£5,000.00**. | Both donations go back to **Reportable = No**, and the total is £11,000.00. |
| TC-214-3 | Add a £6,000 donation from Harbour Holdings dated 20 Dec 2025. | It does not count towards 2026, and its own year total is £6,000. |
| BR-01 | Add a donation of **£500.00**. | **Relevant Donation = No**. £500.01 gives Yes. |
| TC-302-1 | Add a donation from **Old Mill Trading Ltd**, which is dissolved in the mock register. The check runs in the background, so wait a few seconds and refresh. | Permissibility = **Impermissible**. A Permissibility Check record exists, and an **Impermissible Donation** case is open with the return-by date. |
| BR-05 | Add a donation from **Maria Kent**, who is not on the mock electoral register. | Impermissible, with a case. A donation from **Alan Pierce** comes back Permissible. |
| BR-17 | Open the check for Maria Kent, set Result to **Overridden** without a reason, and save. | Blocked with a BR-17 message. Add a reason and it saves; *Overridden By* is set and the donation shows Overridden. |
| BR-13 | Set the Q2 return's status to **Submitted** without ticking *Declaration Accepted*. | Blocked: "You must accept the declaration...". |
| BR-14 | Tick *Nil Return* on a return that has donations, then submit it. | Blocked: "A nil return cannot contain transactions...". |
| TC-231 | Tick the declaration and set the status to **Submitted**. | Saves. *Submitted Date* is today, *Late* is Yes if it's past the due date, and a **Return Review** case appears in Cases. |
| TC-240 | On the submitted return, try to edit a donation's value, add a donation, and delete one. Then try to tick *Nil Return* on the return. | All are blocked with a BR-12 message. Changing the return status, for example to *Under Review*, still works. |
| TC-420 | Open the Clean Rivers Alliance spending return. Add spend items totalling £45,000, then take the total to £50,000.01. | *Spending Limit Warning* = Yes from £45,000 (90% of £50,000). A **Spending Over Limit** case opens above £50,000. |
| TC-510 | Add a Sanction of **£1,000.01** to any case and set its status to **Issued**. | Blocked until the sanction is Approved, and only a *CFR Team Manager* or System Administrator can approve it. A £1,000.00 sanction can be issued without approval. |
| TC-410 | Run *Scheduled regulatory jobs*, or `CFH.runLateReturns(schema)` in the browser. | Draft returns past their due date get *Late* = Yes, a reminder note and a **Late Submission** case. Returns 14 or more days late also get an Investigation case. |
| TC-601 / 602 | Set a return to **Accepted**, run `publication-prepare`, and open the new Publication Batch. | Records are created but are not public. Alan Pierce shows only the postcode **NV4**. Set the batch to **Approved** and run `publication-release`: the records become public and appear in `public-register.csv`. |
| Config | Add a Rule Configuration row `CENTRAL_REPORTING_THRESHOLD` = 7,500, effective from 1 Jan 2027. | 2026 donations keep the 11,000 threshold, and 2027 donations use 7,500. |

Automated tests: `npm test` checks the engine logic and `dotnet test plugins/Cfh.Plugins.Tests` checks the business rules. Both run in CI.
