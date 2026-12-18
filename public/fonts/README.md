# Fonts

Both families are vendored here rather than loaded from Google Fonts, so the app
renders identically offline, behind a proxy, or in an air-gapped deploy, and no
visitor IP is sent to a third party at render time.

| File                      | Family  | Subset    |
| ------------------------- | ------- | --------- |
| `baloo-2-latin.woff2`     | Baloo 2 | latin     |
| `baloo-2-latin-ext.woff2` | Baloo 2 | latin-ext |
| `nunito-latin.woff2`      | Nunito  | latin     |
| `nunito-latin-ext.woff2`  | Nunito  | latin-ext |

Both are variable fonts, so one file per subset covers the weights the app uses
(600-800). The `@font-face` rules and their `unicode-range` values live at the
top of `src/tailwind.css`.

## Licence

Baloo 2 and Nunito are both released under the SIL Open Font License 1.1, which
permits redistribution alongside this application. See
<https://openfontlicense.org>.

## Updating

Fetch the current CSS from Google Fonts with a modern browser User-Agent (an old
one is served WOFF rather than WOFF2), take the `latin` and `latin-ext` `src`
URLs for each family, and replace the files here. Copy the `unicode-range`
values into `src/tailwind.css` at the same time — they must stay in step with
the subsets actually downloaded.
