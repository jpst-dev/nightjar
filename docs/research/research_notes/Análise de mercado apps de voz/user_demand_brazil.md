# User demand and Brazilian context for voice/chat community apps (state as of 2026-11-13)

Reading notes for the report writer:

- Research date: 2026-11-13. Every dated fact carries its source date; anything before August 2026 is marked as older where it matters.
- "(snippet)" after a finding means it comes from a search-result summary of that page and the page itself was not opened; treat those as lower confidence.
- Vendor pages (Salinha, CompartilharTela, WorkAdventure, Kosmi, Fluxer help pages, Stoat release notes) are marked as such: good for what the product claims, weak for anything else.
- Direct forum evidence is thin: Reddit threads did not surface in search, so user statements come mainly from Hacker News, the TeamSpeak community forum, a GitHub issue and one X post. This is a real limitation of these notes.

## 1. Brazil: status of Discord under the ECA Digital (Lei 15.211/2025) and the ANPD

### Takeaway
Verified: by a preventive order of the ANPD's Superintendência de Fiscalização dated 2026-08-12, Discord turned off all real-time video (camera, screen share, Go Live) for everyone in Brazil on 2026-08-17; voice and text still work. The latest dated evidence found (2026-09-25 press, 2026-10-08 Exame, a vendor page updated 2026-10-26) says the suspension stands, Discord's appeal was refused at the first level and is waiting for the ANPD's Conselho Diretor, and there is no return date; no report of a restoration or of a final ruling was found up to 2026-11-13.

### Cited Findings

