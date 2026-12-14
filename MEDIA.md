# Media script: `npm run media`

Content photos and videos (products, galleries, testimonials, heroes, category tiles) live in the private R2 bucket `balloonistry-web`, not in the repository. The site serves them at `/media/<key>`.

`npm run media` adds **one** photo or video at a time. It makes the sizes, uploads them to R2 and records the file in `src/content/media.json`. It does not scan folders or look for new files: you name each file.

Code: `scripts/media.ts` (the steps) and `scripts/media-plan.ts` (widths, file names, argument parsing).

## Upload from the browser (local only)

While `npm run dev` runs, open http://localhost:4321/__media-tool. The page has a form for the file, the folder, the name and the options. The id is `<folder>/<name>`; the page shows it. Click **Browse...** to choose the file: it opens the system file dialog on the computer that runs `npm run dev` (browsers never reveal a file's full path, so the dev server opens the dialog itself). Or paste the full path. A **Clear** button resets the form (folder `products`, empty name). It shows the exact command, runs `npm run media` for you and prints the progress. Below the form is the list of the 50 newest entries in `media.json` ("Showing 50 of N"), with an "Update" button that picks the folder, fills the name and ticks Replace.

**Preview.** Next to the File path field a 160 px box shows the file you picked or pasted (a photo as a small WebP, a video with controls). After "Update" it shows the current version of that entry instead ("Current: <id>"), until you enter a path. Clear resets it.

**Thumbnails depend on `wrangler.jsonc`.** The page reads `"remote"` of the `MEDIA` binding on every request (missing means false):

- `remote` is false (the default): thumbnails of photos load by themselves from the local R2 copy (`.wrangler`). A photo that is not in the local copy shows "Not in the local copy" and a **Download from R2** button. Nothing is downloaded until you click it. It copies that one 160 px thumbnail from the real bucket (read only) into the local copy. The same button appears in the preview after "Update".
- `remote` is true: the binding uses the real bucket, so nothing loads by itself. Click "Show thumbnail" (or "Show current version" in the preview). There is no download button, because there is no local copy to fill.

Videos never get a thumbnail. Previews of files on your disk are served only to this page (the server requires `Sec-Fetch-Site: same-origin`, a loopback address and a local Host header).

It uploads to the real R2 bucket unless you tick "Local only". It exists only under `npm run dev`: it is not part of the build, and it refuses requests that do not come from your own computer. Code: `integrations/media-tool/`.

After the upload, add the photos to a product with the product form at http://localhost:4321/__product-tool (`integrations/product-tool/`; see CONTENT_GUIDE.md section 4).

## Before you start

- Node.js 26 (`fnm use` in the project folder).
- `npm install` has run.
- You are logged in to Cloudflare once: `npx wrangler login`. The login is saved for every terminal.

## Command

```
npm run media -- add <file> <id> [--local-only] [--force] [--no-og]
```

The `--` is needed: it passes the rest to the script, not to npm.

| Part           | Meaning                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------ |
| `<file>`       | Path to the original photo or video on your computer.                                      |
| `<id>`         | The name you use in content files, for example `products/hot-air-balloon-1`.               |
| `--local-only` | Upload to the local R2 simulation only (for `npm run dev` / `npm run preview`), not to R2. |
| `--force`      | Replace an id that is already in `media.json`. Without it the script stops.                |
| `--no-og`      | Skip the 1200 × 1200 JPEG used for link previews (photos only).                            |

### Ids

- Lowercase letters, digits, `-` and `/`. For example `products/hot-air-balloon-1`, `events/arch-02`, `heroes/home`.
- Start the id with the kind of content: `products/`, `events/`, `corporate/`, `testimonials/`, `heroes/`, `categories/`.
- The id is not the file name. Pick it yourself.

## Examples

One product photo:

```
npm run media -- add C:\photos\hot-air-balloon-1.jpg products/hot-air-balloon-1
```

Replace that photo with a better one (same id):

```
npm run media -- add C:\photos\hot-air-balloon-1-new.jpg products/hot-air-balloon-1 --force
```

A video and its poster photo:

```
npm run media -- add C:\videos\arch-reveal.mp4 products/arch-reveal-video
npm run media -- add C:\videos\arch-reveal-poster.jpg products/arch-reveal-poster
```

Every `.jpg` in a folder, using each file name as the id (PowerShell; file names must already be lowercase with dashes):

```powershell
Get-ChildItem .\photos\*.jpg | ForEach-Object { npm run media -- add $_.FullName "products/$($_.BaseName)" }
```

