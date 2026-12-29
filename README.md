# StrataLMS for Obsidian

Back up courses from your StrataLMS instance into your Obsidian vault. The Markdown files can be read with the plugin disabled.

This integration is for people who already have an authorized StrataLMS account and access to an instance. It does not provide an account or grant access to courses; availability and permissions are managed by your StrataLMS organization. Use only an instance and account you are authorized to access.

## Back up and read a course

1. Select **Open course browser** in the command palette or select the **Open StrataLMS** ribbon icon. Enter your instance URL, email, and password, then select **Connect to StrataLMS**.
2. Select **Back up course** on a course card. The default backup directory is `StrataLMS/<instance>/<course>/`.
   Backups fetch up to four activities at once by default. Adjust **Concurrent activity downloads** in settings. When you select **Cancel backup**, requests already in flight may finish before the checkpoint is saved. Select **Back up course** again to resume. With an unchanged course tree, the plugin reuses checkpointed activities whose local files still exist. A subsequent full update checks for remote content changes. After each finished run, `Data/backup-report.json` lists completed, unchanged, and failed activity IDs with failure messages.
3. Open `Course.md` to navigate the course. To find a backup from the sidebar, select **Browse offline courses**. This works when signed out.
4. Keep annotations under **My notes** in activity notes. Select **Check for updates** to preview file changes, conflicts, and removals. The preview contacts the instance and leaves vault files untouched. Selecting **Update course** checks the current data again, refreshes imported content and moves existing activity notes when their titles or positions change. If another note occupies the new path, the imported filename includes the activity ID. If local and remote edits conflict, inspect the copies in `Data/Conflicts/`. Course and unit indexes also support annotations under **My notes**. For older indexes without content markers, the original stays in place and the updated index is saved under `Data/Conflicts/`.

## Themes

Choose **Darcula**, **Obsidian Nord**, or **Obuntu** under **Settings → Theme** in the StrataLMS sidebar. These bundled palettes apply across the Obsidian workspace. Darcula stays dark, while Nord and Obuntu adapt to Obsidian's light or dark mode. The palettes are original implementations inspired by [Darcula](https://www.jetbrains.com/help/idea/user-interface-themes.html), [Obsidian Nord](https://github.com/insanum/obsidian_nord), and [Obuntu](https://github.com/dmytrodubinin/Obuntu-theme-for-Obsidian); the plugin does not load or copy their theme stylesheets or fonts.

## Network access and stored data

Connecting sends your email and password to the instance you enter. Refreshing courses, backing up, updating, checking article video status, and signing out contact that instance using the session token. Desktop API reads retry rate-limit and temporary gateway responses up to two times, following `Retry-After` up to 60 seconds; cancelling a backup interrupts the retry wait. After you select **Download video**, the plugin streams the signed download URL returned by StrataLMS; that request goes to the URL's host and does not include your session token. Use the HTTPS address provided by your organization. Access depends on the permissions of your StrataLMS account.

The plugin saves your instance URL and email in plugin data. The password is used only to sign in. The token stays in memory unless you select **Remember this device**, which saves it in plugin data inside the vault configuration directory. Signing out clears the local token. If your vault sync or backup includes plugin data, it can also copy a remembered token.

Course text, course metadata, backup manifests, and optionally activity JSON are stored in the vault. Anyone with access to these files can read them. Credential fields and signed URL query values are redacted from saved data; image-cache manifest keys are hashed. Signing out leaves downloaded courses available. Article images are downloaded into the course Assets folder during backup. Failed or disabled image downloads remain explicit links, so opening an imported note does not fetch remote images. Failures appear in Data/backup-report.json; retry them on the next update or select **Update course and retry images** in the activity note. The activity image control can also unlink downloaded images locally; files linked from another note stay in the vault. With **Preserve activity JSON** enabled, articles with flashcards include a **Study flashcards** button in reading view. Study in a desktop pop-out or a mobile tab. Ratings are saved in the course’s `Data/Reviews-<activity-id>.jsonl`; cards rated **Again** can be reviewed after a pass. For activities with backed-up self-check questions, **Practice questions** opens an offline practice view. Answer attempts and final round summaries are written to a separate JSONL file. The practice view randomizes questions, honors a backed-up assessment time limit, scores only questions with explicit correct options, and lets users review missed questions. Attempts do not affect official grades. With **Preserve activity JSON** enabled, course backups save assessment questions and answer options. Select **Preview assessment** in the activity note to use the question bank offline. The player records answers for the current session without grading or submitting them to StrataLMS. Unsupported shapes and endpoint failures appear in the backup report without failing the course backup; the update preview warns and keeps a previously saved normalized question bank. The **Open mindmap** view reads backed-up nested or flat mindmap data offline as a pannable horizontal branch map, with search, zoom, and expand/collapse controls. Article videos can be checked and downloaded on demand. Downloads stream to a temporary vault file, are limited to 2 GB, and appear in the note only after size and MP4 checks succeed. Cancelled or invalid downloads are removed; partial files left by an app shutdown are moved to trash the next time StrataLMS starts. Completed videos remain embedded for offline playback even when the plugin is disabled. Streaming requires Obsidian 1.12.3 or newer.

### Assessment backup contract

The plugin expects `GET /api/v1/desktop/courses/{course}/activities/{activity}/questions/backup` to return the following normalized fields inside the standard `data` envelope:

```json
{
  "data": {
    "activity_id": "18842",
    "question_count": 1,
    "questions": [
      {
        "id": "812",
        "type": "multiple_choice",
        "text": "Who founded modern nursing?",
        "points": 1,
        "options": [
          { "id": "a", "text": "Clara Barton" },
          { "id": "b", "text": "Florence Nightingale" }
        ]
      }
    ]
  }
}
```

Question and option IDs may be strings or integers and are stored as strings. The question count must match the array length, and points must be non-negative. The supported types are `multiple_choice`, `true_false`, `short_answer`, and `essay`. Written questions have an empty options array. The endpoint requires the course instructor’s desktop session and returns prompts and options without answer keys.

## Develop and test

Run `npm install`, then `npm run build`, `npm run lint`, and `npm test`. For watch mode run `npm run dev`. The build copies the plugin files to the included sample vault. Open `sample-vault/` in Obsidian and enable **StrataLMS** under **Settings → Community plugins**.

Each GitHub release also includes `stratalms-sample-vault.zip`, a clean vault template with that release's built plugin installed and enabled. Extract it and open the extracted folder in Obsidian.

## Create a release from the CLI

Commit the release changes to `main`, then run the checks and build:

```bash
npm ci
npm run lint
npm test
npm run build
npm run validate-release
```

Bump the patch version (use `minor` or `major` when appropriate). The `version` script updates `manifest.json` and `versions.json`; npm updates `package.json` and `package-lock.json`, then creates a version commit and a tag without a `v` prefix.

```bash
npm version patch --tag-version-prefix=""
git push origin main --follow-tags
```

Pushing the tag starts the release workflow. It builds and validates the release files, packages the sample vault, and creates a draft release with the assets attached. After the workflow finishes, publish the draft from the CLI:

```bash
gh release edit 1.1.1 --draft=false
```

Replace `1.1.1` with the version created by `npm version`.