Timeline (verified in several outlets):
- 2026-08-07: the federal government announced it would seek Discord's accountability and its removal from use in Brazil, after a 13-year-old died in Naviraí (MS) in late July during a live stream on the platform; Jorge Messias gave the government's position; the article reports no court decision — [BPMoney, 2026-08-07](https://bpmoney.com.br/?p=415675)
- 2026-08-07: the ANPD sent Discord 13 technical questions with answers due 2026-08-14 (per Discord) — [Tecnoblog, 2026-08-24](https://tecnoblog.net/noticias/discord-recorre-para-reverter-suspensao-de-lives-no-brasil/)
- 2026-08-12: the Superintendência de Fiscalização issued a preventive measure ordering Discord to disable Go Live and equivalent video features within three business days — [ANTI/HYPE, 2026-09-19](https://antihype.com.br/c/seguranca/discord-anpd-brecha-video-suspensao/); [Conjur, 2026-08-13 (snippet)](https://conjur.com.br/2026-ago-13/anpd-suspende-transmissoes-ao-vivo-do-discord-no-brasil/)
- 2026-08-17: the restriction took effect; fines of up to R$ 50 million per infraction are cited — [Tecnoblog, 2026-08-24](https://tecnoblog.net/noticias/discord-recorre-para-reverter-suspensao-de-lives-no-brasil/); [O Tempo, 2026-08-17 (snippet)](https://www.otempo.com.br/brasil/2026/8/17/discord-comeca-a-suspender-chamadas-de-video-e-compartilhamento-de-tela)
- 2026-08-24: Discord filed an administrative appeal. Arguments: the ANPD may only warn and fine, and a suspension needs a court order; a measure of this reach needed the Conselho Diretor, not one superintendent; the order came before the answer deadline; the stream in the triggering case reached 51 unique accounts over about two hours, not 200+ simultaneous viewers; the DAVE end-to-end encryption schedule was public since 2025 — [Tecnoblog, 2026-08-24](https://tecnoblog.net/noticias/discord-recorre-para-reverter-suspensao-de-lives-no-brasil/)
- 2026-08-26: the AGU filed a civil public action in the Federal Court of the DF asking R$ 500 million in collective moral damages and adjustments within 15 days under a R$ 500,000 daily fine; Discord called it disproportionate — [ANTI/HYPE, 2026-09-19](https://antihype.com.br/c/seguranca/discord-anpd-brecha-video-suspensao/)
- Mid-September 2026: GloboNews found at least two tools in Discord's Activities that still let Brazilian users share a screen and show live images; the ANPD questioned Discord, which removed them — [ANTI/HYPE, 2026-09-19](https://antihype.com.br/c/seguranca/discord-anpd-brecha-video-suspensao/); [Núcleo, 2026-09-22](https://nucleo.jor.br/curtas/2026/09/22/discord-leva-nova-chapuletada-da-anpd/)
- 2026-09-24: the ANPD refused Discord's request to resume video and said Discord had not given enough technical proof that the block is complete and cannot be bypassed (it wants logs, configurations, tests and architecture documents, not screenshots). The agency did not conclude that Discord broke the order. The decision is not final: the appeal went to the Conselho Diretor, and the features stay off until it rules. A daily fine would need a Conselho Diretor decision — [O Tempo / Folhapress, 2026-09-25](https://www.otempo.com.br/brasil/2026/9/25/discord-anpd-nega-volta-das-lives-no-brasil-e-cobra-provas-de-bloqueio)
- A legal commentary gives 2026-09-17 as the date the Superintendência denied suspensive effect and sent the rest of the appeal to the Conselho Diretor (snippet) — [Migalhas](https://www.migalhas.com.br/depeso/465747/caso-discord-quando-a-cautelar-do-regulador-vira-punicao)

Scope of the suspension:
- Discord's support page says the order covers all real-time video, including DMs, group DMs, voice channels and stages; text and voice stay available — [ANTI/HYPE, 2026-09-19](https://antihype.com.br/c/seguranca/discord-anpd-brecha-video-suspensao/)
- The ANPD's September note says the interruption must happen on Discord's servers and cover every way of creating, sending, receiving and watching video: desktop, mobile, browser, consoles, old versions, extensions, modified clients and automations — [O Tempo / Folhapress, 2026-09-25](https://www.otempo.com.br/brasil/2026/9/25/discord-anpd-nega-volta-das-lives-no-brasil-e-cobra-provas-de-bloqueio)
- Sources conflict on whether the ANPD order was limited to Go Live and Discord chose to go further: one outlet says the ANPD suspended only live streaming and Discord itself turned off all video while it talks to the agency (snippet) — [Agência GBC, 2026-08-18](https://agenciagbc.com/2026/08/18/discord-suspende-chamadas-de-video-e-compartilhamento-de-tela-no-brasil/); the ANPD's later note (above) reads the order as covering all video.
- What users see: an attempt to share returns a message that screen sharing is not supported in the region, and cameras show gray or disappear (vendor page) — [CompartilharTela](https://compartilhartela.com.br/alternativa-discord)

Conditions for the return:
- The block lifts only when Discord proves effective protection of children and teenagers, and the return needs the agency's express authorization; time alone does not reactivate anything — [ANTI/HYPE, 2026-09-19](https://antihype.com.br/c/seguranca/discord-anpd-brecha-video-suspensao/)
- The ANPD says Discord did not show a reliable mechanism to identify under-18s — [O Tempo / Folhapress, 2026-09-25](https://www.otempo.com.br/brasil/2026/9/25/discord-anpd-nega-volta-das-lives-no-brasil-e-cobra-provas-de-bloqueio)
- The ANPD says end-to-end encryption is not illegal; the issue is the lack of safeguards that offset the lower ability to detect risk in streams — [O Tempo / Folhapress, 2026-09-25](https://www.otempo.com.br/brasil/2026/9/25/discord-anpd-nega-volta-das-lives-no-brasil-e-cobra-provas-de-bloqueio)
- One specialist quoted in the press estimated three to six months to implement such mechanisms (snippet; an estimate, not a commitment) — [Agência UVA, 2026-08-17](https://agenciauva.net/2026/08/17/discord-suspende-compartilhamento-de-telas-e-cameras-no-brasil/)
- Discord said in September that it keeps working to restore video in Brazil — [Núcleo, 2026-09-22](https://nucleo.jor.br/curtas/2026/09/22/discord-leva-nova-chapuletada-da-anpd/)

Latest dated confirmations that the suspension still stands:
- 2026-10-08: Exame describes the suspension as the current context for the search for alternatives — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)
- 2026-10-26 (page update): a Brazilian vendor says the features are still off and gives no return date — [Salinha](https://salinha.live/alternativa-ao-discord)

Age verification and classification in Brazil before the suspension:
- Discord began age verification in Brazil in March 2026 to comply with the ECA Digital; in June 2026 the Ministry of Justice kept the app classified as not recommended for under-18s — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/); [Olhar Digital, 2026-06-15 (snippet)](https://olhardigital.com.br/2026/06/15/internet-e-redes-sociais/discord-ministerio-da-justica-mantem-classificacao-de-18-anos/)
- Since March the ECA Digital requires age estimation or a document for restricted channels; the user in the Naviraí case reportedly entered the live stream without this check — [BPMoney, 2026-08-07](https://bpmoney.com.br/?p=415675)

User response in Brazil:
- VPN: Proton's general manager reported an 800% overnight rise in free sign-ups from Brazil around 2026-08-18 (company-reported, not audited; snippet) — [TechRadar](https://techradar.com/vpn/vpn-services/proton-vpn-usage-spikes-in-brazil-amid-discord-feature-block); [Cybernews](https://cybernews.com/news/discord-brazil-suspension-vpn-downloads/)
- Whether a VPN restores video is disputed: one guide says the suspension is applied by Discord by account and region, not just IP, and that a VPN should not be treated as an automatic fix (snippet) — [Cybernews guide](https://cybernews.com/br/guia-vpn/discord-go-live-video-brasil/); a vendor page warns that a VPN or modified client may break Discord's rules — [CompartilharTela](https://compartilhartela.com.br/alternativa-discord)
- Workaround pattern promoted by Brazilian tools: keep voice and text on Discord and share the screen in a second tool through a link — [CompartilharTela](https://compartilhartela.com.br/alternativa-discord); [Salinha](https://salinha.live/alternativa-ao-discord)
- Small Brazilian blogs report gamers, streamers and friend groups as the most affected and looking at Stoat, TeamSpeak, Element/Matrix and Mumble; no numbers — [Tinnymoon, 2026-08-19](https://www.tinnymoon.com.br/2026/08/discord-perde-lives-e-compartilhamento.html)

### Inferences
- For a Brazilian friend group, Discord in November 2026 is a voice and text app with no camera and no screen share. Screen share with audio is therefore the single feature with unmet demand in Brazil right now, and it is the product's core.
- The return has no date and depends on a regulator's express authorization plus proof of age checks; even when it returns, it will probably come with stronger age verification for Brazilian accounts. Both outcomes keep a private, invite-only tool attractive.
- The "second tool for the screen" pattern shows Brazilian groups are not abandoning Discord as a whole; they are patching one hole. An app that does voice and screen well can be adopted the same way first (alongside Discord), which lowers the bar for what chat features it must have.
- The ANPD's reasoning (private servers, shareable invites, live streaming, low monitoring) targets platforms open to the public and to minors. It is a regulatory risk to keep in mind for any public launch of a similar product in Brazil; it is not a statement about a closed friend-group server.

### Gaps
- No ruling of the ANPD's Conselho Diretor and no restoration notice was found; the newest dated press item on the case is from 2026-09-25, and the newest confirmation of the suspension is a vendor page of 2026-10-26. The ANPD's own site was not reached through search, so the state on 2026-11-13 is "still suspended, as far as found", not verified at the primary source.
- No number of Brazilian Discord users affected was found.
- No measurement of how many Brazilians actually migrated, and to which app; only search-interest and VPN-signup claims.
- The outcome of the AGU's civil action (injunction granted or not) was not found.
- The TechRadar and Cybernews VPN articles could not be opened (truncated / 403); the 800% figure rests on search summaries of them.

## 2. Alternatives people are moving to in 2026, with strengths and complaints

### Takeaway
No alternative matches Discord across voice, screen share, chat and mobile: TeamSpeak 6 wins on voice and free quality control but has peer-to-peer screen share and no modern mobile app; Stoat only got screen share in July 2026 and caps it at 720p30; Fluxer is the closest clone but young, with audio bugs in screen share. In Brazil, small local tools (Salinha, CompartilharTela) appeared specifically to fill the screen-share hole.

### Cited Findings

TeamSpeak (TeamSpeak 6, beta since January 2025):
- Added screen sharing, camera, group chat and public community search; unlimited channels and sub-channels, hierarchical permissions; claims encryption, echo cancellation and noise reduction; closed source; client free, server licence terms for version 6 still undefined — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)
- Official Android and iOS apps are still TeamSpeak 3; mobile users cannot watch screen shares — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)
- Hands-on (older, 2026-03-06): self-hosting by Docker Compose was easy; screen share quality is fully under the user's control with no subscription; screen share is limited to peer-to-peer (no server-routed share); joining is by IP address, not an invite link; the beta client needs a TeamSpeak account; no TS6 mobile app; judged fine for a group of up to 32 friends and the most polished self-hosted replacement the author tried — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/)
- Forum complaints (beta period, partly more than a year old; snippets): screen sharing used far more CPU than Discord in the same scenario, with no hardware acceleration; gameplay looked worse than on Discord and users asked for a better codec; peer-to-peer share exposes the IP address to the other party — [TeamSpeak community: hardware acceleration thread](https://community.teamspeak.com/t/gpu-encoding-bad-screen-share-performance/55041); [TeamSpeak community: videochat and screenshare thread](https://community.teamspeak.com/t/teamspeak-videochat-screenshare/727?page=2)
- Forum complaints (2026-02-06 to 02-10): the chat panel cannot shrink enough, so the embedded stream is small and full screen hides the chat; call controls and share controls sit in different corners; a stream can pop out to a window but several streams cannot each get their own window — [TeamSpeak community: UX feedback thread](https://community.teamspeak.com/t/feedback-ux-issues-with-teamspeak-6-client-screen-sharing-controls/63021)
- Older (2026-03-01): TeamSpeak saw a surge of new users after Discord's age-verification announcement and added two regions in February 2026; described as strong on low-latency voice and weak on text, media, emoji and GIFs — [TechCrunch, 2026-03-01](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)

Stoat (formerly Revolt):
- Called the closest alternative in design and usability; open source; had capacity problems, lag and slow onboarding during the February 2026 surge; feature support not on par with Discord (older, 2026-03-01) — [TechCrunch, 2026-03-01](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- Video chat and screen share shipped on 2026-07-17 in every voice channel, DM and group DM, on Windows, macOS, Linux, browser and mobile; share a screen or a window with or without audio; no limit on simultaneous shares; capped at 720p30 "for now"; shared sound unreliable on Wayland; the same release added join/leave and message sounds, push notifications and a GIF picker; the post is titled as the most requested feature (vendor release notes) — [Stoat release notes, 2026-07-17](https://stoat.chat/release-notes/93eb1f4ec77444ca9fb13617e0e6c0b1)
- Before that release, a user post from February 2026 judged Fluxer the better pick because Stoat needed more work and had no screen sharing (snippet) — [X post, February 2026](https://x.com/dabuyuu/status/2022942755023167646)
- A review site says voice is clear with 2 to 4 people and can be buggy with 5 or more, and screen share is less polished than Discord's (snippet; low-quality source with internal inconsistencies) — [ReviewNexa](https://reviewnexa.com/stoat-review/)
- Brazilian blog: Stoat's user base and its bot and integration ecosystem are still much smaller, and it is less mature — [Tinnymoon, 2026-08-19](https://www.tinnymoon.com.br/2026/08/discord-perde-lives-e-compartilhamento.html)
- Neither Stoat nor Fluxer offers end-to-end encryption for chat (snippet) — [Soapbox blog](https://soapbox.pub/blog/best-discord-alternatives-2026)

Fluxer:
- Free and open source (AGPLv3), public since January 2026, by Fluxer Platform AB; 125 thousand users on its main server in March 2026; interface closest to Discord's; text and voice channels, DMs, video calls, screen share; 34 languages including Portuguese; a voice region in São Paulo; Android and iOS apps in beta in September 2026; self-hosting needs Docker Compose, a domain and open voice ports; optional paid plan "Plutonium" on the hosted version; federation only planned — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)
- Open bug (about September 2026): when sharing a screen with audio, each person's voice shows up in the other's stream, on browser and desktop (snippet) — [Fluxer GitHub issue 2914](https://github.com/fluxerapp/fluxer/issues/2914)
- Fluxer's own help pages say calls on the current system are not end-to-end encrypted, a new voice system is planned for 2026, there are no whisper or sub-channels in voice, and list as known problems that system-audio share on desktop should leave out the call's own sound and that changing the shared window should keep the audio (snippets; vendor) — [Fluxer help: voice and video](https://fluxer.com/en-GB/help/voice-and-video); [Fluxer help: new voice system](https://fluxer.com/en-GB/help/new-voice-system-reported-problems)
- Described elsewhere as a public beta by a single developer (snippet) — [Vecosys](https://www.vecosys.com/best-discord-alternatives-2026/)

Element / Matrix:
- Self-hosted, end-to-end encrypted, federated; setup and interface need more technical knowledge than Discord (older, 2026-03-01) — [TechCrunch, 2026-03-01](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)
- A Hacker News commenter likes Matrix as near-real-time developer chat and still uses Discord too — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)

Mumble:
- Free, open source, low-latency voice; outdated interface; better for voice than for video, media or screen sharing (older, 2026-03-01) — [TechCrunch, 2026-03-01](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)

Guilded:
- Shut down by Roblox in September 2025; not an option — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)

Brazilian and "watch together" tools that grew out of the suspension (all vendor pages):
- Salinha (Fystec, Patos de Minas, MG): for friend groups; screen share up to 1440p or native resolution, up to 144 fps, with audio, free; always-open voice rooms per group; YouTube and music in sync; remote play on a friend's PC for up to 4 players; rooms of up to 12 people; no bots; Google sign-in; browser, Windows, Android, Linux; calls and DMs only between friends, invite-only groups with no public search; minimum age 13; unsigned Windows installer that triggers warnings; recommends using it next to Discord — [Salinha, updated 2026-10-26](https://salinha.live/alternativa-ao-discord)
- A search summary of the same Salinha page reported a 720p free limit, which conflicts with the 1440p/144 fps claim read on the page itself; the page content was read directly, so 1440p/144 fps is the claim to cite — [Salinha](https://salinha.live/alternativa-ao-discord)
- CompartilharTela: a website; create a room, send the link, no account and no install; 480p/720p/1080p; "watch YouTube together" mode; voice stays on Discord — [CompartilharTela](https://compartilhartela.com.br/alternativa-discord)
- WorkAdventure published a page aimed at the Brazilian block, offering browser video, voice and screen share free for up to 10 users (snippet) — [WorkAdventure](https://workadventu.re/article/discord-screen-sharing-alternative/)
- Kosmi pitches itself as a hangout alternative: watch-party rooms, browser games, video call and screen share with no download (snippet; vendor) — [Kosmi](https://kosmi.io/discord-alternative)

General:
- Discord still leads for bots and large public communities — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)

### Inferences
- The bar set by the alternatives for screen share is low: Stoat 720p30, TeamSpeak peer-to-peer without hardware encoding, Fluxer with audio-mixing bugs. A product that already does server-routed (SFU) 1080p share with isolated window audio is ahead of all three on the feature Brazilians currently lack.
- The Brazilian newcomers compete on the same niche as this product (private groups of about 12, no bots, high-quality share, watch together), which confirms the niche and also shows where they add things: synced YouTube/music and remote play.
- Recurring complaint themes across alternatives: share audio handled wrong (echoing the call, losing audio when switching windows), share view too small or no pop-out, no mobile app, joining by IP instead of a link, required account at a third party.

### Gaps
- Weered: nothing found in any search; could not confirm it exists as a relevant alternative.
- No independent review or user feedback on Salinha, CompartilharTela or Kosmi; everything is from their own pages.
- No head-to-head measurement of voice or share quality between Discord, TeamSpeak 6, Stoat and Fluxer.
- Tecnoblog, Canaltech, TecMundo and G1 round-ups of alternatives did not surface; Brazilian coverage here is Exame plus small blogs.
- Current (November 2026) state of TeamSpeak 6 screen share (hardware encoding, server-routed share) not confirmed; the forum complaints are from the beta period.

## 3. Missing features that make users go back to Discord

### Takeaway
The clearest pull back to Discord is the network (everyone already has it) followed by screen share that works with audio; next come a mobile app, invite links and the surrounding chat comforts (GIFs, emoji, notifications). Direct "we went back" testimony is scarce in what could be found; the evidence is mostly complaints and feature requests on the alternatives' own channels.

### Cited Findings
- Network effect: a Hacker News commenter (Telaneo) says Discord is too convenient for everybody else, so he is stuck with it, and would spin up a TeamSpeak server again only if Discord collapsed; another (nozzlegear) resents having to use it because gamers do — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Casual players already have Discord, so asking everyone to install and configure TeamSpeak is harder (snippet) — [AOL / Discord users moving to TeamSpeak](https://www.aol.com/articles/discord-users-abandoning-platform-teamspeak-145705876.html)
- Screen share as the deciding feature: a TeamSpeak forum user says screen sharing from friends is the only reason they cannot go fully back to TS3 and must move to Discord for it; another group says it would switch back from Discord to TeamSpeak if the share's CPU use and quality were fixed (snippets, beta period) — [TeamSpeak community: videochat and screenshare thread](https://community.teamspeak.com/t/teamspeak-videochat-screenshare/727?page=2); [TeamSpeak community: hardware acceleration thread](https://community.teamspeak.com/t/gpu-encoding-bad-screen-share-performance/55041)
- Stoat's own team labelled video and screen share its most requested feature when it shipped — [Stoat release notes, 2026-07-17](https://stoat.chat/release-notes/93eb1f4ec77444ca9fb13617e0e6c0b1)
- Lack of screen sharing in Stoat was named as a possible dealbreaker for groups during the February 2026 exodus (snippet) — [TechRadar](https://www.techradar.com/computing/social-media/so-many-discord-users-are-flocking-to-this-alternative-platform-its-making-stoat-crash)
- Share with audio, on every platform: a Hacker News commenter names voice chat plus working screen share with audio on Linux as the appeal of a third-party client — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Share audio correctness: Fluxer users report voices duplicated into the shared stream; Fluxer lists "system audio should leave out the call itself" and "audio survives a change of shared window" as problems to fix (snippets) — [Fluxer GitHub issue 2914](https://github.com/fluxerapp/fluxer/issues/2914); [Fluxer help: new voice system](https://fluxer.com/en-GB/help/new-voice-system-reported-problems)
- Mobile: the absence of a TS6 mobile app is called a major barrier for mostly-mobile Discord users; mobile TeamSpeak users cannot watch shares — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/); [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)
- Inviting friends: joining TeamSpeak by IP address rather than an invite link, and a mandatory vendor account, are listed as friction — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/)
- Chat comforts: TeamSpeak is marked down for basic text chat, no emoji or GIFs (older, 2026-03-01); Stoat's July 2026 release bundled a GIF picker, notification sounds and push notifications with screen share, and names granular per-channel notification settings as next — [TechCrunch, 2026-03-01](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy); [Stoat release notes, 2026-07-17](https://stoat.chat/release-notes/93eb1f4ec77444ca9fb13617e0e6c0b1)
- Viewing layout: TeamSpeak users ask for a bigger embedded stream with a small chat strip, one control area, and a separate window per stream — [TeamSpeak community: UX feedback thread](https://community.teamspeak.com/t/feedback-ux-issues-with-teamspeak-6-client-screen-sharing-controls/63021)
- Push-to-talk needs the desktop app: a Hacker News commenter uses the desktop client grudgingly because browser push-to-talk is unreliable — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Reviewer's verdict on TeamSpeak 6: works for a friend group, but for most Discord users switching to a far-from-equivalent experience is too big a compromise (snippet of the same article) — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/)
- Self-hosted platforms are said to lack ways to meet people outside the existing friend group and Discord's full feature set (snippet; analyst summary) — [CB Insights (Zulip profile)](https://www.cbinsights.com/company/zulip)

### Inferences
- Ranked by evidence found, for a small private group: (1) screen share with correct audio and decent quality; (2) zero-friction joining (a link, no third-party account); (3) a way to follow from the phone (at least chat and notifications); (4) chat comforts: GIFs, emoji/reactions, per-channel notification settings; (5) viewing ergonomics: bigger stream, pop-out, several streams.
- Bots, soundboard, overlay, presence/online list and DMs were on the list to check, but no concrete user statement about missing them was found. That is absence of evidence in a thin sample, not proof that they do not matter. Bots show up only as "Discord leads for large communities".
- Noise suppression did not appear as a reason to return to Discord in anything found; TeamSpeak advertises its own noise reduction and Discord added a new echo cancellation in September 2026, so it is treated as table stakes.

### Gaps
- No Reddit threads (r/discordapp, r/selfhosted, r/teamspeak, Stoat communities, r/brasil) could be retrieved; first-person "we tried X and went back because Y" accounts are missing from these notes.
- No evidence found, either way, on soundboard, game overlay, presence list, DMs, reactions or bots as return triggers for small groups.
- No Brazilian user testimony about what they miss in the tools they tried after August 2026.

## 4. What users dislike about Discord (where a small app can win)

### Takeaway
The recurring complaints in 2026 are age and identity checks after a 2025 leak of ID images, growing ads and upsells, high memory use of the Electron client, quality of screen share locked behind Nitro, and dependence on one company; in Brazil the last point became concrete when video disappeared overnight.

### Cited Findings
- Memory: the Electron client can grow beyond 4 GB of RAM on Windows by Discord's own admission; the Windows 11 app restarts itself when memory runs high (only when idle, after an hour, out of a call); a September 2026 Electron upgrade cut CPU but slightly raised memory — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- A Hacker News commenter measured the Linux client at 1,326 MB from a cold start (Venn1) — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Ads and upsells: Quests are opt-in reward ads; in September 2026 some US users saw daily fantasy sports ads; the review's cons list says ads are creeping into the app — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Hacker News commenters complain of prompts and upsells compared to casino lights (stasomatic) and of ads being pushed into the app (RankingMember) — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Screen share behind a paywall: free is up to 720p at 30 fps, Nitro up to 4K at 60 fps; Nitro Basic is $2.99/month, Nitro $9.99/month — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Competitors advertise against that paywall: quality above 720p needs Discord's paid plan (vendor) — [Salinha](https://salinha.live/alternativa-ao-discord); TeamSpeak 6 gives full control of share quality without a subscription — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/)
- Age and identity checks: the February 2026 plan (teen-by-default for everyone until verified, face scan or ID) drew a backlash; a third-party support vendor had leaked about 70,000 ID images in 2025; opposition to the vendor Persona added to it; searches for Discord alternatives reportedly rose 10,000% (snippet for the last two) — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included); [TechCrunch, 2026-02-24 (snippet)](https://techcrunch.com/2026/02/24/discord-delays-global-rollout-of-age-verification-after-backlash/)
- Personal data demands: a Hacker News commenter (Scaled) describes a sudden demand for a phone number as extortion for personal data; another reports data-export packages missing most of the account data and privacy tickets going to outsourced support; another notes messages became searchable by default with an opt-out — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Dependence on one company: a Brazilian blog frames the lesson of the suspension as the risk of a whole community depending on one company, and says the debate about alternatives was already growing in 2026 over privacy, company policy, age verification and control of communities — [Tinnymoon, 2026-08-19](https://www.tinnymoon.com.br/2026/08/discord-perde-lives-e-compartilhamento.html)
- Third-party clients are banned, which blocks lighter clients (Hacker News, Telaneo) — [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- IPO: Bloomberg reported a confidential IPO filing on 2026-01-06 (Goldman Sachs, JPMorgan) — [Bloomberg, 2026-01-06](https://www.bloomberg.com/news/articles/2026-01-06/chat-platform-discord-is-said-to-file-confidentially-for-ipo); as of a July 2026 update there was no public S-1, ticker or date, and a secondary-market valuation of about $8.5 billion, down from a $15 billion peak (snippet; investing blog) — [Curved Trading](https://curvedtrading.com/articles/en/investing/discord-ipo/)
- Revenue leans on Nitro and Server Boosts, with a growing ads and in-app commerce business (snippet) — [Tech Insider](https://tech-insider.org/discord-ipo-2026/)

### Inferences
- Points a small private app wins on by construction: no ads, no upsells, no quality paywall on screen share, no identity check, low memory (the product's WebView2/Tauri base is the lighter route the Hacker News thread itself points to), and the group owning its own server.
- The link between the IPO and worse monetization is commentary by users and analysts, not announced policy; report it as a fear, not a fact.
- Discord is working on its weakest technical point (a native client), so "lighter than Discord" may be a shrinking advantage over the next year or two; "no ads, no ID, no paywall, yours" is the durable one.

### Gaps
- No public S-1 and no confirmed IPO date found; one claim of a public 277-page S-1 (KuCoin, ValueTheMarkets, May 2026) is contradicted by other sources and was not used.
- No survey ranking these complaints by how many users hold them.
- The Verge article on the native client could not be read (paywalled); details come from Hacker News comments and the UpdateStar review.

## 5. Private groups of 5–20 friends: essential versus rarely used features

### Takeaway
No reliable survey or poll of feature use in small friend groups was found. What exists points one way: most Discord servers are tiny, voice takes close to half of active time, and the tools built for this niche ship voice, screen share with audio and watch-together first, and leave out bots and public discovery.

### Cited Findings
- As of 2022, 90% of Discord's private servers had fewer than 15 people (Discord data as relayed by aggregators; snippet; older) — [Whop](https://whop.com/blog/discord-statistics/); [Axis Intelligence](https://axis-intelligence.com/discord-statistics/)
- As of 2023, over 78% of monthly active users said they use Discord to hang out with friends and interest communities, and users spent time in about 3 friend servers a month (snippet; older; aggregator) — [Whop](https://whop.com/blog/discord-statistics/)
- Users spend 47% of active time in voice; voice sessions last about 53 minutes against 24 for text (snippet; attributed to an SQ Magazine survey that was not checked; treat as directional) — [Sci-Tech Today](https://www.sci-tech-today.com/stats/discord-statistics/)
- Daily time estimates conflict across aggregators (94 minutes versus 5.5 hours per user), so none is reliable (snippet) — [Thunderbit](https://thunderbit.com/blog/discord-statistics); [Gitnux](https://gitnux.org/discord-statistics/)
- Feature set chosen by a Brazilian product built for friend groups: screen share with audio at high resolution and frame rate, always-open voice room per group, synced YouTube and music, remote play for up to 4, rooms of up to 12, invite-only, explicitly no bots (vendor) — [Salinha](https://salinha.live/alternativa-ao-discord)
- Feature set of the minimal Brazilian tool: screen share by link plus watch YouTube together, nothing else (vendor) — [CompartilharTela](https://compartilhartela.com.br/alternativa-discord)
- A reviewer judged TeamSpeak 6 adequate for up to 32 friends on the strength of channels, contacts, group chats, file sharing without limits and screen share, and named mobile and invite links as the missing pieces — [XDA, 2026-03-06](https://www.xda-developers.com/i-tried-self-hosting-teamspeak-6-as-a-replacement-for-discord-its-surprisingly-functional/)
- First things Stoat added once basic chat and voice existed: video and screen share, then notification sounds, push notifications, a GIF picker; next on its list are higher share quality and per-channel notification settings (vendor) — [Stoat release notes, 2026-07-17](https://stoat.chat/release-notes/93eb1f4ec77444ca9fb13617e0e6c0b1)
- Bots and large public communities are where Discord is said to remain ahead, i.e. outside the small-group case — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)

### Inferences
- Essential for the 5–20 friends case, by convergence of what products ship and what users complain about: drop-in voice rooms, screen share with correct audio at good quality (several at once), text chat with images/GIFs and notifications, easy invites, and some phone access.
- Likely differentiators seen in the niche's newcomers and worth weighing next: watch together (synced YouTube/music), higher share quality than Discord's free tier, remote play.
- Rarely relevant for this size: bots, public discovery, moderation tooling, stages, server boosts. The evidence is that niche products omit them and nobody was found complaining; it is indirect.
- Because the typical Discord server is already under 15 people, the "small private group" case is the mainstream of Discord use, not an edge.

### Gaps
- No primary survey, poll or usage data on which features small friend groups use; the 47% voice figure and the server-size figure are second-hand and partly from 2022–2023.
- Nothing found on how often small groups use soundboard, overlay, activities/games, camera, or reactions.
- No data specific to Brazilian friend groups.

## 6. Discord-wide changes in 2025–2026 that shift expectations

### Takeaway
Discord in late 2026 is end-to-end encrypted for calls and screen share, has a global age-assurance system (launched September 2026 after a failed February attempt), slightly more generous free limits, more ads, and has announced a native client to replace Electron; these raise the baseline users expect (encryption, lower memory) and keep the irritants (age checks, ads, paywalled share quality).

### Cited Findings
- End-to-end encrypted calls (DAVE protocol): rollout finished March 2026, covering DMs, group DMs, voice channels and Go Live; stage channels excluded; older clients lost call access from 2026-03-01 — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Global age verification, first attempt (older): announced February 2026 as teen-by-default for all until verified by face scan or ID; delayed on 2026-02-24 to the second half of 2026 after a backlash; the CTO said the company missed the mark; Discord promised more options (such as a credit card), a public list of vendors, and said over 90% of users would never need to verify (snippets) — [TechCrunch, 2026-02-24](https://techcrunch.com/2026/02/24/discord-delays-global-rollout-of-age-verification-after-backlash/); [NBC News](https://www.nbcnews.com/tech/tech-news/discord-pushes-back-age-verification-rollout-backlash-rcna260604)
- Global age verification, launched 2026-09-24: accounts are sorted into teen or adult by account signals (not message content); those classed as teens are blocked from age-restricted content and settings; over 90% are expected not to verify actively — [AlternativeTo, 2026-09-24](https://alternativeto.net/news/2026/9/discord-rolls-out-global-age-verification-despite-user-backlash-most-won-t-need-to-verify/)
- The verification methods are reported differently: credit card, app-store age range, Google Wallet and AgeKey, with no ID or biometrics — [AlternativeTo, 2026-09-24](https://alternativeto.net/news/2026/9/discord-rolls-out-global-age-verification-despite-user-backlash-most-won-t-need-to-verify/); contradicted by a review listing credit card check, video selfie or ID scan — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Face estimation or ID checks were already required by law in the UK and Australia, with Brazil to follow (snippet; older, February 2026) — [WTOP / AP, 2026-02-25](https://wtop.com/national/2026/02/discord-pushes-back-global-age-verification-rollout-amid-criticism-promises-transparency/)
- Free limits: uploads rose from 10 MB to 20 MB in August 2026; free screen share stays at 720p30 with up to 50 viewers — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Pricing: Nitro Basic $2.99/month (50 MB uploads), Nitro $9.99/month (HD streaming up to 4K60, 1 GB uploads, two boosts) — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- New features in 2026: echo cancellation on Windows that also removes other PC audio (September); Favorites, Bookmarks, Reminders, a "Move To" server option; a media layer rewritten in Rust; after a November patch the app returns the user to the voice call after a restart — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- Native client: in early November 2026 Discord revealed a native rewrite of the client with no release date; Hacker News commenters, summarizing The Verge, say it is a Rust client on GPUI and that an early build was shown using about 290 MB of RAM — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included); [Hacker News thread, November 2026](https://news.ycombinator.com/item?id=50378625)
- Ads: Quests (opt-in) plus sports-betting-style ads shown to some US adults in September 2026 — [UpdateStar review, 2026-11-12](https://news.updatestar.com/post/discord-review-the-gamer-hangout-grows-up-ram-included)
- TeamSpeak 6 added screen share in its January 2025 beta, closing its largest gap to Discord (older; snippet) — [AlternativeTo, January 2025](https://alternativeto.net/news/2025/1/teamspeak-launches-a-major-update-with-a-big-redesign-screen-sharing-communities-and-more-/)
- Guilded closed in September 2025 — [Exame, 2026-10-08](https://exame.com/tecnologia/examelab/sem-discord-conheca-o-fluxer-e-o-teamspeak-e-entenda-o-fim-do-guilded/)

### Inferences
- Expectation shifts that matter for a small app: users now assume calls and shares are end-to-end encrypted on Discord (Fluxer is following in 2026); a self-hosted SFU that is not end-to-end encrypted should be explained as "your own server" rather than left unmentioned.
- "Come back to the call after a restart" and "echo cancellation that removes the PC's own audio" are recent Discord quality-of-life additions that set the bar for voice polish.
- The 290 MB figure for Discord's future native client is a hearsay number from comments; it is still a useful marker next to this product's own idle-RAM target.
- Regulatory pressure is moving the whole genre toward age assurance; closed, invite-only groups of adults are the configuration least touched by it so far.

### Gaps
- Exact method list of the September 2026 age-assurance launch is in conflict between two secondary sources; Discord's own announcement was not read.
- No release date for Discord's native client; the technical details are second-hand.
- No confirmed Nitro price change in 2025–2026 was found; the prices above are as reported in November 2026 and match long-standing US pricing. Brazilian (BRL) pricing was not checked.
- No source found on Discord features aimed at small groups beyond those listed (for example soundboard or activities changes).
