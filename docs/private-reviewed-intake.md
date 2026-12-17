
# Private relay for an owner-approved final master

The regular AW and Dopa commands and eligibility stay unchanged. A delivered private final master can enter through a separate review record without pretending it has an upstream public build artifact.

1. Independently confirm exact licensed materials, editorial, captions, voiced output and exported visual/technical evidence; record sources and what was actually checked. The ZIP contains only `final.mp4` and `review.json`; use the `owner-reviewed-intake/v1` schema in the intake script. The renderer/modification origin is `delivered-private-master`. No copying old project review receipts.
2. Upload the ZIP privately to the isolated Worker (exact origin wired into workflow) with a temporary ingress secret, matching SHA path and a UTC expiry shorter than 24h. Do not put the ZIP, media, download URL, or secret into GitHub.
3. The owner invokes an explicitly YouTube-only command on Issue #31: `/aw-schedule-intake aw-004-example 2027-01-08T20:00:00+09:00 <zipSHA256> <mp4SHA256>` or the corresponding `/dopa-schedule-intake`. Signing in as that user and issuing the exact command is required. Do **not** use these example IDs or placeholders.
4. Only the named main-branch GitHub Actions workflow of the verified repo/actor/series may retrieve the ZIP through an audience-scoped short-lived GitHub token. The runner verifies the ZIP and MP4 independently, runs the existing fixed-channel, duplicate and private scheduling gates, and deletes the staging entry after a verified reservation. KV TTL is a fallback. Delete is not an atomic one-time read: repeated access by the same verified workflow can occur within propagation delay or before deletion; no public read pathway exists.

The Worker is disabled unless `ENABLED=true` is explicitly set, with a dedicated KV `MEDIA` binding, its exact `ORIGIN`, and `INGRESS_TOKEN` provided privately. Do not use access logging that records Authorization values. No YouTube credential is shared with the Worker. Don't upload if relevant source or media evidence is unresolved.

## Explicit owner-pinned fallback

If GitHub's OIDC signing path cannot be verified, the owner can use `/aw-schedule-intake-claim` or `/dopa-schedule-intake-claim` with the same fields. The job tries signed OIDC first. Following an HTTP 403, it generates a fresh 32-byte secret on the runner and shares **only its SHA-256** in an identifiable GitHub Actions bot receipt on issue #31 and the same exact job log. A human or authorized operator must verify the owner comment, run/attempt, pinned trusted workflow and matching receipt before using the protected ingress credential to approve the hash for that exact episode/archive. No automatic approval happens.

With Worker `ALLOW_PINNED_CLAIM=true`, the operator can PUT JSON to `/v1/authorize/<episode>/<zipSHA>`: `{episode,archiveSha,claimSha,runId,runAttempt,expiresAt}`. The expiry is UNIX seconds at most ten minutes away and never beyond the staged archive expiry. The runner alone has the preimage and can access the private archive; the bot receipt is not a bearer credential. Success cleans both grant and archive; expiry is the fallback. Default behavior still requires OIDC and neither YT secrets nor claim preimage are shared with GitHub issue readers.
