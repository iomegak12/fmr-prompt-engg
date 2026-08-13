# UI/UX Design Brief
## PortGate — Customer Portfolio Holdings Dashboard, Release 1 (MVP)

---

## 1. Document Control

| Field | Detail |
|---|---|
| Document Title | UI/UX Design Brief — PortGate Customer Portfolio Holdings Dashboard |
| Release | R1 (MVP / Pilot) |
| Version | 1.0 |
| Author | Ramkumar, Technical Architect |
| Date | 13-Aug-2026 |
| Audience | UI/UX Design Team |
| Source Documents | BRD R1 v1.0 (12-Aug-2026); HLD R1 v1.0 (13-Aug-2026); reference screenshot supplied by the architect |
| Companion | `UIUX_Short_Prompt_PortGate_R1.md` — condensed single-paragraph version of this brief |

---

## 2. Engagement

Design hi-fidelity mock UIs for **PortGate R1**: a read-only, responsive web dashboard on which
an Indian retail investor views equity and ETF holdings held in a demat account, together with
FIFO cost basis and unrealised profit or loss.

Pilot release. Synthetic data. Under 50 users. On-premise, India. Web only — native mobile is
Phase 2.

**Every region specified below carries a BRD reference. Anything without a BRD reference is out
of scope — do not design it.** Section 12 lists what must *not* appear, and that list is as
binding as the requirements themselves.

---

## 3. Persona and Tone

The user is a **retail investor**, not a financial professional. They open this once or twice a
day to answer three questions:

1. What am I worth today?
2. What did I pay?
3. Am I up or down?

Everything else is secondary. The tone is calm, trustworthy and uncluttered — bank-grade
credibility without density or jargon.

A reference screenshot has been supplied: a B2B sales-operations console. **Inherit its visual
language only — colour, typography, card styling, spacing and shadow treatment. Do not inherit
its layout or its density.**

The reference has roughly thirty data regions serving a power user who lives in the tool all
day. PortGate's dashboard has seven regions serving someone who glances at it. Reproducing the
reference density would work directly against the persona. **Target approximately half the
information density of the reference.**

---

## 4. Design Tokens

Colour values below were **sampled by eye** from the reference image. Verify them against the
source file and correct before publishing the token sheet.

### 4.1 Colour

| Token | Approx. value | Applied to |
|---|---|---|
| Brand deep teal | `#15616B` | Sidebar rail, primary buttons, active states |
| Brand accent crimson | `#B02A30` | Thin left edge on the sidebar rail only — an accent, not a UI colour |
| Page background | `#F2F6F9` | Application canvas |
| Surface | `#FFFFFF` | All cards |
| Positive | `#0E7C74` | Gains, upward movement |
| Negative | `#D2434B` | Losses, downward movement |
| Attention | `#C7A02E` | Stale-data banner, tooltips, callouts |
| Text primary | `#33475B` | Headings, values |
| Text muted | `#8FA0B0` | Labels, captions, metadata |
| Hairline | `#E4EBF1` | Dividers, card borders, table rules |
| Icon tint | `#E8F2F3` | Circular backgrounds behind card icons |

### 4.2 Typography

A single humanist sans throughout. Scale:

| Role | Size | Weight |
|---|---|---|
| Page title | 22–24px | Semibold |
| Section heading | 15–16px | Semibold |
| KPI numeral | 30–34px | Semibold |
| Card numeral | 24–26px | Semibold |
| Body / table | 13–14px | Regular |
| Label | 12–13px | Regular, muted |
| Micro-caption | 11px | Regular, muted |

**Pattern from the reference worth keeping:** a large numeral with a small muted label directly
beneath it. Applied consistently, this carries most of the visual identity.

### 4.3 Form

8px base spacing unit. Card padding 20–24px. Gap between cards 16–20px. Gap between sections
28–32px.

Radius: cards 10px, small tiles 8px, status pills 4px, buttons 6px.

**One soft shadow only** — approximately `0 1px 3px rgba(20,50,70,0.06)` — paired with a 1px
hairline border. No heavy shadows, no layered shadows, no glows.

### 4.4 Number formatting — mandatory

**Indian digit grouping throughout: ₹12,45,680.50 — not ₹1,245,680.50.**

Money and percentages to two decimal places. Quantities as whole units. Dates as `DD-MMM-YYYY`
(e.g. 13-Aug-2026).

---

## 5. Navigation Chrome

