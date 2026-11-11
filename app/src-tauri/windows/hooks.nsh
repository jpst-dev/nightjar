; NSIS hooks for the Nightjar installer (tauri.conf.json: bundle.windows.nsis.installerHooks).

; An install over an older version keeps the same exe path, and Explorer keeps showing the
; old icon for it (desktop shortcut, taskbar) until it is told the icons changed. This is the
; notification that refreshed both on the user's PC (M1, 2026-11-11):
; SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_FLUSH, NULL, NULL).
!macro NSIS_HOOK_POSTINSTALL
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
