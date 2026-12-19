# OSP RClip Search

Semantic photo search directly in the Safelight Library, powered by your local [RClip](https://github.com/yurijmikhalevich/rclip) installation.

OSP RClip Search keeps the experience deliberately focused: enter a natural-language description, choose how many results to request, and view the ranked matches in the existing Library. It does not create another gallery or edit the photographs or their metadata.

## Requirements

- Safelight 3.2.12 or later.
- [OSP RClip Bridge](https://github.com/digicrea/osp-rclip-bridge) 1.0.0 or later, installed and configured first.
- RClip 5.x configured through OSP RClip Bridge.
- A local Safelight project open in the desktop app.

## Features

- Natural-language semantic search within the active Safelight project.
- Configurable result count from 1 to 99; default 10.
- Preserves the exact order returned by RClip.
- Shows matches in Safelight's existing Library thumbnails and navigation.
- Opens results through the normal Safelight workflow, including Develop.
- Clear search restores the full catalogue and the sort that was active before searching.
- All search and image indexing remains local.

## Install

Install **OSP RClip Bridge** first and configure both the RClip executable and OSP RClip Runner in **Preferences → Extensions → OSP RClip Bridge**.

Then install the Safelight release asset `osp-rclip-search-1.0.0.zip` through Safelight's Extensions window. For local development, copy this repository's `safelight.json` and `index.js` into a Developer Tools folder such as `~/safelight-dev/rclip-search/`, then open **Preferences → Developer Tools → Rescan**.

## Use

1. Open a local Safelight project.
2. In the Library, enter a description such as `owl in tree stump`, `deer in forest` or `cormorant on concrete bunker`.
3. Set **Results** to a whole number between 1 and 99 (10 by default).
4. Press Enter or click **Search Library**.
5. Click a result to use Safelight's normal selection and Develop workflow.
6. Click **Clear search** to restore the complete Library and its previous sort.

RClip returns a ranked list of semantic similarities, not a guarantee that every result contains the exact requested object. Higher-ranked results are generally closer to the query. A score is a similarity value, not a probability.

## How it works

The Search extension calls the `rclip-bridge-search` command registered by OSP RClip Bridge. It receives JSON containing absolute file paths and relevance scores, maps those paths to Safelight's existing catalogue photos and registers a temporary Library filter and sort order. The result array's position is used as the authoritative rank; rounded scores are not re-sorted.

No photo files, metadata or Safelight catalogue records are changed by searching. RClip maintains its own local index.

## Compatibility

- **Safelight:** Version 3.2.12 or later.
- **Native Runner:** Linux/POSIX source build.
- **Windows and macOS:** Native binaries are not included. Support for these platforms has not yet been tested or verified !

## Tests

```bash
npm test
```

The mock test covers query/result-count forwarding, the 1–99 limit, catalogue path mapping, RClip rank preservation and restoring the previous Library sort after Clear search or extension deactivation. See `TEST-NOTES.md` for the live desktop verification summary.

## Scope

Version 1.0.0 focuses on text-based semantic search. Image-to-image search, combined image-plus-text queries and advanced score filters are not included.

## License

MIT. See [LICENSE](LICENSE).
