# Audio sources

All files were downloaded on 2026-12-05 without logging in. None of the music is AI-generated: the Mixkit tracks were published in 2020, "Deep Haze" is a 2011 Kevin MacLeod piece (ISRC USUAN1100886), and "One Cool Minute" was released in 2017.

Timings below were measured from the decoded audio (mono, 22.05 kHz). "Bar lines" assume 4/4 time. Frame numbers are for 30 fps.

## Music (`music/`)

| File | Title / artist | Source page | Direct file | License | Duration | Tempo (measured) |
|---|---|---|---|---|---|---|
| `new-bass-01.mp3` | "New Bass 01" by Lily J | https://mixkit.co/free-stock-music/tag/technology/ (I found no per-track page; the track is also listed at https://mixkit.co/free-stock-music/discover/new-bass/) | https://assets.mixkit.co/music/720/720.mp3 | Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree | 96.0 s file, audio ends at 91.5 s | 126.0 BPM; bar lines at 0.058 s + n × 1.9045 s |
| `ramp-it-up.mp3` | "Ramp It Up" by Ahjay Stelino | https://mixkit.co/free-stock-music/tag/technology/ | https://assets.mixkit.co/music/69/69.mp3 | Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree | 102.2 s file, audio ends at about 100 s | 120.0 BPM; bar lines at 0.622 s + n × 2.000 s |
| `deep-haze.mp3` | "Deep Haze" by Kevin MacLeod | https://incompetech.com/music/royalty-free/music.html (search "Deep Haze"; catalog data: https://incompetech.com/music/royalty-free/pieces.json, which describes it as "Builds continuously but slowly") | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Deep%20Haze.mp3 | CC BY 4.0, https://creativecommons.org/licenses/by/4.0/ | 122.1 s, fade-out from 102 s, silent at 119.5 s | 120 BPM (stated and measured); bar lines at 0.019 s + n × 2.000 s |
| `one-cool-minute.mp3` | "One Cool Minute" by Loyalty Freak Music | https://freemusicarchive.org/music/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_MINIMAL_AMBIENT_BOUNCE_-_02_One_Cool_Minute/ | https://files.freemusicarchive.org/storage-freemusicarchive-org/music/Music_for_Video/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_02_-_One_Cool_Minute.mp3 | CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/ | 193.0 s | 120.0 BPM; bar lines at 0.001 s + n × 2.000 s |

License wording as shown on the source pages:

