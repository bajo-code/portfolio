# Project notes

Read `specs/DECISIONS.md` first: what is built and the design decisions from review (including
looks that were tried and rejected, and the known gaps and ideas not planned at the end; nothing
is open, the project is complete). `README.md` has how to run the project, its layout, the data scripts and the checks;
`specs/PHOTOBOOK_ANIMATION.md` is the photobook animation's implementation reference.

- All visual and motion tuning lives in the `C` object at the top of `src/scene.ts`.
- Match real photos of photobooks and paper rather than stylised effects; check `specs/DECISIONS.md` before
  reintroducing an effect listed as rejected.
- When something lands or a decision changes, update the section it belongs to in
  `specs/DECISIONS.md`; the dated history lives in git, not in the files. How-to material goes in
  `README.md`.
- The collections' data (title, dates, artists and their photos) is in
  `public/collections/collection.json`; each collection's artwork is in
  `public/collections/<id>/`; `scripts/optimize-images.mjs` converts new artwork to the sizes the page draws.
