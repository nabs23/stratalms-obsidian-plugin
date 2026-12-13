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

- [ ] Do not modify `proposal.md` while implementing.
- [ ] Keep imported course content useful when the plugin is disabled.
- [ ] Never store a user's password.
- [ ] Do not put access tokens in Markdown, activity JSON, or manifests.
- [ ] Keep network access limited to explicit connection, backup, update, and media actions.
- [ ] Use Obsidian vault APIs for vault writes and `register*` helpers for listeners and timers.
- [ ] Preserve user-authored content during updates; never overwrite a whole note by default.
- [ ] Keep generated build files out of version control.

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

- [ ] Rename the plugin identity to `stratalms` / `StrataLMS`.
- [ ] Replace the sample commands, modal, settings, click listener, and interval.
- [ ] Define TypeScript types for courses, units, activities, API envelopes, backup manifests, and errors.
- [ ] Add a small API client with:
  - configurable instance URL;
  - JSON requests;
  - bearer-token authentication;
  - useful errors for HTTP, authentication, and malformed responses;
  - no password persistence.
- [ ] Add test fixtures for representative course, tree, article, flashcard, mindmap, and assessment responses.

### Exit criteria

- [ ] `npm run build` succeeds.
- [ ] Plugin loads with no sample behavior.
- [ ] Settings can save an instance URL and email.
- [ ] Invalid API responses fail with an actionable message.

## 5. Phase 1 — connection and course browsing

### Work

- [ ] Build the ribbon action and `StrataLMS` sidebar.
- [ ] Add login form with instance URL, email, password, and remember-device choice.
- [ ] Implement `POST /api/v1/desktop/session`, `GET /me`, and `DELETE /session`.
- [ ] Keep the token in memory by default. If “remember this device” is enabled, persist only the token through plugin data and provide a sign-out action that clears it.
- [ ] Implement `GET /courses` and render searchable course cards.
- [ ] Show an offline course list based on local manifests when disconnected.
- [ ] Add commands:
  - `Open StrataLMS`;
  - `Refresh StrataLMS courses`;
  - `Sign out of StrataLMS`.

### Exit criteria

- [ ] A user can log in, see their authorized courses, sign out, and reopen existing local backups without network access.
- [ ] A failed request does not clear usable offline content.
- [ ] Password fields are cleared after login succeeds or fails.

## 6. Phase 2 — Markdown backup engine

### Work

- [ ] Fetch course metadata and tree.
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

- [ ] Fetch activity backup data with bounded concurrency.
- [ ] Generate:
  - course index notes;
  - unit index notes;
  - activity notes with stable frontmatter;
  - `stratalms-tools` blocks for locally available study tools;
  - source JSON beside each activity.
- [ ] Convert common HTML to Markdown while retaining safe links, headings, lists, tables, images, and code.
- [ ] Sanitize filenames and prevent paths from escaping the configured backup directory.
- [ ] Save a backup report with completed, skipped, and failed activities.
- [ ] Make backup cancellation safe and leave a resumable manifest.

### Exit criteria

- [ ] A complete course can be read in Obsidian with the plugin disabled.
- [ ] Re-running a backup is idempotent.
- [ ] One failed activity does not discard successful activities.
- [ ] Every generated activity note has stable `instance`, `course_id`, `unit_id`, `activity_id`, type, order, and backup timestamp properties.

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
  - [x] retain downloaded media unless its source revision changed.
- [ ] Add a dry-run update report before applying changes.
- [ ] Add a “Check for updates” action.
- [x] Add an “Update course” action.

### Exit criteria

- [x] Local annotations survive a course update.
- [x] A conflict is visible and recoverable.
- [ ] Renamed activities do not silently create duplicate notes.
- [x] Removed activities are recoverable from the archive folder.

## 8. Phase 4 — article tools and media

### Work

- [ ] Add the `stratalms-tools` Markdown processor.
- [ ] Render controls from local JSON, with no request required to open an article.
- [ ] Implement on-demand article video flow:
  - request video status;
  - show preparing/ready/unavailable states;
  - download to a temporary file;
  - commit only after a successful download;
  - insert or update a local video embed.
