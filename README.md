# Design QA Review

**Turn three release links into an evidence-backed QA review.** Paste the approved Google Doc, a selected Figma frame, and the website preview. See which copy differs, which elements moved, and what to check in Playwright.

[**Open the interactive sample report →**](https://vovkafor.github.io/design-qa-review/) · [Run locally](#run-locally) · [What the review can verify](#what-the-review-can-verify)

![Northline release review showing a measured 52 px shift, paired screenshots, and a list of copy discrepancies](docs/showcase/release-review.png)

## Why I built it

I used to review release pages with three tabs open: the approved copy, the Figma design, and the website. I checked the same text and layouts on each pass, then took screenshots and wrote up every mismatch for someone else to reproduce.

I built Design QA Review to automate that first pass. It reads the three sources, aligns the content, and shows where they disagree. I can jump to the source, see the area that moved, or turn a copy issue into a test before the next release.

## What the demo shows

Northline is a fictional launch page. Review it directly in the browser before installing anything.

| Finding | What the evidence shows |
| --- | --- |
| Layout | “Take your maps offline.” starts **52 px to the right** of its expected position. The paired crops show the displaced card. |
| Figma copy | Google Docs says **offline**. The matching Figma layer says **offine**. |
| Website copy | The approved button label is **Get early access**. The page says **Get early acess**. |
| Missing website copy | The footer line **Made for weekends away.** appears in the approved copy and reference, but is absent from the preview. |

The corrected fixture produces **zero findings**. The two generated Playwright assertions fail on the candidate and pass on the corrected page. The sample is generated from local stand-ins for Google Docs and Figma. The Google Docs and Figma adapters are exercised separately in tests.

## Run locally

Requires Node.js 22.9 or newer.

```sh
npm ci
npx playwright install chromium
npm run launch
```

Open [the local app](http://127.0.0.1:4317). Paste the Google Docs URL and the Figma frame URL. Include a site URL to compare the implementation. A Google Docs link can point to a specific tab or heading. Select the frame in Figma before copying its URL so it includes `node-id`.

The **Example report** link works without credentials. To reproduce the sample reports yourself:

```sh
npm run showcase
npm test
```

Open `out/launch-demo/candidate/index.html` or `out/launch-demo/clean/index.html`. The [sample Playwright test](docs/showcase/candidate/regression.test.mjs) covers the candidate's site copy findings.

### Connect your accounts

1. Generate a Figma personal access token with `file_content:read` under an account that can open the file. Set `FIGMA_TOKEN` in a local `.env` file or the shell environment.
2. Enable the Google Docs API in a Google Cloud project and use a desktop OAuth client. Sign in with an account that can read the document. With the Google Cloud CLI installed, set up Application Default Credentials once using the downloaded desktop-client JSON. Keep this file outside the repository.

   ```sh
   gcloud auth application-default login \
     --client-id-file=/path/to/desktop-oauth-client.json \
     --scopes=https://www.googleapis.com/auth/documents.readonly
   ```

   Set `GOOGLE_DOCS_USE_ADC=1` in `.env` so the app obtains fresh access tokens from that session. You can also set `GOOGLE_DOCS_TOKEN` to a current read-only OAuth access token directly. A Google Docs link alone does not grant file access.

3. Start the app again. It listens only on loopback. Google and Figma requests go directly to their APIs. The page opens in a fresh Playwright context, which needs access without an existing browser login.

Private sources, screenshots, and reports stay in your local `out/link-runs/` directory. Tokens stay out of screenshots and reports. The public example uses invented content.

## What the review can verify

- **Google Docs → Figma.** Reads text under the selected heading or from the selected tab, matches it to visible Figma text layers, and reports confident differences. The evidence links point to the document section and design layer.
- **Figma → website.** Captures visible text and a screenshot at the selected frame's width. Confident copy and position changes show the expected value, observed value, and paired crops where available. A comparison can also run without a website.
- **A repeatable browser check.** The report can generate a runnable Playwright draft for missing or changed approved website copy. Put the draft inside the project and run it against your test preview:

  ```sh
  REVIEW_URL=https://preview.example.com/launch node --test ./regression.test.mjs
  ```

  Review the draft before adding it to CI. Layout issues stay in the visual report. The link workflow only reads the page and does not click links or submit forms.

Matching starts with unique exact text, then accepts close alternatives only when the pairing is unambiguous. Unmatched text is visible in coverage. The current layout check uses the position of matched text anchors at one frame width. It does not infer every structural or visual difference, and text embedded in images or outlined shapes requires manual review.

An optional local Ollama model can comment on flagged layout crops. Start Ollama in local-only mode and set `DESIGN_QA_MODEL` to an installed vision model. Findings and tests remain reproducible without it.

## Repository map

- `src/google.ts`, `src/figma.ts`, `src/browser.ts` read the sources.
- `src/matching.ts` and `src/link-review.ts` align copy, measure position outliers, and produce evidence and tests.
- `src/local-app.ts` and `src/link-report.ts` form the local review workspace.
- `demo/launch.html` is the public fixture. `docs/showcase/` contains the generated reports.
- `npm run review` also supports an explicit configuration for marked blocks, saved Figma exports, and opt-in form scenarios. See [configuration and evaluation notes](docs/evaluation.md).
