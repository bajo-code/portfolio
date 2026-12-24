# Fonts

Cormorant Garamond (Christian Thalmann, SIL Open Font License; Latin subset as served by Google
Fonts, the owner's copy) in 400 and 500, upright and italic, and 700 upright
(`cormorant-garamond-<weight>[italic].woff2`): 400 for the titles (400 italic for the letter's
poem), 500 and 500 italic for the /about poem and its attribution, 700 for the labels; index.html
preloads only 400. The 600 faces (which it used to preload) were removed: no style asked for them. It replaced PP Eiko (commercial), removed.

Inter Tight (400 and 500, Latin subset as served by Fontsource; SIL Open Font License) is the
menus' face: the menu bar's links, the Índice, the artist bar and its list, the info table's
values and the bubble cursor's label.

Self-hosted copy of ITC Fenice (Aldo Novarese), as `FeniceStd-Regular` and `FeniceStd-Oblique`
woff2, for the rest: the name in the bar, the about page's text, the loading count. It has no
500, so the CSS maps 400-500 to the Regular and the Oblique (`font-synthesis: none`).

ITC Fenice is a commercial typeface: it is not under a free licence, and its web licence has not
been cleared (the owner chose to use it anyway).

Removed: EB Garamond and Instrument Sans (both OFL), replaced by Fenice; before them Apple
Garamond, DM Sans and DM Mono, Atelier Fleur (a demo) and Instrument Serif.
