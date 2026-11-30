# Architecture decisions — 2026-10-16

## ADR-001: local single-user application

React/Vite serves a browser workbench. Fastify binds only loopback, validates Host/Origin, and requires a process-scoped random token on writes. The token is read from a same-origin bootstrap endpoint; there is no cross-origin access. This is not a tenant/authentication system and must not be exposed via a public reverse proxy.

SQLite is accessed only by the application service. Render workers receive immutable snapshots and write under their job-specific directory. Project edits use compare-and-swap revision updates. Manual edits invalidate storyboard approval. Audio is server-owned: client-supplied audio objects cannot replace trusted audio.

## ADR-002: structured scenes and deterministic time

LLMs propose Zod-validated scene data, never executable HTML/JS. React SVG components consume an explicit time value. Preview and export share these components. Local system fonts are used, and render network requests are restricted to the application origin.

Speech is segmented into at most 30 code points per chunk. Each file is normalized to 48 kHz mono PCM and measured with ffprobe. Caption start times sum measured durations. Scene ends round up to a 30fps frame boundary with a 0.4-second tail; audio is padded to exactly this boundary, preventing accumulated timing drift. FFmpeg encodes screenshot buffers through a backpressured pipe, avoiding unbounded frame files.

## ADR-003: external side effects

Native fetch has a 120-second timeout, response size limits and no automatic retry. Redirects are rejected so credentials cannot be forwarded to a different endpoint. Requests are recorded before dispatch; their status, elapsed time, sanitized request ID and known usage survive retries. Provider response text is not exposed in error messages. Timeout/transport failure is uncertain, not proof of cancellation or non-execution.

Speech caches are keyed by text and voice/model settings, scoped to a project and persisted after each successful chunk. A failed or interrupted job does not discard finished chunks. Request attempts remain in the call ledger.

## ADR-004: Windows integration and secret storage

A fixed PowerShell helper receives JSON over stdin; user content and secrets are never interpolated into shell commands. DPAPI CurrentUser protects keys. Installed PowerShell 7 is preferred; Windows PowerShell remains supported where available. The present restricted execution token could enumerate voices but could not use SAPI/DPAPI; real integration tests therefore run in a normal user context. No plaintext fallback exists.

## ADR-005: dependency and data lifecycle

Node 24 is the declared runtime. npm uses a workspace-local cache and exact dependency versions with package-lock. esbuild bundles server/tests; this avoids tsx's restricted-token os.userInfo failure without changing Node. Database user_version starts at 1; higher versions are rejected and future migrations must be append-only. Recovery requires an application-stopped, complete data directory backup.

## Implementation boundaries

The initial product remains Chinese 16:9 local knowledge-video production. Renderer layout limits are validated instead of silently clipping arbitrary long content. Source references preserve document/page provenance but do not assert factual correctness. Browser tests, local speech, encoding, mocked API contracts and real provider availability are separate evidence categories.

## ADR-006: isolated drawing foundation (2026-10-22, v0.2)

The existing production movie path remains intact. A separate experiment path runs hand-written page modules in a dedicated Docker Linux container with Chromium's namespace/seccomp sandbox. Inputs travel over bounded stdin; there are zero host mounts and no published ports. The host CLI environment is allowlisted and no model key enters the container. The browser blocks requests, websockets, service workers and web workers; this is additional defense, not a substitute for OS isolation.

Trusted runtime and image identity are pinned by content hashes. The official Playwright seccomp profile is extended only for chroot inside Chromium's user namespace, because dropping all outer capabilities removes the upstream conditional allow rule. The container remains nonroot with no outer capabilities and no-new-privileges. Runtime defaults are 2 CPUs, 4 GiB/no extra swap, 256 PIDs, bounded tmpfs, 90 seconds overall, 10 seconds per frame, and bounded stdout. A watchdog also terminates the container worker if its host controller disappears.

Output is an explicit framed protocol, never a general archive or path list. Host validation enforces PNG dimensions, decoded size, SHA-256 and expected sample indices before publishing artifacts. Source code is never evaluated by host Node or the workbench browser. Reverse seeking and fresh-context re-import checks catch sampled nondeterminism, including module-initialization state; they do not prove arbitrary programs safe or deterministic for all inputs.

