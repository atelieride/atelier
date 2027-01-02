// Which e2e a change can affect, read by `npm run e2e:affected`
// (scripts/e2e-affected.mjs → scripts/e2e-select.mjs). Our e2e launch the built app and never import its source, so
// this map is the only link between a source file and the specs that exercise it. A path no rule covers runs the
// whole suite; tests/integration/e2e-areas.test.ts fails on a spec or source file that isn't listed here.
//
// Rules are path prefixes ('dir/' or a file, or a file-name prefix like 'src/shared/redis'); the longest one wins
// across FOUNDATIONS, WIRING, CSS and SOURCES. A source file also runs the areas of the files that import it
// directly (wiring, foundations and HUBS lend none), so SOURCES only needs a file's own areas.

export const AREAS = [
  'editor', 'files', 'changes', 'scm', 'review', 'terminal', 'sessions', 'accounts', 'workspace', 'settings',
  'background', 'services', 'dictation', 'connectors', 'notifications', 'updates', 'companion', 'databases', 'iphone', 'voice', 'chat'
] as const;
export type Area = (typeof AREAS)[number];

/** Always run when anything reaches the e2e: the app starts, a terminal and a session, a file, the window, keys. */
export const SMOKE = ['essentials.spec.ts', 'window.spec.ts', 'keys.spec.ts', 'terminal-tabs.spec.ts'];

