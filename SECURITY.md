# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities privately using GitHub Private
Vulnerability Reporting for this repository:

<https://github.com/xiam/manifold/security/advisories/new>

Do **not** open a public GitHub issue, pull request, or discussion for an
unpatched security vulnerability.

When submitting a report, include:

- the affected `@maquinista-dev/manifold` version (and Node/pnpm versions),
- a clear description of the issue and its impact (for example, feed sanitiser
  bypass, script/attribute injection, path traversal, or archive verification
  gap),
- minimal reproduction steps or a failing test case if available.

## Supported versions

Security fixes are prepared for the latest published release line on
<https://github.com/xiam/manifold/releases>. Because published release archives
are immutable, security fixes ship as a new versioned archive with fresh
`SHA256SUMS` and `SHA512SUMS` checksums.
