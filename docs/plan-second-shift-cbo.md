# Plan: second shift on a day + 14-shift CBO (EBA 96.2)

Status: planned, start **after the index.html split** (other session, from Mon 14 Dec 2026).
Build in the test copy first, as usual.

## Why
EBA 96.2.1: 14 consecutive shifts → rostered off at least 32 hours at the home depot.
96.2.2: 32 hours off between shifts restarts the shift count.
With short cards on 12-hour turnarounds (e.g. 6-hour cards) you can fit 14 shifts into about
10 days, so the shift count can come before the 11-day count (96.1). CBO is due at the end of
the last shift, whichever comes first. Today the app holds one shift per day, so it can't see this.

"12 shifts in 14 days" (QR-wide rule; owner thought traincrew exempt, now describing how it works):
- Not the 32-hour rule (that's CBO only). The count runs from the last day off.
- Restarted by: BLP, SLP, annual leave, long service leave, carer's leave, family leave, MBO, CBO.
- NOT restarted by sick leave.
- Owner's worked example (Dec 2026, use as a test case): BLP day off Sun 29 Nov = day 1. Shifts 30 Nov,
  1 Dec 20:43 (finishes 2 Dec; 2 Dec BLP not worked), 3-9 Dec, family leave 10 Dec, 11 Dec, Sat 12 Dec 17:10,
  Sun 13 Dec BLP worked 14:40. Without the family leave on the 10th: Sun 13 Dec would be "day 15" (not
  allowed), and the Sat 12 Dec shift also runs past midnight into day 15 (not allowed). The family leave
  restarted the count, so both were fine. Owner: "It's complicated". Get the exact written wording
  (where the rule is published) before building, and check every reading against this example.
- Still to confirm with the owner: whether to add it (warning or rule), (a) 12 shifts in a row since
  the last day off or (b) 12 shifts within the 14 days after it, whether a sick day counts as a
  shift, and whether two shifts on one day count as two.

## Steps
1. **Shift editor**: "＋ Second shift this day" with its own start, finish and job (and type).
   Saved on the day (e.g. `S.days[ds].second = {start, end, job, type}`); Family Sync carries it.
2. **CBO count** (`cboDayCounts` / `cboOutlook`): count shifts as well as days. Both restart on
   a 32-hour break and on the leave that restarts 96.1. CBO due after day 11 **or** shift 14,
   from the end of that shift. Dashboard warning from shift 12 / day 9, calendar mark (D11 / S14),
   "If you work this day you'll be on CBO" note, the day panel and rule text (96.2).
3. **Pay and cycle**: second shift's hours in cycle hours, penalties, overtime, pay estimate and
   claims; shown in Pay History.
4. **Elsewhere**: calendar (.ics) export, shift-change alerts, Family Sync view, fridge label.
5. **Checks**: new `checks/expected.json` cases (two shifts on a day, 14 shifts in 10 days,
   32-hour restart) with `--update` once the owner agrees the numbers; tests in `tests/`.

---
Note: "📅 Add to Calendar" (.ics export, with "Only what's changed") was released on 13 Dec 2026.

---
Waiting on payroll (asked Dec 2026): annual leave on a rostered Saturday/Sunday that is a public holiday
(e.g. Sat 26 Dec 2026, Boxing Day). The app pays no 67.6 weekend penalty on a public holiday
(`calcPayProjection`: `if(lt==='al'&&!isPH&&(dow===6||dow===0))`). A payroll person first said "paid as
per normal annual leave on a Saturday" but wasn't sure. If confirmed: drop `!isPH` there, bump
`PAY_CALC_V`, and add a test (AL on a rostered weekend PH gets alSat/alSunHrs = master roster hours,
and calcChargeableDays for that day stays 0). Public holidays are already not charged to the leave balance.

---
Planned (after the split): automatic Google Calendar sync, owner only to start with.
- Owner's phone (the Admin / owner Google sign-in) gets "Connect Google Calendar" in the Add to Calendar
  window. Uses Google Identity Services (token client, browser only, no server, no secret) and the Google
  Calendar API with the calendar.app.created scope: the app creates its own "Shifts" calendar and only
  touches that one.
- Each change (shift edit, swap, leave, event, Family Sync update) re-syncs the next 2-4 weeks into that
  calendar: one event per day (id from the date), updated or deleted in place, so no doubles. Runs when
  the app is open; catches up on the next open.
- The Samsung Calendar widget then shows the week (Samsung Calendar shows Google calendars).
- Owner setup: a Google Cloud project, Calendar API on, OAuth consent screen in Testing with the owner
  as test user, a Web client ID for myshiftroster.app (and /test/). Client ID is public (fine in code).
- Privacy & security: say shifts go to your own Google Calendar when you connect it.
- Later, for everyone: Google verification of the scope, or keep the .ics file for others.
