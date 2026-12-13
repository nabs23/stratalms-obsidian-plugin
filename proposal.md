# Proposal — StrataLMS for Obsidian

**An Obsidian plugin for backing up, organizing, reading, and interacting with StrataLMS courses offline.**

After inspecting the [StrataLMS repository](https://github.com/nabs23/stratalms) on the `main` branch, I recommend building this as a standalone TypeScript plugin that consumes the existing StrataLMS Desktop API.

The repository already implements most of the backend infrastructure needed. The primary missing functionality is exporting assessment questions for offline use.

This could also serve as a lightweight alternative to our previously discussed standalone offline LMS application, particularly for instructors, course authors, and administrators who want to maintain their own course archives.

---

## 1. Product overview

| Property | Recommendation |
|---|---|
| Plugin name | StrataLMS |
| Plugin ID | `stratalms` |
| Platform | Obsidian Desktop |
| Language | TypeScript |
| Backend | Existing Laravel Desktop API |
| Primary storage | Native Markdown files |
| Structured data | JSON |
| Media storage | Local vault attachments |
| Authentication | Laravel Sanctum |
| Synchronization | One-way, StrataLMS to Obsidian |
| Internet requirement | Authentication, backup, updates, and media downloads |
| Offline functionality | Reading, flashcards, mindmaps, and assessment practice |

The plugin should allow users to:

- Connect to any compatible StrataLMS deployment.
- Authenticate using their existing credentials.
- Browse their accessible courses.
- Back up individual courses or all available courses.
- Read activities as ordinary Obsidian notes.
- Download article videos individually.
- Review flashcards in a separate window.
- Explore interactive mindmaps in a separate window.
- Take assessments offline in a separate window.
- Update previously downloaded courses.
- Add personal notes and annotations without losing them during updates.

The most important design principle is **the backed-up course content should remain useful even if the plugin is disabled or uninstalled.**

---

## 2. Existing StrataLMS infrastructure

I inspected the following implementation files in your repository.

| Repository file | Existing functionality |
|---|---|
| [routes/api.php](https://github.com/nabs23/stratalms/blob/main/routes/api.php) | Desktop API routes |
| [DesktopSessionController.php](https://github.com/nabs23/stratalms/blob/main/app/Http/Controllers/Api/V1/DesktopSessionController.php) | Authentication and session management |
| [DesktopCourseController.php](https://github.com/nabs23/stratalms/blob/main/app/Http/Controllers/Api/V1/DesktopCourseController.php) | Course backup, activity backup, and video downloads |
| [DesktopCourseTree.php](https://github.com/nabs23/stratalms/blob/main/app/Services/DesktopCourseTree.php) | Course hierarchy and activity ordering |
| [Activity.php](https://github.com/nabs23/stratalms/blob/main/app/Models/Lms/Activity.php) | Activity content and relationships |
| [Question.php](https://github.com/nabs23/stratalms/blob/main/app/Models/Lms/Question.php) | Assessment questions and options |
| [ActivityType.php](https://github.com/nabs23/stratalms/blob/main/app/Enums/ActivityType.php) | Supported activity types |
| [AppServiceProvider.php](https://github.com/nabs23/stratalms/blob/main/app/Providers/AppServiceProvider.php) | Desktop course authorization |

### Existing API endpoints

All endpoints below use the existing `/api/v1/desktop` prefix.

| Method | Endpoint | Plugin purpose |
|---|---|---|
| POST | `/session` | Log in |
| GET | `/me` | Validate session |
| DELETE | `/session` | Log out |
| GET | `/courses` | List available courses |
| GET | `/courses/{course}` | Retrieve course information |
| GET | `/courses/{course}/backup` | Retrieve course metadata |
| GET | `/courses/{course}/tree` | Retrieve units and activities |
| GET | `/courses/{course}/activities/{activity}` | Retrieve activity details |
| GET | `/courses/{course}/activities/{activity}/backup` | Retrieve activity backup data |
| GET | `/courses/{course}/activities/{activity}/video-download` | Request downloadable video |

This substantially reduces the backend work required.

### Existing content availability

| Content | Existing API support | Proposed plugin support |
|---|---|---|
| Course information | Available | Markdown |
| Units | Available | Folders and index notes |
| Article content | Available | Markdown |
| Article descriptions | Available | Markdown |
| AI summaries | Available | Markdown |
| Keywords | Available | Properties and links |
| Flashcards | Available | Interactive viewer |
| Mindmaps | Available | Interactive viewer |
| Self-check questions | Available | Interactive practice |
| Suggested learning prompts | Available | Markdown |
| Assignment instructions | Available | Markdown |
| Presentation slides | Available | Markdown and JSON |
| HTML slides | Available | Preserved and sanitized |
| Article videos | Available for eligible Mux videos | On-demand download |
| Assessment configuration | Available in part | Markdown and JSON |
| Assessment question bank | Missing from backup response | Requires backend addition |
| Student submissions | Outside proposed scope | Excluded |
| Student grades | Outside proposed scope | Excluded |

---

## 3. Proposed user interface

### 3.1. StrataLMS sidebar panel

The plugin adds a StrataLMS icon to the Obsidian ribbon. Clicking it opens a dedicated sidebar panel.

Obsidian provides APIs for registering custom views and Markdown code-block processors, which are suitable for this implementation. [GitHub](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts?utm_source=chatgpt.com)

When disconnected, the panel displays the following form.

> ### StrataLMS
>
> Connect to your learning management system.
>
> **Instance URL**
>
> `https://lms.example.edu.ph`
>
> **Email address**
>
> `instructor@example.edu.ph`
>
> **Password**
>
> `••••••••••••`
>
> ☐ Remember this device
>
> **[ Connect to StrataLMS ]**
>
> **[ Browse offline courses ]**

The instance URL should be configurable because different institutions may have separate StrataLMS deployments.

### 3.2. Connected sidebar

After authentication, the login form is replaced with the course management panel.

> ### StrataLMS
>
> **Nabel Odal**  
> lms.example.edu.ph  
> Connected
>
> [ Refresh ] [ Back up all ]
>
> **Search courses**
>
> `Search by course title...`
>
> ---
>
> **My Courses**
>
> **Fundamentals of Nursing**  
> 12 units · 84 activities  
> Backed up · 3 videos downloaded  
> [ Open ] [ Update ] [ More ]
>
> ---
>
> **Health Assessment**  
> 8 units · 56 activities  
> Available online  
> [ Back up course ]
>
> ---
>
> **Medical Terminology**  
> 10 units · 72 activities  
> Downloading — 42 of 72 activities  
> [ Pause ] [ Cancel ]
>
> ---
>
> **Offline Storage**
>
> 3 courses · 212 activities · 1.4 GB
>
> [ Settings ] [ Sign out ]

The courses above are illustrative.

### 3.3. Course actions

Each course should provide a contextual menu.

| Action | Behavior |
|---|---|
| Open course | Open the course index note |
| Back up course | Download course structure and activities |
| Check for updates | Identify changes since the last backup |
| Update course | Download and apply changes |
| Retry failed downloads | Resume incomplete content |
| View backup report | Display failures, missing assets, and changes |
| Manage videos | List downloaded and available videos |
| Open in StrataLMS | Open the original course online |
| Remove local backup | Remove managed files after confirmation |

---

## 4. Vault organization

I recommend using an ordinary folder inside the user's existing vault, with a separate directory for each StrataLMS instance.

### Proposed folder structure

```text
StrataLMS/
└── lms.example.edu.ph/
    ├── Courses.md
    │
    └── Fundamentals of Nursing/
        ├── Course.md
        │
        ├── 01 - Introduction to Nursing/
        │   ├── Unit.md
        │   ├── 01 - History of Nursing.md
        │   ├── 02 - Nursing Theories.md
        │   ├── 03 - Principles of Care.md
        │   ├── 04 - Reflection Assignment.md
        │   └── 05 - Unit Assessment.md
        │
        ├── 02 - Patient Care/
        │   ├── Unit.md
        │   ├── 01 - Patient Safety.md
        │   └── 02 - Infection Control.md
        │
        ├── Assets/
        │   ├── Images/
        │   ├── Videos/
        │   ├── Audio/
        │   └── Documents/
        │
        ├── Data/
        │   ├── course.json
        │   ├── manifest.json
        │   └── Activities/
        │       ├── 18842.json
        │       ├── 18843.json
        │       └── 18844.json
        │
        └── Personal Notes/
            ├── History of Nursing.md
            └── Patient Safety.md
```

The course hierarchy follows the existing StrataLMS structure.

```mermaid
flowchart TD
    A[StrataLMS instance] --> B[Course]
    B --> C[Unit]
    C --> D[Activity]
    D --> E[Markdown note]
    D --> F[Structured activity data]
    D --> G[Local media]
    F --> H[Flashcards]
    F --> I[Mindmap]
    F --> J[Assessment questions]
    G --> K[Images and documents]
    G --> L[Optional video]
```

### Why keep JSON alongside Markdown?

Markdown is excellent for reading, searching, annotating, and linking course content. Some StrataLMS data structures are difficult to reproduce faithfully using Markdown alone.

The JSON files preserve:

- Original activity data.
- Flashcard structures.
- Mindmap nodes and relationships.
- Assessment options and answer data when authorized.
- Presentation slide structures.
- Original HTML content.
- Source identifiers.
- Backup metadata.

This also leaves room for a future course restoration or migration feature.

A Markdown export alone would be insufficient for a faithful restoration of every StrataLMS activity.

---

## 5. Course and unit index notes

### 5.1. Course index

Every downloaded course automatically generates a `Course.md` file.

An example rendered note would look like this.

> # Fundamentals of Nursing
>
> **Instructor** — Nabel Odal  
> **Units** — 12  
> **Activities** — 84  
> **Last backup** — December 13, 2026
>
> ## Course description
>
> This course introduces the fundamental principles, concepts, and practices of nursing.
>
> ## Course contents
>
> 1. [[01 - Introduction to Nursing/Unit|Introduction to Nursing]]
> 2. [[02 - Patient Care/Unit|Patient Care]]
> 3. [[03 - Health Assessment/Unit|Health Assessment]]
> 4. [[04 - Clinical Procedures/Unit|Clinical Procedures]]
>
> ## Study resources
>
> [ Review course flashcards ]  
> [ Browse mindmaps ]  
> [ Open assessments ]
>
> ## Personal notes
>
> [[My Course Notes]]

### 5.2. Unit index

Each unit generates its own `Unit.md`.

> # Introduction to Nursing
>
> [[Course|Back to course]]
>
> ## Activities
>
> 1. [[History of Nursing]]
> 2. [[Nursing Theories]]
> 3. [[Principles of Care]]
> 4. [[Reflection Assignment]]
> 5. [[Unit Assessment]]
>
> ## Study tools
>
> [ Review unit flashcards ] [ Practice assessment ]

This makes course navigation available through native Obsidian links, including when the plugin is disabled.

---

## 6. Article activities

Article activities should receive the highest implementation priority because they contain most of the instructional content.

### 6.1. Markdown properties

Every activity note should retain its StrataLMS identity through YAML frontmatter.

```yaml
---
stratalms: true
instance: https://lms.example.edu.ph
course_id: "232"
unit_id: "456"
activity_id: "18842"
activity_type: ARTICLE
order: 1
title: History of Nursing
has_video: true
video_downloaded: false
has_flashcards: true
has_mindmap: true
last_backup: 2026-12-13T12:00:00+08:00
tags:
  - stratalms
  - nursing
  - article
---
```

The identifiers allow the plugin to recognize an activity even if its title changes.

### 6.2. Rendered article

The article should open directly in Obsidian's normal Markdown editor.

An illustrative article would appear as follows.

> # History of Nursing
>
> [[Course|Fundamentals of Nursing]] / [[Unit|Introduction to Nursing]]
>
> ---
>
> **Learning resources**
>
> [ Download video ] [ Flashcards · 24 ] [ Mindmap ] [ Self-check · 10 ]
>
> ---
>
> ## Learning objectives
>
> - Explain the historical development of nursing.
> - Identify key contributors to the nursing profession.
> - Describe the evolution of modern nursing practice.
>
> ## Introduction
>
> Nursing has evolved through centuries of social, scientific, and cultural development.
>
> ## Historical development
>
> The development of professional nursing accelerated during the nineteenth century...
>
> ## Summary
>
> Nursing developed from informal caregiving into a professional discipline supported by scientific knowledge.
>
> ## Key concepts
>
> [[Florence Nightingale]] · [[Modern Nursing]] · [[Patient Care]]
>
> ## My notes
>
> [[Personal Notes/History of Nursing|Open personal notes]]
>
> ---
>
> **Next activity** — [[Nursing Theories]]

### 6.3. Implementing the interactive buttons

The plugin can automatically insert a custom fenced code block into each article.

````markdown
```stratalms-tools
course: 232
activity: 18842
```
````

Using an Obsidian Markdown code-block processor, the plugin renders the block as an interactive toolbar.

| Button | Visibility |
|---|---|
| Download video | Article has an eligible video |
| Play video | Video is downloaded |
| Flashcards | `ai_flashcards` contains cards |
| Mindmap | `mindmap` contains valid data |
| Self-check | `self_check_questions` contains questions |
| Slides | Presentation slides exist |
| Open original | Source URL is available |

The toolbar should be generated from the locally stored activity data. Opening an article must not require an API request.

---

## 7. Video downloads

Videos should be excluded from the initial course backup.

This is particularly important for StrataLMS because downloading hundreds of instructional videos could consume substantial storage and bandwidth.

### Proposed workflow

```mermaid
flowchart TD
    A[Open article activity] --> B{Local video exists?}
    B -->|Yes| C[Display local video player]
    B -->|No| D[Display Download Video button]
    D --> E[User clicks Download Video]
    E --> F[Request video from StrataLMS]
    F --> G{Video status}
    G -->|Ready| H[Download MP4]
    G -->|Preparing| I[Show preparation status]
    G -->|Unavailable| J[Show explanation]
    I --> F
    H --> K[Verify and save local file]
    K --> L[Update article note]
    L --> C
```

### Existing backend support

Your `DesktopCourseController` already implements the required endpoint.

```http
GET /api/v1/desktop/courses/232/activities/18842/video-download
```

A successful response has the following structure.

```json
{
  "available": true,
  "status": "ready",
  "url": "https://stream.mux.com/..."
}
```

The plugin downloads the video into the course's local assets directory.

```text
Assets/Videos/18842.mp4
```

It then inserts a native Obsidian media embed into the article.

```markdown
![[Assets/Videos/18842.mp4]]
```

The actual generated link should resolve unambiguously within the vault.

### Download states

| State | Display |
|---|---|
| Available | Download video |
| Preparing | Preparing video… |
| Downloading | Downloading — 42% |
| Downloaded | Local video player |
| Failed | Retry download |
| Offline | Connect to download |
| Unsupported | Video unavailable for download |

Additional controls should include:

- Cancel download.
- Retry download.
- Remove downloaded video.
- Display video file size.
- Open video externally.

**Current limitation:** Your backend currently supports video downloads only for article activities containing eligible Mux videos with the required asset information and configured Mux credentials.

Standalone video activities and externally hosted videos will require separate support if you want them downloadable later.

---

## 8. Flashcard viewer

The plugin should use the existing `ai_flashcards` field.

Clicking **Flashcards** opens a dedicated Obsidian pop-out window, allowing the user to keep the source article visible on the main screen.

### Proposed flashcard window

> ## History of Nursing
>
> **Flashcards** · Card 4 of 24
>
> ---
>
> ### Who is considered the founder of modern nursing?
>
> [ Reveal answer ]
>
> ---
>
> [ Previous ] [ Shuffle ] [ Next ]
>
> **Progress** — 3 reviewed · 21 remaining

After revealing the answer:

> ### Florence Nightingale
>
> Florence Nightingale established principles of modern nursing education and evidence-based patient care.
>
> [ Again ] [ Hard ] [ Good ] [ Easy ]

### Features

- Flip cards.
- Previous and next navigation.
- Shuffle.
- Keyboard shortcuts.
- Review incorrect cards.
- Resume review sessions.
- Article-level decks.
- Unit-level decks.
- Course-level decks.
- Local review history.

### Future enhancement

Spaced repetition using FSRS could be introduced later.

Review history should remain separate from the original course content so that updating a course does not reset the user's learning progress.

---

## 9. Interactive mindmap viewer

The plugin should read the existing `mindmap` field and render it locally in a separate window.

I recommend using a lightweight graph visualization library such as **Cytoscape.js**, with an adapter that converts the current StrataLMS mindmap structure into nodes and edges.

### Example mindmap

```mermaid
mindmap
  root((History of Nursing))
    Early Nursing
      Family Care
      Religious Institutions
      Community Care
    Modern Nursing
      Florence Nightingale
      Nursing Education
      Professional Standards
    Contemporary Nursing
      Evidence Based Practice
      Technology
      Specialized Care
```

### Viewer controls

| Feature | Description |
|---|---|
| Zoom | Inspect individual concepts |
| Pan | Navigate large mindmaps |
| Expand and collapse | Focus on branches |
| Fit to window | Display the entire map |
| Search | Locate a concept |
| Focus mode | Display a selected branch |
| Open related note | Navigate to linked Obsidian notes |
| Export PNG | Save a visual copy |
| Export SVG | Save a scalable copy |

The renderer and layout dependencies should be bundled with the plugin for completely offline operation.

An interesting future feature would be exporting StrataLMS mindmaps to **Obsidian Canvas**, allowing users to extend them with their own notes and resources.

---

## 10. Offline assessment viewer

Assessments should follow the same general approach as flashcards and mindmaps.

Clicking an assessment note or its **Start practice assessment** button opens a dedicated window.

### Assessment note

> # Unit 1 Assessment
>
> **Course** — Fundamentals of Nursing  
> **Unit** — Introduction to Nursing
>
> | Property | Value |
> |---|---|
> | Available questions | 50 |
> | Questions per attempt | 20 |
> | Time limit | 30 minutes |
> | Passing score | 75% |
>
> [ Start practice assessment ]
>
> [ Browse previous attempts ]
>
> [ Review incorrect answers ]

### Assessment window

> ## Unit 1 Assessment
>
> **Question 3 of 20** — 27:42 remaining
>
> ---
>
> Which historical figure is most closely associated with the development of modern nursing?
>
> - A. Clara Barton
> - B. Florence Nightingale
> - C. Mary Seacole
> - D. Dorothea Dix
>
> ---
>
> [ Previous ] [ Flag for review ] [ Next ]
>
> [ Finish assessment ]

### Assessment modes

| Mode | Behavior |
|---|---|
| Practice | Show feedback after each answer |
| Examination simulation | Show results after submission |
| Review | Browse questions and authorized answers |
| Incorrect answers | Repeat previously missed questions |
| Randomized | Generate a practice set from downloaded questions |

### Assessment results

The plugin can generate a local result note.

> # Assessment Results
>
> **Score** — 17/20 (85%)  
> **Time spent** — 18 minutes  
> **Result** — Passed
>
> ## Review topics
>
> - [[Historical Development of Nursing]]
> - [[Professional Nursing Standards]]
>
> [ Review incorrect questions ] [ Retake assessment ]

### Important backend requirement

The existing `backupActivity()` method includes assessment configuration fields such as:

```php
'assessment_time_limit_in_minutes',
'assessment_allowed_attempts',
'assessment_deadline',
'assessment_questions_to_ask',
'assessment_require_otp',
'assessment_type',
'assessment_source_article_ids',
```

However, it does not currently export the assessment's related question bank.

The existing Eloquent model already provides the relationship.

```php
public function questions(): HasMany
{
    return $this->hasMany(Question::class)
        ->orderBy('order');
}
```

I recommend extending the Desktop API with a dedicated endpoint.

```http
GET /api/v1/desktop/courses/{course}/activities/{activity}/questions/backup
```

Proposed response contract:

```json
{
  "data": {
    "activity_id": "18842",
    "question_count": 50,
    "questions": [
      {
        "id": "812",
        "type": "multiple_choice",
        "text": "Who founded modern nursing?",
        "points": 1,
        "options": [
          {
            "id": "a",
            "text": "Clara Barton"
          },
          {
            "id": "b",
            "text": "Florence Nightingale"
          }
        ],
        "correct_option_ids": ["b"]
      }
    ]
  }
}
```

The response above is a proposed normalized format. Its mapping must be aligned with the actual StrataLMS question types and option structures during implementation.

### Assessment privacy and integrity

I strongly recommend treating offline assessments as practice or instructor review activities.

Downloading answer keys to a user's vault makes those answers accessible outside the plugin.

Consequently:

- Only explicitly authorized users should receive answer keys.
- Restricted assessments should remain online unless approved for export.
- Offline attempts should not affect official grades.
- OTP-protected examinations should retain their online restrictions.
- Offline results should remain local by default.

This allows the plugin to support meaningful assessment practice without compromising official examinations.

---

## 11. Backup strategy

### Default backup behavior

| Asset | Automatically download | On demand |
|---|:---:|:---:|
| Course metadata | Yes | |
| Unit structure | Yes | |
| Article text | Yes | |
| Article images | Yes | |
| AI summaries | Yes | |
| Keywords | Yes | |
| Learning prompts | Yes | |
| Flashcards | Yes | |
| Mindmaps | Yes | |
| Self-check questions | Yes | |
| Authorized assessment questions | Yes | |
| Assignment instructions | Yes | |
| Slide text and structure | Yes | |
| Slide images | Yes | |
| Article videos | | Yes |
| Slide audio | | Yes |
| PDF attachments | | Yes |
| Other large files | | Yes |
| External websites | Link only | |

Article images should be downloaded automatically so that instructional content remains understandable offline.

### Backup process

```mermaid
flowchart TD
    A[Select course] --> B[Retrieve course metadata]
    B --> C[Retrieve course tree]
    C --> D[Create folders and index notes]
    D --> E[Queue activities]
    E --> F[Download activity data]
    F --> G[Preserve structured JSON]
    G --> H[Convert content to Markdown]
    H --> I[Download embedded images]
    I --> J[Generate interactive controls]
    J --> K[Save activity note]
    K --> L{More activities?}
    L -->|Yes| F
    L -->|No| M[Verify backup]
    M --> N[Save manifest and report]
```

### Backup progress

The sidebar should show detailed progress.

> **Backing up Fundamentals of Nursing**
>
> 68% complete
>
> | Resource | Progress |
> |---|---:|
> | Units | 12/12 |
> | Activities | 57/84 |
> | Images | 124/186 |
> | Flashcard decks | 31/45 |
> | Mindmaps | 25/40 |
> | Assessments | 6/12 |
> | Failed downloads | 2 |
>
> [ Pause ] [ Cancel ] [ View details ]

The plugin should support:

- Persistent download queues.
- Resuming interrupted backups.
- Retry with exponential backoff.
- API rate-limit handling.
- Duplicate asset detection.
- Verification of downloaded files.
- Partial backup recovery.
- Detailed failure reports.

The existing API already provides separate rate limits of 120 requests per minute for general desktop operations and 600 requests per minute for individual activity backups.

I recommend starting with four concurrent activity downloads and a separate, smaller media queue.

---

## 12. Incremental updates and personal notes

This is one of the most important areas of the design.

Users will naturally edit Markdown files inside Obsidian. Automatically overwriting them during every backup would undermine the purpose of using Obsidian.

### Local backup manifest

Each course should maintain a `manifest.json` file.

```json
{
  "schema_version": 1,
  "instance": "https://lms.example.edu.ph",
  "course_id": "232",
  "last_backup": "2026-12-13T12:00:00+08:00",
  "activities": {
    "18842": {
      "path": "01 - Introduction/01 - History.md",
      "source_hash": "sha256:...",
      "local_hash": "sha256:...",
      "video_downloaded": true,
      "status": "complete"
    }
  }
}
```

The manifest tracks the last imported source and the locally generated content.

### Update rules

| Situation | Recommended behavior |
|---|---|
| No changes | Skip |
| New activity | Create new note |
| Updated activity | Update managed content |
| Changed title | Rename safely and update links |
| Changed activity order | Reorganize safely |
| Removed activity | Move to an archive folder |
| Locally edited activity | Preserve changes and flag conflict |
| Existing downloaded video | Retain unless its source changes |
| Updated flashcards | Refresh cards while retaining compatible review history |
| Failed previous download | Retry |

### Protecting personal annotations

Generated notes can use controlled content markers.

```markdown
<!-- stratalms:content:start -->

## Introduction

Imported article content goes here.

<!-- stratalms:content:end -->

## My Notes

My personal observations and annotations.

## Related References

- [[Other Reference]]
```

During a normal update, the plugin replaces only the managed section.

If the user has manually modified the managed section and StrataLMS also changed it, the plugin should preserve both versions and offer a conflict resolution interface.

For the first release, I would also generate separate personal note files by default.

### Recommended backend improvement

An additional manifest endpoint would make large incremental updates significantly more efficient.

```http
GET /api/v1/desktop/courses/{course}/manifest
```

It should return activity identifiers, reliable content revisions, media revisions, and modification timestamps.

Without this endpoint, the plugin can still re-fetch activity backups and compare their hashes locally, but checking for changes will require more API requests.

---

## 13. Authentication and authorization

Your existing desktop authentication flow is already suitable for the proposed plugin.

```http
POST /api/v1/desktop/session
Content-Type: application/json
```

```json
{
  "email": "instructor@example.edu.ph",
  "password": "user-entered-password"
}
```

The existing controller issues a Sanctum token with:

- `desktop:read` ability.
- A 30-day expiration.
- Authenticated user information.

### Current authorization restrictions

I found an important restriction in the repository.

The existing desktop session controller rejects:

- Inactive users.
- Users with the Student role.
- Users who do not have courses assigned to them as instructors.

The `desktopView` authorization gate also checks course ownership using `instructor_id`.

This means that, under the current implementation, **even an administrator cannot necessarily download every course unless the relevant ownership requirement is satisfied.**

I recommend retaining the existing authorization rules for the initial implementation and introducing explicit export permissions for broader access.

| Proposed permission | Purpose |
|---|---|
| `courses.backup.own` | Back up assigned courses |
| `courses.backup.all` | Back up all authorized institutional courses |
| `courses.backup.questions` | Export assessment questions |
| `courses.backup.answers` | Export correct answers |
| `courses.backup.media` | Download eligible media |

For student-facing distribution, I would introduce a separate, restricted export profile.

### Credential handling

- Require HTTPS for production instances.
- Never save the user's password.
- Store remembered tokens in supported secure credential storage.
- Use session-only authentication if secure storage is unavailable.
- Never place authentication tokens in Markdown or backup JSON files.
- Revoke the current token when signing out online.
- Keep existing offline notes accessible after logout.

Users should also understand that vault content may be synchronized to other devices through their own Obsidian synchronization or backup arrangements.

---

## 14. Technical architecture

I recommend keeping the plugin relatively lightweight.

There is no immediate need for a separate Rust service, Electron application, local web server, or embedded database for the first release.

```mermaid
flowchart TD
    A[Obsidian Desktop] --> B[StrataLMS Plugin]

    B --> C[Sidebar and settings]
    B --> D[Backup manager]
    B --> E[Markdown integration]
    B --> F[Interactive viewers]

    D --> G[StrataLMS API client]
    G --> H[Laravel Desktop API]

    D --> I[Content converter]
    D --> J[Media downloader]

    I --> K[Obsidian Vault]
    J --> K

    E --> K
    F --> K

    F --> L[Flashcards]
    F --> M[Mindmaps]
    F --> N[Assessments]
```

### Recommended technology stack

| Component | Technology |
|---|---|
| Plugin implementation | TypeScript |
| Application integration | Obsidian Plugin API |
| Sidebar | Obsidian `ItemView` |
| Interactive buttons | Markdown code-block processor |
| Separate windows | Obsidian workspace pop-out views |
| UI components | Native Obsidian components and TypeScript |
| HTML conversion | Turndown |
| Extended Markdown support | Turndown GFM plugin |
| HTML sanitization | DOMPurify |
| Mindmap visualization | Cytoscape.js |
| Data validation | Zod |
| Content hashing | Web Crypto API |
| Download concurrency | `p-limit` |
| Backup metadata | JSON manifests |
| Learning progress | Local JSON |
| Testing | Vitest |
| Build system | esbuild |

For large video downloads, I would use a desktop-compatible streaming implementation that writes to a temporary file before committing it to the vault. This avoids loading entire videos into memory.

### Proposed repository structure

I recommend a separate GitHub repository named **`stratalms-obsidian`**.

```text
stratalms-obsidian/
├── manifest.json
├── package.json
├── styles.css
├── esbuild.config.mjs
├── tsconfig.json
│
├── src/
│   ├── main.ts
│   ├── settings.ts
│   │
│   ├── api/
│   │   ├── StrataClient.ts
│   │   ├── AuthService.ts
│   │   ├── CourseService.ts
│   │   └── MediaService.ts
│   │
│   ├── backup/
│   │   ├── BackupManager.ts
│   │   ├── BackupQueue.ts
│   │   ├── BackupManifest.ts
│   │   ├── UpdateManager.ts
│   │   └── ConflictResolver.ts
│   │
│   ├── converters/
│   │   ├── ArticleConverter.ts
│   │   ├── AssessmentConverter.ts
│   │   ├── AssignmentConverter.ts
│   │   └── SlideConverter.ts
│   │
│   ├── storage/
│   │   ├── VaultRepository.ts
│   │   ├── AssetRepository.ts
│   │   └── ProgressRepository.ts
│   │
│   ├── views/
│   │   ├── StrataSidebar.ts
│   │   ├── FlashcardView.ts
│   │   ├── MindmapView.ts
│   │   └── AssessmentView.ts
│   │
│   ├── markdown/
│   │   ├── ActivityToolbar.ts
│   │   └── VideoEmbed.ts
│   │
│   ├── study/
│   │   ├── FlashcardEngine.ts
│   │   ├── AssessmentEngine.ts
│   │   └── MindmapAdapter.ts
│   │
│   └── types/
│       ├── course.ts
│       ├── activity.ts
│       └── assessment.ts
│
└── tests/
```

---

## 15. Required StrataLMS backend changes

I would keep the Laravel changes narrowly scoped so that the existing Desktop API can serve both the offline application and the Obsidian plugin.

| Backend improvement | Priority | Required for |
|---|---|---|
| Export assessment questions | Essential | Offline assessments |
| Explicit assessment export authorization | Essential | Protecting question banks |
| Reliable image and attachment resolution | Essential where existing URLs are inaccessible | Complete offline reading |
| Export assessment delivery settings | High | Accurate practice configuration |
| Course revision manifest | High | Efficient incremental updates |
| Administrator export permission | High if institution-wide backups are needed | Backing up other instructors' courses |
| Media size and revision metadata | Medium | Storage estimates and video updates |
| Client identification | Medium | Distinguishing Obsidian sessions |
| Bulk activity backup | Optional | Improving download performance |
| Course restoration API | Future | Restoring an archive into StrataLMS |

The existing backup response should remain backward compatible with other desktop clients.

---

## 16. Plugin settings

| Setting | Default |
|---|---|
| Backup directory | `StrataLMS/` |
| Automatically download article images | Enabled |
| Automatically download videos | Disabled |
| Automatically download audio | Disabled |
| Automatically download PDFs | Disabled |
| Preserve original activity JSON | Enabled |
| Generate course index | Enabled |
| Generate unit indexes | Enabled |
| Generate personal notes | Enabled |
| Preserve local modifications | Enabled |
| Archive removed activities | Enabled |
| Concurrent activity downloads | 4 |
| Concurrent media downloads | 2 |
| Check for updates on startup | Disabled |
| Open study tools in separate windows | Enabled |
| Store local assessment history | Enabled |

---

## 17. Implementation roadmap

I would divide development into five phases.

### Phase 1 — Connection and course browsing

- Obsidian plugin foundation.
- Ribbon icon and sidebar.
- Instance URL configuration.
- Authentication.
- Session management.
- Course listing.
- Offline course discovery.

**Deliverable:** A working Obsidian plugin that connects to StrataLMS and displays authorized courses.

### Phase 2 — Markdown backup engine

- Course and unit folders.
- Activity download queue.
- HTML-to-Markdown conversion.
- Local image downloads.
- Article metadata.
- Course navigation.
- JSON preservation.
- Backup manifest.
- Interrupted download recovery.

**Deliverable:** Complete offline reading of backed-up instructional content.

### Phase 3 — Interactive learning resources

- Article toolbar.
- On-demand Mux video downloads.
- Native local video playback.
- Flashcard pop-out window.
- Interactive mindmap window.
- Self-check question viewer.

**Deliverable:** Interactive offline article activities.

### Phase 4 — Offline assessments

- Laravel assessment export endpoint.
- Question normalization.
- Assessment window.
- Practice and simulation modes.
- Local scoring.
- Attempt history.
- Incorrect-answer review.

**Deliverable:** Authorized offline assessment practice.

### Phase 5 — Synchronization and reliability

- Incremental updates.
- Conflict detection.
- Personal note preservation.
- Media revision tracking.
- Backup verification.
- Storage management.
- Multiple-instance support.
- Windows and Linux testing.

**Deliverable:** A production-ready course backup and offline study plugin.

### Estimated development effort

Indicative estimates for a solo developer, subject to testing against actual course content and media.

| Phase | Estimated working days |
|---|---:|
| Connection and browsing | 2–3 |
| Markdown backup engine | 4–7 |
| Interactive resources | 4–7 |
| Offline assessments | 4–6 |
| Synchronization and reliability | 5–8 |
| **Total** | **19–31 days** |

A usable initial version limited to authentication, Markdown backups, and on-demand videos could reasonably be targeted within **7–12 working days**.

---

## 18. Obsidian plugin versus a standalone offline LMS

Considering our earlier plans for an offline version of StrataLMS, the two approaches serve different needs.

| Capability | Obsidian plugin | Standalone offline LMS |
|---|---|---|
| Offline reading | Excellent | Excellent |
| Native Markdown access | Excellent | Requires implementation |
| Personal annotations | Excellent | Requires implementation |
| Search and backlinks | Built in | Requires implementation |
| Knowledge graph | Built in | Requires implementation |
| Course content portability | Excellent | Depends on storage format |
| Flashcards | Custom plugin viewer | Custom viewer |
| Mindmaps | Custom plugin viewer | Custom viewer |
| Assessments | Custom plugin viewer | Custom viewer |
| Institutional branding | Limited | Full control |
| Controlled student experience | Limited | Stronger |
| Restricting access to downloaded content | Weak | Potentially stronger |
| Development complexity | Lower | Higher |
| Requires Obsidian | Yes | No |

For personal course archiving, instructor reference, content review, and independent study, I would prioritize the Obsidian plugin.

A standalone application remains useful for institutional distribution where you need complete control over the user experience.

---

## 19. My recommendation

Build **StrataLMS for Obsidian** as a companion application with three core responsibilities.

1. **Course backup** — Preserve instructional content locally in portable, readable Markdown files with structured source data.
2. **Offline learning** — Render videos, flashcards, mindmaps, self-checks, and assessments without depending on a running StrataLMS server.
3. **Personal knowledge management** — Allow users to connect course materials with their existing Obsidian notes, references, and personal learning resources.

I would also adopt the following architectural decisions from the beginning:

- Keep the plugin in its own repository.
- Reuse the existing StrataLMS Desktop API.
- Maintain one-way synchronization.
- Preserve original structured data alongside Markdown.
- Download videos exclusively upon user request.
- Keep personal learning records separate from imported course content.
- Support offline access without requiring periodic online authentication.
- Avoid implementing course authoring or official grade synchronization in the first release.

The main advantage is that StrataLMS already provides much of the required backend. Most of the development effort can therefore be concentrated on the quality of the Markdown conversion, interactive viewers, and reliable backup management.

**I would build the Markdown backup engine first.** Once that works reliably, the video downloader, flashcard viewer, mindmap viewer, and assessment engine can each be developed independently against the same locally stored activity data.

This proposal is based on repository inspection. I have not modified the repository or tested the API against a live StrataLMS deployment.