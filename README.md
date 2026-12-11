# ZZZ & HSR Boss HP Powercreep Dashboard

Interactive static web app + automated `zzz.nanoka.cc/boss` updater for tracking Zenless Zone Zero Deadly Assault & Honkai: Star Rail endgame HP inflation.

> **Read-only guarantee:** This project was seeded from your `ZZZ DA HP` and `HSR Inflation per Month` Google Sheets without modifying either spreadsheet.

## Features
- **Boss HP Trajectories:** Multi-boss Chart.js time series (Raw HP in millions, `% of Initial`, optional Log scale, era & outlier presets).
- **Hard Mode Snapshots:** Tracks Lv.24 (`1~24 = 15.80× base`) Hard Mode boss HP totals from `static.nanoka.cc`.
- **Inflation Table & Patch Diff:** Sortable ledger comparing any two patches (default `3.3` vs. `3.4`) using exact 30-day compound monthly growth: `(Latest HP / Initial HP) ^ (1 / (Days / 30)) - 1`.
- **ZZZ vs. HSR Benchmarks & Projector:** Side-by-side comparison against HSR MoC, Apocalyptic Shadow, Pure Fiction, and ZZZ Shiyu Defense, plus an interactive doubling-time & future HP projector.
- **Reddit Markdown Studio:** One-click copy/download matching your `DA Bosses X.Y for Markdown` format.
- **Test Custom / Leaked Bosses:** Add hypothetical or beta HP entries in-browser (`localStorage`), accepting either cumulative `1~29` HP or raw Nanoka `stats.hp` (`× 8.74`).

## Quick Start (Zero Build Required)
1. **Open directly:** Double-click `index.html`, or run the built-in PowerShell dev server:
   ```powershell
   pwsh ./scripts/serve.ps1 -Port 8765
   ```
   Then open `http://localhost:8765`.
2. **Pull latest cycles from `zzz.nanoka.cc` (`static.nanoka.cc`):**
   ```powershell
   pwsh ./scripts/update-zzz-data.ps1 -DryRun
   pwsh ./scripts/update-zzz-data.ps1
   ```
   The script fetches `https://static.nanoka.cc/manifest.json` and season JSONs (`.../en/boss/<seasonId>.json`), computes exact cumulative HP from `boss_adjust`, merges new cycles into `data/powercreep-data.json`, and regenerates `data/powercreep-data.js`.

## Deploy as a Public Site
Push this folder to GitHub and enable **GitHub Pages** (Deploy from `main` branch, root `/`), or drag-and-drop the folder onto **Cloudflare Pages** / **Netlify** / **Vercel**. No build step is needed.
