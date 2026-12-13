# Recon: AlphaFold page on deepmind.google (design reference only)

Source: https://deepmind.google/science/alphafold/ (public page, read as a visitor at 1440 px on 2026-12-12). No code, network calls or assets were taken. Screenshots live in `screens/` (git-ignored, never shipped).

## Core loop of the page
Land on a calm dark hero -> read one claim -> scroll a handful of large, quiet sections -> choose a tool. The page sells by restraint: one idea per screen.

## Screen inventory (reference)
| ID | Section | Pattern | States seen |
|---|---|---|---|
| R01 | Top bar | 64 px, wordmark left, 4 text links, two pill buttons right | default |
| R02 | Hero | 36 px-radius card, 98 px title, one grey line, two pill actions, cropped neighbour cards, "Explore the latest" row with arrows | slide 1 of 4 |
| R03 | Statement | centred 42 px sentence, then a large rounded media block | default |
| R04 | Pill nav | sticky, rounded, four anchors, active pill turns white | active tracks scroll |
| R05 | Timeline | heading + grey sentence in one block, horizontal cards (image, date, title, text), arrows | 7 slides |
| R06 | Quote | full-bleed rounded card, large quote, name, blurred structure below | default |
| R07 | Impact | three big figures, hairline dividers | default |
| R08 | Case studies | featured item left, list right with square thumbnails, date, tag, "Learn more" | default |
| R09 | Closing statement | centred 42 px sentence + pill button | default |
| R10 | Tools | heading + grey line, 4 cards | default |

## Measured system (reference, for structure only)
Ground #121317, raised #18191d, text #f8f9fc, muted #b2bbc5, hairline 6% white. Display 98/96 px, h2 42/44 px, card title 28/30 and 20/29, body 17.5/25. Weights 450 to 500, tracking about -2.7% on display. Radii 36 (cards), 16 (media), pill (controls). Buttons 48 px (hero) and 34 px (inline). Page content width 1281 px inside 72 px gutters.

## What Syntheos takes and does not take
Takes: the structure above (calm ground, big quiet type, pill controls, sticky pill nav, horizontal timeline, featured-plus-list, closing statement).
Does not take: any image, wording, logo, font, blue protein look, or claim. Syntheos uses its own deck colours (violet and amber), its own type, live-rendered proteins and only statements about what the app really does.

## Cannot be cloned (skip)
Their photography and video, partner stories, quotes, the structure database itself, brand and typeface.

## Size
M. Screens: landing, 6 solution pages, 5 industry pages, 4 public pages, 12 app screens. Hard parts: WebGL ribbon renderer, dark theme across ~350 KB of existing CSS, keeping every script hook intact.
