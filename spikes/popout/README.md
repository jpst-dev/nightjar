# spikes/popout (throwaway)

Plan 3 brainstorming spike: can a watched screen share leave the main window
(element fullscreen, video PiP, Document PiP, window.open popup), and does it keep
playing while the main window is minimized or hidden? Not product code.

Versions come from spike 1's lockfiles (copied unchanged).

```powershell
npm ci
$env:SPIKE_LOG_OUT = "<absolute path>\popout-log.txt"
npm run tauri dev
```

`powershell -ExecutionPolicy Bypass -File spikes\popout\run.ps1` starts the RAM
sampler and the app; logs land in `out/` (git-ignored).

## Results (2026-11-08, host PC: WebView2 157.0.4341.42, Tauri 2.12.5, wry 0.57.1)

Two runs: an autorun with no user gesture (canvas source) and the user's manual run
(window capture of a game/video, 3840×2160 source; monitors 2560×1440 and
1080×1920 portrait).

| Path | Opens | Over a borderless game | Size | Main minimized / hidden | Notes |
|---|---|---|---|---|---|
| Element fullscreen (`requestFullscreen`) | ✅ (needs a click) | n/a | Whole monitor incl. taskbar (`tauriIsFullscreen=true outer=1080x1920`) | n/a | Esc exits |
| **Document PiP** | ✅ (needs a click; `requestWindow` without activation → `NotAllowedError`) | ✅ always on top | Resized up to 2560×1336 and 1080×1816 (no visible cap) | ✅ kept playing at ~29–30 fps | Same JS context as main; our own HTML/controls |
| Video PiP | ✅ (needs a click) | ✅ always on top | Capped: max 1980×1114 on the 2560 monitor | ✅ kept playing | Video only, no own controls |
| Popup, WebView2 default (`window.open`, `Allow`) | ✅ (no click needed) | ❌ normal window | Free | ✅ ~30 fps (autorun) | `opener===window: true`, MediaStream assigned across windows |
| Popup, Tauri window (`on_new_window` → `Create`) | ✅ (no click needed) | ❌ normal window (user confirmed) | Free, maximizable | ✅ ~30 fps (autorun) | same as above |

**Decision rule (approved):** first path that works, in order Document PiP →
window.open → video PiP. **Document PiP works → it is the "destacar" path.**

Findings:
- **The main window reports `visibilityState=visible` while minimized or hidden**
  (Tauri `minimize()`/`hide()`), and its video keeps rendering at ~30 fps. So nothing
  in the page (or livekit-client's `adaptiveStream`) notices; the app must react to
  Tauri window events itself.
- Document PiP reports `0x0` right at open; real size arrives with the first `resize`.
- RAM (dev build, private working set of the WebView2 tree): ~98 MB right after start
  with no capture; 370–530 MB with the 4K window capture running, swinging ±50 MB
  with no clear difference between paths. The 4K capture dominates; these numbers
  only rule out "a path doubles memory", not a measurement for the product.
- Spike bug (harmless): after closing a window its fps shows `NaN` (the frame loop
  keeps incrementing a deleted counter).
