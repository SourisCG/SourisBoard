# Changelog

All notable changes to SourisBoard are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project intends to use [Semantic Versioning](https://semver.org/) once releases exist.

No version has been released yet. The `Unreleased` section tracks the current development state and may change without notice.

## [Unreleased]

### Added

- Initial English and Spanish documentation set: README, contributing guide, security policy, changelog, architecture, getting started, development, testing, and roadmap.
- Repository checks for English/Spanish locale parity and documentation pairs.
- CI workflow for frontend lint, typecheck, locale and documentation checks, tests, build, and Rust formatting, Clippy, and tests.
- Phase 0 frontend design foundation: design tokens, shared UI components, light/dark themes, bilingual UI strings, custom titlebar shell, onboarding and workspace screens, and component tests.
- `souris-core` vault and registry primitives: vault marker, create/open/detect/move, external registry, deterministic atomic writes, and Rust tests.