- [ ] Download article images by default, with deduplication and retry.
- [ ] Add asset failure reporting and remove/retry controls.

### Exit criteria

- [ ] An article remains readable if all services are offline.
- [ ] Video downloads are never loaded entirely into memory.
- [ ] Interrupted media downloads do not leave a falsely completed file.
- [ ] External URLs remain links unless the user explicitly downloads an asset.

## 9. Phase 5 — offline study tools

### Flashcards

- [ ] Normalize `ai_flashcards` into a local deck model.
- [ ] Add a pop-out study view with reveal, next, previous, shuffle, and keyboard controls.
- [ ] Store review history separately from imported content.

### Mindmaps

- [ ] Normalize the current mindmap shape into nodes and edges.
- [ ] Use a bundled, browser-compatible renderer only after confirming the actual payload shape.
- [ ] Add zoom, pan, fit, search, and open-related-note behavior.
- [ ] Keep image export as a later increment unless required by users.

### Assessments

- [ ] Do not ship answer-key export until the backend exposes explicit authorization.
- [ ] Add the proposed questions backup endpoint and document its normalized contract.
- [ ] Support practice mode first; keep offline attempts local and clearly separate from official grades.
- [ ] Add randomized sets, scoring, time limits, incorrect-answer review, and local result notes.

### Exit criteria

- [ ] Each viewer works from local JSON with the network disabled.
- [ ] Study history remains after course content updates.
- [ ] Assessment UI clearly states that offline attempts do not affect official grades.

## 10. Backend coordination checklist

Before enabling the corresponding plugin features, confirm:

- [ ] Desktop session response shape and token abilities.
- [ ] Course, tree, and activity backup response fixtures.
- [ ] Stable activity revision or modified timestamps.
- [ ] Resolvable image and attachment URLs.
- [ ] Video-download response states and authorization behavior.
- [ ] Assessment question endpoint, question types, option shapes, and answer-key permissions.
- [ ] Whether administrators may export courses they do not own.
- [ ] Rate-limit headers and expected retry behavior.

Backend changes should remain backward compatible with existing Desktop API clients.

## 11. Testing plan

### Automated

- [ ] Unit tests for response normalization, filename/path safety, HTML conversion, frontmatter, manifest transitions, hashes, and update merge behavior.
- [ ] Fixture tests for each supported activity type.
- [ ] API client tests for success, validation errors, unauthorized responses, rate limits, malformed JSON, and network failure.
- [ ] Build and lint checks in CI.

### Manual Obsidian checks

- [ ] Open the included `sample-vault/` and enable the plugin.
- [ ] Test empty, invalid, and offline connection states.
- [ ] Back up a fixture course and inspect links, JSON, properties, and assets.
- [ ] Disable the plugin and verify that course notes remain readable.
- [ ] Edit an imported note, update the course, and verify the edit survives.
- [ ] Interrupt and resume a backup.
- [ ] Test desktop and mobile behavior; mark desktop-only only if a required API makes it unavoidable.

### Release checks

- [ ] `manifest.json` has ID `stratalms`, valid SemVer, and accurate minimum app version.
- [ ] `versions.json` maps the release version to the minimum app version.
- [ ] Root release artifacts are generated by the production build.
- [ ] No tokens, passwords, vault content, `node_modules`, or generated files are committed.
- [ ] README documents network use, stored data, permissions, and offline limitations.

## 12. Definition of done for the first usable release

- [ ] Authenticated users can browse authorized courses.
- [ ] A selected course can be backed up into readable Markdown and preserved JSON.
- [ ] Course and unit navigation works through native Obsidian links.
- [ ] Backups can resume and produce a report.
- [ ] Existing personal notes are preserved during updates.
- [ ] Offline reading works with the plugin disabled.
- [ ] Authentication and network behavior are disclosed in settings and documentation.
- [ ] Build, lint, and the core automated test suite pass.
