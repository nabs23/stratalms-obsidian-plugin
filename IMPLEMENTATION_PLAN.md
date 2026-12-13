# StrataLMS for Obsidian — implementation plan

This document translates `proposal.md` into an implementation sequence. It is a working engineering plan; the proposal remains the product and architecture reference and is intentionally unchanged.

## 1. Delivery strategy

Build a usable vertical slice first:

1. Connect to a StrataLMS instance.
2. Browse authorized courses.
3. Back up one course into portable Markdown and JSON.
4. Reopen and navigate the backup while offline.
5. Add interactive study tools and incremental updates behind stable storage contracts.

The first release should prioritize reliable offline reading over breadth. Video downloads, flashcards, mindmaps, and assessments should use the same local activity data and must not make ordinary note reading depend on the network.

## 2. Non-negotiable constraints

- [x] Do not modify `proposal.md` while implementing.
- [x] Keep imported course content useful when the plugin is disabled: course, unit, and activity content is written as ordinary Markdown with preserved source JSON alongside it; disabling the plugin leaves those files in the vault. The manual Obsidian check remains open.
- [x] Never store a user's password. Settings are rebuilt from an allowlist of known fields and sanitized data is persisted during migration; a regression test confirms a legacy `password` property and unremembered token are removed from stored settings.
- [x] Do not put access tokens in Markdown, activity JSON, or manifests. Redact credential fields and signed query or fragment values before writing course/activity data, store image-cache keys as hashes, and migrate legacy manifest URL keys to redacted URL hashes on backup or image removal.
- [x] Keep network access limited to explicit connection, backup, update, and media actions. Request call sites are reached from the connection form, course refresh, backup/update commands, and article media controls; opening offline content and study views makes no request.
- [x] Use Obsidian vault APIs for vault writes and `register*` helpers for listeners and timers. The deferred startup cleanup also checks an unload guard before accessing the vault.
- [x] Preserve user-authored content during updates; never overwrite a whole note by default. Managed-region and frontmatter merges retain annotations and surface conflicts; merge and backup regression tests cover updates.
- [x] Keep generated build files out of version control. The release validator rejects tracked `main.js`, `node_modules`, and `dist` paths.

## 3. Target module boundaries

```text
src/
  main.ts                 Plugin lifecycle, commands, views, processors
  settings.ts             Settings model and settings tab
  types.ts                API, backup, activity, and study-tool types
  api/
    client.ts             Authenticated HTTP client and response normalization
    auth.ts               Login, logout, session validation
  backup/
    manager.ts            Backup orchestration and cancellation
    queue.ts              Bounded concurrency and retry behavior
    manifest.ts           Local backup manifest and hashes
  converters/
    markdown.ts           Safe HTML/content to Markdown conversion
    activity.ts           Activity-specific Markdown generation
  storage/
    vault.ts              Folder/file operations and path safety
    assets.ts             Image, video, and attachment storage
    progress.ts           Local study progress and attempt history
  views/
    sidebar.ts            Connection and course-management sidebar
    flashcards.ts         Flashcard study view
    mindmap.ts            Mindmap study view
    assessment.ts         Offline assessment view
  markdown/
    toolbar.ts            `stratalms-tools` code-block processor
```

Keep `main.ts` limited to loading settings, creating services, registering commands/views/processors, and cleanup.

## 4. Phase 0 — foundation and contracts

### Work

- [x] Rename the plugin identity to `stratalms` / `StrataLMS`.
- [x] Replace the sample commands, modal, settings, click listener, and interval.
- [x] Define TypeScript types for courses, units, activities, API envelopes, backup manifests, and errors.
- [x] Add a small API client with:
  - configurable instance URL;
  - JSON requests;
  - bearer-token authentication;
  - useful errors for HTTP, authentication, and malformed responses;
  - no password persistence.
- [x] Add test fixtures for representative course, tree, article, flashcard, mindmap, and assessment responses.

