# Use StrataLMS

StrataLMS for Obsidian copies courses from an authorized StrataLMS account into Markdown notes in your vault. You need your organization's StrataLMS website address, email address, and account password. The plugin does not provide accounts or course access.

## 1. Enable StrataLMS

This sample vault includes StrataLMS installed and enabled. If you are opening a different vault or cannot find the plugin:

1. Open **Settings → Community plugins**.
2. If Restricted mode is on, select **Turn off and reload**. Community plugins must be allowed to run.
3. Under **Installed plugins**, find **StrataLMS** and turn it on. If it is not listed, install the plugin in this vault first.

## 2. Open the StrataLMS sidebar

Use either method:

- Press **Ctrl+P** on Windows or Linux, or **Cmd+P** on macOS. Search for **Open course browser**, then select it.
- Select the graduation-cap **Open StrataLMS** icon in the ribbon.

The sidebar is where you connect, load your courses, start backups, and browse offline courses.

## 3. Connect to your account

When the sidebar asks you to connect:

1. Enter your organization's StrataLMS instance URL, including `https://` when available.
2. Enter your email address and password.
3. Optionally select **Remember this device** if you want the session token saved in this vault's plugin data. The password itself is not saved.
4. Select **Connect to StrataLMS**.

Your credentials are sent to the instance URL you entered. Use only an instance you trust and an account you are authorized to use. If you do not want to save a token, leave **Remember this device** off; you may need to connect again later.

## 4. Load and back up a course

1. Select **Refresh** in the sidebar to load the courses available to your account. Refresh also checks the instance for the latest course list.
2. Find a course in **My courses**. Use **Search courses...** to filter the list if needed.
3. Select **Back up course** on the course card. Keep Obsidian open while the backup runs. The sidebar shows progress.
4. When the backup finishes, open the course's `Course.md` note from the file explorer or from **Offline courses** in the sidebar.
5. Follow the links in `Course.md` to a unit, then follow the activity links. Each activity opens an `index.md` note inside its activity folder.

By default, course backups are saved under `StrataLMS/<instance>/<course>/` in this vault. The backup includes readable Markdown notes and may include downloaded article images and saved activity data, depending on your settings and the content provided by StrataLMS.

### If a backup stops or reports errors

- Select **Cancel backup** in the sidebar to stop a running backup. Requests already in progress may finish before the plugin saves its checkpoint.
- To continue an interrupted backup, select **Back up course** for the same course again. The plugin resumes from saved progress where possible.
- Open the course's `Data/backup-report.json` note to see which activities completed, were unchanged, or failed. The report also records media and assessment backup issues.
- Check your connection and account access, then try **Back up course** or **Check for updates** again to retry missing content.

## 5. Check for course updates

Use **Check for updates** on a course card when you want to compare your saved backup with the course on StrataLMS.

1. Select **Check for updates**. This contacts StrataLMS and prepares a preview; it does not change your vault files.
2. Review the preview for new or changed notes, conflicts, and removed activities.
3. Select **Update course** to fetch the current content and apply the changes. Close the preview if you do not want to update yet.

To protect your own writing, add annotations beneath **My notes** in course, unit, and activity notes. If a remote update conflicts with local edits, inspect the saved copies in the course's `Data/Conflicts/` folder before deciding what to keep. Removed activities can be archived according to the **Archive removed activities** setting.

## 6. Browse saved courses offline

Backed-up Markdown notes remain readable without a connection, after signing out, and even when the plugin is disabled.

- Expand **Offline courses** in the StrataLMS sidebar to find saved courses.
- Select **Open** on a course to open its `Course.md` index.
- Select **Rebuild** if course or unit index notes are missing or need to be regenerated from saved activity data.
- If no course appears, check **Settings → StrataLMS → Backup directory**. The sidebar only searches the configured folder.

## 7. Use tools in activity notes

Available controls depend on the activity type and the data your organization provides. Open an activity note to see its tools. Some tools require **Preserve activity JSON**, which is on by default.

- **Study flashcards** opens a locally saved deck. Rate cards during review; ratings are stored in the course backup and cards rated **Again** can be reviewed after a pass.
- **Practice questions** opens saved self-check questions. It records practice attempts locally, lets you review missed answers, and does not affect official grades.
- **Preview assessment** opens a saved assessment question bank for offline practice. Your answers are for the current session only; the plugin does not grade or submit them to StrataLMS.
- **Open mindmap** opens a saved mindmap. Search, zoom, pan, and expand or collapse branches to explore it.
- Article images download during backup by default. If an image download fails, the note keeps a link to the remote image; opening the note does not fetch it automatically.
- Video controls let you check video availability and download a video when you want an offline copy. Downloads are on demand and can be cancelled. A completed download remains available in the vault even if the plugin is later disabled.
- Some articles include slide audio controls. Select **Download slide audio** to save the available audio files into the course backup.

If a tool is missing, the activity may not include that content. For flashcards, mindmaps, and saved question banks, check that **Preserve activity JSON** was enabled before the latest backup, then run **Check for updates** and update the course.

## 8. Adjust settings or sign out

Open **Settings → StrataLMS** to change plugin-wide options. The sidebar also has a **Settings** section for quick appearance and reading controls.

Common options include:

- **Instance URL** and **Email address**: the saved sign-in details for your instance. The password is not retained.
- **Remember this device**: save the session token in plugin data on this device.
- **Backup directory**: choose where course folders are stored inside the vault.
- **Download article images**: turn automatic image downloads during backup on or off.
- **Preserve activity JSON**: keep source data used by flashcards, mindmaps, questions, and other activity tools.
- **Concurrent activity downloads**: control how many activity requests run together.
- **Archive removed activities**: choose whether removed activities are archived during updates.
- **Theme** and reading preferences: adjust the sidebar palette and how imported notes appear.

Select **Sign out** in the sidebar to clear the current session. This does not delete course backups or personal notes. If you enabled **Remember this device**, signing out clears the saved token too.
