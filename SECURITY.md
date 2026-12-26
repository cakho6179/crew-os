# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability, do **not** open a public issue. Report it privately to the maintainers with reproduction steps, affected endpoint or component, and impact assessment.

## Production Hardening Defaults

- **Explicit CORS Allowlist**: Configure `CORS_ORIGINS` with comma-separated trusted origins. Wildcard `*` entries are ignored.
- **Bearer Token RBAC**: Set `AUTH_MODE=token` along with `ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, and/or `VIEWER_API_TOKEN` for non-local deployments.
- **Timing-Safe Comparisons**: Token verification hashes both values via SHA-256 and compares with `crypto.timingSafeEqual`.
- **Security Headers & Limits**: Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `X-Request-Id`, `413` body-size enforcement, and sliding-window `429` rate limiting.
- **Static SPA Serving**: Rejects null bytes, backslashes, and resolved path escapes outside `dist/`.
- **AI Provider Isolation**: Sends Gemini API keys via `x-goog-api-key` header (never URL query parameters) and validates live JSON responses before persistence.