## What it does

1. Checks the id. Stops if the id exists and `--force` is not set.
2. Reads the file and takes the first 8 characters of its SHA-256 as the **hash**. The same file always gets the same hash.
3. **Photos** (`.jpg`, `.jpeg`, `.png`, `.webp`, `.avif`, `.tif`, `.tiff`, `.gif`), with `sharp`:
   - turns the photo upright from its camera data and drops all metadata (location, camera);
   - makes AVIF (quality 50) and WebP (quality 75) at 160, 320, 480, 720, 960, 1200 and 1600 px wide, but never wider than the original;
   - makes a 1200 × 1200 JPEG (quality 80, cropped to fill) for link previews, unless `--no-og`.
4. **Videos** (`.mp4`, `.webm`): uploaded as they are. Compress them first.
5. Uploads every file to the local R2 simulation, then to the real bucket (unless `--local-only`). It prints `[n/total]` for each file.
6. Adds the entry at the end of `src/content/media.json` (a replaced entry moves to the end), so the file is in upload order. This happens only after every upload worked.
7. Prints `Done: <id> (hash <hash>, <n> files).`

### File names in R2

| File         | Key                                   |
| ------------ | ------------------------------------- |
| Photo size   | `<id>.<hash>.w<width>.avif` / `.webp` |
| Link preview | `<id>.<hash>.og.jpg`                  |
| Video        | `<id>.<hash>.mp4` / `.webm`           |

Example: `products/centerpiece-01.72a23932.w480.avif`.

The hash is in every name, so a new photo never overwrites an old file. The site tells browsers to keep media files for a year, and this is why that is safe.

## Use the id

After the script prints `Done`, use the id in a content file and commit **both** that file and `src/content/media.json`.

Product (`src/content/products/<name>.md`), first photo is the main photo:

```yaml
images:
  - products/hot-air-balloon-1
  - products/hot-air-balloon-2
videos:
  - media: products/arch-reveal-video
    poster: products/arch-reveal-poster
```

Gallery (`src/content/events-gallery.json`, `corporate-gallery.json`) and testimonials (`testimonials.json`): `"image": "events/arch-02"`.

Category (`src/content/categories/<name>.json`): `"image": "categories/valentines"`.

An id that is not in `media.json` fails the build, so a typo never reaches the live site.

## Good originals

- Product photos: square, at least 1200 × 1200 px. Smaller photos work, but the biggest size is then the original width and they look soft when zoomed.
- Gallery photos: 3:2, at least 1600 px wide.
- Hero photos: 4:5, at least 1200 px wide.
- Videos: H.264 `.mp4`, 720p or 1080p, short, and as small as you can make them.

## When something goes wrong

| Message or problem                                      | What to do                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `The id "…" exists already. Use --force to replace it.` | Pick a new id, or add `--force` to replace the photo.                                          |
| `Bad id "…"`                                            | Use lowercase letters, digits, `-` and `/` only.                                               |
| `Unsupported file type`                                 | Use one of the photo types above, or `.mp4` / `.webm`.                                         |
| `You are not authenticated` (from wrangler)             | Run `npx wrangler login`, then the same command again.                                         |
| The upload stopped half way                             | Run the same command again with `--force`. Files with the same name are simply uploaded again. |
| Photos are missing in `npm run dev`                     | The local simulation is empty on a new computer. See "Photos in local development" below.      |
| Build error about an unknown media id                   | The id in the content file is not in `media.json`: check the spelling, or run the script.      |

## Photos in local development

`npm run dev` and `npm run preview` read a local simulation of R2 (in `.wrangler/state`). It only holds files uploaded from this computer. On a new computer, or for photos someone else uploaded, it is empty and those photos show as broken locally. The live site is not affected.

To use the real bucket while you develop, add `"remote": true` to the binding in `wrangler.jsonc` on your computer:

```jsonc
"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "balloonistry-web", "remote": true }],
```

Do not commit that line. Remove it before you commit. With it, local requests read the real bucket and count toward its usage.

To fill the local simulation instead, run the command with `--local-only` for each original you still have.

## Not handled by the script

- **Deleting** files. Old files stay in R2 after `--force`. To remove one by hand:
  `npx wrangler r2 object delete balloonistry-web/<key> --remote`. Check first that no content file uses it.
- **Video compression.** Do it before the upload, for example with HandBrake.
- **Icons, logo, default share image, favicon.** These stay in `src/assets/` and `public/` and are handled by Astro.