A **slim teal sidebar rail** carrying the PortGate mark, a Dashboard item and Logout.
**Collapsed by default.**

Fix the expanded width now — suggested 200px expanded, 72px collapsed — so that holdings-grid
column widths do not need redesigning later.

**Three states required:** collapsed, expanded, mobile off-canvas.

> **Architect's note, for your consideration.** An icon-only permanently-fixed rail with Logout
> moved to the top bar would reduce this to a single state and remove an expand affordance that
> reveals only two items. Raised as a recommendation, not a mandate — the client has chosen the
> collapsible rail. If you agree with the simplification, propose it rather than applying it.

---

## 6. Gain and Loss Treatment — Mandatory Rule

Teal-green for gain, crimson for loss, **always paired with an explicit `+` / `−` sign and a
directional arrow. Never colour alone.**

Two reasons, both non-negotiable:

1. Roughly 8% of Indian males have red-green colour vision deficiency. On a screen whose entire
   purpose is distinguishing gains from losses, colour-only encoding fails the primary task for
   that group.
2. These same values are exported to CSV (FR-29), where colour does not exist. A negative rupee
   figure without a minus sign is genuinely ambiguous.

This rule applies in the summary band, the holdings grid, the security detail modal and the
gainers/losers panel — without exception. *(FR-05)*

---

## 7. Screen 1 — Login

A centred card on the page background, optionally with a full-height teal panel to its left
carrying the brand.

| Element | Notes | Ref |
|---|---|---|
| PortGate brand mark | — | — |
| Username field | — | NFR-07 |
| Password field | — | NFR-07 |
| Sign in button | Primary teal, full width of the card | — |
| Environment tag | Small muted caption: "Pilot environment — synthetic data" | DR-05 |

**Do not design:** forgot-password, registration, social sign-in, remember-me, or two-factor
authentication. R1 is password-only (NFR-07) and customer onboarding is out of scope (AS-07).

**States required**

| State | Treatment |
|---|---|
| Default | — |
| Invalid credentials | Inline crimson message above or below the fields; both fields retained, password cleared |
| Session expired | Neutral or attention-coloured informational message above the form: "Your session ended after 5 minutes of inactivity. Please sign in again." |

---

## 8. Screen 2 — Portfolio Dashboard

The primary screen. Seven regions, top to bottom.

### 8.1 Top bar

Page title "My Portfolio", greeting line "Hi <Customer Name>", a prominent **As-Of date chip**,
a free-text search input, and the customer name with logout.

The As-Of chip is not decoration. DR-17 requires it visible on every screen, and DR-18 forbids
the product from implying live or intraday data. Design it as a first-class element, not a
timestamp in the footer.

### 8.2 Stale-data banner — conditional

A full-width attention-coloured banner directly beneath the top bar, stating that data is not
current and giving the effective As-Of date.

It must be impossible to miss, and it must **not** block access to the dashboard beneath it.

*(FR-32 to FR-36 — five Must-priority requirements, and SU-03 makes demonstrating this flow an
explicit acceptance criterion. This banner will be shown to the business owner deliberately.)*

### 8.3 Summary band

Four tiles across, separated by vertical hairlines in the reference's style:

| Tile | Content | Ref |
|---|---|---|
| Total Current Value | Large ₹ numeral | FR-01 |
| Total Invested Cost | Large ₹ numeral | FR-02 |
| Total Unrealised Gain / Loss | Large ₹ numeral — signed, arrowed, coloured | FR-03, FR-05 |
| As Of | Date | FR-04 |

Beneath the band, a conditional muted note: *"N holdings excluded from totals — price
unavailable."* *(BR-12)*

**Do not design** gain/loss percentage, day's change, XIRR or benchmark comparison in this band.
All four are explicitly excluded by FR-06, OOS-13 and OOS-14.

### 8.4 Portfolio value trend — full width

A line chart of total portfolio value over time. Default window: last 90 days. *(FR-24)*

> **Critical.** This chart is empty on day one and becomes meaningful only after roughly 30
> daily data points accumulate. FR-26 requires a designed empty/insufficient-data state, and the
> project risk register (RSK-03) flags that an unstyled empty chart will be read as a defect.
> **Design the empty state as deliberately as the populated one** — an explanatory illustration
> or message, not a blank rectangle.

Placement note: this sits directly under the summary band, mirroring the reference's main-chart
rhythm. If you judge the empty state too prominent in that position, **propose** moving it below
the holdings grid — flag it, do not move it silently.

