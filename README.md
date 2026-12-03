# Design QA Review

**English** · [Українська](README.uk.md) · [Русский](README.ru.md)

**Find what changed between approved copy, the Figma design, and the page about to ship.**

[**Interactive demo →**](https://vovkafor.github.io/routine-studio/showcase/?project=design-qa-review&lang=en) · [Video walkthrough](docs/media/walkthrough.webm) · [Run locally](#run-locally)

## Why I built it

I used to do release QA by hand: check approved copy in Google Docs, find the matching layer in Figma, then verify the page in the browser. After a fix, I had to check all three again. I built this to automate that first pass and give the reviewer a single report with the exact text and side-by-side evidence.

| **4 findings** | **0 findings** | **2 checks** |
| --- | --- | --- |
| Defective page | Corrected page | Playwright generated |

[![Northline report showing the shifted card beside its Figma reference](docs/showcase/release-review.png)](https://vovkafor.github.io/routine-studio/showcase/?project=design-qa-review&lang=en)

[Measurement evidence](docs/showcase/candidate/report.json)

## Results at a glance

![Findings before and after the fix](docs/portfolio-evidence.en.svg)

## What to look for

A release reviewer needs to know where a change was introduced. Open the Northline report and select the shifted card. The report shows a **52 px shift** and lets you compare the Figma reference with the browser capture. Then open a copy issue to see the expected text, actual text, and source.

## How it works

Google Docs + Figma + Playwright capture → match visible text → compare wording and positions → review the evidence.

```mermaid
flowchart LR
    DOC["Google Docs<br/>Approved copy"] --> MATCH["Match visible text"]
    FIG["Figma<br/>Text and positions"] --> MATCH
    SITE["Website, optional<br/>Playwright capture"] --> MATCH
    MATCH --> CHECK["Check wording<br/>and element positions"]
    CHECK --> REPORT["Local HTML report<br/>Source links and paired screenshots"]
    CHECK --> TEST["Playwright draft<br/>Website copy regressions"]
```

## Where it helps

Give developers one report with the exact layer or page evidence. Turn a confirmed website copy defect into a draft Playwright test.

## What I verified

The controlled sample yielded **4 findings** on the candidate and **0** on the corrected page. The two generated checks fail on the candidate and pass on the correction. The public demo is a precomputed report. The local app reviews your own links.

[Finding evidence](docs/showcase/candidate/report.json) · [Clean report](https://vovkafor.github.io/design-qa-review/showcase/clean/)

## Project walkthrough

[Video walkthrough](docs/media/walkthrough.webm) · [Interactive demo](https://vovkafor.github.io/routine-studio/showcase/?project=design-qa-review&lang=en)

## Run locally

Node.js 22.9+ and Chromium. The sample works without credentials. For your own review, open http://127.0.0.1:4317 and paste the approved Google Docs link, the Figma frame link including node-id, and optionally a preview URL. Configure read access for Google Docs and Figma as described in the evaluation guide. Reports and screenshots stay in local output. Use the explicit marked-block mode for form checks.

```sh
npm ci
npx playwright install chromium
npm run launch
```

## Reproduce the checks

```sh
npm test
npm run showcase
```

## How to interpret the results

The link-based check matches visible text and layout anchors at one viewport width. It marks ambiguous matches for review. The optional Ollama VLM comments on selected crops locally. Review any generated Playwright drafts before use.

[Technical guide](docs/evaluation.md)
