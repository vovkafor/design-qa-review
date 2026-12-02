# Evaluation and explicit configurations

The Northline showcase has four labeled changes. `npm run showcase` asserts the expected finding IDs and verifies that its corrected fixture produces no findings. The generated website copy tests are also run against both variants in CI. This is a small, controlled evaluation of the implemented checks.

The link workflow reads Google Docs and Figma through their authenticated APIs. Both adapters have request and parsing tests with controlled responses. The standalone fixture reproduces the downstream comparison and rendering without exporting any private document or design.

## Marked projects and form scenarios

The optional explicit review supports Markdown rows shaped as `- id: Expected copy`. Tag corresponding layers `qa:<id>` and HTML elements `data-qa="<id>"`. It verifies text, order, rectangles, paired pixels, and a configured Playwright form scenario. Use a staging form that can safely accept synthetic submissions.

```json
{
  "copy": "copy.md",
  "site": "https://staging.example.test/signup",
  "design": {"fileKey": "yourFigmaFileKey", "nodeId": "12:34"},
  "form": {
    "input": "input[name=email]",
    "submit": "button[type=submit]",
    "status": "[role=status]",
    "cases": [{"name": "Confirm signup", "value": "review@example.test", "expected": "You’re on the list."}]
  }
}
```

Run `npm run review -- review.json out/review` with `FIGMA_TOKEN`. Paths are relative to the config file. The command exits with 0 for a clean run, 2 for findings, or 1 for a run error.

For a saved design, run `npm run build` then `node dist/src/cli.js export-figma YOUR_FILE_KEY 12:34 out/reference`. Set `"design":{"export":"out/reference/frame.json"}` and keep the PNG adjacent to the metadata. `npm run demo` runs the original deterministic marked-block evaluation. `npm run benchmark` runs the optional synthetic full-frame versus crop comparison through local Ollama.