### 8.5 Holdings grid — left column, approx. 68% width

Grouped into exactly two expandable groups: **Equity** and **ETF**. Group headers show the group
name, holding count and group value. Grouping is fixed — not user-configurable. *(FR-07, FR-08)*

Default columns only. Full detail lives in the modal. *(FR-09, FR-10)*

| Security Name | Quantity | Current Value | Unrealised P&L (₹) |
|---|---|---|---|

Every row is clickable and opens the security detail modal. *(FR-11)*

Must render up to **200 holdings** without degradation *(FR-12)* — specify a scrollable region
with sticky group headers rather than pagination.

Free-text search filters the grid live on security name, trading symbol and ISIN, with no page
reload. *(FR-19, FR-20)*

A **CSV export** control sits in the grid header. *(FR-28)*

**Do not design** column sorting, gain/loss filters, sector filters, saved views, or a
configurable grouping control. All excluded by FR-08, FR-21 and OOS-12.

### 8.6 Insight column — right, approx. 32% width

Three stacked cards:

| Card | Content | Ref |
|---|---|---|
| Asset allocation | Donut, split by asset class (Equity vs ETF), by current value | FR-22 |
| Sector allocation | Split by sector, including an **"Unclassified"** slice for securities with no sector | FR-23, FR-27 |
| Top gainers / losers | Two ranked lists — top 5 and bottom 5 holdings by unrealised P&L % | FR-25 |

Note for the gainers/losers panel: where a portfolio holds fewer than ten securities, the same
holding may legitimately appear in both lists. Design so that this reads as intentional, not as
a bug — for example, by labelling the lists clearly and keeping them visually adjacent.

### 8.7 Footer

As-Of date restated, and the synthetic-data environment tag.

---

## 9. Screen 3 — Security Detail Modal

Opened by clicking any holdings-grid row. *(FR-13)*

**Header** — security name, trading symbol, ISIN, asset-class pill, sector pill, close control.
*(FR-14)*

**Metric strip** — total quantity, average cost, current price, current value, invested cost,
unrealised P&L in ₹ **and** %, portfolio weight %. *(FR-15)*

**Lot table** — one row per FIFO lot: buy date, quantity, buy price, invested cost per lot.
*(FR-16)*

**Dismissal** — closing the modal returns to the grid **without losing scroll position or search
state**. *(FR-17)* This is a behavioural requirement; note it explicitly in the prototype.

**Do not design** transaction history, price charts or corporate-action history inside the
modal. All excluded by FR-18.

**Variant required:** price-unavailable. The modal must render with quantity, invested cost and
lot detail present, but current price, current value, unrealised P&L and weight replaced by a
clear "price unavailable" indicator. *(BR-12)*

---

## 10. Screen 4 — Session Expiry Warning Modal

A small centred modal appearing at 4 minutes 30 seconds of inactivity, ahead of the 5-minute
server session timeout. *(NFR-08)*

| Element | Detail |
|---|---|
| Message | Session is about to end due to inactivity |
| Countdown | 30 seconds, visibly ticking |
| Primary action | "Stay signed in" |
| Secondary action | "Log out" |

Not dismissible by clicking outside — the user must make a choice or let the countdown run out.

---

## 11. States Checklist

Seven states, each requiring an explicit design. Experience says these are the ones most often
missed, and four of them are Must-priority requirements.

| # | State | Screen | Ref |
|---|---|---|---|
| 1 | Stale-data banner | Dashboard | FR-33 |
| 2 | Trend chart empty / insufficient data | Dashboard | FR-26 |
| 3 | Search returns no results | Dashboard | FR-19 |
| 4 | "Price unavailable" row indicator | Dashboard grid + modal | BR-12 |
| 5 | "Unclassified" sector slice | Dashboard sector chart | FR-27 |
| 6 | Session-expired message | Login | NFR-08 |
| 7 | Login failure message | Login | — |

---

## 12. Explicitly Out of Scope — Do Not Design

This list is as binding as the requirements. Each item is excluded by an approved decision.

