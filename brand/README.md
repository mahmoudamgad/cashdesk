# دفتر الكاش — animated logo

- `sting-export.html` — the animation on its own, for capturing stills or frames:
  `?w=1080&h=1080&bg=panel` or `bg=transparent`, `?w=1080&h=1920` for 9:16.
- `cashdesk-sting-1080.gif` / `.mp4` — square, brand-green panel, 560ms, loops (GIF).
- `cashdesk-sting-9x16-1080x1920.mp4` — vertical, for stories and launch videos.
- `cashdesk-sting-alpha-1080.gif` / `.webm` — transparent background (webm keeps the alpha channel).
- `sting-frames.png` — six frames of the animation for a quick look.

In the app the same animation is `web/public/sting.js` (about 4.5 KB, no images, CSS/SVG only),
played by `window.Sting.play()` on a section change and skipped under `prefers-reduced-motion`.
