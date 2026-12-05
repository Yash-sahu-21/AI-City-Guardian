# 🛡️ AI City Guardian

**AI City Guardian** is a production-ready, cross-platform Progressive Web App (PWA) for **smart civic issue reporting, Gemini 2.5 Flash multimodal triage, GPS/Google Maps pinning, and mandatory two-stage photo-verified municipal resolution**.

Designed to run seamlessly across **Windows Desktop browsers** (multi-column Municipal Command Center) and **Android Mobile browsers** (camera capture, GPS lock, thumb-friendly bottom navigation, installable standalone PWA).

---

## ✨ Key Features

### 1. Dual Portals & One-Click Demo Logins
- **Unified Landing Page** with Role Switcher (`Citizen Portal` vs. `Municipal Admin Console`), Email/Password Sign-In & Registration, and Google Sign-In.
- **One-Click Demo Citizen Login** (`Aarav Sharma • Jabalpur`) & **One-Click Demo Admin Login** (`Priya Deshmukh (IAS) • Municipal Command`) pre-populated with realistic street-level civic reports across **Jabalpur** and **Indore**.

### 2. Citizen Portal
- **Camera & Gallery Reporting:** Upload from gallery or launch live mobile/webcam capture (`getUserMedia` + `capture="environment"`).
- **Gemini 2.5 Flash Smart Triage:** Automatically detects category, headline, description, severity (`Low` / `Medium` / `High` / `Critical`), safety risk, and municipal department—while filtering out selfies, memes, or non-civic spam uploads.
- **Exact Location Pinning:** Interactive map pin, `"Use My Current GPS Location"` button, address search with reverse geocoding, and city switcher.
- **Live Status Pipeline & Gamification:** Track `Submitted → AI Verified → Under Inspection → In Progress → Resolved`, upvote nearby issues (`"Me Too"`), compare repairs with an interactive **Before & After Drag Slider**, and earn **Guardian Points** & badges on the **Civic Leaderboard**.

### 3. Municipal Admin Console
- **Command Center & Live Map:** KPI cards (Total Reports, Pending Inspections, Avg Resolution Time, Resolved Issues), department & severity breakdowns, filters by city/category/severity/status/date/search, and **Heatmap Toggle**.
- **Mandatory Two-Stage Photo Verification Workflow:**
  - **Stage 1 (`Under Inspection`):** Strictly requires uploading an on-site **Inspection Photo**, inspector field notes, and an estimated completion date.
  - **Stage 2 (`Resolved`):** Strictly enforces Stage 1 completion and requires uploading a **Post-Resolution Completion Photo**.
- **Gemini Before-vs-After Resolution Audit:** Automatically compares the Citizen's Original Photo with the Admin's Completion Photo via `gemini-2.5-flash` and stamps an **AI Resolution Confidence Score** badge onto the ticket.
- **Smart Department Routing & Export:** Auto-assigns tickets (`Public Works`, `Sanitation`, `Electricity Board`, `Water Supply`, `Traffic Police`) and exports monthly reports as **CSV** or **Print-ready PDF**.

### 4. PWA & Out-of-the-Box Local Fallback Mode
- Includes `/manifest.json`, `/sw.js`, `/offline.html`, and custom icons (`192x192`, `512x512`, SVG) for one-click installation on Android Chrome and Windows Edge/Chrome.
- **Works immediately with zero API keys:** Falls back gracefully to SQLite + local disk uploads + Smart AI Triage Simulator + Interactive City Grid Map when `GEMINI_API_KEY`, `GOOGLE_MAPS_API_KEY`, or Firebase credentials are left blank.

---

## 🗂️ Project Structure

```text
ai-city-guardian/
├── app/
│   ├── __init__.py              # Flask app factory & PWA root routes
│   ├── config.py                # Env loader, constants & runtime integration flags
│   ├── routes/
│   │   ├── auth.py              # Register, login, Google Sign-In, one-click demos
│   │   ├── issues.py            # AI triage, report creation, feed, upvotes, leaderboard
│   │   └── admin.py             # Analytics, 2-stage photo workflow, AI audit, CSV export
│   ├── services/
│   │   ├── ai_service.py        # Gemini 2.5 Flash triage + Before/After audit + simulator
│   │   ├── db_service.py        # SQLite repository + Cloud Firestore sync + seed data
│   │   └── storage_service.py   # Local disk + Firebase Storage adapter
│   ├── static/
│   │   ├── css/styles.css       # Glassmorphism UI, dark/light themes, print PDF CSS
│   │   ├── js/                  # api.js, map.js, citizen.js, admin.js, app.js
│   │   ├── demo_images/         # Seeded Before / Inspection / After civic illustrations
│   │   ├── icons/               # PWA icons (SVG, 192px, 512px)
│   │   ├── manifest.json
│   │   ├── offline.html
│   │   └── sw.js
│   └── templates/index.html
├── tests/
│   └── test_app.py              # End-to-end automated unittest suite
├── uploads/
├── .env.example
├── requirements.txt
└── run.py
```

---

## 🚀 Quick Start (Local Setup)

1. **Install dependencies** (Python 3.10+ recommended; works out of the box with just `Flask` installed):
   ```bash
   pip install -r requirements.txt
   ```

2. **Configure environment variables (optional):**
   ```bash
   cp .env.example .env
   ```
   Fill in `GEMINI_API_KEY`, `GOOGLE_MAPS_API_KEY`, and Firebase credentials if you want live cloud services—or leave them blank to run immediately in **Full Demo / Local Mode**.

3. **Run the server:**
   ```bash
   python run.py
   ```
   Open **http://localhost:5000** in Chrome, Edge, or Android Chrome.

4. **Run automated tests:**
   ```bash
   python -m unittest discover -s tests -v
   ```

---

## 🔑 Demo Credentials

| Portal | Email | Password |
| :--- | :--- | :--- |
| **Citizen (One-Click Demo)** | `aarav.sharma@cityguardian.in` | `Citizen@123` |
| **Municipal Admin (One-Click Demo)** | `priya.deshmukh@municipal.gov.in` | `Admin@123` |