export const SPECS: Record<string, Area[]> = {
  'ask.spec.ts': ['companion', 'sessions'],
  'artifacts.spec.ts': ['background'],
  'background-inspector.spec.ts': ['background'],
  'background-work.spec.ts': ['background'],
  'background.spec.ts': ['background'],
  'bash-attribution.spec.ts': ['changes'],
  'blocks.spec.ts': ['terminal'],
  'changes-groups.spec.ts': ['changes'],
  'changes-scope.spec.ts': ['changes', 'workspace'],
  // Sync arrows in Changes: real remotes, fetch, worktrees, the narrowest panel.
  'changes-sync.spec.ts': ['changes', 'scm'],
  'claude-accounts.spec.ts': ['accounts', 'sessions'],
  'launch-flags.spec.ts': ['accounts', 'settings', 'sessions'],
  'claude-image-links.spec.ts': ['terminal', 'files'],
  // Any path in the terminal opens read-only: ⌘-hover, ⌘-click, relaunch.
  'outside-path-links.spec.ts': ['terminal', 'files'],
  'confirms-close.spec.ts': ['sessions', 'terminal', 'workspace'],
  // A row's close bubble: placement, keyboard, the copy that folds away.
  'confirms-bubble.spec.ts': ['sessions', 'terminal', 'workspace', 'settings'],
  'confirms-files.spec.ts': ['files', 'editor', 'workspace'],
  'confirms-app.spec.ts': ['workspace', 'settings'],
  'comments.spec.ts': ['review', 'editor'],
  'automations.spec.ts': ['connectors', 'sessions'],
  'connectors-list.spec.ts': ['connectors', 'settings'],
  'connectors-wiring.spec.ts': ['connectors'],
  'connectors.spec.ts': ['connectors'],
  'daemon-version.spec.ts': ['updates'],
  // The Databases view: the test Postgres started by each spec.
  'databases.spec.ts': ['databases'],
  'databases-connect.spec.ts': ['databases'],
  // Every surface's geometry at the narrowest sizes and a wide one (tests/e2e/layout.ts).
  'databases-layout.spec.ts': ['databases'],
  // Table tabs in the strip, split view, pop-outs, a restart.
  'databases-tabs.spec.ts': ['databases', 'workspace'],
  // Spaces: each space's strip, its empty state, a split, a relaunch.
  'spaces.spec.ts': ['workspace', 'databases', 'sessions'],
  // Hiding the sidebar: the activity bar, View › Sidebar, the palette, a reload.
  'hide-sidebar.spec.ts': ['workspace', 'sessions', 'files'],
  // The Sidebar and the Second sidebar: today's layout by default, views in either, tabs, spaces, swap, narrow.
  'side-views.spec.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  // Dragging a view's icon or tab between the sidebars: chip, caret, glow, refusal, cancel, the click kept.
  'side-views-drag.spec.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'dictation-settings.spec.ts': ['dictation', 'settings'],
  'dictation.spec.ts': ['dictation'],
  // Live dictation with Apple's recognizer, played by the fake speech helper: pending words, firm ones, the target.
  'dictation-live.spec.ts': ['dictation'],
  // Voice mode's view: the blob, captions, dialog options, mute, following the session; the fake speech helper, brain and
  // text-to-speech server.
  'voice.spec.ts': ['voice', 'sessions'],
  // Settings › Voice (the write-only key, the setup steps, the Mac's voice, what leaves the Mac) and the footer pill in
  // another window.
  'voice-settings.spec.ts': ['voice', 'settings'],
  // A paired phone as voice mode's ears and mouth: the takeover, the phone's chip, a drop and its resume, the phone's stop.
  'voice-phone.spec.ts': ['voice', 'iphone'],
  // The chat: a session's conversation in its terminal's place, read from the transcript the fake Claude writes.
  'chat.spec.ts': ['chat', 'sessions'],
  'chat-reading.spec.ts': ['chat'],
  // What a turn changed, opened in the review at its first file.
  'chat-changes.spec.ts': ['chat', 'review'],
  // What Settings has of the chat: its width, and what a new session shows first.
  'chat-settings.spec.ts': ['chat', 'sessions', 'settings'],
  'chat-first.spec.ts': ['chat', 'sessions'],
  // The way through a conversation by its messages: the marks beside it, the keys, what is new in it.
  'chat-ticks.spec.ts': ['chat', 'sessions'],
  // Every format Claude writes, drawn; and nothing in it that does anything by itself.
  'chat-words.spec.ts': ['chat'],
  // Claude at work: its words letter by letter, the window with what it is at, the line above the field.
  'chat-live.spec.ts': ['chat', 'sessions'],
  'chat-speed.spec.ts': ['chat'],
  // The chat's field: what is written, what Atelier adds to it, and what waits in line.
  'chat-writing.spec.ts': ['chat', 'sessions'],
  // What is given to the field that is no text: pictures, and files by their names.
  'chat-pictures.spec.ts': ['chat', 'files'],
  // What the field offers as it is written in, and what becomes of a command.
  'chat-commands.spec.ts': ['chat', 'sessions'],
  // How much Claude does without asking, told and changed in the field.
  'chat-mode.spec.ts': ['chat', 'sessions'],
  // What stands under the conversation where there is little room for it, and what Atelier says over it.
  'chat-dock.spec.ts': ['chat', 'workspace'],
  // The terminal over the chat, for what Claude Code opens there.
  'chat-peek.spec.ts': ['chat', 'terminal', 'sessions'],
  // What Claude asks before it goes on: its card over the field, and what answers it.
  'chat-cards.spec.ts': ['chat', 'sessions'],
  // What Claude asks and its agents, answered through the app: on the line it came by, or by its key in the terminal.
  'chat-asks.spec.ts': ['chat', 'sessions'],
  // Words found in the conversation, whatever they are behind.
  'chat-find.spec.ts': ['chat', 'sessions'],
  // What a conversation names: its view among the side ones, its popover, and the way back to where it was said.
  'chat-mentioned.spec.ts': ['chat', 'sessions', 'files', 'settings'],
  // The sessions started with the chat's bridge, and those of an organization that keeps plugins out.
  'chat-loading.spec.ts': ['chat', 'sessions'],
  // A conversation whose Claude isn't there: asleep, over, or of another day.
  'chat-past.spec.ts': ['chat', 'sessions'],
  'docker.spec.ts': ['services'],
  'drop.spec.ts': ['files'],
  'early-input.spec.ts': ['terminal'],
  'error-boundary.spec.ts': ['workspace', 'editor'],
  'essentials.spec.ts': ['workspace', 'terminal', 'sessions'],
  'settings-terminal.spec.ts': ['settings'],
  'session-states.spec.ts': ['sessions'],
  'files-and-links.spec.ts': ['files', 'editor', 'terminal'],
  'changes-attribution.spec.ts': ['changes'],
  'services.spec.ts': ['background'],
  'osc8-links.spec.ts': ['terminal'],
  'terminal-tabs.spec.ts': ['workspace', 'editor', 'files'],
  'file-editing.spec.ts': ['editor', 'files'],
  'fast-open.spec.ts': ['files'],
  'files-details.spec.ts': ['files'],
  'find-in-files.spec.ts': ['files'],
  'find-in-files-editor.spec.ts': ['files', 'editor'],
  'find-in-files-limits.spec.ts': ['files'],
  'find-replace.spec.ts': ['editor'],
  'terminal-find.spec.ts': ['terminal', 'editor'],
  'diff-ruler.spec.ts': ['editor'],
  'focus-return.spec.ts': ['workspace'],
  'folder-session.spec.ts': ['sessions', 'files'],
  'folders.spec.ts': ['files', 'sessions', 'workspace'],
  'foreground-pipeline.spec.ts': ['terminal'],
  'git-branches.spec.ts': ['scm'],
  'git-commit-all.spec.ts': ['changes'],
  'git-commit.spec.ts': ['changes'],
  'git-discard.spec.ts': ['changes'],
  'git-message.spec.ts': ['changes'],
  'git-readonly.spec.ts': ['changes', 'scm', 'settings'],
  'git-staging.spec.ts': ['changes'],
  'git-stash.spec.ts': ['scm'],
  'git-sync.spec.ts': ['scm'],
  'idle-work.spec.ts': ['sessions', 'changes'],
  'inbox.spec.ts': ['sessions'],
  // The launch animation: the first window's plates into the columns or the Welcome mark, skip, off, reload, hold.
  'intro.spec.ts': ['workspace'],
  'quiet-sidebar.spec.ts': ['sessions', 'workspace'],
  // Session avatars off.
  'session-avatars.spec.ts': ['sessions', 'settings', 'workspace'],
  'narrow-layouts.spec.ts': ['sessions', 'background', 'workspace', 'changes'],
  'keys.spec.ts': ['terminal', 'workspace'],
  'language-mode.spec.ts': ['editor'],
  'limit-pause.spec.ts': ['sessions', 'settings', 'notifications'],
  'links-mouse.spec.ts': ['terminal'],
  'markdown-preview.spec.ts': ['editor', 'sessions'],
  'json-navigation.spec.ts': ['editor'],
  'csv-viewer.spec.ts': ['editor'],
  'interrupt-panels-images.spec.ts': ['sessions', 'workspace', 'files', 'notifications'],
  'change-navigation.spec.ts': ['changes', 'files', 'terminal', 'notifications'],
  'motion-budget.spec.ts': ['workspace', 'sessions'],
  'name-tips.spec.ts': ['sessions', 'workspace'],
  'no-real-claude.spec.ts': ['terminal'],
  'notifications.spec.ts': ['notifications', 'sessions'],
  'jira.spec.ts': ['connectors', 'settings'],
  'notion.spec.ts': ['connectors', 'settings'],
  'one-bar-header.spec.ts': ['workspace', 'accounts'],
  'open-any-file.spec.ts': ['files'],
  'palette-wrap.spec.ts': ['workspace'],
  'pins.spec.ts': ['sessions'],
  // Sidebar rows dragged into your own order (Move Up/Down too), inside workspaces and activities.
  'row-order.spec.ts': ['sessions', 'workspace'],
  'shelf.spec.ts': ['sessions', 'files', 'workspace'],
  'popout.spec.ts': ['workspace'],
  'window-title.spec.ts': ['sessions', 'workspace'],
  'ports.spec.ts': ['background'],
  'pr.spec.ts': ['scm'],
  'preview-tabs.spec.ts': ['files'],
  'profiles.spec.ts': ['terminal', 'settings'],
  'reattach-size.spec.ts': ['terminal'],
  'terminal-resize.spec.ts': ['terminal'],
  // xterm's cells change size by themselves (the WebGL renderer gone, another display density): fitted again, once,
  // and after a phone's size.
  'terminal-cells.spec.ts': ['terminal', 'iphone'],
  // Only the terminals on screen hold a WebGL renderer.
  'terminal-webgl.spec.ts': ['terminal'],
  'screen-resync.spec.ts': ['terminal'],
  'redis.spec.ts': ['services'],
  'remote.spec.ts': ['connectors'],
  'rename-here.spec.ts': ['sessions'],
  'resume-history.spec.ts': ['sessions'],
  'said.spec.ts': ['sessions'],
  'resume-pins.spec.ts': ['sessions'],
  // A session at rest ends its processes and stays in its place; an atelierd restart leaves every one so.
  'sleep.spec.ts': ['sessions', 'terminal'],
  'resume-all.spec.ts': ['sessions'],
  'resume-keeps-task.spec.ts': ['sessions', 'connectors'],
  'close-sessions.spec.ts': ['sessions', 'workspace'],
  'keep-closed-sessions.spec.ts': ['sessions', 'settings'],
  'review.spec.ts': ['review'],
  'send-selection.spec.ts': ['terminal', 'review'],
  'scheduled-prompts.spec.ts': ['sessions'],
  'session-coalitions.spec.ts': ['updates', 'terminal'],
  'session-names.spec.ts': ['sessions'],
  'session-panel.spec.ts': ['sessions'],
  // Context usage: the sheet, its ways in, a fake claude -p answering the control protocol.
  'context-usage.spec.ts': ['sessions'],
  'recap.spec.ts': ['sessions'],
  'session-restart.spec.ts': ['sessions'],
  'settings-preview-dock.spec.ts': ['settings'],
  'optional-views.spec.ts': ['settings', 'services', 'connectors'],
  'move-window.spec.ts': ['workspace', 'files', 'terminal'],
  'move-across.spec.ts': ['workspace', 'files', 'terminal', 'sessions'],
  'shell-env-auto.spec.ts': ['terminal'],
  'scm-all.spec.ts': ['scm'],
  // Repositories found deeper and inside others, Files and Source Control following the disk, the depth setting.
  'repo-discovery.spec.ts': ['scm', 'files', 'changes', 'settings'],
  'hidden-repos.spec.ts': ['scm', 'changes', 'settings'],
  'source-control-fetch.spec.ts': ['scm', 'changes'],
  'source-control.spec.ts': ['scm'],
  'split-focus.spec.ts': ['workspace'],
  'split-grid.spec.ts': ['workspace'],
  'split-layout.spec.ts': ['workspace'],
  'split.spec.ts': ['workspace'],
  'workspaces.spec.ts': ['workspace', 'sessions'],
  'ws-activities.spec.ts': ['workspace', 'sessions'],
  'starting.spec.ts': ['sessions'],
  'states.spec.ts': ['sessions'],
  'claude-signals.spec.ts': ['sessions'],
  'tab-strip.spec.ts': ['workspace'],
  // The in-app transitions: the sidebar's selection gliding, the tab crown's move, the content rising or sliding in.
  'transitions.spec.ts': ['workspace', 'sessions'],
  'tasks.spec.ts': ['connectors'],
  'tree-git.spec.ts': ['files', 'changes'],
  'tray.spec.ts': ['notifications'],
  'triggers.spec.ts': ['notifications'],
  'untitled.spec.ts': ['editor'],
  'updates.spec.ts': ['updates'],
  'usage-config-dir.spec.ts': ['accounts'],
  'whats-new.spec.ts': ['workspace', 'updates'],
  'video.spec.ts': ['files', 'editor'],
  'wheel.spec.ts': ['terminal'],
  'themes.spec.ts': ['settings', 'workspace', 'terminal'],
  'project-color.spec.ts': ['settings', 'workspace'],
  'project-settings.spec.ts': ['settings', 'workspace', 'sessions'],
  // A session's own worktree, its set-up, Land and the worktree's removal.
  'own-worktree.spec.ts': ['sessions', 'changes', 'scm'],
  // iPhone access through the test relay and a fake phone: Settings › iPhone, pairing, a phone typing, the marks.
  'iphone-remote.spec.ts': ['iphone', 'settings', 'terminal'],
  // What the sidebar shows, on the phone: layouts, actions on rows, push notifications.
  'iphone-sidebar.spec.ts': ['iphone', 'sessions', 'workspace', 'notifications'],
  // Workspaces and activities from the phone: made, renamed, a row moved in, a closed window opened for a change.
  'iphone-places.spec.ts': ['iphone', 'workspace'],
  // Closing workspaces and activities from the phone, and the project windows themselves: opened, closed, kept or stopped.
  'iphone-windows.spec.ts': ['iphone', 'workspace', 'sessions'],
  // A terminal a phone has open, in the window: clipped in its pane, shown again without a flash, the badges, the pill.
  'iphone-terminal.spec.ts': ['iphone', 'terminal', 'workspace'],
  // The pairing sheet and Settings › iPhone at the keyboard: commands, Esc, the relay field, Forget All, two windows.
  'iphone-sheet.spec.ts': ['iphone', 'settings'],
  // A Claude session's conversation on the phone: followed, a prompt typed in, a dialog answered; the window's size kept.
  'iphone-conversation.spec.ts': ['iphone', 'sessions', 'terminal'],
  // A session's changes on the phone: counts in the state, the files with their session, one file's hunks, gone once committed.
  'iphone-changes.spec.ts': ['iphone', 'changes', 'sessions'],
  'terminal-font.spec.ts': ['settings', 'terminal'],
  'window.spec.ts': ['workspace'],
  'word-wrap.spec.ts': ['editor', 'settings'],
  'worktrees.spec.ts': ['changes', 'sessions']
};