### Exit criteria

- [x] `npm run build` succeeds.
- [x] Plugin lifecycle smoke test loads StrataLMS registrations without sample commands, listeners, timers, or startup network requests; manual Obsidian load remains open.
- [x] Settings can save an instance URL and email.
- [x] Invalid API responses fail with an actionable message. Client tests cover malformed JSON, invalid pagination and hierarchy data, wrong activity identity, and invalid media/question payloads.

## 5. Phase 1 — connection and course browsing

### Work

- [x] Build the ribbon action and `StrataLMS` sidebar.
- [x] Add login form with instance URL, email, password, and remember-device choice.
- [x] Implement `POST /api/v1/desktop/session`, `GET /me`, and `DELETE /session`.
- [x] Keep the token in memory by default. If “remember this device” is enabled, persist only the token through plugin data and provide a sign-out action that clears it.
- [x] Implement `GET /courses` and render searchable course cards.
- [x] Show an offline course list based on local manifests when disconnected.
- [x] Add commands:
  - `Open course browser`;
  - `Refresh courses`;
  - `Sign out`.

### Exit criteria

- [x] Connection integration tests cover login, authorized course-list loading, sign-out, optional token persistence, and password non-persistence; the offline sidebar test reopens a local course without a session.
- [x] A failed request does not clear usable offline content. Course-list refresh errors leave vault backups untouched, and a backup regression test confirms an unreachable activity retains its prior readable note.
- [x] Password fields are cleared after login succeeds or fails (sidebar handler regression tests cover both outcomes).

## 6. Phase 2 — Markdown backup engine

### Work

- [x] Fetch course metadata and tree.
- Create the instance/course folder structure:

  ```text
  StrataLMS/<instance>/<course>/
    Course.md
    Data/course.json
    Data/manifest.json
    <unit>/Unit.md
    <unit>/<activity>.md
    Data/Activities/<activity-id>.json
    Personal Notes/
    Assets/
  ```

- [x] Fetch activity backup data in bounded batches and process each batch before fetching the next.
- [x] Generate:
  - course index notes;
  - unit index notes;
  - activity notes with stable frontmatter;
  - `stratalms-tools` blocks for locally available study tools;
  - source JSON beside each activity.
- [x] Convert common HTML to Markdown while retaining safe links, headings, lists, tables, images, and code.
- [x] Sanitize filenames and prevent paths from escaping the configured backup directory.
- [x] Save a backup report with completed, skipped, and failed activities.
- [x] Show per-activity completion and failure counts in a persistent notice and the active sidebar course card.
- [x] Make backup cancellation safe and leave a resumable manifest. Regression tests cover cancellation during both activity fetches and a rejected signed-media request; cancelled work is not recorded as an ordinary activity failure.

### Exit criteria

- [ ] A complete course can be read in Obsidian with the plugin disabled.
- [x] Re-running a backup leaves generated course content stable while updating the course's `last_backup` property.
- [x] One failed activity does not discard successful activities.
- [x] Every generated activity note has stable `instance`, `course_id`, `unit_id`, `activity_id`, type, order, and backup timestamp properties.

## 7. Phase 3 — update safety and personal notes

### Work

- [x] Add a manifest schema with source hash, generated-content hash, path, status, and media state.
- [x] Mark generated regions with controlled content markers.
- [x] On update:
  - [x] create new activities;
  - [x] update untouched generated regions;
  - [x] preserve personal regions and separate personal notes;
  - [x] detect conflicting local edits;
  - [x] archive removed activities when enabled;
- [x] retain downloaded media unless its source revision changed. Article images are reused by activity source hash and refreshed to content-addressed paths when that activity changes. Video downloads record the activity source hash, are retained while it matches, and are archived when it changes; downloads and their note/manifest updates serialize against backups and updates, and reject a revision change while availability is checked or the file is downloading. This uses the activity payload hash until the backend provides a dedicated video revision.
- [x] Add a dry-run update report before applying changes.
- [x] Add a “Check for updates” action.
- [x] Add an “Update course” action.

