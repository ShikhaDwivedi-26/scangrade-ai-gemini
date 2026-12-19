# ScanGrade AI — Gemini Sprint submission (draft)

**Track:** Education · **Built with:** Gemini API (Google AI Studio), Firebase Authentication, Cloud Firestore, Firebase Storage, Google Cloud Run
https://scangrade-ai-7w24632nka-el.a.run.app · **Code:** <add repository link> · **Video:** <optional>

## The problem
Teachers in Indian schools and coaching institutes spend evenings and weekends checking handwritten copies. Students get a number with little feedback, and teachers can't easily see which question or topic most of the class got wrong.

## What ScanGrade AI does
1. **Answer key.** The teacher enters questions, expected answers, step-wise marks, accepted alternative methods and topic tags.
2. **Snap the copies.** Photograph each student's sheet (several pages, Hindi or English). ScanGrade warns about blurry, dark, shadowed or rotated photos and blocks duplicate uploads.
3. **Gemini suggests.** One Gemini call reads all pages, transcribes verbatim, maps answers to questions, awards partial credit for correct steps, recognises alternative methods and writes specific feedback, e.g. *"Q4: method correct, sign error in the last step. 2/3."*
4. **The teacher decides.** A side-by-side review shows the photo, the transcription, the rubric and the AI's reasoning. Unclear handwriting, uncertain mappings and missing answers are flagged and must be resolved. Only approved marks count.
5. **Class insights.** Reports per student, plus class analytics from approved marks only: most-missed questions, common mistakes, weak topics, and students needing support.

## How Gemini is used
- **Multimodal handwriting reading** of Hindi (Devanagari), English and mixed scripts, including maths, across several page images in one request.
- **Structured output** with a JSON schema (per-question transcription, rubric scores, correct and incorrect steps, explanation, feedback, review flags, page-quality issues), validated again on the server.
- **Responsible use:** the key stays server-side, requests use `store=false`, nothing is invented (`[illegible]` instead of guesses), unreadable answers are never auto-zeroed, and every AI suggestion is kept in an immutable audit trail beside the teacher's final decision.

## Results
<Fill in from Class analytics → "AI marking quality" after grading your sample sheets: exact agreement %, average mark difference, override rate, flagged %. State the number of questions compared. Don't claim 100% accuracy.>

## What's next
Long answers and more subjects, progress tracking across tests, more Indian languages, multi-teacher schools, and pilots with schools and coaching centres.
