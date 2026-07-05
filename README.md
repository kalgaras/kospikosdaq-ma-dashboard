# KOSPI/KOSDAQ 50-Day Disparity Dashboard

Static dashboard for tracking KOSPI and KOSDAQ 50-day moving-average disparity.

## Files

- `index.html`: main dashboard
- `styles.css`: layout and visual design
- `app.js`: chart rendering and semi-real-time sync
- `data/`: embedded snapshot data for file preview

## Deployment

This project is ready for GitHub Pages static hosting.

1. Create a GitHub repository.
2. Push this folder to the repository root.
3. In GitHub, open `Settings > Pages`.
4. Set source to `Deploy from a branch`.
5. Choose `main` branch and `/ (root)`.

The page can work as a static site, and when online it also tries to refresh data from the configured remote JSON source.

Last deploy retry: 2026-07-05
