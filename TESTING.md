# ScanGrade AI — Testing report

Date: 19 December 2026. This report states only what was actually run.

## 1. Automated tests (`npm test`): 26 passed, 0 failed

| Suite | Tests | What it proves |
|---|---|---|
| `tests/api.test.ts` | 13 | The full API workflow on the real Express app (in-memory database): sign-in required, forged tokens rejected; bulk student add with duplicate roll numbers skipped; exam creation with rubric-sum validation and batch auto-association; page upload with quality warnings (dark, blurry, low-resolution images flagged); duplicate image blocked in the same sheet and warned across students; non-image upload rejected (415); **a second teacher gets 404 on another teacher's exam, sheet, image, evaluation, analytics and submission creation**; evaluation with out-of-range AI marks clamped (99 → 3); identical re-evaluation reused instead of re-charged; Gemini failure and invalid JSON recorded as failed attempts **without destroying the previous evaluation**; approval blocked until flagged questions and uncertain mappings are handled; teacher edits audited, original AI values preserved; report and analytics built from approved results only (an evaluated but unapproved sheet is excluded; a non-submitting student is listed separately, not counted as zero); AI-agreement metrics (50% exact agreement, 1.0 mean absolute difference on the test data); reopening removes marks from analytics; changing pages after approval needs confirmation; concurrent evaluation of the same sheet blocked (409); demo output labelled DEMO; 503 with guidance when Gemini isn't configured; "delete all my data". |
| `tests/validation.test.ts` | 9 | Gemini output validation: wrong shape or non-JSON rejected; marks clamped to 0–max and rounded to half marks; unreadable answers get **no** mark (not zero); missing, duplicate, unknown and out-of-order question numbers detected; blank answers stay 0 without a review flag; Gemini page issues kept only for real pages; rubric total must equal maximum marks; duplicate question numbers rejected. |
| `tests/gemini.test.ts` | 4 | The **real `@google/genai` SDK** with HTTP intercepted: the request goes to `models/gemini-3.8-flash:generateContent` with the page images inline, the JSON response schema, the teacher's hint and `store:false`; token usage is parsed; a 503 is retried and then succeeds; an invalid key (403) is not retried and gives a clear message; a persistent 429 stops after 3 attempts (no endless retries). |

## 2. End-to-end browser test: 15 of 15 steps passed

Headless Chrome against the production build in local demo mode (local database, simulated evaluations). Script: one continuous teacher journey.

1. Protected route redirects to login; teacher registers; empty-state dashboard shows no made-up numbers.
2. Class list of 4 students added (including a Devanagari name); duplicate roll number rejected with a message.
3. Exam created with the worked example plus two more questions; a rubric that doesn't add up is caught before saving; the batch's 4 students are attached automatically.
4. Two pages uploaded with progress, reordered, and a repeated upload of the same photo blocked.
5. "Evaluate with Gemini" opens the review panel (DEMO banner shown).
6. Approval blocked with a list of what needs attention; teacher corrects the transcription, sets marks, adds a private comment, confirms the mapping, edits feedback and approves.
7. Student report shows the approved marks and the teacher's edited feedback; saved as a PDF.
8. A dark photo gets the "photo looks dark" warning (not rejected).
9. "Evaluate all ready" processes the remaining sheet.
10. Class analytics: 1 approved (with a small-sample warning), 1 awaiting review (excluded), 2 not submitted (not zero).
11. Dashboard figures match the stored records.
12. AI evaluation queue and student history pages show the right items.
13. Data export downloads JSON with 1 exam and 2 results.
14. A second teacher signs in and sees an empty account; opening the first teacher's review URL shows "Answer sheet not found".
15. Mobile layout (390 px) with collapsible menu.

Browser console: no JavaScript errors. The only console entries were Google Fonts blocked by the test sandbox's network and the 4xx responses the test triggers on purpose.

## 3. Production build check

The Dockerfile steps were repeated in a clean copy (`npm ci`, `npm run build`, `npm prune --omit=dev`, then start). The server started in **Firebase mode**, served the React app for deep links, returned the public config, sent security headers (HSTS, nosniff, COOP `same-origin-allow-popups`), and **rejected local-demo sign-in tokens** (so demo login can't be used against production).

## 4. Not tested here (needs your Google project)

The build environment had no network access to Google services, so these were **not** executed:

- Live Firebase Authentication, Firestore and Cloud Storage. The adapters use the official Admin SDKs; the Firestore emulator download was blocked.
- Live Gemini calls on real handwritten sheets.
- `docker build` / `gcloud run deploy` (no Docker daemon or project access).

Run the quick check in README → "Deploy" after deploying.

## 5. Measuring grading quality on real answer sheets (master prompt §22)

The app measures this for you. For each test case, approve the marks you would actually give, then open **Class analytics → AI marking quality**:

| Metric | Where |
|---|---|
| Exact agreement rate | "Exact agreement" (AI mark = teacher's final mark) |
| Average absolute marking difference | "Average difference" |
| Teacher override rate | "Teacher override rate" |
| Unreadable-answer detection | "Flagged for review" + "no AI marks (unclear)" |
| Question-mapping errors | "Mapping issues" |
| Transcription errors | "Edited readings" |

A suggested test set, one exam with 5–10 student photos covering: clear English; clear Hindi; mixed Hindi-English; different writing styles; one blurry, one dark and one rotated photo; one page cut off; a wrong final answer with correct steps; an alternative correct method; a completely wrong answer; a blank answer; an unreadable answer; formulas; a diagram; a missing question; the same question answered twice; a two-page answer. Record the numbers from the panel in your write-up. **Do not claim 100% accuracy.**

| Case | Expected behaviour |
|---|---|
| Blurry / dark / rotated / cropped | Warning on upload or from Gemini; evaluation still possible |
| Correct steps, wrong final answer | Partial marks from the rubric |
| Alternative method | Credit, "Alternative method" badge |
| Blank | 0 marks, marked blank |
| Unreadable | No marks suggested, flagged, teacher must enter marks |
| Missing question | "Not found on sheet", teacher must confirm |
| Duplicate question | "Duplicate answers", teacher decides |
| API failure | Error shown, earlier evaluation kept, retry possible |