| Do not design | Excluded by |
|---|---|
| Any trading, ordering, buy/sell or editing capability | OOS-02, NFR-11 |
| Gain/loss percentage in the summary band | FR-06 |
| Day's change (₹ or %) anywhere | OOS-14, BR-16 |
| XIRR, annualised return, benchmark comparison (Nifty/Sensex) | OOS-13 |
| Realised P&L, tax reports, capital gains statements | OOS-05, OOS-11 |
| PDF statements, scheduled email delivery | OOS-10, FR-31 |
| Column sorting, gain/loss filters, sector filters, saved views | FR-21, OOS-12 |
| Configurable or user-selectable grouping | FR-08, OOS-12 |
| Mutual funds, bonds, derivatives, cash or money-market holdings | OOS-01 |
| Account switcher or multi-account selector | 1:1 customer-to-account in R1 |
| Advisor, relationship-manager or back-office views | OOS-04 |
| Transaction history or price charts in the modal | FR-18 |
| Two-factor authentication, OTP screens | NFR-07 |
| Data masking of PAN or demat account number | NFR-09 |
| Native mobile app patterns (tab bars, pull-to-refresh) | OOS-06 — responsive web only |
| Any "live", "real-time" or "intraday" label or indicator | DR-18 |

---

## 13. Sample Data Guidance

Use Indian retail investor data throughout. It must be clearly synthetic but structurally
realistic.

| Field | Guidance |
|---|---|
| Customer name | An Indian name, e.g. "Rohan Mehta" |
| Demat account number | 16 digits, CDSL style, e.g. 1208160012345678 |
| Portfolio value | Around ₹20 lakh |
| Holdings shown in mock | 24–30 rows is enough to read; **additionally show one frame at the 200-row ceiling** to prove the scroll and sticky-header behaviour |
| Equity securities | Reliance Industries (INE002A01018), TCS (INE467B01029), HDFC Bank (INE040A01034), Infosys (INE009A01021), ITC (INE154A01025) |
| ETF securities | Nippon India ETF Nifty BeES, ICICI Prudential Nifty ETF, SBI ETF Sensex |
| Sectors | Energy, Information Technology, Financial Services, FMCG, Automobile, Pharmaceuticals, **Unclassified** |
| Currency | INR only, Indian digit grouping | 

**The sample portfolio must include at least one of each:** a losing position, a
price-unavailable holding, and a security with an unclassified sector. These three cases drive
four of the seven required states, and a mock built on an all-gains portfolio will not surface
them.

---

## 14. Responsive and Accessibility Baseline

### 14.1 Breakpoints

| Breakpoint | Width | Behaviour |
|---|---|---|
| Desktop | ≥ 1280px | Full layout as specified — 68/32 split |
| Tablet | 768–1279px | Insight column drops below the holdings grid; summary band stays four-across or wraps 2×2 |
| Mobile | < 768px | Sidebar becomes off-canvas; summary band stacks; holdings grid becomes stacked cards rather than a table; modal becomes full-screen |

*(SC-04 — responsive web is the only channel in R1.)*

### 14.2 Accessibility

- WCAG 2.1 AA contrast for all text and all data-bearing colour
- Gain/loss never encoded by colour alone — see Section 6
- Holdings grid fully keyboard-navigable; row activation via Enter/Space
- Both modals focus-trapped, dismissible via Escape, focus returned to the originating row on close
- Visible focus rings on every interactive element
- Chart data available as accessible text alternatives — a screen reader user must be able to
  reach the allocation percentages

---

## 15. Deliverables Requested

| # | Deliverable |
|---|---|
| 1 | Design token sheet — colour, type scale, spacing, radius, shadow, with values verified against the reference image |
| 2 | Component inventory — cards, KPI tile, group header, table row, status pill, banner, modal, empty state, chart styles |
| 3 | Hi-fidelity mocks of all four screens at desktop |
| 4 | All seven states from Section 11 |
| 5 | Tablet and mobile variants of the Portfolio Dashboard |
| 6 | The 200-row grid frame demonstrating scroll and sticky group headers |
| 7 | Any proposed deviations flagged explicitly — particularly the trend-chart placement (8.4) and the sidebar simplification (Section 5) |

---

## 16. Reference Documents

- `specifications/BRD/BRD_Customer_Portfolio_Holdings_Dashboard_R1.md` — Section 11 (functional requirements), Section 12 (business rules), Section 13 (non-functional requirements)
- `specifications/HLD/HLD_Customer_Portfolio_Holdings_Dashboard_R1.md` — Section 5.3 (front-end components), Section 8.4 (freshness as first-class state)
- `specifications/PROMPTS/UIUX_Short_Prompt_PortGate_R1.md` — condensed single-paragraph version of this brief

---

**End of Document**
