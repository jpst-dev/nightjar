# Feature matrix of voice/chat community apps (Discord/TeamSpeak genre) — essentials vs extras

Research date: 2026-11-13. Focus: Windows desktop. Apps: Discord, TeamSpeak 3, TeamSpeak 6 (beta; the "new client"),
Mumble, Stoat (ex-Revolt), Fluxer, Element/Matrix (+ Element Call), Steam Chat, Guilded (closed), plus other 2025–2026
alternatives.

How to read these notes:

- Every line under "Cited Findings" has a source opened or returned by search in this session. Where only the search
  snippet was seen (page not opened), the line says "(snippet)".
- Matrix cells: **Y** = has it, **N** = does not, **P** = partial/conditional, **?** = not verified in this session.
  A cell without a bracketed source key is "?" by definition.
- Many well-known features (for example Discord replies or typing indicators) could not be tied to a page opened in this
  session (Discord's help center returns HTTP 403 to automated fetches). Those are **not** in "Cited Findings"; they are
  listed under each "Gaps" heading as *unverified recollection* (the researcher's general knowledge up to mid-2026, no
  source checked). The report writer should treat them as leads, not as facts.
- Source quality warnings: `soapbox.pub` is a vendor (it builds Armada, one of the apps it ranks); `gamevox.com` is a
  competitor's marketing page; `tech-insider.org`, `eesel.ai` and `zap-hosting.com` are third-party blogs with visible
  errors or commercial interest (noted where used).

Source keys used in the tables:

| Key | Source |
|---|---|
| D-nitro | [discord.com/nitro](https://discord.com/nitro) (official, fetched 2026-11-13) |
| D-wiki | [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord) (first 100k characters read) |
| D-sb | [Discord Soundboard FAQ](https://support.discord.com/hc/articles/12612888127767) (snippet) |
| D-krisp | [Discord: What is Krisp?](https://support.discord.com/hc/en-us/articles/360040843952) (snippet) |
| eesel | [eesel.ai: Discord pricing in 2026](https://www.eesel.ai/blog/discord-pricing) (third-party, edited 2026-06-04) |
| TI | [tech-insider.org: Discord vs TeamSpeak vs Mumble 2026](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/) (third-party, 2026-06-19) |
| TS-feat | [teamspeak.com features overview](https://www.teamspeak.com/en/features/overview/) (official, fetched 2026-11-13) |
| TS-b1 | [TeamSpeak 6.0.0-beta1 announcement](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925) (official forum, 2025-01-21) |
| TS-wiki | [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak) |
| TS-at | [AlternativeTo news, Aug 2026: TeamSpeak 6 direct calls, 4K screen sharing, PiP](https://alternativeto.net/news/2026/8/teamspeak-6-will-finally-introduce-direct-calls-4k-screen-sharing-and-picture-in-picture/) (snippet) |
| M-home | [mumble.info](https://www.mumble.info/) (official) |
| M-docs | [Mumble user documentation index](https://www.mumble.info/documentation/user/) (official) |
| M-wiki | [Wikipedia: Mumble (software)](https://en.wikipedia.org/wiki/Mumble_(software)) |
| M-pa | [PortableApps: Mumble Portable 1.5.915](https://portableapps.com/node/82593) (snippet) |
| S-home | [stoat.chat](https://stoat.chat/) (official, fetched 2026-11-13) |
| S-at | [AlternativeTo news, 2026-07-20: Stoat adds video chat, screen sharing, GIF search, push notifications](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/) |
| F-home | [fluxer.com](https://fluxer.com/) (official, fetched 2026-11-13) |
| F-road | [Fluxer: Roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026) (official) |
| E-feat | [element.io features](https://element.io/en/features) (official) |
| E-call | [Element blog: Element Call — redefining conferencing](https://element.io/blog/element-call-redefining-conferencing-for-privacy-scale-and-sovereignty/) (official, Dec 2025; snippet) |
| E-rel | [Element Call v0.18.0 release notes](https://newreleases.io/project/github/element-hq/element-call/release/v0.18.0) (snippet) |
| E-wiki | [Wikipedia: Element (software)](https://en.wikipedia.org/wiki/Element_(software)) |
| Steam | [Steam Chat update page](https://steamcommunity.com/updates/chatupdate) (official, **dates from the 2018 chat overhaul — older information**) |
| Eng | [Engadget, 2026-06-15: open-source Discord alternatives (Stoat, Element)](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix) |
| TC | [TechCrunch, 2026-03-01: best Discord alternatives](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy) |
| Soap | [soapbox.pub: best Discord alternatives 2026](https://soapbox.pub/blog/best-discord-alternatives-2026) (vendor-authored) |
| Zap | [zap-hosting.com: self-hosted Discord alternatives 2026](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons) (hosting vendor, Feb 2026) |
| Lemmy | [Lemmy r/selfhosted-style thread: "RIP Discord: self-hosted alternatives tested"](https://scribe.disroot.org/comment/9996083) (community comments, ~early 2026) |

## Which apps are covered and what is their status as of November 2026?

### Takeaway
Discord is still the reference product; Guilded is gone (closed 2025-12-19); TeamSpeak 6 is still a beta after almost two years; Stoat and Fluxer are the two "Discord-shaped" open-source apps and both only recently got usable voice/video/screen share. Mumble and TeamSpeak 3 remain voice-only tools; Element/Matrix is the mature federated, encrypted option but is the least Discord-like.

### Cited Findings
- **Guilded**: Roblox announced the sunset in late September 2025; the website and apps were closed on 2025-12-19, the apps showing only a "Sunset" notice, and the site redirects to Roblox Communities; an export tool was offered — [Wikipedia: Guilded](https://en.wikipedia.org/wiki/Guilded); [AlternativeTo news](https://alternativeto.net/news/2025/11/guilded-to-shut-down-on-december-19-2025-as-focus-shifts-to-roblox-communities); [Roblox DevForum](https://devforum.roblox.com/t/update-on-guilded-and-communities/3966775)
- **TeamSpeak 3**: latest stable client listed is 3.6.2 (2023-09-21); TS3 uses unique IDs instead of account registration and an integer "power" permission system — [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak)
- **TeamSpeak 6**: released as beta on 2025-01-21 (renumbered from "TeamSpeak 5"); the latest preview listed is 6.0.0-beta13 (2026-09-17); no final release date given — [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak); [TeamSpeak 6 beta1 announcement](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925)
- TS3 and TS6 servers are free for up to 32 simultaneous users (1 virtual server); the "Gamer License" covers 64–1,024 slots for $55–$500 — [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak). The TS6 server beta licence also includes 32 simultaneous connections and has no stable release date — [TeamSpeak 6 server beta information](https://www.mintlify.com/teamspeak/teamspeak6-server/resources/beta-information) (snippet)
- The TS6 client can connect to TS3 servers but some TS6 features are then unavailable, and most TS3 plugins are not compatible with TS6 — [supercraft.host TS6 features wiki](https://supercraft.host/wiki/teamspeak/teamspeak6-features) (third-party; snippet)
- **Mumble**: first released 2005-09-02; Wikipedia lists stable release 1.5.939 dated 2026-10-11; the project homepage announces 1.6.1001 (RC 2) of the upcoming 1.6 series — [Wikipedia: Mumble](https://en.wikipedia.org/wiki/Mumble_(software)); [mumble.info](https://www.mumble.info/). The first stable 1.5 release (1.5.634, May 2024) was mainly an accessibility and quality-of-life release — [Mumble 1.5.634 blog](https://www.mumble.info/blog/mumble-1.5.634) (snippet)
- **Stoat**: Revolt was renamed Stoat in October 2025 after a trademark dispute; same app and services — [AlternativeTo news](https://alternativeto.net/news/2025/10/chat-app-revolt-rebrands-to-stoat-keeps-all-services-features-and-core-values-unchanged); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026). Clients for web, Windows, macOS, Linux, Android, iOS/iPadOS; free, open source (AGPLv3), self-hostable, no federation — [stoat.chat](https://stoat.chat/); [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- Stoat has had capacity problems and lag during user surges — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- **Fluxer**: open-source (AGPLv3) Discord-like app from Sweden; signup without e-mail; self-hostable; no federation yet; Windows, macOS, Linux, browser, plus Android and iOS — [fluxer.com](https://fluxer.com/); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026). The mobile apps are in public beta (open source since 2026-06-15; iOS App Store release expected early November 2026, Android full release later in 2026) — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026)
- Fluxer's calls currently run on LiveKit, which the project plans to replace in 2026 with a new voice/video system that has always-on call encryption; federation and E2EE for DMs are planned as drafts in 2026 and stable in the first half of 2027 — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026)
- Fluxer's paid tier is "Plutonium" (higher limits on fluxer.com; using custom emoji/stickers across communities). A lifetime "Visionary" offer ran from 2025-10-25 to 2026-02-17 with roughly 1,000 slots — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026); [Fluxer help: Visionary](https://canary.fluxer.app/help/visionary) (snippet)
- **Element/Matrix**: E2EE by default for new non-public conversations since May 2020; desktop apps for Windows, macOS, Linux, plus web, Android, iOS; AGPLv3/GPLv3 with a separate commercial licence; free self-hosting, paid offering for enterprise/government — [Wikipedia: Element](https://en.wikipedia.org/wiki/Element_(software)); [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix)
- Element said in December 2025 that Element Call was close to stable and feature-complete — [Element blog](https://element.io/blog/element-call-redefining-conferencing-for-privacy-scale-and-sovereignty/) (snippet)
- **Steam Chat**: the current design dates from the 2018 overhaul: friends list, persistent group chats with text and voice channels, roles, invite links, web client — [Steam Chat update page](https://steamcommunity.com/updates/chatupdate)
- **Discord** context in 2026: voice/video calls are end-to-end encrypted (DAVE), text is not; a global age-verification plan was announced in March 2026, postponed to the second half of 2026, and Discord said in late September 2026 it would begin rolling it out using account age/activity inference; a 2025 breach at a third-party provider exposed about 70,000 ID photos; ads exist (Quests, mobile video ads) — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026); [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix)
- **Other alternatives named by 2026 comparisons**: Armada (Nostr-based, E2EE by default, voice + video + screen share, custom emoji, GIF picker, threads, events, bots; web/Android/Linux/Windows; early 0.x beta), Nerimity (community-run, GPL-3.0, no E2EE), GameVox (proprietary native app, gaming-focused, self-hosted server still needs cloud login), Flotilla (Nostr; video but no screen share, no custom emoji/GIF/bots) — [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026) (vendor of Armada). Rocket.Chat, Mattermost and Zulip (work-oriented, voice not the focus) and DCTS (young Discord-like self-hosted project, "maturity risk") — [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons). TechCrunch also lists Discourse, Slack/Teams, Signal and WhatsApp as non-equivalent substitutes — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- A directory comparison showed Fluxer with 8,337 GitHub stars against 2,971 for Stoat (snapshot, undated) — [openalternative.co](https://openalternative.co/compare/fluxer/vs/stoat) (snippet)

### Inferences
- For the purposes of a feature matrix, Guilded can be dropped as a living reference; its closure is itself evidence that a broad feature set (it was known for bundling many features for free) does not guarantee survival. (The "bundled many features" part is recollection, not sourced here.)
- TS6 and Fluxer should be read as moving targets: both list features on their marketing pages that their own roadmaps/changelogs still describe as beta or planned.

### Gaps
- Discord's official pages for feature status (help center) returned HTTP 403; Discord facts come from discord.com/nitro, Wikipedia, and third-party blogs.
- Sources conflict on when Discord call E2EE became default: Wikipedia (as read) says May 2025; a search summary of another source says DAVE became mandatory on 2026-03-01. Not resolved.
- No price for Fluxer Plutonium was found (the premium docs URL returned 404).
- Spacebar, Root, Sharkord, Kloak and other small projects sometimes named as alternatives were not checked; no reliable source was opened for them.
- Steam Chat: no 2025–2026 official feature page was found; the only primary source is the 2018 page.

## Voice: which apps have which voice features, and are they free?

### Takeaway
Push-to-talk, per-user volume, noise suppression, echo cancellation and a speaking indicator are present across the genre and are free everywhere they exist; Discord's distinguishing free extra is Krisp AI noise suppression, while soundboard, priority speaker, AFK auto-move and in-game overlay are mostly confined to Discord and the older voice tools (TeamSpeak, Mumble). Paid tiers in voice are almost only Discord's: higher bitrate (server boosts) and custom soundboard sounds everywhere (Nitro).

### Cited Findings

Matrix (sourced cells only; "?" = not verified this session):

| Feature | Discord | TeamSpeak 3 | TeamSpeak 6 (beta) | Mumble | Stoat | Fluxer | Element Call | Steam Chat |
|---|---|---|---|---|---|---|---|---|
| Voice channels / rooms | Y [D-wiki] | Y [TS-wiki] | Y [TS-feat] | Y [M-wiki] | Y [S-home] | Y [F-home] | Y, calls [E-feat] | Y [Steam] |
| Open mic / voice activity | ? | ? | ? | ? | ? | ? | ? | ? |
| Push-to-talk | Y [TI] | Y [TI] | ? | Y [TI] | ? | ? | ? | Y, plus push-to-mute [Steam] |
| Global hotkeys | ? | ? | ? | Y, incl. Logitech G-keys [M-docs] | ? | ? | ? | ? |
| Noise suppression | Y, Krisp, free [D-krisp][TI] | ? | Y "advanced noise suppression" [TS-feat]; "none built in (AI)" per [TI] | Y [M-pa]; "basic filters" [TI] | ? | Y [F-home] | ? | ? |
| Echo cancellation | ? | ? | Y [TS-feat] | Y [M-wiki] | ? | Y [F-home] | ? | ? |
| Per-user volume | ? | ? | ? | ? | ? | ? | ? (screen-share volume: Y [E-rel]) | Y [Steam] |
| Mute/deafen hotkeys | ? | ? | ? | ? | ? | ? | ? | ? |
| AFK channel / auto-move | ? | ? | ? | ? | ? | ? | ? | ? |
| Join/leave sounds | ? | ? | ? | ? | Y, distinct call-event sounds (Jul 2026) [S-at] | P: custom notification sounds [F-home] | ? | ? |
| Soundboard | Y; custom sounds anywhere = Nitro [D-sb][D-nitro][eesel] | ? | ? | ? | ? | ? | ? | ? |
| Voice channel user limit | Y [third-party, see below] | ? | ? | ? | ? | ? | ? | ? |
| Bitrate options | Y: 64 kbps free default, 128/256/384 kbps at boost levels 1/2/3 [eesel][TI] | Y: codec selection; ~100 kbps default, up to 512 kbps server-set [TS-feat][TI] | Y: codec selection [TS-feat] | Y: up to 320 kbps server-set [TI] | ? | ? | ? | ? (Opus) [Steam] |
| Priority speaker | P [third-party, see below] | ? | ? | Y [M-pa] | ? | ? | ? | ? |
| In-game overlay | Y [TI] | Y [TI] | ? | Y: shows who is talking, FPS, clock [M-home][M-wiki] | ? | ? | ? | ? |
| Speaking indicator | ? | ? | ? | Y (in overlay) [M-home] | ? | ? | ? | ? |
| Positional audio | N/? | ? | ? | Y [M-home][M-wiki] | ? | ? | ? | ? |
| Voice regions | ? | n/a (self-host) | ? | n/a (self-host) | ? | Y, 16 regions [F-home] | ? | ? |
| Join a call from several devices at once | ? | ? | ? | ? | ? | Y [F-home] | ? | ? |
| Call encryption | Y, E2EE (DAVE) [D-wiki][Soap] | Y, AES [TS-feat] | Y, AES [TS-feat] | Y, TLS + AES-OCB [M-wiki] | N (no E2EE) [Soap] | N today; planned 2026 [F-road][Soap] | Y, E2EE [E-feat][Soap] | Y, encrypted + relayed (IP hidden) [Steam] |

Individual findings:

- Discord integrates Krisp noise suppression; it is toggled from the call's Noise Suppression icon or in Voice & Video settings, and can be used while streaming with Go Live — [Discord: What is Krisp?](https://support.discord.com/hc/en-us/articles/360040843952) (snippet). It is on the free tier — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/)
- Discord Soundboard plays short clips to everyone in the voice channel; there is a "Use Soundboard" permission; deafened users do not hear it — [Discord Soundboard FAQ](https://support.discord.com/hc/articles/12612888127767) (snippet). "Custom soundboard sounds anywhere" is a Nitro perk — [discord.com/nitro](https://discord.com/nitro); [eesel.ai](https://www.eesel.ai/blog/discord-pricing)
- Discord voice bitrate depends on server boost level: 128 kbps at level 1 (2 boosts), 256 kbps at level 2 (7 boosts), 384 kbps at level 3 (14 boosts); boosts cost about $4.99/month each — [eesel.ai](https://www.eesel.ai/blog/discord-pricing); [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/). Wikipedia confirms only that two boosts unlock higher maximum voice quality — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)
- A Discord voice channel has a "User Limit" setting and a priority-speaker feature, per third-party guides only — [voxbooster.com guide](https://voxbooster.com/blog/voice-changer-discord-servers/) (snippet; low-reliability source)
- One 2026 comparison gives typical latency as 50–100 ms (Discord), 20–40 ms (TeamSpeak), under 20 ms (self-hosted Mumble), and bitrates of 64 kbps free on Discord, 100 kbps default / 512 kbps max on TeamSpeak, up to 320 kbps on Mumble — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/) (unverified measurements; the article has other errors, see Gaps)
- TeamSpeak's official page lists adjustable codec selection, "advanced noise suppression", background-noise reduction, echo cancellation, AES encryption and unlimited channels and sub-channels — [teamspeak.com features](https://www.teamspeak.com/en/features/overview/)
- Mumble: Opus codec, echo cancellation, positional audio in supported games, in-game overlay (Direct3D 9/10/11 and OpenGL on Windows), hierarchical channels that can be linked, ACL groups, encrypted control and voice channels — [Wikipedia: Mumble](https://en.wikipedia.org/wiki/Mumble_(software)); multi-channel recorder, music bots, extensive ACL — [mumble.info](https://www.mumble.info/); global shortcuts and Logitech G-keys are documented topics — [Mumble user documentation](https://www.mumble.info/documentation/user/); noise suppression, automatic level equalization, attenuation and priority speakers — [PortableApps description](https://portableapps.com/node/82593) (snippet)
- Fluxer: "calls use noise suppression and echo cancellation", 16 voice regions, joining from several devices at once — [fluxer.com](https://fluxer.com/)
- Stoat's 2026 update gave message and call events distinct sounds and promised more notification-sound customization later — [AlternativeTo news](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/). Stoat's earlier LiveKit-based voice launch was described as initially unusable in production — [vale.rocks: Stoat history](https://vale.rocks/posts/stoat-history) (snippet)
- Steam Chat voice: WebRTC-based backend, Opus, encrypted and relayed through Steam servers so IP addresses stay hidden; push-to-talk, push-to-mute, per-member volume — [Steam Chat update page](https://steamcommunity.com/updates/chatupdate) (2018)
- TS6 beta users asked for hotkey support for gamepads/steering wheels and overlays (a request, not a shipped feature) — [TeamSpeak 6 beta1 thread](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925)

### Inferences
- None of the sourced apps charges for push-to-talk, noise suppression, echo cancellation or per-user volume. The only voice paywalls found are Discord's (bitrate via boosts; custom soundboard sounds everywhere via Nitro).
- AI-grade noise suppression is the one voice feature where a comparison explicitly calls Discord ahead of TeamSpeak and Mumble; an alternative with RNNoise-class suppression closes most of that gap for a small group (inference from the [TI] table, not a tested claim).
- Soundboard, priority speaker and positional audio show up in only one or two apps each: they behave as extras, not as genre standards.

### Gaps
- Could not verify from a page opened this session: voice activity vs push-to-talk modes, global hotkeys, mute/deafen keybinds, AFK channels, user limits and speaking indicators for Discord, TeamSpeak 3/6, Stoat, Fluxer and Element Call. Help centers were blocked (Discord 403) or the official pages do not list them.
- No source addressed push-to-talk for Stoat, Fluxer or Element Call at all.
- *Unverified recollection (general knowledge to mid-2026, no source checked):*
  - Discord: voice activity and push-to-talk (global on the desktop app; in the browser only while focused), echo cancellation and automatic gain, per-user volume slider (0–200%), keybinds for mute/deafen, server AFK channel with idle timeout (auto-move), join/leave/mute sounds toggled individually, voice channel user limit (up to 99), Priority Speaker permission, Windows in-game overlay, green speaking ring. Default free bitrate ceiling was 96 kbps (the 64 kbps in [TI] is the default, not the cap).
  - TeamSpeak 3: voice activity, push-to-talk and continuous transmission; global hotkeys incl. mute mic/speakers; per-user volume; noise reduction/echo cancellation/AGC; per-channel codec and quality; channel max-clients; Channel Commander, Priority Speaker and whisper lists; sound packs announcing joins/leaves; AFK auto-move usually done by server-query bots rather than natively; overlay historically via bundled Overwolf (a Lemmy commenter in [Lemmy] also mentions Overwolf as a dealbreaker).
  - Mumble: voice activity (amplitude or SNR), push-to-talk, continuous; RNNoise and Speex suppression options; per-user local volume adjustment; idle action (auto mute/deafen after N minutes); text-to-speech and sound notifications for joins/leaves; per-channel max users; whisper/shout targets; no native soundboard (bots).
  - Steam Chat: noise cancellation, echo cancellation and automatic gain toggles in voice settings.
  - Element Call once had a push-to-talk ("walkie-talkie") mode that was later removed; current state unknown.

## Video and screen share: which apps have it, with what limits (free vs paid)?

### Takeaway
Screen share with audio is now standard in every Discord-shaped app (Discord, TeamSpeak 6, Stoat, Fluxer, Element Call); only Mumble and TeamSpeak 3 lack it. The differentiator is the free quality cap: Discord free is reported at 720p/30 fps (Nitro for 1080p/60 and above), Stoat currently streams 720p/30 for everyone, while TeamSpeak advertises 1440p/60 to 4K/60 with no subscription.

### Cited Findings

| Feature | Discord | TeamSpeak 3 | TeamSpeak 6 (beta) | Mumble | Stoat | Fluxer | Element Call | Steam Chat |
|---|---|---|---|---|---|---|---|---|
| Camera video | Y [D-wiki] | N [TC] | Y (title of beta1) [TS-b1] | N [TI][TC] | Y, since Jul 2026 [S-at]; "✗" in older table [Soap] | Y [F-home] | Y [E-feat] | ? |
| Screen / window share | Y, screen or one application [D-wiki] | N [TC] | Y [TS-b1][TS-feat] | N [TI] | Y, full screen or window [S-at] | Y [F-home] | Y [E-call] | ? |
| Share audio | ? | n/a | ? | n/a | Y, optional [S-at] | Y "screen sharing with audio" [F-home] | P: per-share volume control added v0.18.0 [E-rel] | ? |
| Free resolution/fps | 720p/30 [TI][eesel says "below 1080p60"] | n/a | 1440p/60 [TI][TechPowerUp]; 4K/60 advertised [TS-feat] | n/a | 720p/30 for all (higher "soon") [S-at] | ? | ? | ? |
| Paid resolution/fps | Nitro: "HD video streaming" [D-nitro]; 1080p/60 [eesel]; boost L1 720p/60, L2 1080p/60 for the server [eesel] | n/a | none (no subscription for quality) [TechPowerUp] | n/a | none | ? (Plutonium = "higher limits") [F-road] | none found | n/a |
| Multiple simultaneous shares | ? | n/a | ? | n/a | Y, no cap on concurrent streams [S-at] | ? | ? | ? |
| Pop-out / PiP | ? | n/a | Y/planned: PiP announced Aug 2026 [TS-at] | n/a | P: focus one camera / overview modes [S-at] | ? | Y on mobile; improved PiP layout on web [E-call][E-rel] | ? |
| Watch-together / activities | Y: Watch Together (YouTube, tested Sep 2021) [D-wiki] | N | ? | N | ? | ? | ? | ? |
| Call size | video up to 10, raised to 50 [D-wiki] | n/a | "thousands of participants" (conference claim) [TS-feat] | n/a | "unlimited users per call" [S-at] | ? | "unlimited 1:1 and group calls" [E-feat] | ? |
| Direct (1:1) calls | Y [D-wiki] | N | planned/rolling out Aug 2026 [TS-at] | N | Y: DMs and groups [S-at] | Y [F-home] | Y [E-feat] | ? |
| Other | Stage channels [D-wiki] | — | stream privacy: public / contacts / private [TS-at] | — | speaker + overview layouts [S-at] | — | reactions, raise hand, background blur [E-call] | — |

Individual findings:

- Discord added video calls and screen sharing in October 2017 (10 users, later raised to 50) and server live streaming ("Go Live", whole screen or a single application) in August 2019 — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)
- Discord free screen share is capped at 720p/30 fps; Nitro unlocks 1080p (and 1440p on a boosted server) per one comparison — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/). Another says Nitro gives 1080p/60 and server boost levels give 720p/60 (level 1) and 1080p/60 (level 2) — [eesel.ai](https://www.eesel.ai/blog/discord-pricing). Discord's own Nitro page only says "HD video streaming" — [discord.com/nitro](https://discord.com/nitro)
- TeamSpeak 6 introduced screen and camera sharing in beta1 (2025-01-21) — [TeamSpeak beta1 announcement](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925). Launch coverage said 1440p/60 without subscription fees — [TechPowerUp, Jan 2025](https://techpowerup.com/331448/teamspeak-plans-big-comeback-with-version-6-design-overhaul) (snippet). The official feature page now advertises screen share at 4K/60 — [teamspeak.com features](https://www.teamspeak.com/en/features/overview/). An August 2026 report says TS6 "will" add direct calls, 4K screen sharing, picture-in-picture and a stream privacy setting (public, contacts only, private) — [AlternativeTo news](https://alternativeto.net/news/2026/8/teamspeak-6-will-finally-introduce-direct-calls-4k-screen-sharing-and-picture-in-picture/) (snippet)
- In August 2025 a TeamSpeak forum thread stated that server-side screen share was not implemented and only peer-to-peer was available — [TeamSpeak community thread](https://community.teamspeak.com/t/only-p2p-available-on-server-not-implemented-yet/55034?page=2) (snippet). A competitor's page says the P2P mode exposes IP addresses — [gamevox.com](https://gamevox.com/compare-teamspeak) (competitor marketing). A later forum post says screen sharing works on public TS6 servers and own communities — [TeamSpeak forum search result](https://community.teamspeak.com/t/ts6-server-beta-addressing-your-feedback/60793?page=2) (snippet)
- User-reported TS6 screen-share problems: drops to 0x0 / 0 fps, quality falling to 320p, high CPU on Linux — [TeamSpeak forum bug thread](https://community.teamspeak.com/t/teamspeak-6-screen-sharing-inconsistently-drops-to-0x0-0-fps-0-kbps/65096) (snippet); [beta1 thread](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925)
- Stoat (2026-07-20 report): video chat and screen sharing on desktop, browser, iOS and Android, in voice channels, DMs and groups; unlimited users per call; no limit on concurrent streams; full-screen or window sharing with optional audio; stream is 720p at 30 fps, higher quality "soon"; speaker and overview layouts — [AlternativeTo news](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/). Engadget (June 2026) says the screen-share rollout began earlier in 2026 — [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix). Contradicted by an older table listing Stoat as "voice only" — [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026); and Stoat's own homepage still mentions only "voice chat" — [stoat.chat](https://stoat.chat/)
- Fluxer: voice and video calls and "screen sharing with audio" — [fluxer.com](https://fluxer.com/); the roadmap says the new voice system will improve screen sharing — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026)
- Element Call (Dec 2025): screen sharing, emoji reactions, raise hand, handset mode, CallKit and picture-in-picture on mobile; background blur since v0.11.0; volume control for screen shares and a better PiP layout on web in v0.18.0 — [Element blog](https://element.io/blog/element-call-redefining-conferencing-for-privacy-scale-and-sovereignty/) (snippet); [Element Call v0.18.0](https://newreleases.io/project/github/element-hq/element-call/release/v0.18.0) (snippet); [Element Call v0.11.0](https://newreleases.io/project/github/element-hq/element-call/release/v0.11.0) (snippet)
- Mumble has no screen share or video — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/); [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- TechCrunch (March 2026) describes TeamSpeak as having no built-in video calls — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy); this matches TeamSpeak 3, not the TS6 beta — [TeamSpeak beta1 announcement](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925)

### Inferences
- A free app that offers 1080p (or better) at 30/60 fps with share audio is already above Discord's free tier and above Stoat's current cap; resolution/fps is the one area where the alternatives compete on being more generous than Discord.
- "Multiple simultaneous shares" and "share audio optional" are advertised as selling points by Stoat's announcement, which suggests reviewers treat them as expected Discord parity.
- PiP/pop-out is treated as a headline feature when it arrives (TeamSpeak's August 2026 announcement, Element Call's release notes), i.e. a noticed extra rather than a baseline.

### Gaps
- No official Discord page with exact free/Nitro stream resolutions could be opened; the 720p/30 free cap and Nitro tiers come from third-party blogs that do not fully agree.
- No resolution/fps figures found for Fluxer (free or Plutonium) or Element Call.
- Steam Chat: no source on camera or screen share inside chat. A search summary mentioned a reviewer flagging weak screen share in Steam Chat, but the originating page could not be identified, so it is not cited.
- *Unverified recollection:* Discord lets several people stream in one voice channel and viewers watch more than one, offers pop-out of a stream, shares application audio on Windows, and Nitro streams go up to 4K/60 "source"; Discord Activities include more than Watch Together. Steam offers screen sharing through Remote Play Together and Steam Broadcasting rather than through Steam Chat itself, and Steam Chat has no webcam video.

## Text chat: which apps have which chat features, and what are the limits?

### Takeaway
Persistent channels, DMs/group DMs, markdown, file/image upload with inline display, custom emoji, mentions, search and embeds are the Discord baseline that Stoat, Fluxer and Element reproduce for free; TeamSpeak 3 and Mumble are criticized precisely for lacking them (no persistent/offline messages, no inline images, no emoji/GIF). The paid differences are Discord's: upload size (10 MB free vs 50 MB / 1 GB), 4,000-character messages, and custom emoji/stickers across servers.

### Cited Findings

| Feature | Discord | TeamSpeak 3 | TeamSpeak 6 (beta) | Mumble | Stoat | Fluxer | Element | Steam Chat |
|---|---|---|---|---|---|---|---|---|
| Text channels | Y [D-wiki] | P "basic text chat" [TC] | Y [TS-feat] | P: text messaging [FileHorse]; "none" per [TI] | Y [S-home] | Y [F-home] | Y rooms/spaces [E-feat] | Y [Steam] |
| Persistent history / offline delivery | Y (implied) | N: must be connected to receive [Lemmy] | P: works in E2EE group chats, not yet on servers [Lemmy] | ? | Y (sync across devices) [S-home] | Y | Y | P: about two weeks of history [Steam] |
| DMs | Y | ? | Y [TS-feat] | ? | Y [S-at] | Y [F-road] | Y [E-wiki] | Y [Steam] |
| Group DMs | Y | ? | Y [TS-feat][TS-b1] | ? | Y, up to 50 members [S-home] | Y, 50 members (250 planned) [F-road] | Y [E-wiki] | Y [Steam] |
| Replies | ? | ? | ? | ? | ? | ? | ? | ? |
| Threads | Y, since Aug 2021 [D-wiki] | N | "threaded chat" [TI] | N | N [Soap] | P: threads + forums in early beta [F-road][F-home] | Y [Soap] | ? |
| Forum channels | Y, Sep 2022 [D-wiki] | N | ? | N | ? | P: beta [F-road][F-home] | ? | ? |
| Reactions | ? (Super Reactions = Nitro [eesel]) | ? | ? | ? | ? | ? | ? | ? |
| Custom emoji | Y; outside own server = Nitro [D-nitro][eesel]; slots 100/150/250 by boost level [eesel] | N "no emojis" [TC] | ? | ? | Y, free [S-home][Eng] | Y, 500 free per community; cross-community = Plutonium [F-home][F-road] | N by default [Eng]; Y per [Soap] | ? |
| GIF picker | ? | N [TC] | ? | N | Y, Gifbox, Jul 2026 [S-at]; "✗" in older table [Soap] | N [Soap] | P: via integrations [Soap] | Y: /giphy, inline GIFs [Steam] |
| Stickers | Y; most free since May 2023; custom anywhere = Nitro [D-wiki][D-nitro] | ? | ? | N | ? | Y, custom stickers [F-home] | ? | ? |
| Typing indicator | ? | ? | ? | ? | ? | ? | ? | ? |
| Edit / delete | ? | ? | ? | ? | ? | ? | ? | ? |
| Pins | ? | ? | ? | ? | ? | ? | ? | ? |
| Bookmarks / saved messages | ? | ? | ? | ? | ? | Y, bookmarks + personal notes channel [F-home] | ? | ? |
| Message forwarding | ? | ? | ? | ? | ? | Y [F-home] | ? | ? |
| Search | ? | ? | ? | ? | ? | Y, with filters [F-home] | ? | ? |
| Mentions | ? | ? | ? | ? | ? | ? | ? | Y: @all, @online with permission control [Steam] |
| Markdown / code blocks | ? | ? | ? | ? | Y markdown [S-home] | Y markdown, code blocks, LaTeX [F-home] | ? | Y: /code [Steam] |
| Spoilers | ? | ? | ? | ? | ? | ? | ? | Y: /spoiler [Steam] |
| File / image upload | Y | P: file transfer; no simple screenshot-in-chat [TS-feat][Lemmy] | P: users ask for screenshots in chat on servers [TS-b1 thread] | ? | Y | Y | Y [E-wiki] | Y: inline images/video, paste from clipboard [Steam] |
| Upload size | 10 MB free; 50 MB Nitro Basic; 1 GB Nitro [eesel][D-nitro]; server boost L2 50 MB, L3 100 MB [eesel] | ? | ? | ? | 20 MB [S-home] | ? | ? | ? |
| Message length | 2,000 chars; 4,000 with Nitro [eesel][D-nitro] | ? | ? | ? | ? | ? | ? | ? |
| Link previews / embeds | ? | ? | ? | ? | ? | ? | ? | Y: YouTube, Imgur, Giphy, Twitter, Twitch [Steam] |
| Read/unread state | ? | ? | ? | ? | ? | ? | ? | Y: unread on idle sessions [Steam] |
| Drafts | ? | ? | ? | ? | ? | ? | ? | ? |
| Polls | ? | ? | ? | ? | ? | ? | ? | ? |
| Slow mode | ? | ? | ? | ? | Y, Jul 2026 [S-at] | ? | ? | ? |
| Announcement channels | ? | ? | ? | ? | ? | Y [F-home] | ? | ? |
| Text E2EE | N [D-wiki][Soap] | N | Y "end-to-end encrypted global chat" [TS-feat] | N [Soap, community list] | N [Soap] | N today; DMs planned 2026–27 [F-road] | Y [E-feat] | ? |

Individual findings:

- Discord: threads (Aug 2021), forum channels (Sep 2022), media channels (Jun 2023); stickers mostly free since May 2023 — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)
- Discord upload limits: official Nitro page lists 50 MB for Nitro Basic and 1 GB for Nitro — [discord.com/nitro](https://discord.com/nitro); a June 2026 blog lists 10 MB free, 50 MB Basic and 500 MB Nitro — [eesel.ai](https://www.eesel.ai/blog/discord-pricing) (the 500 MB figure is contradicted by the official page). Older figure: 8 MB free before Nitro Classic raised it to 50 MB (2017) — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)
- Discord Nitro: messages up to 4,000 characters, custom emoji and stickers anywhere, animated emoji, 300+ exclusive stickers, up to 200 servers (100 free), $2.99/month Basic and $9.99/month Nitro — [discord.com/nitro](https://discord.com/nitro); [eesel.ai](https://www.eesel.ai/blog/discord-pricing)
- TeamSpeak (3) is described as having basic text chat and media sharing, no emoji or GIFs — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy). Users must stay connected to receive messages; attaching a screenshot in chat is not simple — [Lemmy thread](https://scribe.disroot.org/comment/9996083)
- TeamSpeak's current feature page lists direct messaging, group chats, cross-device sync, an end-to-end encrypted global chat and firewall-friendly file transfers — [teamspeak.com features](https://www.teamspeak.com/en/features/overview/). Offline messaging works in E2EE group chats but not yet on servers, per a commenter citing the developers — [Lemmy thread](https://scribe.disroot.org/comment/9996083)
- Mumble "supports text messaging alongside voice" — [FileHorse listing](https://www.filehorse.com/download-mumble/download/) (snippet); a comparison table lists Mumble text chat as "None" — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/) (conflict; see Gaps). Mumble 1.5 added a message-threshold option that suppresses some notifications on large servers — [Mumble 1.5.634 blog](https://www.mumble.info/blog/mumble-1.5.634) (snippet)
- Stoat: servers, channels, file sharing (20 MB limit), markdown, custom emoji, group DMs up to 50 members, bots usable in group DMs, settings sync — [stoat.chat](https://stoat.chat/). GIF search (Gifbox), slow mode and push notifications arrived in the July 2026 update — [AlternativeTo news](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/). No threads — [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- Fluxer: markdown and code blocks, LaTeX, threads, forum channels, announcement channels, message search with filters, bookmarks, message forwarding, personal notes channel, 500 free emoji per community, custom stickers — [fluxer.com](https://fluxer.com/). Threads and forums are still "early beta" on the roadmap — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026). No GIF picker — [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- Element: E2EE messaging, spaces, file sharing, bridges, bots, widgets — [element.io features](https://element.io/en/features); [Wikipedia: Element](https://en.wikipedia.org/wiki/Element_(software)). Threads yes, GIF picker only via integrations, custom emoji "✓" — [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026); contradicted on custom emoji ("not supported by default") by [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix)
- Steam Chat: inline images, video and GIFs, paste from clipboard, embeds (YouTube, Imgur, Giphy, Twitter, Twitch), link previews, /giphy, /code, /me, /spoiler, about two weeks of group history — [Steam Chat update page](https://steamcommunity.com/updates/chatupdate) (2018)

### Inferences
- The chat features that sources actually name when they fault an app are few: messages arriving while offline, images shown inline, emoji/GIFs, and upload size. Threads, forums, polls and stickers are named as differentiators in comparison tables but not as reasons people give up on an app.
- A 10–20 MB free upload limit is the going rate (Discord 10 MB, Stoat 20 MB); large uploads are where Discord monetizes.
- Custom emoji inside a community is free in every Discord-shaped app; charging happens only for using them elsewhere (Discord Nitro, Fluxer Plutonium).

### Gaps
- Replies, reactions, typing indicators, edit/delete, pins, mentions, spoilers, link embeds, unread state, drafts and polls could not be confirmed from an opened page for most apps (they are not listed on marketing pages, and help centers were unreachable).
- Mumble text chat: sources conflict (FileHorse says it exists; tech-insider says none). *Unverified recollection:* Mumble has channel and private text messages with basic HTML/markdown and image paste, but no server-side history — messages are lost if you are not connected.
- *Unverified recollection (Discord):* replies, reactions, emoji and GIF pickers, typing indicator, edit/delete, pins, full search with filters, @user/@role/@everyone/@here, markdown with code blocks, spoiler tags, rich link embeds, per-channel unread markers and mention badges, per-channel local drafts, and polls (added 2024) are all on the free tier.
- *Unverified recollection (Element):* replies, reactions, edits, read receipts, typing indicators, polls, voice messages and threads exist; custom emoji depends on client/MSC support.
- No file-size limit found for Fluxer, Element (homeserver-configured), TeamSpeak or Steam.

## People and server: presence, members, roles, moderation, invites, friends

### Takeaway
Roles with granular permissions, kick/ban and invites are universal in the genre, including the old voice tools (TeamSpeak's power system, Mumble's ACLs); timeouts and an audit log are advertised by Discord-shaped apps (Fluxer lists both). Friend lists and rich presence are strongest on Discord and Steam; none of this is paid anywhere.

### Cited Findings

| Feature | Discord | TeamSpeak 3 | TeamSpeak 6 (beta) | Mumble | Stoat | Fluxer | Element | Steam Chat |
|---|---|---|---|---|---|---|---|---|
| Presence / status | ? | ? | ? | ? | ? | ? | ? | Y, incl. Invisible [Steam] |
| Rich presence (game activity) | Y, SDK since Dec 2017 [D-wiki] | ? | ? | ? | ? | ? | ? | Y [Steam] |
| Member list | ? | Y (channel tree) | Y: avatars preview when channel collapsed [TS-b1] | Y (channel tree) [M-wiki] | ? | ? | ? | Y [Steam] |
| Profiles / avatars | Y; decorations + profile themes (Oct 2023) [D-wiki] | ? | Y avatars [TS-b1] | Y avatars in overlay [M-wiki] | Y: animated avatars, per-server avatars, banners free [S-home] | ? | ? | Y [Steam] |
| Nicknames | ? | ? | ? | ? | ? | ? | ? | Y, synced [Steam] |
| Roles and permissions | Y | Y: power-based, 5-tier hierarchy [TS-wiki] | Y: hierarchical, granular [TS-feat]; "hard to find" in beta1 per users [TS forum] | Y: ACL + groups [M-wiki][M-home] | Y: role-based [S-home][Eng] | Y; free role icons [F-home] | P: power levels, "permissions differ from Discord roles" [Zap] | Y: roles + hierarchy [Steam] |
| Invites | ? | ? | ? | P: mumble:// URLs [M-docs] | ? | ? | ? | Y: invite links [Steam] |
| Kick / ban | ? | ? | ? | ? | Y moderation tools [S-home] | Y [F-home] | ? | ? |
| Timeout | ? | ? | ? | ? | ? | Y [F-home] | ? | ? |
| Audit log | ? | ? | ? | ? | P: "limited retention/audit" [Zap] | Y [F-home] | ? | ? |
| Friend list | ? | ? | Y: contact list [TS-b1] | ? | ? | ? | ? | Y: favorites, categories, grouped by game [Steam] |
| Account model | e-mail/phone; ID in some regions [Soap] | none: unique ID [TS-wiki] | myTeamSpeak account [TS-b1] | certificate [M-home] | e-mail required [Soap] | no e-mail required [Soap] | matrix.org needs e-mail [Soap] | Steam account |
| Server discovery | ? | ? | Y: public server directory [TS-b1] | ? | Y: Discover [S-home] | ? | ? | ? |

Individual findings:

- TeamSpeak 3 grants permissions by unique ID in place of account registration and uses integer "Power"/"Needed Power" values across a five-tier hierarchy — [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak)
- A TS6 beta1 forum reviewer said channel permissions were missing or very hard to find — [TeamSpeak beta1 thread](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925/76) (snippet)
- Mumble: "extensive user permission system (ACL)", public/private-key authentication by default — [mumble.info](https://www.mumble.info/); channels have groups and access control lists — [Wikipedia: Mumble](https://en.wikipedia.org/wiki/Mumble_(software))
- Stoat: role-based permissions, moderation tools and moderation bots, animated avatars, server-specific profile pictures and profile banners free for everyone — [stoat.chat](https://stoat.chat/)
- Fluxer: roles with specific permissions, timeouts, kicks and bans, a moderation audit log, free role icons — [fluxer.com](https://fluxer.com/)
- Matrix/Element: permissions work differently from Discord roles; moderation needs extra tooling and conventions; moderation and large-community features lag Discord — [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- Steam Chat: friends list with favorites, custom categories, grouping by game/party, "Invisible" status, rich presence, role-based group permissions with hierarchy, invite links, nicknames synced across sessions — [Steam Chat update page](https://steamcommunity.com/updates/chatupdate) (2018)
- Discord: rich presence SDK (Dec 2017), avatar decorations and profile themes (Oct 2023), server limit of 25,000,000 members — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)

### Inferences
- For a private friend group, the moderation depth that reviewers discuss (audit retention, AutoMod, large-community tooling) is aimed at public communities; the sources that address small groups never mention it as a need.
- Sign-up friction (e-mail, phone, ID) has become a comparison axis in 2026 because of Discord's age verification; "no personal info to sign up" is used as a selling point by Fluxer and others.

### Gaps
- Discord's presence states, member list, nicknames, invites, kick/ban/timeout, audit log and friend list were not confirmed from an opened page. *Unverified recollection:* all exist and are free (online/idle/do-not-disturb/invisible plus custom status; per-server nicknames; expiring/limited invite links; kick, ban, timeout; audit log; friends with requests and blocking).
- Presence/status, nicknames, invites and friend lists for Stoat, Fluxer and Element were not verified.
- *Unverified recollection:* TeamSpeak 3 has server/channel groups, ban lists, complaints, and privilege keys (tokens) used like invites; Mumble has kick/ban, registered users and a friends marker on names.

## App: notifications, tray, startup, updates, keybinds, themes, platforms, bots

### Takeaway
All apps ship a Windows desktop client and most have mobile and web clients (Mumble's mobile story is the weakest); bots/webhooks and themes are common, with custom CSS theming a selling point of Stoat and Fluxer. Per-channel mute, tray, autostart, auto-update and keybind settings were almost never documented on the pages reachable in this session, so the matrix here is thin.

### Cited Findings

| Feature | Discord | TeamSpeak 3 | TeamSpeak 6 (beta) | Mumble | Stoat | Fluxer | Element | Steam Chat |
|---|---|---|---|---|---|---|---|---|
| Windows desktop app | Y | Y [TS-wiki] | Y [TS-wiki] | Y [M-wiki] | Y [S-home][Eng] | Y [F-home] | Y [E-wiki][Eng] | Y (Steam client) [Steam] |
| Web client | Y | N | ? | N | Y [S-home] | Y [F-home] | Y [E-wiki] | Y [Steam] |
| Mobile | Y, iOS + Android [TI] | Y, iOS + Android [TS-wiki][TI] | Y [TS-feat] | P: third-party Android (Mumla), iOS client unmaintained [M-wiki][TI] | Y, iOS + Android [S-home][S-at] | P: public beta [F-road] | Y [E-wiki] | ? |
| Notifications | ? | ? | ? | P: threshold option for large servers [M blog] | Y: push on all platforms (Jul 2026) [S-at] | Y: custom notification sounds [F-home] | ? | Y: per-group notification settings [Steam] |
| Per-channel mute | ? | ? | ? | ? | ? | ? | ? | P: per group [Steam] |
| System tray | ? | ? | ? | ? | ? | ? | ? | ? |
| Start with Windows | ? | ? | ? | ? | ? | ? | ? | ? |
| Auto-update | ? | ? | ? | ? | ? | ? | ? | ? |
| Keybind settings | ? | ? | ? | Y: global shortcuts [M-docs] | ? | ? | ? | ? |
| Themes / appearance | ? | P: add-ons/themes via myTeamSpeak [TS-feat] | Y: custom themes and fonts [TS-feat][TS-b1] | ? | Y: built-in + community themes [S-home][Eng] | Y: custom CSS themes [F-home] | Y: "can be themed freely" [Eng] | P: compact mode [Steam] |
| Streamer mode | ? | ? | ? | ? | ? | ? | ? | ? |
| Multiple servers | Y: 100 free, 200 Nitro [eesel][D-nitro] | Y | Y | Y | Y | Y | Y (federated) | Y groups |
| Multiple accounts / instances | ? | ? | ? | ? | ? | Y: accounts on several instances stay connected [F-road] | ? | ? |
| Bots | Y: app directory, ~430,000 active bots (2021) [D-wiki] | P: "limited (plugins)" [TI] | P: most TS3 plugins incompatible [supercraft] | Y: music bots etc. connect as clients [M-home] | Y: public bot API, fewer ready-made bots [S-home][Zap] | Y: bots, Discord-style API; slash commands/components planned 2026 [F-home][Soap][F-road] | Y: bots, bridges, widgets [E-feat][E-wiki] | ? |
| Webhooks | ? | ? | ? | ? | ? | Y [F-home] | ? | ? |
| Self-hosting | N [Soap] | Y, 32 slots free [TS-wiki] | Y, beta server, 32 connections [TS docs] | Y, unlimited [TI] | Y [S-home] | Y [F-home] | Y [E-wiki] | N |
| Languages | ? | ? | es-MX, pl, pt-BR added in beta1 [TS-b1] | ? | ? | 44 languages [F-home] | ? | ? |
| Ads | Y: Quests, mobile video ads [Soap] | ? | ? | N | N [S-home] | N [Soap] | N [Soap] | ? |

Individual findings:

- Discord has a bot ecosystem with an official app directory (2022) and a Social SDK (March 2025) — [Wikipedia: Discord](https://en.wikipedia.org/wiki/Discord)
- TeamSpeak clients exist for Windows, macOS, Linux, iOS and Android — [Wikipedia: TeamSpeak](https://en.wikipedia.org/wiki/TeamSpeak); TS6 offers custom themes and fonts and add-ons through myTeamSpeak — [teamspeak.com features](https://www.teamspeak.com/en/features/overview/)
- Mumble mobile: an iOS client and third-party Android clients (Mumla; Plumble discontinued in 2016) — [Wikipedia: Mumble](https://en.wikipedia.org/wiki/Mumble_(software)); a 2026 comparison calls iOS unmaintained since 2017 — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/)
- Mumble exposes RPC subcommands and documents where settings are stored — [Mumble user documentation](https://www.mumble.info/documentation/user/)
- Stoat: built-in themes plus community themes from Discover, public API used by the official apps — [stoat.chat](https://stoat.chat/); push notifications on all major platforms from July 2026 — [AlternativeTo news](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/); smaller ecosystem with fewer ready-made bots and fewer integrations — [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons)
- Fluxer: bots and webhooks, custom CSS themes, custom notification sounds, 44 languages, native Linux packages — [fluxer.com](https://fluxer.com/); the desktop app keeps accounts on multiple instances connected; bot slash commands, components and interactions planned for 2026 — [Fluxer roadmap 2026](https://canary.fluxer.com/blog/roadmap-2026)
- Element relies more on bridges, bots and widgets for integrations; the experience depends on the chosen Matrix client — [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons); [Wikipedia: Element](https://en.wikipedia.org/wiki/Element_(software))
- Steam Chat works in a web browser without the Steam client and has per-group notification settings — [Steam Chat update page](https://steamcommunity.com/updates/chatupdate) (2018)
- Browser-based use of Fluxer, Matrix and Stoat on consoles is text-only because console browsers block the microphone — [codakey: discord alternatives wishlist](https://codakey-static.pages.dev/projects/discord-alternatives-wishlist) (snippet; community-maintained)

### Inferences
- System tray, start with Windows, auto-update and a keybind settings page are treated as so basic that neither vendors nor reviewers mention them; absence of evidence here is not evidence that apps lack them.
- For a private friend group, bots/webhooks are the app-level feature most often used to rank alternatives against Discord (Stoat "fewer ready-made bots", TeamSpeak "limited"), but the one comparison that addresses an 8-person group only mentions "scheduling bots" as a convenience.

### Gaps
- No opened source covers system tray, start with Windows, auto-update, per-channel mute or streamer mode for any app. *Unverified recollection:* Discord has all five (tray with minimize-to-tray, open on startup, silent auto-update, per-channel and per-server mute with durations, Streamer Mode that hides personal info and can auto-enable with OBS), plus account switching and a full keybinds page; TeamSpeak 3 and Mumble have tray icons, hotkey/shortcut editors and update checks; Element desktop has tray, autostart and auto-update.
- Webhooks for Stoat and Element were not verified.
- Whether TS6 has a web client was not found.

## Which features are "must-have" versus "nice to have" for a small friend group, and what are alternatives criticized for lacking?

### Takeaway
What sources treat as non-negotiable is narrow: reliable low-latency voice, screen share that works (with audio, at decent quality), persistent text with offline delivery and inline images, zero-friction onboarding (no server to run, a mobile app), and stability. Alternatives are most often faulted for instability and immaturity (Stoat, Fluxer, TS6 beta), missing or weak video/screen share (Mumble, TeamSpeak 3, Stoat until 2026), poor text chat (TeamSpeak 3, Mumble), setup complexity and un-Discord-like UX (Matrix/Element), and a smaller bot/integration ecosystem.

### Cited Findings
- For a small friend group (about 8 people), one 2026 comparison picks Discord "by a wide margin" because it bundles voice, text, scheduling bots and easy mobile onboarding with no server to run; it judges 64 kbps voice and 50–100 ms latency sufficient at that size — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/)
- Discord's free AI noise cancellation (Krisp) is listed as a standout against TeamSpeak and Mumble — [tech-insider.org](https://tech-insider.org/discord-vs-teamspeak-vs-mumble-2026/)
- TeamSpeak is recommended for high-quality, low-latency voice, but faulted for basic text chat and media sharing, no built-in video calls and no emoji or GIFs — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- Mumble is faulted for an outdated interface, fewer features, and being unsuited to video, media sharing or screen sharing — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- Community complaints about TeamSpeak: messages sent while you are offline are missed; you cannot simply attach a screenshot in chat; dated UI; Overwolf bundling; closed source — [Lemmy thread](https://scribe.disroot.org/comment/9996083)
- TS6 beta feedback: users asked for server-side screen/camera sharing and screenshots in chat; channel permissions hard to find; one user reported their whole group uninstalling the new client UI as "almost unusable" — [TeamSpeak forum threads](https://community.teamspeak.com/t/teamspeak-6-0-0-beta1-screen-camera-sharing-communities-design-overhaul/54925) (snippets)
- Stoat is called the closest alternative in design and usability, but "feature support isn't on par", with capacity problems, lag during surges and slow onboarding; the reviewer frames it as trading stability for privacy — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy). A community comparison describes Stoat as looking most like Discord but with core features broken — [codakey: discord alternatives wishlist](https://codakey-static.pages.dev/projects/discord-alternatives-wishlist) (snippet; community-maintained, undated)
- Stoat's first voice system was "initially unusable in production"; 2026 reviews describe its voice and video as available but less polished than Discord — [vale.rocks: Stoat history](https://vale.rocks/posts/stoat-history) (snippet); [windowsreport.com](https://windowsreport.com/best-discord-alternatives-to-try-in-2026/) (snippet)
- Stoat's screen share shipped at 720p/30 with higher quality promised "soon" — [AlternativeTo news](https://alternativeto.net/news/2026/7/group-chat-app-stoat-adds-video-chat-screen-sharing-gif-search-and-push-notifications/)
- Fluxer is described as the closest one-to-one Discord successor, with some community members preferring Stoat over concerns about how Fluxer was developed — [codakey: discord alternatives wishlist](https://codakey-static.pages.dev/projects/discord-alternatives-wishlist) (snippet). It is still pre-stable ("canary moves to stable after the last serious bugs are fixed") — [Fluxer roadmap, via HN mirror](https://hackernews-dynamic.seasondane.workers.dev/news/48390881) (snippet). A self-hoster found Fluxer's self-hosting docs returning 404 — [Lemmy thread](https://scribe.disroot.org/comment/9996083)
- Element/Matrix: needs more technical skill; UI is less Discord-like; device verification and key management are fiddly; more moving parts to self-host (homeserver, media, TURN, calling stack); no custom emoji by default; moderation and large-community features lag — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026); [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons); [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix)
- Lack of end-to-end encryption is listed against Discord (text), Fluxer, TeamSpeak, Mumble and Stoat — [codakey wishlist](https://codakey-static.pages.dev/projects/discord-alternatives-wishlist) (snippet); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- The reasons people give for leaving Discord in 2026 are privacy and control (age verification, ID uploads, the ~70,000-ID breach, ads), not missing features — [TechCrunch](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy); [Engadget](https://engadget.com/2193599/open-source-discord-alternatives-what-stoat-and-element-actually-fix); [soapbox.pub](https://soapbox.pub/blog/best-discord-alternatives-2026)
- One guide says TeamSpeak suits a friend group or small team rather than a 5,000-member community — search summary of 2026 listicles (page not identified; see Gaps)
- Stoat has a smaller ecosystem with fewer ready-made bots and integrations — [zap-hosting.com](https://zap-hosting.com/en/blog/2026/02/the-best-self-hosted-discord-alternatives-2026-ranking-pros-cons)

### Inferences
Proposed split for a lightweight Windows voice + screen-share + chat app for a private friend group, derived from which features (a) appear in every living app in the matrix and (b) are named when an app is criticized. This is the researcher's synthesis, not a quoted ranking:

- **Essentials (genre standard; an app is faulted when one is missing or unreliable)**
  - Voice: stable low-latency voice; open mic and push-to-talk; noise suppression and echo cancellation; per-user volume; mute/deafen; a speaking indicator.
  - Screen share: screen or window share with audio; at least 720p/30 (Discord free and Stoat are the floor; 1080p/60 already beats both); more than one share at a time.
  - Text: persistent channels with history and offline delivery; inline images/file upload around 10–20 MB; emoji; mentions; edit/delete; unread state; link previews.
  - People: member list with presence; simple roles (admin vs member is enough for a private group); invites.
  - App: notifications with per-channel mute; tray; auto-update; keybind settings; no server for friends to run and low sign-up friction.
- **Expected by Discord users but not decisive for a small group** (present in Discord and one or two clones; named in comparison tables, not in complaints): replies, reactions, custom emoji, GIF picker, pins, search, markdown/code blocks, spoilers, DMs/group DMs, camera video, join/leave sounds, AFK handling, pop-out/PiP of a share, themes, mobile client.
- **Extras** (one or two apps only, or paywalled on Discord): soundboard, priority speaker, positional audio, in-game overlay, watch-together activities, threads/forums, stickers, polls, streamer mode, audit log, timeouts, bots/webhooks, 4K/60 share, bitrate above ~96–128 kbps, E2EE, federation, web client.
- The most repeated criticism of alternatives is not a missing checkbox but reliability and polish of the core (voice that works, shares that do not drop, a server that stays up). A small app that does the essentials reliably addresses the criticism reviewers actually make.
- Where alternatives try to beat Discord rather than match it, they choose screen-share quality without a paywall (TeamSpeak 1440p/4K at 60 fps) and privacy (no ID, no ads, E2EE). Those are the two areas where being better than Discord's free tier is noticed.

### Gaps
- No source found that surveys small friend groups directly about must-have vs nice-to-have features; the split above is inferred from reviews and community threads, most of which are listicles or vendor-authored.
- The PC Gamer hands-on test of three free alternatives ([link](https://www.pcgamer.com/hardware/ive-tested-three-free-discord-alternatives-in-a-desperate-attempt-not-to-offer-up-my-personal-data-just-to-talk-to-my-favorite-weirdos)) could not be read (content truncated), so its findings are not included.
- The YouTube comparison "RIP Discord: Self-Hosted Discord Alternatives Tested" (TeamSpeak, Stoat, Fluxer, Matrix) was not accessible; only the discussion thread about it was read.
- No source addressed soundboard, overlay or push-to-talk as reasons for (or against) switching.
- tech-insider.org reliability: it labels the client "TeamSpeak 5", says TeamSpeak has no built-in noise suppression (TeamSpeak's own page lists it) and says Mumble has no text chat; its latency and bitrate figures are unverified. Use it for the small-group verdict and treat its numbers as indicative only.
- The statement "TeamSpeak suits a friend group, not a 5,000-member community" and a remark about weak Steam Chat screen share came from a search summary without a resolvable source page.
