---
name: Rajagopal Roadways Transit Flow
colors:
  surface: '#f8f9ff'
  surface-dim: '#cbdbf5'
  surface-bright: '#f8f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eff4ff'
  surface-container: '#e5eeff'
  surface-container-high: '#dce9ff'
  surface-container-highest: '#d3e4fe'
  on-surface: '#0b1c30'
  on-surface-variant: '#434652'
  inverse-surface: '#213145'
  inverse-on-surface: '#eaf1ff'
  outline: '#747684'
  outline-variant: '#c4c6d5'
  surface-tint: '#2f58bb'
  primary: '#002f81'
  on-primary: '#ffffff'
  primary-container: '#1545a8'
  on-primary-container: '#a5bbff'
  inverse-primary: '#b3c5ff'
  secondary: '#b8004a'
  on-secondary: '#ffffff'
  secondary-container: '#df2160'
  on-secondary-container: '#fffbff'
  tertiary: '#2b3649'
  on-tertiary: '#ffffff'
  tertiary-container: '#424d61'
  on-tertiary-container: '#b3bed5'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#dbe1ff'
  primary-fixed-dim: '#b3c5ff'
  on-primary-fixed: '#00174a'
  on-primary-fixed-variant: '#093fa2'
  secondary-fixed: '#ffd9de'
  secondary-fixed-dim: '#ffb2be'
  on-secondary-fixed: '#400014'
  on-secondary-fixed-variant: '#900038'
  tertiary-fixed: '#d8e3fb'
  tertiary-fixed-dim: '#bcc7de'
  on-tertiary-fixed: '#111c2d'
  on-tertiary-fixed-variant: '#3c475a'
  background: '#f8f9ff'
  on-background: '#0b1c30'
  surface-variant: '#d3e4fe'
typography:
  display-lg:
    fontFamily: Inter
    fontSize: 34px
    fontWeight: '800'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 26px
    fontWeight: '700'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '700'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 26px
    letterSpacing: '0'
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: '0'
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: '0'
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0.01em
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-lg:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '700'
    lineHeight: 14px
    letterSpacing: 0.05em
  code-num-lg:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 28px
    letterSpacing: 0.04em
  code-num-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: 0.03em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-tablet: 1.5rem
  margin: 1rem
  margin-tablet: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system powers the mobile and operational interfaces for an inter-state logistics and passenger arterial network bridging Tamil Nadu and Karnataka. The operational context spans bustling parcel booking offices in Coimbatore, mountain transit corridors across Thalavadi, and depot delivery points in Chamarajanagar, Nanjangud, and Mysuru.

### Personality & Tone
- **Unyielding Reliability (Ellamal Thunai):** The interface conveys absolute logistical certainty, route vigilance, and corporate stability.
- **Utilitarian Speed & Clarity:** Tailored for dynamic field environments—from cargo booking agents working under harsh depot lighting to drivers logging consignments during short halts.
- **Modern Dravidian Logistics:** Retains the bold visual heraldry of South Indian highway coaching (royal blues, rich ceremonial magentas) refined through crisp, modern Android Material 3 ergonomics.

### Design Movement
**Refined High-Contrast Industrial (Modern Android / Material 3 Hybrid):**
- Bold structural zoning, tactile surface cards, and precise boundary dividers.
- High-contrast typography paired with functional color coding ensures rapid legibility across varying outdoor conditions and vibration-prone cab mounts.
- Touch affordances prioritize field accuracy: generous 48dp+ tap targets, high-friction numeric touchpoints, and clear persistent operational states.

## Colors

The palette balances the authoritative heritage of interstate road freight with the immediacy required for transit status, bill verification, and cargo validation.

### Core Swatches
- **Primary (`#1545A8` - Royal Transport Blue):** Represents authority, logistical scale, and route security. Applied to primary app bars, high-priority actions, route origin nodes, and active state highlights.
- **Secondary / Accent (`#D91B5C` - Highway Magenta):** Used as an eye-catching accent for transit dividers, key express badges, live vehicle trackers, and prominent secondary CTA accents.
- **Tertiary (`#1E293B` - Deep Tar Slate):** High-density text, primary headers, structural containment, and heavy container outlines.
- **Neutral (`#64748B` - Slate Road):** Secondary metadata, inactive icons, placeholder elements, and structural field labels.

