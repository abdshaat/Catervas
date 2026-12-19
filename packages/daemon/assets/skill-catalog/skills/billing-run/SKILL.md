---
name: billing-run
description: Turn a period's approved hours, reached milestones, retainers and rebillable costs into draft client invoices for an agency or consultancy, and check the time records against the books before anything is sent. Use when the user asks to "do the billing", "invoice the clients", "draft this month's invoices", "what can we bill", or at the end of a week or month for a firm that bills for time, fixed fees or retainers.
license: MIT
---

# Billing run

A firm that sells time loses money in three quiet ways: hours that are worked but never billed, invoices that go out late, and invoices that go out wrong and come back. A billing run is the routine that turns everything billable in a period into correct draft invoices, on time, with the gaps named.

Nothing is sent by this skill. You prepare drafts and a short report, and the person sends.

## 1. Know how each client is billed

Read the firm's record of clients, rates and billing terms. In a Catervas workspace this is usually a table in a page such as "Clients and billing terms"; if none exists, offer to make one with these columns: client, contact for invoices, billing model (hourly, fixed fee, retainer, milestone, mixed), rates per role or person, retainer amount and what it covers, payment terms (for example 30 days), purchase order number if the client needs one, currency, tax or VAT treatment, and mark-up on rebilled costs.

Ask for anything missing before you draft. A guessed rate is worse than a late invoice.

## 2. Gather what is billable for the period

Pull from the time app (such as Harvest), the ledger (such as QuickBooks or Xero) or exported files:

- **Hourly work:** approved billable entries for the period, by client, project, person, task and rate.
- **Fixed fees and milestones:** which milestones were reached, with the evidence (a sign-off, a delivered file, a date in the contract).
- **Retainers:** the fee for the coming period, plus any hours above what the retainer covers, if the contract bills overage.
- **Rebillable costs:** media, printing, freelancers, travel and other costs paid for the client, with receipts and the agreed mark-up. See the skill pass-through-costs for how they are presented.
- **Already invoiced:** invoices issued in the period, so nothing is billed twice.

## 3. Check before you draft

Compare the sources and list every exception rather than silently fixing it:

| Check | What to look for |
| --- | --- |
| Unapproved or missing time | People with fewer hours than expected for the period, entries still waiting for approval, entries with no project |
| Wrong project or client | Billable time on internal projects, or on a client whose project is closed |
| Wrong rate | A rate in the time app that differs from the contract |
| Over budget | Fixed-fee or capped projects where hours have passed the budget; these are not billed above the cap without the person's word |
| Not billable | Hours marked non-billable on a project that bills hourly, or billable on a fixed-fee project |
| Already billed | Entries or costs that appear on an earlier invoice |
| Books and time app disagree | Invoices in the time app that are missing in the ledger, or with a different amount. Many links between time apps and ledgers copy invoices one way only and do not carry later edits |

## 4. Draft the invoices

One draft per client (or per project when the client asks for that). Each draft carries:

- the client's legal name, invoice contact, purchase order number and the period it covers;
- one line per role, person, milestone or cost type, with quantity, rate and amount, in the wording the client is used to;
- retainers billed ahead for the next period, and overage billed for the last one, on separate lines;
- tax or VAT as the client's terms say, and the payment terms and due date;
- a note of anything unusual (a discount, a write-off, a partial milestone) so the person can see it before sending.

Create them as drafts in the ledger or time app when a connector allows drafts; otherwise as a page or document the person can copy from. Never mark an invoice as sent.

## 5. Report

Give the person a short summary:

- total to be billed, by client, compared with the last period;
- the exceptions from step 3, each with what you need from them;
- unbilled hours you held back and why (over budget, unapproved, unclear client);
- invoices that are ready to send, and which need a decision first.

Record the run (date, period, totals, exceptions) on a page, so the next run can check that every held-back item was dealt with.

## Good practice

- Invoice promptly: an invoice that goes out late is paid late.
- Send to the right person with the client's order number; these are the most common reasons a client holds an invoice.
- Keep the wording of lines stable from month to month; a client checks a familiar invoice faster.
- Hand questions about tax treatment, revenue timing or write-offs to the person's accountant with the figures ready.