/** Run everything: what every spec stands on (the daemon, the build, the window, the test run itself). */
export const FOUNDATIONS = [
  'src/daemon/', 'native/', 'package-lock.json', 'electron.vite.', 'playwright.config.ts', 'tsconfig',
  'scripts/build-pty-host.mjs', 'scripts/build-bridge.mjs', 'scripts/fix-node-pty.mjs',
  'src/renderer/main.tsx', 'src/renderer/index.html', 'src/renderer/global.d.ts', 'src/renderer/kbd.ts',
  'src/renderer/components/ContextMenu.tsx', 'src/renderer/components/ErrorBoundary.tsx',
  'src/shared/protocol.ts', 'src/shared/version.ts', 'src/shared/daemon-build.ts', 'src/shared/daemon-errors.ts', 'src/shared/paths.node.ts', 'src/shared/hook-paths.ts', 'src/shared/shell-kind.ts',
  'src/shared/windows-pty.ts',
  'src/shared/platform.ts', 'src/shared/paths.ts', 'src/shared/env.ts', 'src/main/cpath.ts', 'src/main/window-scope.ts',
  'src/main/daemon-', 'src/main/runtime-copy.ts', 'src/main/security.ts', 'src/main/hidden-windows.ts',
  'tests/setup-env.ts', 'tests/support/global-', 'tests/support/temp-root.ts',
  'tests/support/stop-daemons.ts', 'tests/support/e2e-lock.ts', 'tests/support/full-green'
];

/**
 * Edited additively by nearly every feature (an IPC handler, a schema, a setting, a string, a menu item, a view
 * mounted): smoke only, the areas come from the rest of the change. Wiring alone runs everything.
 */
export const WIRING = [
  'src/main/index.ts', 'src/main/ipc-schemas.ts', 'src/main/path-schemas.ts', 'src/main/dev-env.ts', 'src/main/menu.ts', 'src/main/menu.template.json', 'src/main/menu-state.ts', 'src/main/windows-menu-host.ts', 'src/shared/windows-menu.ts',
  'src/preload/', 'src/shared/api.ts', 'src/shared/settings.ts', 'src/shared/menu-spec.ts', 'src/shared/keys.ts', 'src/shared/accelerators.ts',
  'src/renderer/store.ts', 'src/renderer/App.tsx', 'src/renderer/selectors.ts', 'src/renderer/i18n/',
  'src/renderer/menus.ts', 'src/renderer/menu-model.ts', 'src/renderer/shortcuts.ts',
  'src/renderer/components/Icon.tsx', 'src/renderer/icons/',
  // Features add a fake or a test variable here; a broken one fails the smoke specs.
  'tests/e2e/env.ts'
];

/**
 * Wiring whose strings specs look for (getByText, role names): the specs that mention a changed or removed string run
 * too (scripts/e2e-select.mjs removedStrings).
 */
export const STRICT_WIRING = ['src/renderer/i18n/'];

/**
 * Files that import most of the app: a file they import doesn't take their areas (the walk up the importers stops
 * there; see scripts/e2e-select.mjs importerAreas).
 */
export const HUBS = ['src/renderer/components/Palette.tsx', 'src/renderer/components/PopoutWindow.tsx'];

/** package.json fields the app reads (version, name, entry): What's New and About show the version. */
export const PKG_AREAS: Area[] = ['updates', 'workspace'];

