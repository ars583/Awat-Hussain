# Security Policy

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories instead of opening a public issue. Include reproduction steps and affected components so the report can be reviewed and fixed promptly.

## Repository Safety Rules

- Never commit `.env` files, service account keys, OAuth secrets, or private credentials. Use `.env.example` as a template.
- Do not commit unredacted customer information or proprietary third-party firmware dumps.
- Keep Firestore access rules in [`firestore.rules`](firestore.rules) strictly scoped to authenticated owners and approved administrators.
- Binary patching changes must preserve CPU reset vectors, fail-closed `UNKNOWN_ECU` blocking, and pass `npm run lint`, `npm test`, and `npm run build`.