### Exit criteria

- [x] Local annotations survive a course update.
- [x] A conflict is visible and recoverable.
- [x] Renamed activities do not silently create duplicate notes.
- [x] Removed activities are recoverable from the archive folder.

## 8. Phase 4 — article tools and media

### Work

- [x] Add the `stratalms-tools` Markdown processor.
- [x] Render controls from local JSON, with no request required to open an article.
- [x] Implement on-demand article video flow:
  - [x] request video status;
  - [x] show preparing/ready/unavailable states;
  - [x] download to a temporary file;
  - [x] commit only after a successful download;
  - [x] insert or update a local video embed.
- [x] Download HTML, Markdown, and structured article images by default with URL deduplication. Convert HTML image tags (including common lazy-loaded `data-src`, `data-original`, and `data-lazy-src` sources plus the highest-resolution supported `srcset` candidate) even when embedded in otherwise-plain Markdown, while preserving Markdown inline, fenced (including blockquoted), indented, and HTML code examples; rewrite successful downloads, including Markdown images with optional titles, to local Obsidian embeds. Resolve signed slide image URLs from the authorized activity endpoint during backup. Keep unresolved remote images, including titled and instance-relative Markdown images, as explicit links so reading a note does not fetch them implicitly. Reuse saved images while the activity source hash is unchanged; content-address refreshed image files when it changes. Keep the asset revision separate if downloads are disabled, and retry missing or failed images on the next course update.
- [x] Add asset failure reporting to the backup report, an activity-level control that explicitly updates the course to retry failures, and an offline removal control that restores explicit links, updates the generated-content baseline, and trashes only unreferenced files.

### Exit criteria

- [x] An article remains readable if all services are offline: generated article content is static Markdown, and remote images without a local download are explicit links rather than embeds. Covered by the six-activity backup fixture and the image-download-disabled test; live Obsidian rendering remains in the manual checks.
- [x] Video downloads stream in chunks and are never loaded entirely into memory.
- [x] Caught media failures and cancellations remove their temporary files. Plugin startup moves UUID-named partial video files under the configured backup tree to trash after an interrupted app shutdown.
- [x] External websites and generic attachments remain links; only detected article-image fields download during backup as specified in `proposal.md`, and video downloads require the article control. Verified by Markdown conversion and asset-selection tests.

## 9. Phase 5 — offline study tools

### Flashcards

- [x] Normalize `ai_flashcards` into a local deck model.
- [x] Add a pop-out study view with reveal, next, previous, shuffle, and keyboard controls.
- [x] Track reviewed and remaining cards, and allow cards rated Again to be reviewed after a pass.
- [x] Store review history separately from imported content and restore the latest card position, progress, and Again-rated queue when reopening the deck.

### Mindmaps

- [x] Normalize nested name/children trees and flat nodes/edges payloads, retaining disconnected flat nodes under a synthetic root and rejecting cycles with a near-linear union-find pass.
- [x] Use the bundled offline DOM renderer after confirming the nested `name`/`children` payload shape in the course backup fixture; the viewer lays it out as a pannable horizontal branch map.
- [x] Add zoom, pan, fit, search, and open-related-note behavior. Rendering and descendant matching use iterative traversals; each search computes descendant matches once, avoiding recursion limits and repeated subtree scans on long flat maps.
- [x] Keep mindmap image export deferred; it is not required for the first usable release.

### Assessments

- [x] Do not export answer keys; recursively strip answer, correct-option, solution, rationale, feedback, explanation, and marking-guide fields from raw assessment activity data and normalize the proposed question endpoint without `correct_option_ids` until explicit authorization is available.
- [x] Add the proposed question-backup endpoint client and document its safe normalized contract.
- [x] Support practice mode from backed-up self-check questions; append attempts to a separate local JSONL file.
- [x] Randomize offline self-check rounds, score questions with explicit correct options, and review missed questions. Honor a backed-up assessment time limit and record whether a round timed out. Reject answers clicked after the deadline even before the next timer tick, and wait for an in-flight answer write before recording its session summary. Attempt history and session summaries remain in local JSONL.