/** Styles: no area by themselves (CSS only → smoke + CSS_AREAS). */
export const CSS = ['src/renderer/styles.ts', 'src/renderer/theme.css', 'src/renderer/themes.css', 'src/renderer/themes-docsy.css', 'src/renderer/layout.css', 'src/renderer/markdown.css', 'src/renderer/json.css', 'src/renderer/csv.css', 'src/renderer/schedule.css', 'src/renderer/motion.css'];
export const CSS_AREAS: Area[] = ['workspace'];

/** No app e2e: their own tests (site, demo, unit, release scripts, packaging) or no code at all. */
export const IGNORED = [
  'site/', 'LICENSE', 'README.md', 'CLAUDE.md', '.claude/', 'CONTRIBUTING.md', 'SECURITY.md', 'tests/e2e/areas.ts', '.github/', 'src/demo/', 'vite.demo.config.ts', 'tests/integration/', 'vitest.config.ts',
  'playwright.manual.config.ts', 'tests/e2e/site-shots/', 'electron-builder.yml', 'build/', 'assets/licenses/',
  // Recordings only unit tests read, and the script that writes the screens.
  'tests/fixtures/claude-2.1.358/', 'tests/fixtures/claude-panels.txt', 'tests/fixtures/claude-starts.txt', 'tests/fixtures/chat/', 'scripts/claude-capture-fixtures.mjs',
  // Beside the real Claude Code, by hand.
  'tests/claude/',
  '.gitignore', '.nvmrc', 'scripts/after-pack.cjs', 'scripts/build-whisper.mjs', 'scripts/create-signing-cert.sh',
  'scripts/changelog-leaks.mjs', 'scripts/dmg-layout.mjs', 'scripts/e2e-', 'scripts/helper-hash.mjs', 'scripts/make-feed.mjs', 'scripts/public-tree.mjs', 'scripts/release',
  'scripts/render-', 'scripts/sign-', 'scripts/update-app.mjs', 'scripts/win/'
];

