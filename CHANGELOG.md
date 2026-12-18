# Changelog

All notable changes to the AI Badger VS Code extension are documented here.

## [Unreleased]

## [0.1.12] - 2026-12-18

- Show the save review action in Source Control for single-repository workspaces.

## [0.1.11] - 2026-12-17

- Added options to save review prompts and Deep Review context to Downloads
  for attachment to an AI chat.

## [0.1.10] - 2026-12-13

- Improved selected-change reviews with more efficient Git-root lookup and
  review file handling.

## [0.1.9] - 2026-11-23

- **Copy Files for AI** now gives more detail when size limits exclude files
  and offers a retry with higher limits.
- Copied review requests now warn when the context budget limits tracked
  files to diffs or untracked files to paths.
- Updated the development test runner to Mocha 12.0.3.

## [0.1.8] - 2026-11-13

- Deep Review now offers a **Broader context** preset for changes whose effects
  may extend across files. Select it to ask the AI to investigate relevant
  unchanged code and request additional context that could reveal regressions.
  The added guidance remains editable, and selecting **Standard** removes it.
- Review requests now identify selected untracked additions as review targets
  and ask the AI to review untracked and unstaged contents without treating
  staging or commit status alone as a finding.

## [0.1.7] - 2026-10-28

### Ask and file copying

- File Ask prompts now include selected source contents, including unsaved
  editor changes, with a 500 KiB per-file limit and a 1 MiB prompt limit.
  Binary files use metadata, and size exclusions are listed in the prompt.
- Fixed file-copy notifications to report how many files were actually copied
  and warn when size limits exclude contents.

### ChatGPT compatibility

- Fixed ChatGPT responses containing multiple space-separated `FILE:` references
  being treated as one selector. Ask and Deep Review now normalize these into
  separate lines while preserving spaces in paths, Markdown escapes, and
  backslashes for Badger to resolve.

### macOS attachments

- Added macOS Explorer actions to copy one or more images (PNG, JPEG, WebP,
  GIF) or attachments (PDF, ZIP, DOCX, PPTX, XLSX) for pasting into AI chats.
  Each action copies supported files in its category and warns about skipped
  items. Existing formatted-text copying remains available.

### Windows CLI discovery

- Discover the default Windows Badger CLI installation when it is missing
  from PATH, while respecting explicitly configured executable paths.

## [0.1.6] - 2026-10-22

- Improved oversized review messages with instructions to select fewer changed
  files in Source Control and use **AI Badger: Copy Selected Changes for Review**.
- Documented how to split large reviews into smaller selections and clarified
  that failed reviews leave the clipboard unchanged.

## [0.1.5] - 2026-09-30

- Clarified that direct file copying and Git review work without the optional
  Badger CLI, and repositioned the CLI for Deep Review and guided Ask workflows.
- Improved onboarding, support links, and handoff guide accessibility; added a
  review-context reference.
- Fixed VSIX license path validation.

## [0.1.4] - 2026-09-29

- Added copied payload sizes to Ask prompts, requested code, supplemental
  Deep Review context, and workspace review requests.
- Clarified that copied review requests should be pasted into an AI chat.

## [0.1.3] - 2026-09-03

- Updated direct review prompts to request a brief, directional recommendation
  for each finding while still requiring a clear no-issues statement and
  forbidding detailed patches unless asked.

## [0.1.2] - 2026-08-27

- Added documented Quick Review and Deep Review workflow walkthroughs with
  updated review-first product guidance.

## [0.1.1] - 2026-08-26

- Added basename-derived `[REPOSITORY: <label>]` markers to direct and
  workspace review payloads while preserving Deep Review's verbatim Badger
  output.
- Improved direct review handling for untracked changes by including eligible
  working-tree content while excluding sensitive paths without reading them.
- Expanded direct and workspace review limits to 512 KiB per request and 64 KiB
  per optional file.
- Added copied payload sizes to file-copy, direct-review, and Deep Review
  success notifications.

## [0.1.0] - 2026-08-14

- Refreshed the extension's review-first Marketplace description and product
  branding for the `0.1.0` release.
- Added theme-aware light and dark icons for Copy, Two-Step Copy, repository
  review, workspace review, and Deep Review actions.
- Updated the Ask and Deep Review panels to use the transparent AI Badger logo
  and label the detected local executable version as **Badger CLI**.

## [0.0.4] - 2026-08-11

- Added **AI Badger: Copy Workspace Changes for Review** to the Command Palette and aggregate Source Control **Changes** title. It atomically copies every changed open Git repository in one repository-qualified, CLI-free request, with deterministic duplicate-name labels and fair optional-context budgeting.
- Added functional repository-level **AI Badger: Deep Review**. It reuses the Ask-branded guidance panel, requests a topology-aware review prompt from a compatible local Badger CLI only after explicit Copy, and supports optional selector-only continuation.
- Deep Review requires capabilities first released in Badger `v0.4.0`; compatibility remains capability-based rather than enforced by a hard runtime version gate.
- Added direct-review actions to repository controls and the Changes group, including single-repository fallback behavior when VS Code flattens repository rows. Actions remain Git-scoped, clipboard-first, privacy-aware, and subject to the 256 KiB total / 32 KiB per-file review limits.
- Added **AI Badger: Copy Selected Changes for Review** to Git Source Control file context menus. It copies a CLI-free, selected-file code-review request with the complete Git diff and policy-approved optional full-file context (256 KiB total, 32 KiB per file). Multi-file Source Control selections are included via the SCM rest-argument contract.
- Binary file contents and encoded Git binary patch bodies are excluded from review payloads. Existing selected binaries receive path, change-kind, and inferred-type metadata under `[ADDITIONAL CONTEXT]`; deleted binaries rely on Git's compact deletion summary.

## [0.0.3] - 2026-07-30

- Made direct file copying an immediate, CLI-free action with no follow-up question dialog.
- Promoted **Copy File for AI** and **Copy Selected Files for AI** in file context menus.
- Clarified the final handoff with **Requested code copied** messaging and removed the obsolete “Coming soon” badge.
- Added a product screenshot and documented the distinction between quick file copying and smart Badger context.

## [0.0.2] - 2026-07-29

- Revamped the Marketplace README with clearer benefits, installation steps, workflow guidance, and privacy information.

## [0.0.1] - 2026-07-29

- Initial release of the AI Badger VS Code companion.
