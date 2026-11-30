# Sandbox dependencies

The base image is Microsoft Playwright v1.64.1-noble, pinned to manifest digest `sha256:7852dc5a7d72f5fe458a597d690f6c42fbc8e9e26ddfa95f8e6ef552558d9bbf`.

`seccomp-upstream.json` is unmodified from Microsoft Playwright v1.64.1, `utils/docker/seccomp_profile.json`, Apache-2.0. SHA-256: `cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849`. Source: https://github.com/microsoft/playwright/blob/v1.64.1/utils/docker/seccomp_profile.json . License: https://github.com/microsoft/playwright/blob/v1.64.1/LICENSE .

`seccomp.json` adds only an unconditional chroot syscall entry: dropping ALL outer capabilities makes the upstream CAP_SYS_CHROOT-conditional rule deny Chromium's chroot inside its private user namespace. The kernel still enforces nonroot/capability checks in the outer namespace. The default-deny policy, cap-drop ALL, no-new-privileges, and namespace restrictions remain in force. No `seccomp=unconfined`, `--no-sandbox` or `SYS_ADMIN` fallback. Remove this adaptation when an upstream profile supports the same cap-drop ALL configuration without it.

The build copies the project's installed `playwright-core` package including its license into a narrowly scoped temporary build context. It never includes application settings, data, credentials or the whole workspace.

For the vendored source profiles, unmodified copies of the package's [Apache-2.0 license](licenses/Playwright-LICENSE.txt) and [NOTICE](licenses/Playwright-NOTICE.txt) are also retained in this repository (verified against playwright-core 1.64.1 on 2026-10-24).