export const SOURCES: Record<string, Area[]> = {
  // Ask companion: its pure rules (the phones' conversation view reads transcripts with them too), main's runs and
  // threads, the renderer's state and panel.
  'src/shared/companion/': ['companion', 'iphone'],
  'src/main/companion/': ['companion'],
  // The transcript's incremental JSONL reader, shared by Ask and the phones' conversation view.
  'src/main/transcript-lines.ts': ['companion', 'iphone'],
  // The phones' conversation view: the transcript read as numbered entries.
  'src/shared/conversation/': ['iphone', 'chat'],
  'src/shared/chat/': ['chat'],
  'src/main/chat/': ['chat'],
  // The conversations its specs write, and the texts they show.
  'tests/support/chat-': ['chat'],
  'tests/support/fake-event.ts': ['chat'],
  // iPhone access: Noise, pairing, the relay link, the phones' channels and their terminals; the renderer's Settings ›
  // iPhone, pairing sheet, pill, badges and size note; the test relay and the fake phone the spec drives them with.
  'src/main/remote/': ['iphone', 'terminal', 'sessions', 'settings'],
  'src/main/session-control/': ['iphone', 'voice'],
  'src/renderer/iphone/': ['iphone'],
  // A phone's changes to the places go through the workspaces' own store actions.
  'src/renderer/iphone/phone-places': ['iphone', 'workspace'],
  'tests/support/test-relay.ts': ['iphone'],
  'tests/support/fake-phone.ts': ['iphone'],
  'src/shared/remote.ts': ['iphone', 'settings'],
  'src/renderer/companion/': ['companion'],
  'src/renderer/components/companion/': ['companion'],
  // Renderer: folders
  'src/renderer/editor/': ['editor'],
  'src/renderer/markdown/': ['editor'],
  'src/renderer/markdown-commands.ts': ['editor'],
  'src/renderer/markdown-views.ts': ['editor'],
  'src/renderer/json/': ['editor'],
  'src/renderer/json-targets.ts': ['editor'],
  'src/renderer/csv/': ['editor'],
  'src/renderer/csv-targets.ts': ['editor'],
  'src/renderer/scm/': ['scm', 'changes'],
  'src/renderer/git/': ['changes', 'scm'],
  'src/renderer/terminal/': ['terminal'],
  // Behind its session's chat it is hidden, and has no keyboard.
  'src/renderer/terminal/TerminalView.tsx': ['terminal', 'chat'],
  'src/renderer/dictation/': ['dictation'],
  'src/renderer/voice/': ['voice'],
  'src/renderer/chat/': ['chat'],
  'src/renderer/docker/': ['services'],
  // The Databases inspector draws its JSON fields with Redis's JsonView (its folds keep the keyboard).
  'src/renderer/redis/': ['services', 'databases'],
  'src/renderer/databases/': ['databases'],
  // The view's own stylesheet: its specs check the layout at every width.
  'src/renderer/databases.css': ['databases'],
  // The table tabs' rules in the strip, loaded with the first paint.
  'src/renderer/databases-tabs.css': ['databases', 'workspace'],
  'src/renderer/ghost/': ['workspace'],
  'src/renderer/ghost.html': ['workspace'],
  'src/renderer/components/background/': ['background'],
  'src/renderer/confirms/': ['sessions', 'terminal', 'files', 'settings', 'workspace'],
  // Renderer: files at the root
  'src/renderer/accounts.ts': ['accounts'],
  'src/renderer/launch-flags.ts': ['accounts', 'settings'],
  'src/renderer/attention-nav.ts': ['sessions'],
  'src/renderer/avatar.ts': ['sessions'],
  'src/renderer/background-': ['background'],
  'src/renderer/baseline.ts': ['changes', 'editor'],
  'src/renderer/brand.ts': ['workspace'],
  'src/renderer/change-targets.ts': ['changes', 'editor'],
  'src/renderer/changes': ['changes'],
  // Changes' Show (this workspace, activity, session): the workspaces' specs exercise it too.
  'src/renderer/changes-scope.ts': ['changes', 'workspace'],
  'src/renderer/use-changes-scope.ts': ['changes', 'workspace'],
  'src/renderer/chime.ts': ['notifications'],
  'src/renderer/clipboard.ts': ['terminal', 'editor', 'files', 'companion'],
  'src/renderer/comment-targets.ts': ['review'],
  'src/renderer/comments.ts': ['review'],
  'src/renderer/connector': ['connectors'],
  'src/renderer/contrast.ts': ['workspace'],
  'src/renderer/cron-view.ts': ['background'],
  'src/renderer/daemon-notice.ts': ['updates', 'background'],
  'src/renderer/dock-target.ts': ['workspace'],
  'src/renderer/error-report.ts': ['workspace'],
  // The git sheets, the chat.
  'src/renderer/late.tsx': ['scm', 'chat'],
  'src/renderer/external.ts': ['files'],
  'src/renderer/file-drop.ts': ['files'],
  'src/renderer/folders.ts': ['sessions', 'files'],
  // Which of the window's folders holds a path, and its path inside it: files, mentions, the cwd chip, Find in Files.
  'src/renderer/folder-rel.ts': ['files', 'sessions', 'editor'],
  // The chip of the extra folder a row, result or repository lives in.
  'src/renderer/folder-chip.ts': ['files', 'sessions', 'workspace'],
  'src/renderer/fonts.ts': ['workspace'],
  // Poppins for the Docsy themes, fetched when a theme asks for it.
  'src/renderer/fonts-poppins.ts': ['settings', 'workspace'],
  'src/renderer/hidden-tabs.ts': ['workspace'],
  'src/renderer/history.ts': ['sessions'],
  'src/renderer/inbox.ts': ['sessions'],
  'src/renderer/lang-overrides.ts': ['editor'],
  'src/renderer/last-message.ts': ['sessions'],
  'src/renderer/launch.ts': ['sessions', 'terminal'],
  'src/renderer/layout-store.ts': ['workspace'],
  'src/renderer/log-expand.ts': ['background'],
  'src/renderer/mention.ts': ['editor', 'sessions'],
  'src/renderer/minute.ts': ['sessions'],
  'src/renderer/motion.ts': ['workspace', 'sessions'],
  'src/renderer/motion-geometry.ts': ['workspace', 'sessions'],
  'src/renderer/intro.ts': ['workspace'],
  'src/renderer/transitions.ts': ['workspace', 'sessions'],
  'src/renderer/names.ts': ['sessions'],
  'src/renderer/jira-view.ts': ['connectors', 'settings'],
  'src/renderer/notion-view.ts': ['connectors'],
  'src/renderer/notes.ts': ['notifications'],
  'src/renderer/on-screen.ts': ['notifications', 'workspace'],
  'src/renderer/tray-copy.ts': ['notifications', 'settings'],
  'src/renderer/open-paths.ts': ['files'],
  'src/renderer/palette-query.ts': ['workspace'],
  'src/renderer/pointer-hover.ts': ['workspace', 'scm'],
  // Split view panes: pane-focus.ts, pane-place.ts, pane-area.ts.
  'src/renderer/pane-': ['workspace'],
  'src/renderer/panels.ts': ['workspace'],
  'src/renderer/pins.ts': ['sessions'],
  // The sidebar's own order: manual orders, bands, moves.
  'src/renderer/row-order.ts': ['sessions', 'workspace'],
  // A row's reorder drag: the dragged id, the caret, a list's drop.
  'src/renderer/reorder-drag.ts': ['sessions', 'workspace'],
  'src/renderer/row-fit.ts': ['sessions'],
  'src/renderer/panel-drawn.ts': ['workspace', 'changes'],
  'src/renderer/sidebar-hidden.ts': ['workspace'],
  'src/renderer/shelf': ['sessions', 'workspace'],
  'src/renderer/popout-': ['workspace'],
  'src/renderer/window-title.ts': ['sessions', 'workspace'],
  'src/renderer/move-window.ts': ['workspace', 'files', 'terminal'],
  // A Claude session, a workspace or an activity moving to another window: the parcel, both ends, the question.
  'src/renderer/move-parcel.ts': ['workspace', 'files', 'terminal'],
  'src/renderer/move-across.ts': ['workspace', 'files', 'terminal'],
  'src/renderer/move-copy.ts': ['workspace'],
  'src/renderer/components/MoveSheet.tsx': ['workspace'],
  'src/renderer/terminal-left.ts': ['terminal', 'workspace'],
  'src/renderer/popover-place.ts': ['background'],
  'src/renderer/pr-view.ts': ['scm'],
  'src/renderer/profiles.ts': ['terminal', 'settings'],
  'src/renderer/radio.ts': ['settings'],
  'src/renderer/recent.ts': ['workspace', 'files'],
  'src/renderer/remote.ts': ['connectors'],
  'src/renderer/reveal.ts': ['files', 'terminal'],
  'src/renderer/review': ['review'],
  'src/renderer/ring.ts': ['sessions'],
  'src/renderer/same-as-last.ts': ['sessions', 'background'],
  'src/renderer/seen.ts': ['sessions'],
  'src/renderer/send-selection.ts': ['terminal', 'review'],
  'src/renderer/session-panel.ts': ['sessions'],
  'src/renderer/sleep': ['sessions'],
  'src/renderer/session-restart.ts': ['sessions'],
  'src/renderer/restart-actions.ts': ['sessions'],
  'src/renderer/restart.css': ['sessions'],
  'src/renderer/recap': ['sessions'],
  'src/renderer/said.ts': ['sessions'],
  'src/renderer/components/RecapSheet.tsx': ['sessions'],
  'src/renderer/context-actions.ts': ['sessions'],
  'src/renderer/context-view.ts': ['sessions'],
  'src/renderer/context.css': ['sessions'],
  'src/renderer/components/ContextSheet.tsx': ['sessions'],
  'src/renderer/components/RestartChip.tsx': ['sessions'],
  'src/renderer/components/RowRestartConfirm.tsx': ['sessions'],
  'src/shared/session-restart.ts': ['sessions'],
  'src/renderer/settings-': ['settings', 'terminal'],
  'src/renderer/shell-command.ts': ['files'],
  'src/renderer/shell-env-auto.ts': ['terminal'],
  // Split view: split.ts, split-tree.ts, split-layout.ts.
  'src/renderer/split': ['workspace'],
  'src/renderer/starting.ts': ['sessions'],
  'src/renderer/storage-sync.ts': ['workspace'],
  'src/renderer/tab-': ['workspace'],
  'src/renderer/tabs-': ['workspace', 'files'],
  // Workspaces: workspaces.ts, workspaces-save.ts, workspace-view.ts, workspace-menus.ts.
  'src/renderer/workspace': ['workspace', 'sessions'],
  // Spaces: which space a tab and an activity belong to, the saved views.
  'src/renderer/spaces': ['workspace', 'sessions', 'services', 'databases', 'connectors'],
  // Side views: which container shows each view, the view in front in each.
  'src/renderer/side-view-menu.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'src/renderer/side-views.ts': ['workspace', 'sessions', 'files', 'changes', 'scm', 'settings'],
  'src/renderer/view-drag.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'src/renderer/view-drag-run.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  // The drag's own stylesheet (chip, caret, glow, the strip), loaded with view-drag-run.ts.
  'src/renderer/view-drag.css': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'src/renderer/view-drop.ts': ['workspace', 'sessions', 'files', 'changes', 'scm', 'settings'],
  'src/renderer/view-drop-zones.ts': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'src/renderer/components/Workspace': ['workspace', 'sessions'],
  // Activities inside workspaces: their sidebar group, the drop rules, their close confirm.
  'src/renderer/components/WsActivity': ['workspace', 'sessions'],
  'src/renderer/place-drop.ts': ['workspace', 'sessions'],
  'src/renderer/confirms/WsActivity': ['workspace', 'sessions'],
  'src/renderer/components/SpaceEmpty.tsx': ['workspace', 'databases', 'services', 'connectors'],
  'src/renderer/components/NewWorkspaceSheet.tsx': ['workspace', 'sessions'],
  'src/renderer/task-': ['connectors'],
  'src/renderer/automations/': ['connectors', 'sessions'],
  'src/renderer/terminal-heal.ts': ['terminal'],
  'src/renderer/tree-git.ts': ['files', 'changes'],
  'src/renderer/untitled.ts': ['editor'],
  'src/renderer/update-': ['updates'],
  'src/renderer/usage.ts': ['accounts', 'sessions'],
  'src/renderer/welcome-nav.ts': ['workspace'],
  'src/renderer/work-view.ts': ['background'],
  'src/renderer/remote-view.ts': ['sessions'],
  'src/renderer/schedule-view.ts': ['sessions'],
  'src/renderer/schedules.ts': ['sessions'],
  // Settings › Claude › Claude Code compatibility.
  'src/renderer/claude-signals-view.ts': ['settings'],
  'src/renderer/worktrees.ts': ['changes', 'sessions'],
  'src/renderer/land.ts': ['scm', 'sessions'],
  'src/renderer/session-worktree.ts': ['sessions', 'scm'],
  'src/renderer/sync.ts': ['changes'],
  // Renderer: components
  'src/renderer/components/AccountChip.tsx': ['accounts'],
  'src/renderer/components/AccountsSettings.tsx': ['accounts', 'settings'],
  'src/renderer/components/LaunchFlags.tsx': ['accounts', 'settings'],
  'src/renderer/components/ClaudeCompatibility.tsx': ['settings'],
  // Its Source Control dot follows Changes' ↓ (changes-sync).
  'src/renderer/components/ActivityBar.tsx': ['workspace', 'changes'],
  'src/renderer/components/AsleepNote.tsx': ['sessions'],
  'src/renderer/components/Avatar.tsx': ['sessions'],
  // Session avatars off: tabs, pane headers, the session bar.
  'src/renderer/components/SessionTile.tsx': ['sessions', 'workspace'],
  'src/renderer/components/BackgroundPopover.tsx': ['background'],
  // Scheduled prompts.
  'src/renderer/components/PromptChip.tsx': ['sessions'],
  'src/renderer/components/ScheduleCountdown.tsx': ['sessions'],
  'src/renderer/components/SchedulePopover.tsx': ['sessions'],
  'src/renderer/components/ScheduleSheet.tsx': ['sessions'],
  'src/renderer/components/bg-shared.ts': ['background'],
  'src/renderer/components/ChangesPanel.tsx': ['changes'],
  'src/renderer/components/ChangesFilters.tsx': ['changes', 'workspace'],
  'src/renderer/components/CleanState.tsx': ['changes'],
  'src/renderer/components/SyncCounts.tsx': ['changes'],
  'src/renderer/components/CheckedFiles.tsx': ['changes'],
  'src/renderer/components/CommentThread.tsx': ['review'],
  'src/renderer/components/Connectors.tsx': ['connectors'],
  'src/renderer/components/ConnectorsBack.tsx': ['connectors'],
  'src/renderer/components/ContextRing.tsx': ['sessions'],
  'src/renderer/components/CwdChip.tsx': ['terminal', 'sessions'],
  'src/renderer/components/FolderChip.tsx': ['files', 'sessions', 'workspace'],
  'src/renderer/components/FolderChoiceItem.tsx': ['sessions', 'files', 'workspace', 'editor'],
  'src/renderer/components/FolderSection.tsx': ['files'],
  'src/renderer/components/FolderDropSheet.tsx': ['files'],
  'src/renderer/components/WindowFoldersChip.tsx': ['files', 'workspace'],
  'src/renderer/components/RemoveFolderSheet.tsx': ['files', 'workspace', 'sessions'],
  'src/renderer/folder-use.ts': ['files', 'workspace', 'sessions'],
  'src/renderer/folder-menus.ts': ['files'],
  'src/renderer/folders-copy.ts': ['files'],
  'src/renderer/folders.css': ['files'],
  'src/renderer/components/DropPill.tsx': ['files'],
  'src/renderer/components/FileIcon.tsx': ['files'],
  'src/renderer/components/FileTree.tsx': ['files'],
  // Files following the disk: the folders a changed path shows in are listed again.
  'src/renderer/tree-refresh.ts': ['files'],
  'src/renderer/components/FolderSheet.tsx': ['sessions', 'files'],
  'src/renderer/components/Footer.tsx': ['workspace', 'updates', 'dictation', 'databases'],
  'src/renderer/components/Header.tsx': ['workspace'],
  'src/renderer/project-color-menu.ts': ['settings', 'workspace'],
  'src/renderer/project-own.ts': ['settings'],
  'src/renderer/project-settings.css': ['settings'],
  'src/renderer/own-worktree.css': ['sessions'],
  'src/renderer/land.css': ['scm'],
  'src/renderer/components/ProjectSettingsSheet.tsx': ['settings'],
  'src/renderer/components/SettingRow.tsx': ['settings'],
  'src/renderer/components/OwnWorktreeRow.tsx': ['sessions'],
  'src/renderer/components/MenuBar.tsx': ['workspace'],
  'src/renderer/windows-menu.ts': ['workspace'],
  'src/renderer/features.ts': ['workspace'],
  'src/main/win-shell.ts': ['workspace', 'sessions'],
  'src/shared/windows-words.ts': ['workspace'],
  'src/shared/close-plan.ts': ['sessions', 'terminal'],
  'src/shared/asks.ts': ['workspace', 'files', 'settings'],
  // Find in Files: the shared matcher and filter, main's engine, the sidebar view.
  'src/shared/search': ['files'],
  'src/main/search/': ['files'],
  'src/renderer/search/': ['files'],
  // A result's file in the editor: its occurrences marked, its match selected.
  'src/renderer/editor/find-in-files-ext.ts': ['editor', 'files'],
  // The match a result selected: ⌘⇧F keeps the query that found it.
  'src/renderer/editor/result-select.ts': ['editor', 'files'],
  'src/shared/close-sessions.ts': ['sessions', 'workspace'],
  'src/renderer/components/LanguageSheet.tsx': ['editor'],
  'src/renderer/components/LogLineView.tsx': ['background'],
  'src/renderer/components/Logo.tsx': ['workspace'],
  'src/renderer/components/NewSession.tsx': ['sessions'],
  'src/renderer/components/Notes.tsx': ['notifications'],
  'src/renderer/components/NotificationCenter.tsx': ['notifications'],
  'src/renderer/components/Jira': ['connectors', 'settings'],
  'src/renderer/components/Notion': ['connectors', 'settings'],
  'src/renderer/components/OriginMarks.tsx': ['changes'],
  'src/renderer/components/OriginSheet.tsx': ['changes'],
  'src/renderer/components/Palette.tsx': ['workspace'],
  'src/renderer/components/Pane': ['workspace'],
  'src/renderer/components/Pin': ['sessions'],
  'src/renderer/components/PopoutWindow.tsx': ['workspace'],
  'src/renderer/components/PortChips.tsx': ['background'],
  'src/renderer/components/PrChip.tsx': ['scm'],
  'src/renderer/components/ProfileChip.tsx': ['terminal'],
  'src/renderer/components/RenameInput.tsx': ['sessions'],
  'src/renderer/components/Resizer.tsx': ['workspace'],
  'src/renderer/components/ResumeRow.tsx': ['sessions'],
  'src/renderer/components/ReviewView.tsx': ['review'],
  'src/renderer/components/SaveAsSheet.tsx': ['editor'],
  'src/renderer/components/Services': ['background'],
  'src/renderer/components/RemoteChip.tsx': ['sessions'],
  // The segmented control Settings and the Databases sheet share (its importers lend their own areas).
  'src/renderer/components/Segmented.tsx': ['settings'],
  'src/renderer/components/SideViewsSetting.tsx': ['settings', 'workspace', 'scm'],
  'src/renderer/components/Session': ['sessions'],
  // Settings › Connectors' pages load with their section: its specs follow the sheet.
  'src/renderer/components/Settings.tsx': ['settings', 'connectors'],
  // Settings › Keyboard's list, lazy with its section.
  'src/renderer/components/SettingsKeyboard.tsx': ['settings'],
  // The Second sidebar and the view roots both containers draw.
  'src/renderer/components/SecondSidebar.tsx': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  // The strip a dragged view is dropped on while the Second sidebar isn't on screen.
  'src/renderer/components/DockDropStrip.tsx': ['workspace', 'sessions', 'changes'],
  'src/renderer/components/ViewBadge.tsx': ['workspace', 'sessions', 'changes', 'scm'],
  'src/renderer/components/SideView.tsx': ['workspace', 'sessions', 'files', 'changes', 'scm'],
  'src/renderer/components/Sidebar.tsx': ['sessions'],
  'src/renderer/components/Shelf.tsx': ['sessions', 'workspace'],
  'src/renderer/components/StateChips.tsx': ['sessions'],
  'src/renderer/components/Tabs.tsx': ['workspace', 'files'],
  'src/renderer/components/TaskCells.tsx': ['connectors'],
  'src/renderer/components/TaskChip.tsx': ['connectors'],
  'src/renderer/components/Toast.tsx': ['workspace', 'notifications'],
  'src/renderer/components/Tooltip.tsx': ['workspace'],
  'src/renderer/components/Triggers.tsx': ['notifications'],
  'src/renderer/components/UsageMeter.tsx': ['accounts', 'sessions'],
  'src/renderer/components/Welcome.tsx': ['workspace'],
  'src/renderer/components/WhatsNew.tsx': ['workspace', 'updates'],
  // Main process
  'src/main/about.ts': ['workspace'],
  'src/main/app-log.ts': ['workspace'],
  'src/main/attachments.ts': ['terminal'],
  'src/main/terminal-sizes.ts': ['terminal'],
  'src/main/attention.ts': ['sessions'],
  'src/main/auto-update.ts': ['updates'],
  'src/main/store-': ['updates'],
  'src/main/background-': ['background'],
  'src/main/bash-attributions.ts': ['changes'],
  'src/main/claude-accounts.ts': ['accounts'],
  'src/main/claude-config.ts': ['sessions'],
  'src/main/context/': ['sessions'],
  'src/main/mcp-watch.ts': ['sessions'],
  'src/main/claude-history.ts': ['sessions'],
  'src/main/recap/': ['sessions'],
  'src/main/said/': ['sessions'],
  'src/main/clipboard-': ['terminal', 'editor', 'companion'],
  'src/main/connectors/': ['connectors'],
  'src/main/automations/': ['connectors', 'sessions'],
  'src/main/dictation/': ['dictation'],
  'src/main/speech/': ['dictation', 'voice'],
  'src/main/voice/': ['voice'],
  'src/main/dock-menu.ts': ['workspace', 'notifications'],
  'src/main/tray': ['notifications'],
  'src/main/docker/': ['services'],
  // Docker's running containers (Redis discovery) and the Keychain secret store (Databases and connectors too).
  'src/main/hub-deps.ts': ['services', 'databases', 'connectors'],
  'src/main/error-log.ts': ['workspace'],
  'src/main/fetch-scheduler.ts': ['scm'],
  'src/main/files-ipc.ts': ['files'],
  // Videos in a tab: the atelier-media: tokens and their handler.
  'src/main/media-protocol.ts': ['files', 'editor'],
  'src/renderer/editor/VideoView.tsx': ['files', 'editor'],
  'src/main/media-ipc.ts': ['files', 'editor'],
  'src/main/ask.ts': ['workspace', 'files', 'settings'],
  'src/main/close-guard.ts': ['sessions', 'workspace'],
  // What the quit waits for: the windows' stops, the phones' goodbye.
  'src/main/quit-waits.ts': ['sessions', 'workspace', 'iphone'],
  'src/main/foreground.ts': ['sessions', 'workspace'],
  'src/main/fs/': ['files', 'editor'],
  'src/main/ghost-window.ts': ['workspace'],
  'src/main/git-head.ts': ['changes', 'scm'],
  'src/main/git-hub.ts': ['changes', 'scm', 'review', 'files'],
  'src/main/held-request.ts': ['sessions'],
  'src/main/hidden-repos.ts': ['scm', 'changes'],
  'src/main/git-ops.ts': ['changes', 'scm'],
  'src/main/git/': ['changes', 'scm', 'review', 'files'],
  'src/main/github/': ['scm'],
  'src/main/grant-watch.ts': ['files'],
  'src/main/interrupt-watch.ts': ['sessions'],
  'src/main/last-sent.ts': ['sessions', 'background'],
  'src/main/links.ts': ['terminal'],
  'src/main/open-': ['files'],
  'src/main/outside-files.ts': ['files'],
  'src/main/popout': ['workspace'],
  'src/main/ports-hub.ts': ['background'],
  'src/main/pr-hub.ts': ['scm'],
  'src/main/procs/': ['background'],
  'src/main/projects.ts': ['workspace'],
  // The Redis hub's secret store type is the Databases hub's too.
  'src/main/redis/': ['services', 'databases'],
  'src/main/databases/': ['databases'],
  'src/main/scm-': ['scm'],
  'src/main/scm/': ['changes'],
  'src/main/screen-resync.ts': ['terminal'],
  'src/main/services-': ['background', 'services'],
  'src/main/settings-store.ts': ['settings'],
  'src/main/sleep.ts': ['sessions'],
  'src/main/typed-ahead.ts': ['sessions'],
  'src/main/shell-': ['files', 'terminal'],
  'src/main/shells.ts': ['terminal'],
  'src/main/tabs-': ['workspace', 'files'],
  'src/main/tear-off.ts': ['workspace'],
  'src/main/tab-mover.ts': ['workspace', 'files', 'terminal'],
  // Moving a Claude session, a workspace or an activity to another window: the parcel, its schema, the plan.
  'src/main/move-p': ['workspace', 'files', 'terminal'],
  'src/shared/move-parcel.ts': ['workspace', 'files', 'terminal'],
  'src/shared/home-window.ts': ['workspace', 'files', 'terminal'],
  'src/main/terminal-homes.ts': ['workspace', 'terminal'],
  // A window's extra folders: the rules for adding one, main's list, its IPC.
  'src/main/window-folders': ['files', 'workspace'],
  'src/main/folders-': ['files', 'workspace'],
  'src/shared/folders.ts': ['files', 'workspace'],
  // Every window and confirm feature edits it; a window that doesn't open fails the smoke specs.
  'src/main/windows.ts': ['workspace'],
  // Themes: the tokens resolved for xterm, main's window colors, the theme list and setting.
  'src/shared/theme-resolve.ts': ['terminal', 'editor', 'workspace'],
  'src/shared/themes.ts': ['settings', 'terminal', 'workspace'],
  'src/shared/intro.ts': ['settings', 'terminal', 'workspace'],
  'src/shared/project-color.ts': ['settings', 'workspace'],
  'src/shared/project-settings.ts': ['settings', 'workspace', 'sessions'],
  'src/shared/own-worktree.ts': ['sessions', 'scm'],
  'src/shared/sidebar-views.ts': ['workspace', 'sessions', 'files', 'changes', 'scm', 'settings'],
  'src/shared/themes-docsy.ts': ['settings', 'terminal', 'workspace'],
  'src/main/theme-chrome.ts': ['workspace'],
  // The app icon of Docsy's themes: themes.spec.ts reads its test log.
  'src/shared/app-icon.ts': ['settings'],
  'src/main/app-icon.ts': ['settings'],
  'src/main/app-icon-exec.ts': ['settings'],
  'src/main/raw.d.ts': ['workspace', 'chat'],
  'src/renderer/theme-source.ts': ['terminal', 'workspace'],
  'src/renderer/components/ThemePicker.tsx': ['settings'],
  'src/renderer/components/ThemeSheet.tsx': ['settings', 'workspace'],
  // Terminal font: the family, its stack, the installed fonts, the two pickers.
  'src/shared/terminal-font.ts': ['settings', 'terminal'],
  'src/renderer/terminal/installed-fonts.ts': ['settings', 'terminal'],
  'src/renderer/components/FontList.tsx': ['settings', 'terminal'],
  'src/renderer/components/FontPicker.tsx': ['settings', 'terminal'],
  'src/renderer/components/FontPopover.tsx': ['settings', 'terminal'],
  'src/renderer/components/FontSheet.tsx': ['settings', 'terminal'],
  'src/main/terminal-hub.ts': ['terminal', 'sessions'],
  'src/main/schedule-hub.ts': ['sessions'],
  'src/main/osc7.ts': ['terminal'],
  'src/main/proc-tree.ts': ['scm', 'changes'],
  'src/main/claude-bin.ts': ['scm', 'dictation'],
  'src/main/test-audio.ts': ['dictation', 'notifications'],
  'src/main/tmux/': ['background'],
  'src/main/update': ['updates'],
  'src/main/work-hub.ts': ['background'],
  'src/main/artifact-hub.ts': ['background'],
  // Shared
  'src/shared/attribution.ts': ['changes'],
  'src/shared/change-evidence.ts': ['changes'],
  'src/shared/change-rows.ts': ['changes', 'scm'],
  'src/shared/linediff.ts': ['editor', 'changes', 'scm', 'review'],
  // Same-name repositories told apart in Changes.
  'src/shared/repo-names.ts': ['changes', 'scm'],
  // Sync All, Pull All and Push All a few repositories at a time.
  'src/shared/lanes.ts': ['changes', 'scm'],
  'src/shared/automation': ['connectors', 'sessions'],
  'src/shared/background': ['background'],
  'src/shared/bash-attribution.ts': ['changes'],
  'src/shared/claude-accounts.ts': ['accounts'],
  'src/shared/claude-flags.ts': ['accounts', 'settings'],
  'src/shared/claude-config.ts': ['sessions'],
  'src/shared/context-usage.ts': ['sessions'],
  'src/shared/recap/': ['sessions'],
  'src/shared/said.ts': ['sessions'],
  'src/shared/claude-signals.ts': ['settings'],
  'src/shared/clean-path.ts': ['files'],
  'src/shared/clean-text.ts': ['connectors'],
  'src/shared/task-prompt.ts': ['connectors'],
  'src/shared/command-attribution.ts': ['changes'],
  'src/shared/command-code.ts': ['changes'],
  'src/shared/command-files.ts': ['changes'],
  'src/shared/command-kind.ts': ['changes'],
  'src/shared/command-parts.ts': ['changes'],
  'src/shared/dictation.ts': ['dictation'],
  'src/shared/speech/': ['dictation'],
  'src/shared/voice/': ['voice'],
  'src/shared/docker': ['services'],
  'src/shared/files.ts': ['files', 'editor'],
  'src/shared/fuzzy.ts': ['workspace', 'files'],
  'src/shared/git': ['changes', 'scm'],
  'src/shared/helper-hash.node.ts': ['updates'],
  'src/shared/history.ts': ['sessions'],
  'src/shared/prompt-text.ts': ['sessions', 'companion', 'iphone', 'chat'],
  'src/shared/languages.ts': ['editor'],
  'src/shared/links.ts': ['terminal'],
  'src/shared/logline.ts': ['background'],
  'src/shared/loop': ['background'],
  'src/shared/notifications.ts': ['notifications'],
  'src/shared/notion-': ['connectors'],
  'src/shared/databases': ['databases'],
  'src/shared/pg-': ['databases'],
  'src/shared/output-tail.ts': ['background'],
  'src/shared/popout.ts': ['workspace'],
  'src/shared/ports.ts': ['background'],
  'src/shared/pr.ts': ['scm'],
  'src/shared/profiles.ts': ['terminal'],
  'src/shared/readonly-command.ts': ['changes'],
  'src/shared/redis': ['services'],
  'src/shared/scm.ts': ['scm'],
  'src/shared/hidden-repos.ts': ['scm', 'changes'],
  'src/shared/services.ts': ['background'],
  'src/shared/session-name.ts': ['sessions'],
  'src/shared/session-view.ts': ['sessions'],
  'src/shared/sleep.ts': ['sessions'],
  'src/shared/session.ts': ['sessions'],
  'src/shared/limit-pause.ts': ['sessions'],
  'src/shared/scheduled-prompts.ts': ['sessions'],
  'src/shared/schedule-notices.ts': ['sessions'],
  'src/shared/drafts.ts': ['terminal', 'sessions'],
  'src/shared/shell.ts': ['terminal'],
  'src/shared/shells.ts': ['terminal'],
  'src/shared/tabs-state.ts': ['workspace', 'files'],
  // The keys of Docker, Redis and Automations tabs: pop-outs and saved states check them.
  'src/shared/view-keys.ts': ['workspace', 'services', 'connectors'],
  'src/shared/tasks.ts': ['connectors'],
  'src/shared/terminal-list.ts': ['terminal', 'sessions'],
  'src/shared/tool-calls.ts': ['changes'],
  'src/shared/transcript.ts': ['background'],
  'src/shared/artifacts.ts': ['background'],
  'src/shared/artifact-url.ts': ['background', 'chat'],
  'src/shared/triggers.ts': ['notifications'],
  'src/shared/update-': ['updates'],
  'src/shared/store-updates.ts': ['updates'],
  'src/shared/whats-new.ts': ['workspace', 'updates'],
  'src/shared/wrapped-paths.ts': ['terminal'],
  // Outside src
  'CHANGELOG.md': ['updates', 'workspace'], // What's New and Settings › About show it (WhatsNew.tsx imports it)
  'assets/bin/': ['files'],
  'assets/brand/': ['workspace']
};