### Surface & Canvas Architecture
- **Canvas / App Background (`#F8FAFC` to `#F1F5F9`):** Low-strain, non-glare off-white background engineered for field operation under direct sunlight.
- **Surface Pure White (`#FFFFFF`):** Base for booking cards, consignment forms, trip manifests, and action sheets.
- **Surface Elevation Layers:**
  - `surface-container-low`: `#F1F5F9` (Grouping containers, input backings, read-only stats).
  - `surface-container-high`: `#FFFFFF` (Floating summary sheets, modal dialogs).

### Operational State Tokens
- **Success (`#16A34A` - Emerald Green):** Delivered freight, cleared waybills, on-time departures, successful network sync.
- **Warning / Pending (`#D97706` - Amber Transit):** Parcels in sorting, route diversions, pending balance, Thalavadi ghat transit delays.
- **Critical / Danger (`#DC2626` - Carmine Alert):** Breakdown, cargo discrepancy, cancelled trips, missing e-way bills.
- **Network Sync Indicator:**
  - Offline Buffered: `#D97706` background with amber pulse.
  - Active Real-Time: `#16A34A` static beacon.
  - Sync Conflict: `#DC2626` border alert.

### Structural Accent
- **Divider Magenta Line:** Key separator components use a purposeful 2px or 1px hairline in `#D91B5C` at 30% to 100% opacity to visually partition origin-destination vectors and invoice summaries.

## Typography

The design system standardizes on **Inter** to deliver maximum legibility across variable device resolutions, budget Android displays, and multi-language environments (English, Tamil, and Kannada scripts).

### Typography Principles
- **Tabular Figures for Waybills & LR Numbers:** Lorry Receipts (LR), vehicle plates (e.g., `TN 38`, `KA 09`), monetary sums, and freight weights utilize tabular/monospaced numbers within Inter to prevent horizontal jitter during dynamic value changes.
- **Visual Weight as Operational Anchor:** Bold and Extra-Bold weights are preserved for critical tracking checkpoints (e.g., *COIMBATORE CENTRAL*, *MYSURU YARD*), ensuring readability at a glance.
- **Field Contrast:** Minimum body text size is locked to 14px (`body-md`) for field forms to prevent input mistakes during parcel induction.

## Layout & Spacing

The layout system is tailored for Android handheld devices (phones, rugged barcode scanners, and counter tablets) operating across a 4dp base grid system.

### Grid & Breakpoints
- **Compact (Mobile: 0 - 599dp):** 4-column fluid layout with `16px` outer margins and `16px` gutters. All primary action bars dock securely to the bottom within the thumbsafe reachable arc.
- **Medium (Tablet / Desk Terminal: 600 - 839dp):** 8-column layout with `24px` outer margins. Accommodates two-pane parcel booking: Entry on the left, Live Waybill Manifest Preview on the right.
- **Expanded (Depot Desktop: 840dp+):** 12-column layout with fixed max content constraint of `1200px` centered, ideal for route master dispatch screens.

### Ergonomic Guardrails
- **Minimum Tap Target:** Every interactive element must satisfy a bounding box of at least `48dp x 48dp`, even when visual icons are 24dp.
- **Vertical Thumb Zone:** Critical validation actions (Print LR, Confirm Waybill, Pay Out) sit anchored within the bottom 180dp of the display viewport.

## Elevation & Depth

This design system uses a hybrid elevation framework combining structural hairline borders with subtle directional shadows. This ensures surfaces remain cleanly separated even on low-end LCD panels used in dispatch depots.

### Elevation Levels
- **Level 0 (Flat Ground):** `#F8FAFC`. Zero elevation. Backing canvas for all route views and list collections.
- **Level 1 (Card & Content Blocks):** Pure White (`#FFFFFF`) surface with a 1px border in `#E2E8F0` and an ambient shadow: `0px 1px 3px rgba(30, 41, 59, 0.06), 0px 1px 2px rgba(30, 41, 59, 0.04)`.
- **Level 2 (Active Cards & Floating Containers):** Pure White surface with elevated ambient shadow: `0px 4px 6px -1px rgba(21, 69, 168, 0.08), 0px 2px 4px -2px rgba(30, 41, 59, 0.06)`. Used for active transit cards and selected delivery manifests.
- **Level 3 (Modal Sheets, Snackbars, Keypads):** Pure White surface with high-depth projection: `0px 10px 15px -3px rgba(15, 23, 42, 0.12), 0px 4px 6px -4px rgba(15, 23, 42, 0.08)`.
- **Accent Line Elevation:** High-priority cards (e.g., Express Goods, Perishable Consignments) replace top border with a 3px solid strip of `#D91B5C` to provide immediate optical priority.