### Exit criteria

- [x] Flashcard, mindmap, and practice views render from local activity JSON with the request spy at zero (`tests/study-views.test.mjs`).
- [x] Flashcard reviews and practice attempts remain in separate local JSONL files across course content updates.
- [x] Practice view states offline attempts do not affect official grades.

## 10. Backend coordination checklist

Before enabling the corresponding plugin features, confirm:

- [x] Desktop session response shape and token abilities confirmed in the local backend controller. Login returns a token with the `desktop:read` ability and a 30-day expiry.
- [x] Course, tree, and activity backup shapes cross-checked against the local Desktop API controller, tree service, and course backup fixture. The dedicated assessment question endpoint is not present.
- [ ] Stable activity revision or modified timestamps. The current local Desktop API backup controller omits `updated_at` from its allowlist and the course tree, so the plugin currently hashes the returned activity payload.
- [ ] Resolvable attachment URLs and image URLs embedded in arbitrary HTML. The backend resolver signs top-level media and structured slide URLs, but passes article HTML through unchanged; the plugin keeps unresolved image URLs as explicit links and records download failures.
- [x] Video-download ready, preparing, and unavailable states and course authorization behavior are covered by local backend feature tests. Retryable 502 responses use the plugin retry policy.
- [ ] Assessment question endpoint, question types, option shapes, and answer-key permissions. The current `routes/api.php` has no `/questions/backup` route; the plugin treats this as an optional endpoint, drops answer keys, and reports unavailability.
- [x] The local backend controller limits course listing and backup to the assigned instructor, including for administrators.
- [x] Desktop routes use Laravel throttling (10 login/min, 120 general/min, 600 activity-backup/min); Laravel returns `Retry-After`, and the plugin retries 429/502/503/504 with bounded delay.

Backend changes should remain backward compatible with existing Desktop API clients.

## 11. Testing plan

### Automated

- [x] Unit tests cover response normalization, filename/path safety, HTML conversion, frontmatter merge behavior, manifest resume/archive transitions, SHA-256 hashes, update merges, settings migration, stale course-refresh/update-preview responses across session changes, and previews that refetch changed activities from partial backups without mutating checkpoints.
- [x] Regression tests for managed-region updates, personal annotations, missing or ambiguous markers, legacy whole-note hashes, and failed activity renames that keep the old note linked, omit a false move from previews, and succeed on a later retry.
- [x] Fixture backup test covering all six current Desktop API activity types, native Markdown navigation, and preserved JSON.
- [x] Offline sidebar UI tests render the signed-out view, browse manifest-backed courses, and open the local `Course.md` index without a request.
- [x] Mobile study-tool dispatch test confirms the flashcard action opens a vault-backed tab and does not request a desktop pop-out.
- [x] Article image retry control reads local failure state without network access and starts an explicit course update only after user action.
- [x] Article video status controls render from local metadata without checking availability until the user selects the control.
- [x] Video downloads and removal share the course-operation lock with backups and updates; removal re-reads local media state under the lock and removes the note embed before trashing the file, so a trash failure leaves a retained file without a broken embed and displays a retryable error. Regression tests cover serialized removal, partial failure recovery, and rejecting a download if the activity revision changes after its status check.
- [x] Mindmap view regression renders a 12,000-node flat graph from local JSON without recursion or network requests.
- [x] Practice timer regressions reject post-deadline answers, make the finish action enforce the deadline before the next timer tick, and preserve ordering and scores when timeout coincides with an answer write.
- [x] Image removal tests verify managed-region baseline updates, preserved personal annotations, Trash behavior, and retention when another vault note references the asset.
- [x] API client tests for success, validation errors, unauthorized responses, rate limits across course/tree/activity/video reads, bounded retry intervals, cancellation during retry waits, malformed JSON, and network failure.
- [x] Privacy regression coverage verifies AWS, Google Cloud, CloudFront, and generic signed URL secrets are redacted, including when they appear in generated titles, frontmatter, headings, filenames, and saved source JSON; backup and image-removal regressions verify legacy signed asset URLs are migrated out of manifests.
- [x] Credential sanitization also removes API/app/client secrets, private keys, credentials, and JWT fields from nested payloads and URL query strings or fragments.
- [x] Connection-flow integration test covers login, authorized course-list loading, sign-out, password non-persistence, and optional token persistence.
- [x] Media regression tests verify signed slide-image resolution, safe redaction, normal, lazy-loaded, and responsive `srcset` HTML image conversion, local vault embed rewriting, and that streamed media requests do not forward the StrataLMS bearer token.
- [x] Mixed Markdown/HTML regressions verify embedded article images are converted for downloading while matching `<img>` and Markdown image text in Markdown inline, fenced (including blockquoted and longer closing fences), indented, or HTML `<code>`/`<pre>` examples stays inert; titled Markdown images survive local embedding and degrade to explicit links when unresolved. HTML source selection agrees with asset discovery when unsafe lazy attributes fall back to a safe `src`.
- [x] Backup regression verifies mixed Markdown/HTML article images remain explicit links when image downloads are disabled.
- [x] Mocked plugin lifecycle smoke test checks StrataLMS command, view, and processor registrations, confirms startup makes no network request, and verifies cleanup registration. This does not replace the manual Obsidian load check.
- [x] Build and lint checks in CI.

