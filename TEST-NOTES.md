# OSP RClip Search 1.0.0 — test notes

## Automated checks

- JavaScript syntax checked.
- Search mock test covers query and result-count forwarding, limits 1/10/20/99, invalid values, project path mapping, catalogue matching, exact RClip rank preservation and sort restoration on Clear search and extension deactivation.

## Live desktop verification

Marc tested the extension on Kubuntu Linux with Safelight 3.2.12 and RClip 5.0.1, using a local project containing 226 photographs. Multiple natural-language queries returned matching photographs in the existing Safelight Library. Result limits 1 and 99 were confirmed. Search results opened correctly in Develop, and Clear search restored the full catalogue and original sort.

## Scope

Image-to-image search and combined image-plus-text queries are intentionally deferred beyond 1.0.0.