SQLite migration 2 is additive and creates a v1 backup before upgrading existing databases. Existing rows are retained. Workflow state transitions use expected status checks, terminal state cannot be revived by old results, and publication binds the project revision. Recovery happens before HTTP listen. Windows named mutex ownership replaces a stale-PID lock-file design to avoid concurrent stale-lock takeover; the helper exits on parent stdin EOF, and unexpected loss of the helper terminates the app.

Docker inspection failures are distinct from an explicit missing-container result. Unconfirmed creation or cleanup blocks subsequent scheduling and survives in the run ledger. Container cleanup verifies both workspace and run labels. Original and derived sandbox artifacts are retained under the data directory for diagnosis; there is no blanket Docker cleanup.

## ADR-007: persistent bounded director (2026-10-22, v0.3)

DirectorRun is a separate orchestration domain from the single-container workflow queue. It stores an immutable creative brief/material snapshot, selected role models, proposal/approval identity, project revision, conversation, scene programs, child IDs and authorization limits. Before the first attempted request, an explicit start can bind the current provider configuration; subsequent changes require a new run. The same encrypted text credential serves distinct director/author roles. Vision configuration is recorded for future work but is not executed or claimed verified.

Native Chat Completions supports one function call per turn, with parallel calls disabled and arguments validated using the registered Zod schemas. Tool capability is configuration, not a provider test. There are no generic shell, filesystem, network or database tools. Images are not sent to the model in this phase. Model source is stored as data and only sent to the existing isolated runtime. The production fixed-scene renderer remains a separate product capability until the phase-3/6 replacement is ready; it is not an internal compatibility shim.

Attempts reserve a call before dispatch. A successful response and its completed attempt commit in the same SQLite transaction, preventing the success-before-pending crash window. Unpersisted or interrupted requests remain started/uncertain and block unacknowledged replay. Failed/unknown attempts keep their place in the total count. Each request caps output tokens; total input tokens and money are not claimed hard-capped. Missing prices/usage remain unknown. Existing encrypted credentials never enter logs, messages or renderer inputs; provider response strings are scrubbed against the active key before persistence.

Tool effects, project CAS updates, pending-tool consumption and result messages commit together. Storyboard approval binds the exact proposal and run version. Single-page revisions restrict narration writes to the confirmed scene IDs and preserve other audio. Speech submissions share the local synthesizer's short-sentence limit, avoiding an unrecoverable phase transition on excessive text. Local child creation and its parent reference commit atomically; restarts query the same job. Pausing stops new steps while an already dispatched bounded local child may finish. Cancellation also requests local-child cancellation; external cancellation is never evidence of non-execution.

Migration 3 is additive, backs up the source schema, and keeps original table rows intact. Recovery precedes HTTP listen, preserves terminal director states, marks unfinished requests uncertain and never resumes paid work automatically. Events have persistent monotonic IDs for SSE replay; consumers apply versioned snapshots and ignore late responses. Phase-2 acceptance is split into local/mock integration and a separately authorized real-model creative run.

## ADR-008: explicit Responses director protocol (2026-10-22, v0.3.1)

The user selected Modex and gpt-6.1-sol. Official model documentation requires Responses for tool calling, so director role settings now select the protocol explicitly. Existing persisted configurations default to Chat Completions and retain their original fingerprint; no data rewrite or automatic protocol fallback is performed. Regular non-tool text jobs remain on Chat Completions.

The protocol adapter converts domain messages and tools at the HTTP boundary. Responses sends `store:false`, `max_output_tokens` and the encrypted-reasoning include option, then replays validated output items and matching `function_call_output` IDs in later turns. Opaque encrypted reasoning is retained only for continuation; readable reasoning summaries are discarded. Incomplete/refused output, unknown output types, duplicate IDs, multiple calls, missing required continuation data and top-level text shortcuts are rejected before tool execution. Usage remains recorded even if the content is rejected. The existing atomic response/attempt transaction and budget checks apply unchanged.

