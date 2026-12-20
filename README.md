# ATunerMasterProByAWAT

Professional automotive ECU calibration, DTC management, binary checksum verification, and customer workspace platform built with React, TypeScript, Vite, Tailwind CSS, and Firebase.

## Key Features

- **Universal Binary ECU Identification**: Strict binary-only auto-detection across 24 OEM brands and 392+ controller definitions (Bosch, Denso, Continental/Siemens, Delphi, Magneti Marelli, Hitachi, ACDelco, Keihin, Transtron, Cummins, and VAG/BMW TCUs) supporting `.bin`, `.ori`, `.mod`, `.mpc`, `.fls`, `.rom`, `.hex`, `.s19`, `.srec`, `.mot`, `.cuw`, `.dat`, `.ecu`, `.full`, `.cal`, `.tun`, `.bkp`, `.sw`, `.dim`, `.kess`, `.ktag`, `.sgo`, `.frf`, `.vbf`, `.ols`, `.bcf`, and `.dtf`.
- **Fail-Closed Safety Pipeline**: Random, spoofed, blank, truncated, or corrupted binaries are automatically blocked and isolated as `UNKNOWN_ECU` with zero filename guessing and an immutable original backup vault.
- **Custom Calibration Capability Detection**: Scans each uploaded binary and ECU architecture to show which calibration modules (`Stage`, `Pops & Bangs`, `Hardcut`, `RPM Limit`, `Speed Limit / VMAX`, `Idle`, `Cooling Fan`) are actually present—with verified offsets, match counts, lock reasons, and an **All / Available** filter.
- **Solutions Matrix & DTC Manager**: 18 calibration toggles alongside multi-layout OEM DTC scanning (including Denso ToyoLex 3 `denso_8b_record`, Bosch paired/inline tables up to 1,536 entries, packed mask-table boundaries, code lists, ASCII flags, and manual byte-patch overrides). CAT-off disables catalyst efficiency and downstream post-cat Sensor 2 O2/heater codes present in each petrol ECU file directly in ROM with zero `ATCAL1` metadata pollution.
- **Checksum Engine**: Multi-block verification and recalculation for supported OEM algorithms with post-patch integrity checks before export.
- **Cloud Workspace & Access Control**: Real-time Firebase Authentication (Google Sign-In) and Firestore project sync, customer approval workflow, admin catalog management, and automatic archiving of verified original binaries.
- **Desktop & PWA Ready**: Installable Progressive Web App plus Windows 10/11 portable and installer packages (see [`README-LOCAL.md`](README-LOCAL.md)).

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, Motion
- **Backend / Sync**: Firebase Auth & Cloud Firestore (`firestore.rules` + ESLint security rules check)
- **Verification**: `tsx` automated ECU safety & identification test suites, TypeScript strict checking (`tsc --noEmit`), and GitHub Actions CI

## Getting Started

### Prerequisites

- Node.js 22+
- npm 10+

### Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

The development server starts on `http://localhost:3000`.

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite dev server on port `3000` |
| `npm run local` | Start local server on `127.0.0.1:25340` |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`) |
| `npm test` | Run ECU safety (`24` checks) and identification (`13` checks) suites |
| `npm run build` | Build production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |

## Project Structure

```text
├── .github/
│   ├── workflows/ci.yml        # Automated typecheck, tests & production build
│   ├── ISSUE_TEMPLATE/         # Structured bug & feature request forms
│   ├── dependabot.yml          # Weekly npm & Actions updates
│   └── PULL_REQUEST_TEMPLATE.md
├── public/                     # Static icons & PWA assets
├── src/
│   ├── components/             # Workspace panels, modals & marketing views
│   ├── data/                   # ECU catalog (392 ECUs / 24 brands) & release metadata
│   ├── engines/                # Import, identification, safety & checksum validation engines
│   ├── hooks/                  # Workspace state, Firestore sync & catalog hooks
│   ├── types/                  # Shared TypeScript definitions
│   ├── utils/                  # Binary calibration, DTC, checksum & storage utilities
│   └── App.tsx                 # Main application shell
├── tests/
│   ├── ecuSafetySuite.ts       # 24 binary safety, checksum & DTC patching tests
│   └── ecuIdentificationSuite.ts # 13 multi-brand recognition & capability tests
├── firestore.rules             # Firestore security rules
├── README-LOCAL.md             # Windows 10/11 & macOS/Linux local package guide
├── SECURITY.md                 # Security & responsible disclosure policy
└── security_spec.md            # Security architecture specification
```

## Security & Configuration

- Never commit `.env` files, service account keys, or private credentials. Use `.env.example` as a template for environment variables.
- Firestore access control is enforced in [`firestore.rules`](firestore.rules) and validated with `@firebase/eslint-plugin-security-rules`.
- Binary modifications are strictly bounded to verified calibration regions and never overwrite CPU reset vectors or unverified checksum blocks.

## Local Desktop Package

For Windows 10/11 installer, portable mode, and macOS/Linux quick-start instructions, see [`README-LOCAL.md`](README-LOCAL.md).
