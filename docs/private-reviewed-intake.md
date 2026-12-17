
# Private relay for an owner-approved final master

The regular AW and Dopa commands and eligibility stay unchanged. A delivered private final master can enter through a separate review record without pretending it has an upstream public build artifact.

1. Independently confirm exact licensed materials, editorial, captions, voiced output and exported visual/technical evidence; record sources and what was actually checked. The ZIP contains only `final.mp4` and `review.json`; use the `owner-reviewed-intake/v1` schema in the intake script. The renderer/modification origin is `delivered-private-master`. No copying old project review receipts.
2. Upload the ZIP privately to the isolated Worker (exact origin wired into workflow) with a temporary ingress secret, matching SHA path and a UTC expiry shorter than 24h. Do not put the ZIP, media, download URL, or secret into GitHub.
3. The owner invokes an explicitly YouTube-only command on Issue #31: `/aw-schedule-intake aw-004-example 2027-01-08T20:00:00+09:00 <zipSHA256> <mp4SHA256>` or the corresponding `/dopa-schedule-intake`. Signing in as that user and issuing the exact command is required. Do **not** use these example IDs or placeholders.
4. Only the named main-branch GitHub Actions workflow of the verified repo/actor/series may retrieve the ZIP through an audience-scoped short-lived GitHub token. The runner verifies the ZIP and MP4 independently, runs the existing fixed-channel, duplicate and private scheduling gates, and deletes the staging entry after a verified reservation. KV TTL is a fallback. Delete is not an atomic one-time read: repeated access by the same verified workflow can occur within propagation delay or before deletion; no public read pathway exists.

The Worker is disabled unless `ENABLED=true` is explicitly set, with a dedicated KV `MEDIA` binding, its exact `ORIGIN`, and `INGRESS_TOKEN` provided privately. Do not use access logging that records Authorization values. No YouTube credential is shared with the Worker. Don't upload if relevant source or media evidence is unresolved.

## OIDC issuer outage fallback

The primary issuer and JWKS URI are pinned to GitHub's [official OIDC discovery](https://token.actions.githubusercontent.com/.well-known/openid-configuration). A healthy issuer response is authoritative, including when it omits a key ID. Only a network outage or temporary HTTP 429/5xx response can use the source-controlled snapshot of GitHub's public keys. In both cases identity bindings, signature and token lifetime are unchanged. Unknown or expired fallback keys, invalid signatures, and malformed issuer replies fail closed.

The reviewed snapshot was retrieved directly from [the official GitHub issuer](https://token.actions.githubusercontent.com/.well-known/jwks) on 2026-12-17 and expires on 2026-12-24 21:00 UTC. Re-fetch and compare issuer public keys before renewing or removing this fallback; never import a key supplied by a client or a comment. The expiry is intentional and no background refresh automation is added.