## Shapes

The design system incorporates roundedness level **2** (`0.5rem` / `8px` baseline radius), balancing modern consumer software elegance with the structural efficiency expected in commercial fleet systems.

### Component Shape Rules
- **Interactive Buttons & Form Fields:** `8px` radius (`rounded-md`). Sharp enough to appear authoritative, curved enough to prevent visual harshness.
- **Transit Cards & Manifest Panels:** `12px` to `16px` radius (`rounded-lg` / `rounded-xl`). Encapsulates complex waybill data into friendly, scannable units.
- **Badges, Waybill Pills, and Status Markers:** `9999px` full-pill radius. Distinguishes informational meta-tags from square operational buttons.
- **Bottom Sheets:** `16px` radius on top-left and top-right corners; straight squared corners at bottom viewport boundary.

## Components

### 1. Buttons
- **Primary Action (Dispatch, Confirm LR):** Solid Royal Blue (`#1545A8`), text `#FFFFFF`, 48dp minimum height, `8px` corner radius. Visual feedback via darkened active state (`#0F3685`).
- **Brand Accent / Express Action:** Solid Highway Magenta (`#D91B5C`), text `#FFFFFF`, bold weight. Used for immediate payment or fast-track booking.
- **Secondary (Tonal):** Surface `#F1F5F9`, text `#1545A8`, active state `#E2E8F0`.
- **Outline (Print Duplicate, Route Map):** 1.5px border `#1545A8`, surface transparent, text `#1545A8`.

### 2. Status Pill Badges
- **Format:** Fully pill-shaped (`9999px`), internal horizontal padding `12px`, vertical padding `4px`. Text uppercase `label-sm`.
- **In-Transit:** Surface `#EFF6FF`, text `#1545A8`, border 1px `#BFDBFE`.
- **Delivered / Confirmed:** Surface `#F0FDF4`, text `#16A34A`, border 1px `#BBF7D0`.
- **Held / Sorting:** Surface `#FFFBEB`, text `#D97706`, border 1px `#FDE68A`.
- **Alert / Overdue:** Surface `#FEF2F2`, text `#DC2626`, border 1px `#FECACA`.

### 3. Cards (Consignment & Vehicle Tracker)
- **Structure:** Pure White surface, `12px` roundedness, 1px subtle slate border.
- **Visual Vector:** Origin-Destination nodes connected by a vertical or horizontal travel line featuring the distinctive **Highway Magenta (`#D91B5C`)** accent.
- **Sub-divider:** 1px dotted Magenta line separating parcel consignment summary from payment balance.

### 4. Input Fields & Numeric Keypad Affordance
- **Standard Input:** 52dp height, `8px` radius, background `#FFFFFF`, border 1px `#CBD5E1`. On focus: 2px border `#1545A8`.
- **Numeric Transit Inputs (Weights, Package Count, Amount):** Extra-large typography (`code-num-lg`), accompanied by rapid increment steppers (+1, +5, +10) tuned for gloved or one-handed field operation.
- **Numeric Keypad Pad:** Embedded custom grid for field forms with oversized target keys (60dp height), haptic feedback, and tactile active color shifts.

### 5. Lists & Manifest Tables
- **Rows:** Minimum 56dp height to accommodate tap accuracy on route stops (e.g., Coimbatore -> Thalavadi -> Chamarajanagar -> Nanjangud -> Mysuru).
- **Separators:** Subtle inset border `#E2E8F0` with explicit depot-code tags (`CBE`, `THL`, `CMR`, `NJG`, `MYS`).

### 6. Network & Offline Sync Ribbon
- **Indicator:** Persistent 24dp top bar below navigation.
  - *Online:* Hidden or subtle green dot in app bar.
  - *Offline (Buffered):* Amber bar (`#D97706`), text `#FFFFFF` reading *"Working Offline — 14 Waybills Queued for Sync"*.
  - *Sync in Progress:* Royal Blue bar with smooth infinite progress stripe.

### 7. Form Controls (Checkboxes & Radios)
- Minimum target footprint of 48dp with 20dp visual glyph. Check state filled with `#1545A8` and white check icon.