# Legacy Spine 3.7.93 compatibility audit

- GitHub Actions run: #46296386893
- Job: `compatibility`
- Result: PASS
- Scope: read-only metadata and runtime-policy checks
- No export, upload, publication, deployment, or production reprocessing was performed.

The three projects were checked independently:

| Project | Skeleton | Atlas | Texture | Result |
|---|---|---|---|---|
| `Spine-animation-2026-11-20T10-13-08-632Z` | `library_02/Spine-animation-2026-11-20T10-13-08-632Z/B507201.skel` | `library_02/Spine-animation-2026-11-20T10-13-08-632Z/B507201.atlas.txt` | `library_02/Spine-animation-2026-11-20T10-13-08-632Z/B507201.png` | Spine 3.7.93 binary `.skel` is blocked by the current web-player policy. |
| `Spine-animation-2026-11-20T10-09-22-192Z` | `library_02/Spine-animation-2026-11-20T10-09-22-192Z/B507201.skel` | `library_02/Spine-animation-2026-11-20T10-09-22-192Z/B507201.atlas.txt` | `library_02/Spine-animation-2026-11-20T10-09-22-192Z/B507201.png` | Spine 3.7.93 binary `.skel` is blocked by the current web-player policy. |
| `Spine-animation-2026-11-20T10-01-52-055Z` | `library_02/Spine-animation-2026-11-20T10-01-52-055Z/B507201.skel` | `library_02/Spine-animation-2026-11-20T10-01-52-055Z/B507201.atlas.txt` | `library_02/Spine-animation-2026-11-20T10-01-52-055Z/B507201.png` | Spine 3.7.93 binary `.skel` is blocked by the current web-player policy. |

The native JSON runtime path remains supported. This result does **not** establish that a JSON skeleton file exists for these three records; the audited source entries above expose the binary skeleton, atlas and texture paths.

All three per-project checks passed with the expected compatibility policy. No source files were modified.
