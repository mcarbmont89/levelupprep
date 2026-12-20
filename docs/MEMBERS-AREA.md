# Level Up Prep members area (Cloudflare Worker + D1)

The Prep site and its members area run on one Cloudflare Worker, with **its own D1 database** (`prep-db`), separate from
Level Up Hoops Academy. The code reuses the Hoops members area (branch `private-area-backend` of `levelup-hoops-academy`):
same accounts, sessions, password hashing, roles, same-origin checks, response format and page building blocks.
What differs is the model: Prep is a school program (interest list, application, admission, yearly enrollment, tuition,
daily attendance, weekly academic checks), not monthly plans with per-session booking.

```
worker.js                 /api/v1/* and /api/prep/inquiries to the API, the rest to static pages
api/
  rules.js                application lifecycle, what is needed to submit or enroll, balances, attendance rate (pure functions)
  auth.js http.js crypto.js   copied from the Hoops API (cookie renamed prep_session, roles parent/staff/admin)
  routes-public.js        school years, calendar, website interest forms
  routes-parent.js        family, students, applications, enrollment, attendance and checks for their own student
  routes-staff.js         roster, daily attendance (academics, study hall, training), weekly academic checks
  routes-admin.js         applications pipeline and decisions, families, staff invites, school years, calendar, news, interest list
  routes-finance.js       owner only: tuition, payments, balances
migrations/               schema (0001) and starting data: 2027–28 and 2028–29 school years (0002)
members/                  the members pages, one vanilla JS app
test/                     27 tests, `npm test`, no network
scripts/setup-cloudflare.mjs  first deploy in one command
scripts/smoke.mjs         end-to-end check against a running Worker
```

## First deploy (once)

From the repo folder, logged in to the Cloudflare account that will host levelupprep.org:

```bash
npm run setup
```

It creates `prep-db`, binds it in `wrangler.jsonc`, applies the migrations, builds, deploys, and prints a one-time setup code.
Open `https://<site>/members/join/?setup`, create the owner account (the only one that sees money), then
`npx wrangler secret delete BOOTSTRAP_TOKEN`.

Optional secrets and vars:

| Name | What for |
|---|---|
| `RESEND_API_KEY` (secret) | Password reset emails and a notification for each interest form. Same Resend account as Hoops works. |
| `MAIL_FROM` (var) | Sender, default `Level Up Prep <noreply@levelupprep.org>`. The domain must be verified in Resend. |
| `INQUIRY_EMAIL` (var) | Who gets interest form notifications, default `amy@levelupprep.org`. |

Until the database is bound, the site works as before and `/members/` shows "Coming soon".

## Who sees what

| Role | How they get in | Sees |
|---|---|---|
| Parent | creates an account at `/members/#/register` | only their family: students, applications (without internal notes), enrollment, attendance, academic checks, their own tuition balance, news for families |
| Staff (teachers, coaches, study hall) | invitation link from Settings | enrolled students' names, grade, program and team; attendance and academic checks. No money, no applications, no family contacts |
| Admin | the owner, or another admin | everything in the office pages |
| Owner | the admin created with the setup code | also Money: tuition per school year and per student, payments, balances, CSV |

## Application lifecycle (enforced by the server)

```
draft ──family submits──▶ submitted ──office──▶ assessment ──office──▶ accepted ──family confirms (or office enrolls in person)──▶ enrolled
                                     └─────────────────────────────────▶ waitlisted / declined
family can withdraw any time before enrolled; office can reopen a declined application
```

- One live application per student per school year. Only drafts can be edited by the family.
- Submitting needs: applications open for that year, the student's date of birth and current grade, an entry grade the year accepts, academic and basketball goals.
- Confirming a place needs the waiver signed and an emergency contact. Two clicks, or the family and the office at the same time, create one enrollment.
- Tuition is copied from the school year when the student enrolls; later changes don't touch existing enrollments. The owner can adjust one student (scholarship, sibling).
- Every decision, enrollment, payment and tuition change is written to `audit_log`.

