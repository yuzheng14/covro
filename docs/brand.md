# Covro brand assets

The mark combines an open **C** with a terminal prompt. Its rounded frame represents a workspace you can return to from another device. The wordmark is drawn as SVG paths and circles, so it needs no installed font.

| Asset                                        | Use                                             |
| -------------------------------------------- | ----------------------------------------------- |
| [Square mark](../public/covro.svg)           | App icon, favicon, avatars; square aspect ratio |
| [Wordmark](assets/covro-logo.svg)            | Light backgrounds                               |
| [Light wordmark](assets/covro-logo-dark.svg) | Dark backgrounds                                |

All three assets are editable vector SVGs, with transparent space around the artwork and no embedded raster images, scripts, external resources, or font dependencies. The project's [MITNC-1.1 license](../LICENSE) applies to these assets. [Earlier releases](../NOTICE) retain their original terms.

Use the square mark at 16px or larger. Keep the original aspect ratio and at least one tenth of the mark's width as clear space. The primary green is `#243D34`; the light ink is `#F2F7F0`, with `#AFD5B7` on the prompt.

To refresh the README screenshots, run `pnpm build` and then `node --import tsx scripts/capture-readme.ts`. This starts an isolated gateway with explicit sample history and the existing protocol fixture. It captures the desktop workspace and a phone viewport in English and Simplified Chinese, makes no model requests, and cleans up its temporary service and data. For each language, `scripts/readme-workspace.html` pairs the two screenshots in a single overview. Inspect both overviews and the four original PNGs in `docs/assets/` before publishing. The project, messages, model, and quota come from the capture fixture.
