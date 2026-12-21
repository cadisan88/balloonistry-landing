# Content guide

This guide shows you how to change the website yourself. You can add or change products, categories, photos and questions.

You work on your own computer, in a copy of the project, with a code editor and a terminal. Photos and videos are uploaded with a command, so the browser alone is not enough.

---

## 1. How it works

1. You change files in your copy of the project.
2. You check the change on your computer (`npm run dev`).
3. You commit and push to GitHub.
4. Cloudflare builds the new website. This takes about 1 to 2 minutes.
5. The new website goes online.

**If there is a mistake in your file, nothing breaks.** The build stops, and the old website stays online. On GitHub you see a red **✗** next to your commit. Click it to read the error, fix the file, and push again. A green **✓** means your change is online.

### Set up once

You need Git, Node.js 26 (the project uses [fnm](https://github.com/Schniz/fnm)) and a code editor.

```
git clone <project URL from GitHub>
cd balloonistry
fnm use
npm install
npx wrangler login
```

`npx wrangler login` opens the browser to sign in to Cloudflare. You need it to upload photos (section 3).

### Every time

```
git pull
npm run dev
```

`npm run dev` shows the website at `http://localhost:4321`. It reloads when you save a file.

Photos come from Cloudflare R2. On a new computer the local copy of R2 is empty, so photos that were uploaded from another computer do not show in `npm run dev`. The live website is not affected. See [MEDIA.md](MEDIA.md) for how to fill the local copy.

### Before you push

Run the same checks as the build. If one fails, fix it before you push:

```
npm run check && npm run lint && npm run test && npm run build
```

Then commit and push:

```
git add -A
git commit -m "Add Pink Heart Bouquet"
git push
```

### Where the files are

Content files are in `src/content`. You see these folders:

| Folder       | What is inside             |
| ------------ | -------------------------- |
| `products`   | One file for each product  |
| `categories` | One file for each category |
| `faq`        | One file for each question |
| `pages`      | The About page             |
| `policies`   | The policy pages           |

Next to them are the files for the galleries (`events-gallery.json`, `corporate-gallery.json`), reviews (`testimonials.json`) and the photo list (`media.json`, written by `npm run media`).

---

## 2. Rules for every file

- **The file name is the web address.** The file `hot-air-balloon.md` becomes `balloonistry.ca/products/hot-air-balloon/`.
- File names use **small letters, numbers and dashes only**. No spaces, no capital letters, no accents.
  - Good: `pink-heart-bouquet.md`
  - Bad: `Pink Heart Bouquet.md`
- Do not change the name of a file that is already online. The old web address will stop working. Ask the developer first.
- At the top of a `.md` file there is a block between two lines of `---`. Keep both `---` lines.
- Use spaces, not tabs.
- If a text has a colon (`:`), put it in quotes: `name: "Love: The Bouquet"`.
- Prices are numbers only: `price: 75`. Not `$75`, not `75.00`.

---

## 3. Photos

### Good photos

- Product photos: **square**, at least **1200 × 1200 pixels**, on a plain or soft background.
- File type: `.jpg`, `.png` or `.webp`.
- File name: small letters and dashes, like `hot-air-balloon-1.jpg`.

You do not need to make photos smaller. The upload command does it.

### Upload a photo

Photos are stored in Cloudflare R2, not in the repository. You need the setup from section 1, including `npx wrangler login`.

1. Open a terminal in the project folder.
2. Run this, with your own file and a new id:

```
npm run media -- add C:\photos\hot-air-balloon-1.jpg products/hot-air-balloon-1
```

3. Wait until it prints "Done". It made all the sizes, uploaded them, and added the id to `src/content/media.json`.
4. Commit `src/content/media.json` together with the product file.

The id is lowercase letters, digits, dashes and one or more slashes, like `products/hot-air-balloon-1`. Start it with one of `products/`, `events/`, `corporate/`, `testimonials/`, `heroes/` or `categories/`. To replace a photo that has an id already, add `--force`. For a video (`.mp4` or `.webm`) use the same command.

Prefer a form? With `npm run dev` running, open http://localhost:4321/__media-tool (local only). Its Browse... button opens the file dialog of the computer that runs `npm run dev`.

All options, examples and error messages are in [MEDIA.md](MEDIA.md).

### Use the photo

In the product file, write the id like this:

```
images:
  - products/hot-air-balloon-1
```

If the id is not in `src/content/media.json`, the build stops with "Unknown media id".

---

## 4. Add a product

1. Upload the photos with `npm run media` (see section 3).
2. Create a new file in `src/content/products`, for example `pink-heart-bouquet.md`.
3. Copy this and change the values:

```
---
name: Pink Heart Bouquet
price: 65
categories: [balloon-bouquets, valentines-collection]
tags: [new]
images:
  - products/pink-heart-bouquet-1
  - products/pink-heart-bouquet-2
featured: false
order: 100
---

Write the description here. It can be a few short sentences.

You can start a new paragraph after an empty line.
```

4. Check the product page in `npm run dev`.
5. Run the checks, then commit the product file **and** `src/content/media.json`, and push (section 1).

### Use the product tool (local only)

Instead of writing the file by hand, you can fill in a form:

1. Upload the photos with `npm run media` (section 3), then run `npm run dev`.
2. Open http://localhost:4321/__product-tool and fill in the form. Pick the photos from the list: the first one is the main photo, and the first category is the main category.
3. Click **Create product**. The page shows a link to the new product page. To change a product later, click **Update** on it in the list below the form.
4. Check the product page, run the checks, then commit the product file **and** `src/content/media.json`, and push (section 1).

The tool only exists while `npm run dev` runs, only answers your own computer, and is never part of the build. It writes the same `.md` file as the manual steps above, so you can still edit the file by hand. Code: `integrations/product-tool/`.

### What each line means

| Line         | Must I write it? | What it does                                                                                                 |
| ------------ | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `name`       | Yes              | The product name.                                                                                            |
| `price`      | No               | The website shows "From $65". Without a price, it shows "Request a quote".                                   |
| `categories` | Yes              | One or more category file names, in `[ ]`, with commas. The first one is the main category.                  |
| `tags`       | No               | `[new]`, `[best-seller]`, or both: `[new, best-seller]`.                                                     |
| `images`     | Yes              | One or more photos. The first photo is the main photo. Each photo can have its own alt text (see below).     |
| `featured`   | No               | `true` shows the product on the home page. The home page shows up to 8.                                      |
| `available`  | No               | `false` hides the product everywhere.                                                                        |
| `order`      | No               | A number for the order in lists. Small numbers come first. Products with the same number are sorted by name. |

**Alt text per photo.** Alt text is a short description for people who cannot see the photo. Each entry of `images` is either just the media id, or an `id` with an `alt` (1 to 255 characters). You can mix both forms:

```yaml
images:
  - id: products/centerpiece-01
    alt: Gold birthday bubble balloon with flowers
  - products/centerpiece-02
```

Without `alt`, the main photo uses the product name and photo 2 and later use "Product name, photo 2". Good alt text says what the photo shows ("Pink heart balloons with gold ribbon"), not "photo of". The same media file can have different alt text in different products. In the product tool, each selected photo has an **Alt text** field.

The category names must be the **file names** in `src/content/categories`, without `.json`. For example `balloon-bouquets`, not `Balloon Bouquets`. A wrong name stops the build with the error "Unknown category".

---

## 5. Change a product

Open the file in `src/content/products` in your editor. When you are done, check, commit and push (section 1).

- **New price:** change the number after `price:`.
- **New description:** change the text under the second `---`.
- **More photos:** upload them with `npm run media`, then add more `- products/...` lines under `images:`.
- **Show on the home page:** `featured: true`.
- **Hide for now** (for example, sold out or seasonal): add the line `available: false`. To show it again, change it to `true` or delete the line.

---

## 6. Categories

Category files are in `src/content/categories`. They end in `.json` and look like this:

```json
{
  "name": "Valentine's Collection",
  "description": "Balloons and gifts for the people you love.",
  "order": 50,
  "visible": true
}
```

| Line          | What it does                                                                               |
| ------------- | ------------------------------------------------------------------------------------------ |
| `name`        | The category name on the website.                                                          |
| `description` | A short text under the name.                                                               |
| `image`       | Optional photo for the category tile: a media id, like `"image": "categories/valentines"`. |
| `order`       | Small numbers come first.                                                                  |
| `visible`     | `false` hides the category everywhere (good for seasonal categories).                      |

### Add a category

1. Go to `src/content/categories`.
2. Create a new file, for example `mothers-day.json`.
3. Copy the example above and change the values.
4. Add the new name (`mothers-day`) to the `categories` line of each product that belongs in it.
5. Check, commit and push (section 1).

### JSON rules

JSON files are strict:

- Every text is in **double quotes** `"`.
- Every line, except the last one, ends with a **comma**.
- `true`, `false` and numbers have no quotes.

---

## 7. Questions (FAQ)

Question files are in `src/content/faq`. Each file is one question:

```
---
question: Do you deliver, and where?
group: delivery-pickup
order: 10
---

Write the answer here.
```

| Line       | What it does                                                            |
| ---------- | ----------------------------------------------------------------------- |
| `question` | The question, as people see it.                                         |
| `group`    | One of: `ordering`, `delivery-pickup`, `products`, `events`, `payment`. |
| `order`    | The order inside the group. Small numbers come first.                   |

To answer a question, open the file and replace the line that starts with `TODO:` with your answer.

To add a question, create a new file in `src/content/faq` (for example `gift-cards.md`) and copy the example above.

---

## 8. About page and policies

- **About:** `src/content/pages/about.md`. Change the text under the second `---`. Also change `description:`, a short sentence for Google.
- **Policies:** the files in `src/content/policies`. Change the text, and set `updated:` to today's date, like `updated: 2027-01-15`.

You can use simple formatting in the text:

```
## A heading

A normal paragraph.

- A list item
- Another list item

**Bold text** and a [link](https://www.balloonistry.ca/contact/).
```

---

## 9. Things the developer changes

Ask the developer to change these. They are not in the content folders:

- Phone number, email, address, Instagram and Facebook links
- Business hours
- The text on buttons and section titles
- Colours and fonts

You can change the big photos at the top of pages yourself:

- **Home page:** upload the new photo with the same id and `--force`: `npm run media -- add <file> heroes/home --force`.
- **Events and Corporate pages:** they show the first photo of `events-gallery.json` and `corporate-gallery.json`. Change the order in those files.

---

## 10. Common mistakes

| Error or problem                                     | Fix                                                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| "Unknown category"                                   | Use the category **file name** (`gift-balloons`), not the title.                                      |
| "Unknown media id"                                   | Upload the photo with `npm run media -- add`, then use the same id. Ids use small letters and dashes. |
| "data does not match collection schema" and `price`  | The price must be a number above 0, without `$`.                                                      |
| The build fails right after you edited the top block | Check that both `---` lines are there and that you used spaces, not tabs.                             |
| A JSON file fails                                    | Look for a missing comma, a missing quote, or an extra comma after the last line.                     |
| The product does not show in the shop                | Check `available` is not `false`, and that at least one of its categories has `"visible": true`.      |
| You do not see your change                           | Check that you pushed. Wait 2 minutes, then reload the page. Check for a green ✓ on GitHub.           |
| Photos are missing in `npm run dev` only             | The local copy of R2 is empty on this computer. See [MEDIA.md](MEDIA.md).                             |

Most errors show up earlier, in `npm run check` or `npm run build` on your computer. If you are stuck, send the developer the commit link on GitHub and the error text.
