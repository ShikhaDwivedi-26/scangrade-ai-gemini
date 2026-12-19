# ScanGrade AI

**Snap the copies. Get the insights.** An AI teaching assistant that helps Indian teachers check handwritten answer sheets. Gemini reads Hindi and English handwriting, suggests step-wise partial marks against the teacher's own rubric, and writes specific feedback. The teacher reviews, edits and approves every mark. Class analytics then show which questions and topics the class found hardest.

> ScanGrade AI does not replace the teacher. Only marks the teacher approves become final.

![Teacher review](docs/screenshots/07-review.png)

---

## Contents
1. [Features](#features)
2. [Architecture](#architecture)
3. [Run it locally in 2 minutes (demo mode)](#run-it-locally-demo-mode)
4. [Set up Firebase and Gemini](#set-up-firebase-and-gemini)
5. [Deploy to Google Cloud Run](#deploy-to-google-cloud-run)
6. [Configuration reference](#configuration-reference)
7. [Database structure](#database-structure)
8. [Security and privacy](#security-and-privacy)
9. [API reference](#api-reference)
10. [Testing](#testing)
11. [Known limitations](#known-limitations)

---

## Features

| Area | What works |
|---|---|
| **Teacher accounts** | Registration, login, Google sign-in, password reset and logout (Firebase Authentication). All pages are protected routes, and each teacher sees only their own data (checked on the server for every request). |
| **Dashboard** | Examinations, students evaluated, sheets uploaded, average *approved* score, pending reviews, sheets awaiting evaluation, completed evaluations, frequently incorrect questions, weak topics, recent exams and activity. Every number comes from stored records; with no data you get an empty state. |
| **Examinations & answer key** | Name, subject, class/batch, date and instructions. Per question: text, expected answer, maximum marks, step-wise rubric (validated to add up to the maximum), accepted alternative methods and topic tags. Comes with the worked example *Solve 2x + 4 = 10*. Changing the key bumps a version and flags old evaluations. |
| **Students** | Add one student or paste a whole class list, edit, delete (with cascade), roll numbers unique per batch. Students are linked to every exam for their batch, and you can manage each exam's list. Each student has a history page. |
| **Smart upload** | JPG/PNG/WebP, several pages per student, drag & drop or phone camera, per-file progress bars, previews, reordering, replacing and removing pages. |
| **Image quality checks** | Server-side checks for low resolution, blur (Laplacian variance), darkness, glare, uneven lighting/shadows and landscape (possibly rotated) pages. Gemini also reports cropped, incomplete or unreadable pages. These are **warnings only**: no image is rejected on an unvalidated score. |
| **Duplicate protection** | One answer sheet per student per exam. The same image can't be added twice to a sheet, and you're warned if it was already used for another student. Changing pages after approval needs confirmation. Identical re-evaluation requests reuse the stored result instead of paying again, and a lock stops double-click double charges. |
| **Gemini evaluation** | One server-side call per sheet with every page image, the answer key and a strict JSON schema. Gemini transcribes verbatim in the original script, marks unreadable parts `[illegible]`, maps answers to questions, awards rubric-based partial credit, recognises alternative methods and writes personalised feedback. |
| **Output validation** | Invalid JSON or a wrong shape is rejected, not saved. Marks are clamped to 0–max and rounded to half marks. Unreadable answers get **no** mark (never an automatic zero). Missing, duplicate, unknown and out-of-order question numbers are detected and flagged. |
| **Teacher review** | Original image (zoomable, per page, with warnings) beside each question: AI transcription, expected answer, rubric with AI step scores, AI marks, correct and incorrect steps, explanation, feedback and flags. The teacher can edit the transcription, marks and feedback, add private comments, accept or reject the AI suggestion, confirm mappings, and re-evaluate one question or the whole sheet with a hint and a corrected transcription. Approval is blocked until every flagged item is dealt with. |
| **Audit trail** | The original AI evaluation is stored separately and never overwritten. Every edit is logged with before/after values, plus approvals, reopenings, re-evaluations (with hint) and failures. |
| **Student report** | Approved marks only: student, roll number, exam details, total, percentage, question-wise marks, feedback, topic performance, strengths, weak topics and improvement suggestions. Prints or saves as PDF. Private to the teacher. |
| **Class analytics** | Approved results only, showing *n* for every figure: class average, highest/lowest, score distribution, question-wise full/partial/zero, topic-wise averages, most-missed questions with common mistakes, weak topics, and students needing support. Missing submissions are listed separately (not counted as zero). With fewer than 5 approved students you get a small-sample warning. Includes **AI marking quality**: exact agreement, average mark difference, override rate and flag rate. |
| **Reliability** | Retries (3 attempts, exponential backoff) only for timeouts, 429 and 5xx errors; no retry on bad keys or bad requests. A 120 s timeout per attempt. One extra try if the JSON is invalid. Failed attempts are recorded without touching earlier successful evaluations. Clear error messages throughout. |
| **Cost control** | A daily evaluation limit per teacher (default 150), per-user rate limits, token usage recorded per day and shown in Settings. |
| **Data management** | Export all data (JSON), image retention period with "apply retention now", delete a student or exam (cascade), delete all my data. |

## Architecture

```
Browser (React + Vite, responsive)            Google Cloud Run (one container)
┌──────────────────────────────┐   HTTPS    ┌─────────────────────────────────────────┐
│ Firebase Auth (client SDK)   │──ID token─▶│ Express API                             │
│ 12 pages, charts (Recharts)  │            │  ├─ verifies Firebase ID token           │
│ No API keys, no direct DB    │◀──JSON─────│  ├─ ownership check on every record      │
└──────────────────────────────┘            │  ├─ image checks (sharp)                 │
                                            │  ├─ Gemini (@google/genai), key in       │
                                            │  │   Secret Manager, store=false         │
                                            │  ├─ JSON validation (zod)                │
                                            │  └─ serves the built React app           │
                                            └──────┬───────────────┬──────────────────┘
                                                   │ Admin SDK     │ Admin SDK
                                            ┌──────▼──────┐ ┌──────▼──────────────┐
                                            │ Firestore   │ │ Firebase Storage    │
                                            │ (records)   │ │ (private images)    │
                                            └─────────────┘ └─────────────────────┘
```

Why one container rather than Cloud Functions: a single `gcloud run deploy` gives you the frontend, the API and the Gemini integration together. Long evaluation requests (up to 5 minutes) fit Cloud Run comfortably, and the browser never talks to Firestore, Storage or Gemini directly.

```
server/            Express backend (TypeScript)
  index.ts         start-up: Firebase mode or local demo mode
  app.ts           middleware, rate limits, error handling
  routes/          core (profile, dashboard, exams, students), submissions (upload, images, evaluate), review (review, approve, reports, analytics, data)
  gemini.ts        prompt, JSON schema, retries/timeouts, demo evaluator
  validation.ts    request schemas + Gemini output validation and question-mapping checks
  quality.ts       image normalisation and quality warnings
  analytics.ts     class analytics and AI-agreement metrics (approved data only)
  db.ts, blobs.ts  Firestore/Storage adapters (+ in-memory versions for tests and demo)
client/src/        React frontend (pages/, auth.tsx, api.ts, ui.tsx, styles.css)
tests/             Vitest: API workflow, validation, real Gemini SDK with mocked HTTP
firestore.rules, storage.rules, Dockerfile, deploy.sh
```

## Run it locally (demo mode)

Needs Node.js 22 or newer. Demo mode needs **no** Google services: it uses a local JSON database, simple email-only sign-in and **simulated evaluations that are clearly labelled DEMO** (they don't read the images).

```bash
npm install
npm run local                # builds, then serves http://localhost:8080
```

Works the same in PowerShell, Command Prompt, macOS and Linux terminals. Your data is saved in the `.localdata` folder, so it survives restarts; delete that folder to start fresh.

**Real Gemini locally (optional):** create a file called `.env` in the project folder containing `GEMINI_API_KEY=your-key`, then run `npm run local` again. The app keeps the local database but reads the handwriting with real Gemini. Add `PORT=3000` to `.env` if port 8080 is busy.

**Hot reload while editing code:** run `npm run dev` (API on :8080) in one terminal and `npm run dev:client` (UI on http://localhost:5173) in a second terminal.

## Set up Firebase and Gemini

About 10 minutes in the browser:

1. **Firebase project.** Go to <https://console.firebase.google.com>, choose *Add project* (or add Firebase to an existing Google Cloud project), and note the **Project ID**.
2. **Authentication.** Build → Authentication → Get started → *Sign-in method*: enable **Email/Password** and **Google**.
3. **Firestore.** Build → Firestore Database → *Create database*, **Native mode**, location `asia-south1` (Mumbai). Start in production mode.
4. **Storage.** Build → Storage → *Get started*, same location. Note the bucket name (e.g. `your-project.firebasestorage.app`). Firebase may ask you to upgrade to the Blaze plan; your Google Cloud credits cover it.
5. **Web app config.** Project settings → *Your apps* → add a **Web** app. Copy `apiKey`, `authDomain` and `appId`. (These are public identifiers, not secrets.)
6. **Security rules.** Paste [`firestore.rules`](firestore.rules) into Firestore → Rules and [`storage.rules`](storage.rules) into Storage → Rules, then Publish. (Or run `npx firebase-tools deploy --only firestore:rules,storage --project YOUR_PROJECT_ID`.)
7. **Gemini API key.** In Google AI Studio (<https://aistudio.google.com/apikey>), create an API key in the **same Google Cloud project**.

## Deploy to Google Cloud Run

Install the gcloud CLI (or use **Cloud Shell** in the Google Cloud console, which already has it), then:

```bash
gcloud auth login
cp .env.example .env.deploy        # fill in FIREBASE_* and GEMINI_API_KEY
./deploy.sh
```

`deploy.sh` enables the APIs, stores the Gemini key in **Secret Manager**, gives the Cloud Run service account access to Firestore, Storage and the secret, builds the container with Cloud Build, and deploys to `asia-south1`. It prints the service URL at the end.

**Then one manual step:** in Firebase Console → Authentication → Settings → **Authorized domains**, add the Cloud Run domain (e.g. `scangrade-ai-xxxxx.asia-south1.run.app`). Without it, sign-in fails with `auth/unauthorized-domain`.

<details><summary>Manual deploy command (without deploy.sh)</summary>

```bash
printf '%s' "YOUR_GEMINI_KEY" | gcloud secrets create gemini-api-key --data-file=-
gcloud run deploy scangrade-ai --source . --region asia-south1 --allow-unauthenticated \
  --memory 1Gi --timeout 300 \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest \
  --set-env-vars FIREBASE_PROJECT_ID=...,FIREBASE_STORAGE_BUCKET=...,FIREBASE_WEB_API_KEY=...,FIREBASE_AUTH_DOMAIN=...,FIREBASE_APP_ID=...,GEMINI_MODEL=gemini-3.8-flash
```
The Cloud Run service account needs `roles/datastore.user`, `roles/storage.objectAdmin` and `roles/secretmanager.secretAccessor`.
</details>

**Quick check after deploying:** open `https://YOUR-URL/api/health` (should return `{"ok":true}`), then register a teacher account, create the worked-example exam, add 2–3 students, upload photos of real handwritten answers and evaluate.

## Configuration reference

| Variable | Required | Meaning |
|---|---|---|
| `FIREBASE_PROJECT_ID` | yes (prod) | Firebase / Google Cloud project ID |
| `FIREBASE_STORAGE_BUCKET` | yes (prod) | e.g. `my-project.firebasestorage.app` |
| `FIREBASE_WEB_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_APP_ID` | yes (prod) | Web app config, sent to the browser at runtime (no rebuild needed) |
| `GEMINI_API_KEY` | yes | Server-side only. On Cloud Run, from Secret Manager |
| `GEMINI_MODEL` | no | Default `gemini-3.8-flash`; `gemini-4-argon` for harder maths |
| `GOOGLE_GENAI_USE_VERTEXAI=true` | no | Use Vertex AI with the service account instead of an API key |
| `DAILY_EVAL_LIMIT` | no | Gemini evaluations per teacher per day (default 150) |
| `MAX_UPLOAD_MB`, `MAX_PAGES` | no | Per-image size limit (10) and pages per sheet (12) |
| `DEV_MODE=true` | local only | Demo mode; ignored on Cloud Run |

## Database structure

Firestore collections. Every document carries `teacherId`, and every API call checks it.

| Collection | Document | Key fields |
|---|---|---|
| `teachers` | `{uid}` | name, email, school, settings {retentionDays, supportThresholdPct} |
| `exams` | auto id | name, subject, batch, date, instructions, `questions[]` {number, text, expectedAnswer, maxMarks, rubric[], alternativeMethods[], topics[]}, studentIds[], version |
| `students` | auto id | name, rollNumber, batch |
| `submissions` | auto id | examId, studentId, `pages[]` {storagePath, sha256, width, height, quality.warnings[]}, status (draft → evaluating → needs_review → approved / failed), lockedAt, lastError |
| `evaluations` | auto id | **immutable** AI record: submissionId, model, examVersion, fingerprint, scope, teacherHint, status, error, validated `output`, token usage, attempts, duration |
| `results` | `{submissionId}` | teacher-review state per question: `ai` (copy of the original suggestion), extractedAnswer, teacherMarks, feedback, teacherComment, decision, mappingStatus, finalMarks; status, totalApproved, approvedAt |
| `audit` | auto id | action, questionNumber, before, after, note, at |
| `usage` | `{uid}_{date}` | evaluations, failedEvaluations, inputTokens, outputTokens |

Images are stored at `teachers/{uid}/submissions/{submissionId}/{pageId}.jpg` in a private bucket.

**Backup and recovery:** enable Firestore point-in-time recovery and scheduled backups (Firestore → Disaster recovery), and object versioning on the bucket. Teachers can export their own data from Settings. Failed or interrupted Gemini calls never delete or overwrite saved evaluations.

## Security and privacy

- The Gemini key lives only on the server (Secret Manager). Requests go out with `store=false`, so Gemini doesn't keep student work in API logs.
- Every API request needs a valid Firebase ID token, checked with the Admin SDK (revoked tokens are rejected too).
- Every record is loaded through an ownership check, and another teacher's ID gets **404**, so whether a record exists is never revealed. This is covered by automated tests.
- Firestore rules forbid all browser writes and allow only owner reads. Storage rules forbid all direct browser access; images are streamed through the API to their owner with `Cache-Control: private, no-store`.
- Uploads are checked for type by content (not just extension), limited in size and page count, and re-encoded.
- Rate limits apply per IP and per teacher, plus a daily evaluation quota.
- Server logs contain IDs only, never student names or answers.
- Security headers via Helmet: HSTS, nosniff, and a popup-safe COOP setting for Google sign-in.
- Deletion controls: per student, per exam, retention-based image deletion, and "delete all my data".

## API reference

All routes need `Authorization: Bearer <Firebase ID token>`, except `/api/health` and `/api/config`.

| Method & path | Purpose |
|---|---|
| `GET/POST /api/me`, `PUT /api/me/settings`, `DELETE /api/me/data` | Profile, settings, delete everything |
| `GET /api/dashboard` | Dashboard figures |
| `GET/POST /api/exams`, `GET/PUT/DELETE /api/exams/:id`, `PUT /api/exams/:id/students` | Examinations, answer keys, student association |
| `GET/POST /api/students`, `POST /api/students/bulk`, `GET/PUT/DELETE /api/students/:id` | Students and history |
| `GET/POST /api/submissions`, `GET/DELETE /api/submissions/:id` | Answer sheets (one per student per exam) |
| `POST /api/submissions/:id/pages` (`?replacePageId=&allowDuplicate=1&confirm=1`), `DELETE …/pages/:pageId`, `PUT …/pages/order`, `GET …/pages/:pageId/image` | Pages |
| `POST /api/submissions/:id/evaluate` `{questionNumbers?, teacherHint?, corrections?, force?}` | Gemini evaluation / re-evaluation |
| `GET /api/review/:id`, `PATCH /api/results/:id/questions/:n`, `POST /api/results/:id/approve`, `POST /api/results/:id/reopen` | Teacher review |
| `GET /api/reports/:id`, `GET /api/analytics/:examId` | Reports and analytics (approved data only) |
| `GET /api/export`, `GET /api/usage`, `POST /api/retention/apply` | Data management |

## Testing

```bash
npm test          # 26 automated tests
```

See **[TESTING.md](TESTING.md)** for what was tested, the results, and how to measure grading accuracy on real answer sheets.

## Known limitations

- **AI accuracy is not guaranteed.** Grading quality on real handwriting (especially Hindi, messy writing, diagrams and graphs) has to be measured on your own sample sheets. The *AI marking quality* panel in Class analytics measures it for you; see TESTING.md. ScanGrade never claims 100% accuracy.
- The **live Firebase/Gemini path was not run end to end in the build environment**: there was no network access to Google services there. The Firestore, Storage and Auth adapters use the official Admin SDKs, and the Gemini client was tested with the real SDK against mocked HTTP. Do the quick check after deploying.
- Image-quality thresholds are heuristics and only produce warnings. Cropped or incomplete pages are detected by Gemini, not by pixel checks.
- Diagrams and graphs are interpreted by Gemini where possible and flagged for review when uncertain; there is no dedicated diagram grader.
- Evaluation runs inside the HTTP request (20–60 s typically). Very large batches are processed two at a time from the browser; a background queue (Cloud Tasks) would be the next step at scale.
- One teacher per account. Schools, multiple teachers, and student or parent logins are future work (the data model keeps `teacherId` on every record to allow it).
- Content Security Policy is disabled so that Firebase's Google sign-in popup works; other Helmet protections are on.
- Retention is applied when the teacher clicks "Apply retention now". For automatic retention, add a Cloud Scheduler job.