- **Mixkit**: "Items under the Mixkit Stock Music Free License can be used in your commercial and non-commercial projects for free." "YouTube videos" is on the Allowed list, with the footnote "If you receive a claim, please forward the details to team@mixkit.co for assistance." The license also says: "You're also not allowed to remix them (or incorporate in a music-only track), claim them as your own or register them on any rights management service." The Mixkit User Terms forbid making any item "available to any third party ... on a stock or inventory basis". Because of that, do not commit the Mixkit MP3s to a public repository.
- **Kevin MacLeod (incompetech FAQ)**: "Can I use your music... for YouTube videos? Yes, AND you can monetize the videos. Be sure to credit me." The FAQ also says YouTube credits "should be placed in the video description". incompetech pre-registers its music in YouTube Content ID (https://incompetech.com/music/royalty-free/youtube-contentid.html), so a claim can appear on upload. It is released after a dispute if the description already contains the credit.
- **Free Music Archive**: "One Cool Minute by Loyalty Freak Music is licensed under a CC0 1.0 Universal License."

Attribution lines for the YouTube description:

- New Bass 01: credit not required. Optional: `Music: "New Bass 01" by Lily J (Mixkit, mixkit.co)`
- Ramp It Up: credit not required. Optional: `Music: "Ramp It Up" by Ahjay Stelino (Mixkit, mixkit.co)`
- Deep Haze: required. Use exactly:
  ```
  "Deep Haze" Kevin MacLeod (incompetech.com)
  Licensed under Creative Commons: By Attribution 4.0
  https://creativecommons.org/licenses/by/4.0/
  ```
- One Cool Minute: credit not required. Optional: `Music: "One Cool Minute" by Loyalty Freak Music (CC0, freemusicarchive.org)`

### Section timings

**New Bass 01** (bar = 57.1 frames)

| Time | Frame | Bar | What changes |
|---|---|---|---|
| 0.0–7.7 s | 0–230 | 1–4 | Very quiet intro, about −39 dB RMS |
| 7.68 s | 230 | 5 | First layer enters, rising to about −32 dB |
| 22.91 s | 687 | 13 | Main drop: kick and bass enter (+22 dB below 150 Hz), rising to about −19 dB |
| 45.77 s | 1373 | 25 | High-frequency layer enters (+7 dB above 3 kHz) |
| 53.39 s | 1602 | 29 | Second lift into the loudest section (about −17.5 dB); a fill starts around 52.9 s |
| 83.85 s | 2516 | 45 | Bass drops out and the outro begins |
| 91.5 s | 2745 | 49 | Silence |

**Ramp It Up** (beat = 15 frames, bar = 60 frames)

| Time | Frame | Bar | What changes |
|---|---|---|---|
| 0.0–16.6 s | 0–499 | 1–8 | Light intro, about −27 dB |
| 16.62 s | 499 | 9 | Full groove enters (+19 dB below 150 Hz), rising to about −15.5 dB |
| 32.62–33.1 s | 979–994 | 17 | Step up to about −11.5 dB |
| 48.62–64.6 s | 1459–1939 | 25–32 | Breakdown: the level pumps on a 4 s cycle, with peaks at 52, 56 and 60 s and dips of 4–8 dB at about 50, 54, 58 and 62 s |
| 64.63 s | 1939 | 33 | Full return (+8 dB overall, +10 dB below 150 Hz). This is the main mid-track lift |
| 80.63 s | 2419 | 41 | Final lift; the loudest moment, about −7.7 dB at 80 s |
| about 96.0 s | 2880 | 48 | High-frequency layer stops |
| 97.5–100 s | 2925–3000 | 49–50 | Short decay to silence (a clean ending) |

**Deep Haze** (bar = 60 frames)

| Time | Frame | Bar | What changes |
|---|---|---|---|
| 0–8 s | 0–241 | 1–4 | About −23 dB |
| 8.02 s | 241 | 5 | Layer enters (+4 dB) |
| 34.02 s | 1021 | 18 | Bass gets fuller (+5 dB below 150 Hz) |
| 44.02–48.0 s | 1321–1441 | 23–24 | Dip of 3 dB |
| about 48–50 s | 1441–1490 | 25 | Lift (+3.7 dB), then a slow climb to the peak (about −15.4 dB at 72 s) |
| 102–119.5 s | 3060–3585 | 52– | Natural fade-out |

**One Cool Minute** (bar = 60 frames): the loudness stays flat at −15 to −16.5 dB for the whole track. Only the high-frequency layer changes: it enters at 16.0 s (frame 480), thins out at 48.0 s (frame 1440), returns at 79.5–80.0 s (frames 2385–2400) and thins again at 177.6 s. The track ends at 190.7 s. It has no build or lift.

## Sound effects (`sfx/`)

| File | Use | Source | Original file | License | Duration | Timing within the file |
|---|---|---|---|---|---|---|
| `click-soft.wav` | soft click | Kenney "Interface Sounds", https://kenney.nl/assets/interface-sounds | `click_001.ogg` | CC0 1.0 | 0.10 s | Hit at 0 s |
| `click-alt.wav` | click with more low end | Kenney "UI Audio", https://kenney.nl/assets/ui-audio | `click1.ogg` | CC0 1.0 | 0.09 s | Hit at 0.02 s |
| `tick.wav` | small bright tick | Kenney "Interface Sounds" | `tick_002.ogg` | CC0 1.0 | 0.02 s | Hit at 0 s |
| `pop.wav` | short pop | Kenney "Interface Sounds" | `drop_002.ogg` | CC0 1.0 | 0.19 s | Hit at 0 s, gone by 0.03 s (−20 dB) |
| `whoosh-soft.mp3` | gentle transition | Freesound #71852 "digital_whoosh_soft.wav" by ludvique, https://freesound.org/people/ludvique/sounds/71852/ | HQ preview MP3 | CC0 1.0 | 0.99 s | Swells from 0.08 s, peaks at 0.40 s, silent at 0.9 s |
| `whoosh-swish.mp3` | fast airy swish | Freesound #427823 "Whoosh #1" by Kinoton, https://freesound.org/people/Kinoton/sounds/427823/ | HQ preview MP3 | CC0 1.0 | 0.84 s | Starts at 0.12 s, peaks at 0.20 s, gone by 0.5 s |
| `whoosh-deep.mp3` | large low transition | Freesound #351256 "Deep Whoosh #1" by Kinoton, https://freesound.org/people/Kinoton/sounds/351256/ | HQ preview MP3 | CC0 1.0 | 3.19 s | Starts at 0.18 s, peaks at 0.45–0.65 s, long tail |
| `riser.mp3` | riser before the logo | Freesound #561207 "Riser" by Rizzard, https://freesound.org/people/Rizzard/sounds/561207/ | HQ preview MP3 | CC0 1.0 | 2.04 s | Rises steadily from silence to its peak at the very end (2.0 s); start it 60 frames before the hit |
| `impact-soft.mp3` | logo impact (low and soft) | Freesound #560156 "Soft Cinematic Impact" by Rizzard, https://freesound.org/people/Rizzard/sounds/560156/ | HQ preview MP3 | CC0 1.0 | 6.03 s | Hit at 0–0.05 s, −20 dB by 2.2 s |
| `boom-sub.wav` | alternative sub boom | Kenney "Sci-fi Sounds", https://kenney.nl/assets/sci-fi-sounds | `lowFrequency_explosion_000.ogg` | CC0 1.0 | 2.00 s | Peaks at 0.22 s, −20 dB by 0.8 s |

The Kenney files were converted from OGG to WAV because the Remotion bundler loads `mp3`, `wav`, `m4a` and `aac` but not `ogg`. The license files of the three Kenney packs are in `sfx/licenses/`. Kenney's wording: "This content is free to use in personal, educational and commercial projects. Support us by crediting Kenney or www.kenney.nl (this is not mandatory)." Each Freesound page links its license to https://creativecommons.org/publicdomain/zero/1.0/. The Freesound files are the public HQ previews (about 190 kbps MP3), because the original WAVs require a Freesound login.

Attribution for the sound effects is not required. Optional: `Sound effects: Kenney (kenney.nl, CC0); Freesound users ludvique, Kinoton and Rizzard (CC0)`

## Voiceover (`vo/`)

Generated on 2026-12-06 via MiniMax `speech-2.8-hd` (`voice_id: "English_Trustworth_Man"`, `speed: 1.14`, `pitch: 0`, `vol: 1.0`, 32 kHz mono 128 kbps MP3). Spoken scripts use pronunciation-safe spellings (`Cite-Mine`, `PRO-tack`, `Shah-duh`, `Zoe-tair-oh`); display subtitles in `src/Promo/Subtitles.ts` and `out/promo.en.srt` use standard orthography with zero em-dashes.

| File | Shot | Duration | Used by |
|---|---|---|---|
| `pilot-b2-trustworth-dyn.mp3` | Shots 01–03 (Hook, Search, Page 1 verify) | 17.82 s | `Pilot.tsx`, `Promo.tsx` |
| `v2/s04-mention.mp3` | Shot 04 (`@Schade 2024` follow-up) | 7.70 s | `Promo.tsx` |
| `v2/s05-gaps.mp3` | Shot 05 (`Research gap 15` filter) | 6.95 s | `Promo.tsx` |
| `v2/s06-table.mp3` | Shot 06 (Deep Research → Table 3) | 6.19 s | `Promo.tsx` |
| `v2/s07-figure.mp3` | Shot 07 (Figure 1 mechanism diagram) | 3.10 s | `Promo.tsx` |
| `v2/s08-fda.mp3` | Shot 08 (`[65] Drugs@FDA · NDA219835`) | 4.39 s | `Promo.tsx` |
| `v2/s09-notes.mp3` | Shot 09 (`Research notes` auditability) | 5.33 s | `Promo.tsx` |
| `v2/s10-sources.mp3` | Shot 10 (24 built-in sources matrix) | 5.65 s | `Promo.tsx` |
| `v2/s11a-eco.mp3` | Shot 11a (Zotero, Campus, BYOK, MCP) | 5.62 s | `Promo.tsx` |
| `v2/s11b-cta.mp3` | Shot 11b (Tagline & Open Source CTA) | 5.33 s | `Promo.tsx` |
