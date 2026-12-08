# Rajagopal Roadways — Transit Flow

Operational Transport Management System (TMS) web application for **Rajagopal Roadways** (*Ellammal Thunai*), serving the **Coimbatore – Thalavadi – Chamarajanagar – Nanjangud – Mysore** inter-state corridor (NH-209).

Official Repository: https://github.com/ergcbe/Rajagopal-Roadways-App

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5.7, Tailwind CSS 3.4, Lucide Icons
- **Bundler:** Vite 6.0 (configured with `@rollup/wasm-node` for compatibility on Windows Application Control environments)
- **Persistence (Current):** Browser `localStorage` (`rajagopal_roadways_state_v1`, `rajagopal_roadways_lang_v1`)

---

## Key Features Implemented

- **Dashboard:** Corridor Master Service header (`Coimbatore – Thalavadi – Chamarajanagar – Nanjangud – Mysore`), live KPI cards, Connecting Transport Hub summary, proportional Freight Revenue Split bar, interactive Logistics Exceptions resolution modal, Arterial Pipeline depot cards, Quick Actions, and Recent LR Activity.
- **New Booking (Express Parcel Manifest):** Preprinted manual LR validation (`CBE-40001` to `CBE-45000`, duplicate check), 5-stop destination terminal selector, frequent sender quick-fill, Delivery Mode (`Depot` / `Office` / `Door Delivery` with live `+₹150` surcharge & address toggle), dynamic Parcel Items editor, live Freight & Payment calculator (`Paid` Cash/UPI, `To-Pay`, `Account`), E-Way Bill `YES`/`NO` compliance, and printable Official Lorry Receipt (LR) modal.
- **Track LR, Trips & Accounts:** Searchable/filterable waybill register with `Mark Delivered`, NH-209 fleet tracking with handover acknowledgement, and shift ledger + driver cash reconciliation.
- **Internationalization (i18n):** Live **English / Tamil (`தமிழ்`) / Kannada (`ಕನ್ನಡ`)** switcher in the header micro-ribbon (`<html lang="en|ta|kn">`).
- **Field Ergonomics & Accessibility (WCAG 2.1 AA):** Gloved `60dp` numeric keypad drawer with `+1`/`+5`/`+10` steppers, skip-to-content link, `:focus-visible` outlines, `Escape`/focus-trapped dialogs, `role="radiogroup"`/`role="radio"`, and explicit `label[for]` bindings.

---

## Project Structure

```text
rajagopal-roadways-app/
├── design-reference/          # Original Stitch DESIGN.md, code.html, and screen.png
├── docs/
│   └── IMPLEMENTATION_STATUS.md
├── src/
│   ├── components/            # Header, BottomNav, 5 screen views, ReceiptModal, NumericKeypadDrawer
│   ├── data/initialData.ts    # Seed corridor data & freight calculation helpers
│   ├── hooks/useAccessibleDialog.ts
│   ├── i18n/                  # EN / TA / KN dictionaries and React Context
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   └── types.ts
├── index.html
├── package.json
├── tailwind.config.js
├── tsconfig.json
└── vite.config.ts
```

---

## Running Locally

```powershell
npm install
npm run dev
```

Build production bundle and run TypeScript check:

```powershell
npm run build
```
