# Client Applications (`apps/`) — Harness Rules

All client apps are thin, contract-driven shells over the OpenAPI 3.1 platform contract (`contracts/openapi/platform-v1.openapi.json`). Keep business logic, ACL enforcement, and model orchestration in backend services.

## Shared Conventions
- Propagate W3C `traceparent` (`00-<32-hex-trace-id>-<16-hex-span-id>-01`) on every outbound request.
- Treat `POST /v1/agent/stream` (`text/event-stream` SSE) and `POST /v1/rag/query` citations as untrusted external payloads: validate shapes before rendering.
- Keep offline demo fallbacks deterministic so local UI checks, unit tests, and E2E smoke tests run without external API keys.
- Never embed cloud secrets, bearer tokens, or private API keys in client bundles.

## Web (`apps/web/`)
- Stack: React 19 + TypeScript 5.8 + Vite 6 + Vitest + Playwright (`playwright-core`) + non-root Nginx (`nginxinc/nginx-unprivileged:1.27-alpine` on port `8080`).
- Zero-warning gate: `npm run lint` runs `eslint . --max-warnings=0`; `npm run typecheck` runs `tsc -b`.
- Modals: use the native HTML `<dialog>` element opened via `.showModal()` with `closedby="any"` and a backdrop-click fallback for older engines. Do NOT add redundant `role="dialog"` or `aria-modal="true"`.
- Rendering discipline: avoid forced layout thrash and layout shifts; batch frequent streaming updates cleanly with `requestAnimationFrame` when rendering high-frequency animations, and reserve stable dimensions for timeline/metrics slots.
- Health probes: Nginx MUST expose `GET /health` (`200 ok`) and `GET /ready` (`200 ready`) with `access_log off`, strict security headers, immutable caching for hashed assets, and SPA fallback to `/index.html`.
- Keep unit tests fast and dependency-light (`apiClient.test.ts` + SSR `renderToStaticMarkup` checks). Run browser smoke tests with `tests/e2e.mjs` asserting zero `console.error`, zero `pageerror`, and zero HTTP `>= 400`.

## Android (`apps/android/`)
- Architecture: multi-module Gradle build with a Version Catalog (`gradle/libs.versions.toml`).
  - `:core` — pure Kotlin JVM module (`kotlin("jvm")`) holding immutable contracts, W3C `traceparent` generation, SSE frame parsing, and unidirectional state reducer (`reduce(state, event)`). MUST have zero Android SDK dependencies so `./gradlew :core:test --no-daemon` runs fast in pure JDK 21 CI.
  - `:app` — Jetpack Compose Material 3 shell consuming `:core`, automatically included when `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or `local.properties` (`sdk.dir`) is present.
- State management: unidirectional immutable data flow (`StateFlow` / reducer transitions), no mutable shared state across composables.
- Always commit/use the Gradle wrapper (`./gradlew`). Do not hardcode dependency versions outside `gradle/libs.versions.toml`.

## iOS (`apps/ios/`)
- Toolchain: Swift 6 (`// swift-tools-version: 6.0` in `Package.swift` for portability across Swift 6.0+ macOS/Linux runners).
- Architecture:
  - `IvaldiCore` — pure Swift 6 `Sendable` models, W3C `traceparent` builder, SSE frame parser, and unidirectional state store with zero UIKit/AppKit dependency so `swift test` runs on macOS and Linux.
  - `IvaldiIOSApp` — SwiftUI shell guarded by `#if canImport(SwiftUI)`.
- Strict concurrency: all cross-boundary models, events, and state types MUST conform to `Sendable`.
- Project generation: use declarative XcodeGen (`project.yml`). NEVER hand-edit brittle `.pbxproj` files.
- Prefer Swift 6 `Testing` (`import Testing`, `@Test`, `#expect`) in `Tests/IvaldiCoreTests` so `swift test` runs on macOS Command Line Tools, Xcode, and Linux Swift 6 toolchains.
