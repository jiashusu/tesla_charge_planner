# Tesla Charge Planner

A mobile-friendly PWA for planning Model 3 home charging sessions. Enter your current battery level, pick a target completion time, and get a one-tap charging plan — no Tesla account or API access needed.

## Features

- **One-tap planning** — input current SOC, tap a completion time, get the amperage to set
- **Physics-based taper model** — accounts for the real charging slowdown above ~82% SOC (calibrated from Tesla app screenshots)
- **Dual strategy** — recommends a single-current "set and forget" plan, with an optional fast→slow switch strategy
- **Calendar reminders** — generates `.ics` files for iPhone to remind you when to switch charging current
- **PWA ready** — add to iPhone home screen via Safari Share → "Add to Home Screen", opens like a native app
- **Chinese / English bilingual UI**

## Quick Start

```bash
# Start local dev server
python3 -m http.server 5173
# Open http://localhost:5173
```

Or serve the static files with any HTTP server (nginx, `npx serve`, etc.).

## Deploy to Vercel

No build step required. Import the project and keep defaults:

- **Framework Preset:** Other
- **Build Command:** *(leave empty)*
- **Output Directory:** `.`

Or via CLI:

```bash
vercel
```

## CLI (Python)

The same charging model is available as a standalone Python script:

```bash
# Basic: 40% → 100% in 8 hours
python3 tesla_charge_planner.py --current 40 --duration 8h --target 100

# With custom taper parameters
python3 tesla_charge_planner.py --current 40 --duration 8h --target 100 \
  --taper-start-soc 82 --full-rate-factor 0.20

# Target a specific pickup time
python3 tesla_charge_planner.py --current 54 --pickup "07:00" --target 90

# Interactive mode
python3 tesla_charge_planner.py
```

### CLI Options

| Option | Default | Description |
|--------|---------|-------------|
| `--current` | *(prompted)* | Current battery SOC (%) |
| `--target` | `100` | Target SOC (%) |
| `--duration` | — | Time window (e.g. `8h`, `7h30m`, `7:30`) |
| `--pickup` | — | Target end time (e.g. `23:50`, `2026-05-06 23:50`) |
| `--full-charge-hours` | `6.7` | Baseline hours for 0→100% at 30A |
| `--max-amps` | `32` | Max charging amperage |
| `--slow-amps` | `5` | Slow charging amperage |
| `--min-amps` | `5` | Minimum settable amperage |
| `--taper-start-soc` | `82` | SOC where charging begins to slow |
| `--full-rate-factor` | `0.20` | Rate multiplier at 100% SOC |

## How It Works

The charging speed model accounts for Tesla's charging taper: above a configurable SOC threshold (default 82%), the effective charging rate linearly decreases to a configurable fraction (default 0.20×) at 100%. This matches real-world Model 3 home charging behavior.

The planner computes two strategies:

1. **Single current** — find a constant amperage that hits the target SOC by the deadline
2. **Switch strategy** — charge at max amps first, then switch to a lower current at a calculated time

## Tech Stack

- Vanilla HTML/CSS/JS — zero dependencies, no framework
- PWA manifest with SVG icon
- Python 3 CLI (standard library only)
- Deployable as static files anywhere (Vercel, GitHub Pages, Netlify, etc.)

## License

MIT