Source checks: [model contract](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [tool continuation](https://developers.openai.com/api/docs/guides/function-calling), [stateless reasoning](https://developers.openai.com/api/docs/guides/reasoning). Provider compatibility must be verified for the actual endpoint, model and protocol. Success with a different model does not establish current availability or tool compatibility. Saving settings does not authorize a real provider request.

## ADR-009: immutable theme programs and one isolated renderer (2026-10-23, v0.4)

Phase 3 supersedes the original host React/SVG drawing path. The browser now displays validated images and MP4s. Presets, page programs and FilmKit components all execute in the same non-root, network-disabled Docker Chromium. The SDK exposes bounded Canvas primitives, typography, paths, images, charts, formula/code, transforms, masks and cameras. Only normalized project-owned PNG bytes enter the runtime; no URL fetching or host mounts are added. Captions are composited with captured native Canvas methods after untrusted drawing.

Migration 4 adds immutable program/kit versions, head pointers, dependencies and project history. Seven legacy scene types become accepted preset programs; old experimental code becomes unaccepted drafts. A pre-migration SQLite snapshot is required; old rows, audio and exports remain. A failed migration rolls back. Returning to v0.3 requires both the old source and a v3 data snapshot; new v4 edits cannot be recovered from that older snapshot.

A page head separates draft and accepted IDs. New draft submissions and acceptance use explicit head versions; changing FilmKit uses the expected previous kit ID. Checked results bind code, data, local cues, normalized image bytes, components and runtime identity. Failure never replaces the accepted pointer. Only referenced components/images and the local scene hash invalidate a page; global timeline offsets do not invalidate later pages. Legacy project.theme remains for historical input, while updates attempting to change it are rejected explicitly; FilmKit is the single current style authority.

Frame checks use input/runtime single-flight to serve both preview panels without duplicate queue errors. Streaming video validates first/middle/last samples in reverse and fresh contexts, then forwards one bounded JPEG at a time with backpressure to FFmpeg. Static checks keep 90-second/64-MiB limits; video segments have 15-minute/2-GiB/9000-frame limits. The shared queue runs one render container at a time. Export manifests include project revision, accepted program IDs, FilmKit IDs, runtime and a visual signature. A project or accepted-visual change during export cannot publish it as current.

The model receives acceptedKind, requiresAuthoring, measured per-page duration and local cue times. An accepted preset is usable for manual export but cannot satisfy the author's completion condition. Visual-only runs require confirmed narration/audio and explicitly constrain writable scene IDs; a subset run cannot change FilmKit. Generated source has no app/backend execution path. This is runtime and sampled determinism validation, not phase-5 semantic visual QA.

## ADR-010: measured narration duration without hidden audio changes (2026-10-23, v0.4)

Narration planning learns units per second from actual audio for the same voice/rate when sufficient samples exist, otherwise it shows an initial estimate. Actual clip durations and frame-rounded scene tails are the acceptance authority. Tolerance is max(2 seconds, 5% of the target). At most two automatic rewriting rounds are scheduled; an exceeded bound becomes a user-editable state. Manual text correction consumes no model attempts and only regenerates changed narration. Speed, voice and content are never silently truncated or altered to claim a duration success. Title/comparison item limits are shared by UI, model schema, validation and export.

Media delivery uses the already-installed Fastify static sender for byte-range responses, after the completed-job check and fixed filename allowlist. Raw whole-file streams did not provide reliable browser seeking. Explicit 206/416 tests and an actual currentTime browser assertion cover this boundary; a seeked event alone is not accepted as proof of seeking.

## ADR-011: stable semantic narration and sample clocks (2026-10-23, v0.5)

NarrationTrack is versioned independently in narration_versions. Project JSON remains the content/editing contract; the track owns stable Cue identities. New narration splits on sentence punctuation/newlines, not subtitle width. Explicit row edits retain IDs; whole-text edits align unchanged sentences in order and preserve only an unambiguous single replacement. Ambiguous splits/merges get new IDs instead of silently redirecting existing motion.

Windows synthesis receives a complete semantic cue. Normalization verifies a 48kHz mono PCM sample count; audio clips retain cueId and samples. Timeline assembly uses integer samples and 1600-sample frames, with a 19200-sample page tail. Existing v0.4 audio preserves its deterministic historical IDs until explicit semantic upgrade. Cache resolution still checks actual voice/config/text; an equivalent original audio object is retained byte-for-byte so untouched legacy pages do not become stale just from adding metadata.

Captions wrap separately into up to two 28-character lines. Single-page captions use measured cue endpoints. Longer cue pagination has estimated-within-cue precision when no word timestamps exist; allocation stays inside that cue and terminates at its exact measured end. This is sentence synchronization, not forced alignment or word-level accuracy.

Migration 005 was already executed during this phase. Its files remain historical. New 006 converges older databases as well as v5: previously valid long/unvoiced drafts are preserved in legacy mode with requiresUpgrade, rather than failing the whole application or truncating text. New edits and explicit upgrades enforce current bounds. A rollback requires the matching database snapshot, source and runtime configuration; restoring source alone cannot restore old data semantics.

## ADR-012: declarative voice actions and guarded timeline editing (2026-10-23, v0.5)

A SceneProgram may declare up to 64 actions with stable action IDs and targets. Enabled actions bind from/to Cue edges with explicit integer offsets between -60 and +60 frames; disabled actions have no active cue anchors. Resolution uses ceil(sample/1600) followed by the requested offset, rejecting missing, reversed or out-of-page bindings. SDK helpers use the current absolute frame, never previous playback state. Integer counters use directional truncation until the declared end frame; continuous interpolation remains the default.

Retiming produces a new program draft with the existing source, components and action intent, plus current input dependencies. Checked reports must match resolved actions and cue timing. Acceptance uses the same visual head CAS as other versions. Deleted referenced cues require explicit rebinding or disabling, not text-based guessing. Export manifests persist per-page sample ranges, cue and action timing, caption precision and clip origin alongside source/kit/runtime identities.

Narration and action forms have independent saves, so they are mutually protected while dirty. Cue edits advance the main application's edit generation; the timeline additionally refuses a late refresh while it has unsaved data. Successful owned saves may refresh, failed saves retain drafts. A true concurrent revision conflict still needs user reconciliation; preserving a draft does not authorize overwriting another edit.

The real sample's model-generated programs were manually corrected for coordinate space, color lookup, alignment, camera framing and integer display. These edits are versioned and explicitly recorded, not described as automated semantic QA. That capability remains phase 5.
## ADR-013: versioned quality reports and bounded single-page repair (2026-10-23, v0.6)

QualityRun owns a page-level checking/repair transaction across immutable program versions. SQLite migration 7 adds quality runs, attempts and monotonic events after backing up the existing database. Neither narration nor audio nor historical exports are rewritten. Reports bind a program/source hash, sampled times, frame artifacts and runtime image. Active/recoverable checks and known hard errors block accepting or exporting that program; historical programs without a quality run keep their existing renderer validation until the phase-6 integrated pipeline is implemented.

Static validation uses the already installed Prettier Acorn parser and TypeScript 7 CLI, whose package no longer exports the old compiler API. Imports and environment APIs are rejected; comments including JSDoc imports, triple-slash references and check suppressions are removed before checking against the owned SDK declarations. This is diagnostics, not an isolation boundary. Generated code still executes only in the nonroot Docker/Chromium sandbox.

Owned SDK metrics include measured text bounds, effective font size, paint/background, explicit element IDs and intentional decoration/overlap/clipping semantics. Text overlap differs from ordinary labels on shapes. Conservative/complex geometry, low contrast and glyph candidates are not represented as certain semantic errors. At most 64 start/end/cue/action samples are checked in batches of 16; omitted keypoints are reported. This does not prove every frame correct. Up to six frames are provided to the optional visual reviewer, together with the page goal, narration and cited source text. With vision disabled or failed, no visual pass is asserted. Protocol shapes were checked against [OpenAI image input documentation](https://developers.openai.com/api/docs/guides/images-vision?api-mode=responses); this is not evidence that a particular relay/model accepts them.

One task repairs one page, at most twice. Calls, per-request output, aggregate output reservation, request body, elapsed time and optional price-based cost admission are bounded. Failed or uncertain attempts retain their reservations when usage is unavailable; costs remain unknown without configured prices/usage. Different role models do not inherit another model's price. Each request is persisted before dispatch. Completed responses and attempts commit together as pending data; recovery never automatically sends external requests, and expired pending data cannot be applied. Cancellation remains terminal even when the interrupted request must be marked uncertain. Graceful shutdown retains resumable local work.

Repair changes source/actions into a new draft only. Project/voice/data/asset/component inputs stay fixed. The rendered result must retain all original nonempty business text, including numbers and English, and cannot add diagnostic exemptions to hide faults. Exact text preservation intentionally errs on the conservative side for dynamic labels and reflow. If no comparable rendered baseline exists, the report stops at manual attention rather than guessing that important content survived. The old accepted version remains intact; user acceptance selects a checked candidate. Findings are classified as deterministic errors, judgments, suggestions or uncertainty. Semantic and factual correctness still requires source-aware review.

## ADR-014: persistent whole-film orchestration and local reuse (2026-10-23, v0.7)

ProductionRun owns a shared call/output reservation ledger, child references, exact approved storyboard, page states, whole-film report and reviewed signature. Director, Quality, Narration, Sandbox and Export remain separate services; the parent composes them. Calls reserve before dispatch and settle in the same durable ledger across roles. Failure or an acknowledged uncertain request never refunds an attempt. Child recovery may admit the next step only within the parent budget and deadline. Restart leaves work paused; it never automatically resumes paid requests.

The per-page automatic repair ceiling counts both author tool corrections and quality repair rounds across all child runs in the same production. Saving a manually corrected draft allows a new check, not a new repair allowance. An old report cannot authorize a changed draft or accepted head. Formal export requires the user's review of the current whole-film preview and checks the same complete signature again when the queued export executes.

Quality cache identity binds program/source/data/actions, component and asset dependencies, local cue timing, runtime, reviewer configuration and sampling policy. Encoded H264 page segments additionally bind actual audio file hashes and encoding settings; cached files are SHA-256 verified before reuse. Only unchanged pages are reused, followed by a video copy-concat and freshly composed measured audio track. Segment size is bounded to 1 GiB and the cache to 4 GiB. Historical exports remain immutable.

A local benchmark gates at most two simultaneous page authors/checks. The existing rendering queue permits at most two previews and one exclusive video job, with matching SQLite constraints. Migrations 008–011 append production tables and replace older incompatible uniqueness constraints without editing executed migrations. Tested upgrade backups exist for v7→v8, v8→v10 and v10→v11. Old applications cannot read v11 safely: stop the service and restore the complete corresponding data backup plus matching source/runtime; restoring an old SQLite file alone would discard later work and call records. Prefer fixing forward, and preserve the current complete data directory before any recovery.

Whole-film review combines deterministic checks with at most eight page images and all narration/source context. Each image contains up to three unmodified sampled frames, stacked chronologically, covering process states and a complete state. The request records their local times. A single end frame caused a real false judgment that an emptied queue had never animated; process evidence corrected that inference and exposed actual moving-object/text overlap. Sampling still does not prove every frame, continuous motion or factual correctness. Human viewing remains a distinct final gate. Real acceptance scope is governed by the user's later selection: scenario A first; B/C remain proposals.

## ADR-015: user-selected whole-film pace (2026-10-23)

After watching scenario A, the user requested synchronized 1.25× picture and speech. The reviewed source project, voice clips and animation programs remain the authoring time base. Explicit export pace supports 1× and 1.25×; existing saved runs/jobs default to 1×. The selected rate is persisted with the viewing review and immutable export payload, and the execution gate rejects a different rate. This additive JSON field requires no database migration.

The browser preview applies the selected playback rate with pitch preservation. Changing pace clears the viewing checkbox. Export first renders the approved source at native 1080p, then FFmpeg applies one global video time transform and an atempo audio transform. Burned captions follow the video; independent SRT, cue samples, scene boundaries and animation frames use the same absolute-time ratio. The final duration rounds up to a 30fps frame, with at most one frame of padding. Original timing metadata and the source encoding are retained for inspection. A failed or cancelled transform cannot publish a successful job.

Automatic narration duration checks continue to use measured original speech. Pace changes apply only after an explicit user choice. This adjustment requires no text, vision or speech provider request.

## ADR-016: explicit DashScope speech protocol (2026-10-23)

The user's Cherry voice selection requires Alibaba Cloud's native Qwen-TTS API. Speech configuration now carries an explicit protocol, defaulting old records to openai-speech. Text-provider settings remain separate. DashScope uses one authenticated HTTP SSE request, fixed Chinese language, bounded 600-character semantic sentences and bounded PCM collection. Completion requires a stop marker and valid 24kHz/16-bit mono audio before the existing 48kHz normalization; external audio URLs are not fetched. No model, endpoint or voice fallback occurs.

Existing call persistence reserves before dispatch and retains failed/uncertain attempts without retries. Provider character usage, including zero, informs configured price estimates. Full-project text limits are validated before any sentence is submitted. API keys continue through the existing DPAPI path. The new optional settings field needs no schema migration; downgrade requires disabling this protocol and restoring the previous provider settings, without deleting call history. Real account access and audible quality remain unverified until separately authorized live tests.

2026-10-23 follow-up: one authorized Cherry audition succeeded, followed by a separately authorized 17-request full-film replacement. The service reported 537 billing characters for the complete narration. The user accepted Cherry at 1.2× and confirmed the complete preview for formal export. These verify this account/model/voice path, without generalizing to other regions or voices.

## ADR-017: persistent creation defaults and explicit cloud work (2026-10-23)

The user requested Cherry and 1.2× for future work. Creation defaults are stored separately from provider credentials under creation.defaults. New ordinary projects inherit the preferred speech mode; new production runs snapshot the default output rate. Old projects, existing run snapshots and reviewed rates remain stable. Offline examples retain their local voice behavior. The expanded 1/1.2/1.25 rate contract retains the same global audio/video/caption time transform.

Saving a preference is not a budget grant. A cloud project with missing audio cannot silently start speech through whole-film orchestration. The workbench initiates explicitly requested speech jobs; subsequent visual-only director work can reuse completed cloud audio without issuing speech calls. The cloud-from-scratch director still requires a separate future authorization design. Current voice replacement preserves sources/actions and uses local retiming/QA with zero additional director/vision requests.

## ADR-018: unified production authorization and durable speech (2026-10-23)

Supersedes ADR-017's cloud-from-scratch restriction after the user's explicit integration request. Production owns all model and speech attempts. Each dispatch atomically reserves a shared call slot plus its modality-specific limits; speech has additional call, billing-unit and optional estimated-cost caps. Missing new caps in historical JSON means zero, not unlimited. Failed/uncertain requests retain reservations and require explicit reconciliation before further dispatch. UI amounts keep currencies and unknown costs separate.

Speech jobs are linked to their parent before scheduling. Provider, voice, price and protected-key fingerprint are fixed for a run; changing configuration stops that run. SQLite migration 12 adds a project/fingerprint raw-response table so cloud bytes and completion ledgers commit together. Normalization and final asset persistence happen after this durable receipt. If the receipt transaction fails after a provider response, the prior started record remains for reconciliation. Restart never reissues calls automatically. Existing normalized-cache keys remain stable; local-only replay does not reserve another call.

User duration is output duration. The director's source speech target multiplies it by the explicitly saved output pace (default 1.2); measured duration repairs remain bounded to two rounds and share the same ledger. Previews remain on the source clock and play at the chosen rate; exports transform video, audio and captions once. Only pure audio replacement reuses drawing source automatically; changed narration is authored/reviewed again. Exact storyboard approval and final viewing confirmation remain explicit human steps.

Migration preserves all old rows and makes a v11 backup before v12. Old executables reject newer databases. Application rollback therefore requires a complete current backup plus the matching pre-upgrade data snapshot; subsequent paid attempts must not be erased or reauthorized by rollback. Raw speech adds local database storage proportional to accepted audio duration, with the same project lifetime as existing cached audio assets.

## ADR-019: optional reasoning controls per director role (2026-10-23)

The self-hosted DeepSeek service completed simple tools and image input, but long author/reviewer requests repeatedly exhausted the 8192 output cap. Its live OpenAPI exposes reasoning_effort. Explicit none probes returned complete tool/JSON output with zero reasoning tokens; these are protocol observations, not guarantees of drawing correctness. The UI now provides an optional setting for each role. Defaults remain absent from serialized settings and request bodies, preserving historical configuration fingerprints.

Chat Completions requests send only the current role's explicit reasoning_effort. Director operations, visual authoring, quality repair and visual review select their respective roles; whole-film review uses reviewer. Responses rejects any explicit role setting until that protocol has a separately validated adapter. Saving settings never sends a model request, and active run snapshots remain immutable. New settings require a new production continuation, retaining all historical attempts and subtracting consumed speech allowance. Reviewer reasoning changes invalidate vision QA cache; author changes do not invalidate an unchanged review result.

Material-reading tools are advertised only when selected materials exist. Server-side ownership checks still reject unauthorized IDs even if a model invents a call. For downgrade, restore service-default reasoning options before loading older binaries; keep new run snapshots as history rather than pretending the old application can resume them with changed behavior.

## ADR-020: leading system instructions for Chat templates (2026-11-02)

A live page-author request was rejected with HTTP 400, "System message must be at the beginning." Director history contains a base system message and later pipeline instructions; request construction also appends drawing or narration constraints. Some Chat Completions templates reject these later system messages even though the endpoint advertises tool support.

At the Chat wire boundary, collect system messages in their original order and join them into one leading system message. Preserve every instruction's text, the order and content of non-system messages, and all tool call identifiers. Do not rewrite persisted runs, change configuration fingerprints, switch providers, retry automatically, or apply this normalization to Responses. This is a protocol serialization rule, not a database migration or a provider-specific runtime toggle.

Regression coverage includes late pipeline instructions, dynamic drawing and narration constraints, null assistant content with tool calls, tool results, unchanged saved history, and unchanged Responses ordering. Returning to the previous serializer would reintroduce rejection on strict Chat templates; no data restore is required for this code change, and all attempted external calls remain in their original ledgers.

## ADR-021: bounded JSON envelopes and film issue semantics (2026-11-02)

A complete live film-review response contained valid JSON inside one Markdown `json` code fence. Normalize only that full, explicitly labelled outer envelope before JSON decoding. Extra prose, multiple documents, invalid payloads, output limits and incomplete-response rejection remain unchanged. The page, repair and film result schemas still validate the decoded value, and no finding is removed or reclassified after receipt.

The same observation exposed positive assessments labelled as blocking `judgment` findings. Clarify the film prompt: normal behavior belongs in the summary, issues must describe actionable problems or coverage limits, judgments require observed errors or contradictions, and aesthetic preferences remain suggestions. This clarifies the meaning of the existing severity contract; it does not suppress reported judgments or change the export gate. Original failed attempts remain in the ledger and resuming requires a new bounded request.


## ADR-022: explicit visual story intent and frozen style assets (2026-11-10)

Scenes may contain bounded `beats` (stable ID, concrete object/action, narration phrase, camera intention and on-screen text). The field stays absent on legacy projects: no default empty array, guessed plan or JSON backfill changes existing visual hashes. New director instructions request a plan; absent legacy/manual plans remain supported with an advisory. Proposals display the plan before approval, and the workbench edits the same domain data. Scene dependency hashes include changes to the plan; unchanged narration retains its audio.

Before director narration is saved, every phrase must occur uniquely inside one semantic sentence and in storyboard order. After speech, the visual context binds phrases to measured local cue IDs. Every planned beat requires an enabled action with matching target and starting cue; planned focus/follow requires a camera action. This contract is checked at the program repository boundary for agent, manual and repair submissions. It verifies declared timing intent, not that an arbitrary program visibly performs the action; the existing runtime action-use checks and screenshot review supply separate evidence. No estimated word timestamps are introduced.

The first curated style package is warm narrative illustration. Original component sources and samples are selected by a bounded `library` list at FilmKit creation, merged with custom components (unique names, max 12 total), hashed and stored in the immutable kit. They use the existing isolated SDK; no host evaluation, new runtime API, external assets or dependencies. A worked composition and art direction guide authors; reviewers receive the same art direction and measured beat bindings. Later library changes cannot alter existing films. Local redraw does not modify another page's kit.

Visual review differentiates observed failures against the agreed plan, aesthetic suggestions and unobserved motion. The production quality-cache policy changes so older reports are not represented as having applied the new review. Repair remains bounded and retains facts, words, action intent and existing content guards.

Migration 13 is a JSON-contract version fence only, after a consistent pre-upgrade snapshot; it does not rewrite stored rows. Older applications reject v13. Application rollback therefore requires the matching pre-upgrade data snapshot; preserve the complete current data directory and external attempt ledger first. Migration integrity, old row preservation, new draft persistence and failure paths are covered separately from real Docker rendering and browser tests.