## Website forms

The home page, the admissions page and the Prep page on the Hoops site already post to `/api/prep/inquiries`, and **no backend
answered that path before** (the forms showed an error). This Worker now saves them to the interest list, with the form's
`Idempotency-Key` as receipt (a double click saves one row), a honeypot, and 10 submissions per 15 minutes per address.
When a family creates an account with the same email and submits an application, their interest entry moves to "applied".

The Prep page on the Hoops site (`leveluphoopsacademy.com/prep/`) posts to its own domain, so it still needs a small change there:
point its form at `https://levelupprep.org/api/prep/inquiries`. That origin is already allowed (CORS; change the list with the `INQUIRY_ORIGINS` var).

## Tuition: payment plans and bank transfers

Tuition is large and usually paid in installments by bank transfer, so money is only counted once someone sees it in the bank.

- **Payment plan** (Money > student > "Set a payment plan"): the dates and amounts the family agreed to, deposit included.
  "Fill in" splits the tuition into N monthly installments; each row can be edited. The plan must add up to the tuition.
  Received money covers installments in date order: each one is paid, part paid, upcoming or **overdue** (its date passed).
- **Bank transfers start as "Waiting for the bank"**. They do not lower the balance, and the family sees them as "Being checked".
  Someone with money access confirms each one on the Money page: **Received in bank** (with the date it arrived) or
  **Not received** (it never counts and the family no longer sees it). Tick "I already see it in the bank" when recording
  a transfer that is already there. Cash, checks, card at the desk, provider funding and assistance count at once.
- Money page: transfers to confirm, overdue installments, and per student whether there is a plan and what is next.
- API (money access only): `PUT /finance/enrollments/:id/plan`, `POST /finance/payments/:id/confirm` `{received, receivedOn?, note?}`,
  `GET /finance/pending`. Every change is in the audit log with who did it.

## The owner's CRM

The CRM (`quailabs/levelup-crm`, another Worker in the same Cloudflare account) reads this area through a service binding:
`GET /api/v1/hub/snapshot` with `Authorization: Bearer <HUB_TOKEN>` returns families, students, applications, enrollments
with tuition balance (received money only, plus what waits for the bank), payments with their status, payment plans with
where each installment stands, and the interest list, read-only. It is off until `npx wrangler secret put HUB_TOKEN` (the same
value goes into the CRM). No cookie session; never returns passwords, internal admissions notes, attendance or academic checks.
Families and interest-list entries carry `attribution` (first and last visit: UTM tags, ad click id, referrer, landing page), saved by `attribution.js` on the public pages and sent with the interest forms and the sign-up page.

## Testing

```bash
npm test                                   # 31 tests, a few seconds
npx wrangler d1 migrations apply prep-db --local
npx wrangler dev --local                   # needs the d1_databases block that setup writes
BASE_URL=http://localhost:8787 BOOTSTRAP_TOKEN=... node scripts/smoke.mjs
```

## Not built yet / to confirm with Andy

- Real dates of the 2027–28 school year and tuition (placeholders: Aug 9, 2027 to May 26, 2028, tuition unset). The admissions page says Fall 2027, the home page says "Enrolling 2028": both years exist, only 2027–28 is open.
- Official waiver wording (the page shows a short summary and stores the signed name and date).
- Online tuition payments (Stripe, ideally ACH bank debit for the large amounts) as an option per installment. Today the owner records cash, check, card at the desk, bank transfer (confirmed when it is in the bank), education provider funding and assistance.
- Families reporting "I sent a transfer" themselves, with the reference, so the office only has to confirm it.
- Sync of the interest list and families to Carlos Dominguez's CRM.
- Email confirmation on sign-up, emails to families when a decision is made.
- A shared login with the Hoops members area for families in both programs (today: two accounts, same email allowed).