### Manual Obsidian checks

The local verification environment has Obsidian installed, but launching its CLI fails before the app starts (`Chromium sandbox_host_linux.cc:41`, `Operation not permitted`); no Obsidian process is available for the visual checks below. Run these checks in a normal desktop Obsidian session before release. The included sample vault currently has no imported course, so use a fixture or authorized test course for the backup and offline-reading checks.

- [ ] Open the included `sample-vault/` and enable the plugin.
- [ ] Test empty, invalid, and offline connection states.
- [ ] Back up a fixture course and inspect links, JSON, properties, and assets.
- [ ] Disable the plugin and verify that course notes remain readable.
- [ ] Edit an imported note, update the course, and verify the edit survives.
- [ ] Interrupt and resume a backup.
- [ ] Test desktop and mobile behavior; mark desktop-only only if a required API makes it unavoidable.

### Release checks

- [x] `manifest.json` has ID `stratalms`, valid SemVer, and accurate minimum app version (1.12.3 for streamed video writes).
- [x] `versions.json` maps the release version to the minimum app version.
- [x] Root release artifacts are generated by the production build and ignored by Git.
- [x] Release workflow rejects tags that do not exactly match the manifest version; `npm run validate-release` checks metadata and required root artifacts.
- [x] No tokens, passwords, vault content, `node_modules`, or generated files are committed. The release validator scans tracked files for common credential formats and populated data fields, rejects generated output and credential files, and allowlists only the starter files under `sample-vault/`.
- [x] README documents network use, stored data, permissions, and offline limitations.

## 12. Definition of done for the first usable release

- [x] Authenticated course browsing is covered by the connection integration test and the local backend authorization check; live instance verification remains in the manual checks.
- [x] A selected course can be backed up into readable Markdown and preserved JSON (verified with a six-activity fixture).
- [x] Course and unit navigation works through native Obsidian links (the fixture verifies generated course, unit, and activity link targets exist).
- [x] Backups can resume and produce a report.
- [x] Existing personal notes are preserved during updates (verified by the update merge and backup regression tests).
- [ ] Offline reading works with the plugin disabled.
- [x] Authentication and network behavior are disclosed in settings and documentation.
- [x] Build, lint, and the core automated test suite pass.
