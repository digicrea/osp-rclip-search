const BRIDGE_COMMAND = "rclip-bridge-search";
const FILTER_ID = "osp.rclip-search.matches";
const SORT_ID = "osp.rclip-search.relevance";
const SLOT_ID = "osp.rclip-search.bar";

// Search state is deliberately transient. It is not written to photo records,
// project metadata, or the Safelight catalogue.
const searchState = {
  active: false,
  projectPath: null,
  matchPaths: new Set(),
  rankByPath: new Map(),
  previousSort: null,
  query: "",
  status: "Enter a description and search the active Safelight project."
};

let liveProjectPath = null;
let refreshPanel = null;
let extensionApi = null;

function normalizeAbsolutePath(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return "";
  const parts = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function projectPathOf(api, root) {
  if (!root) return null;
  try {
    const path = api.project.pathOf(root);
    return path ? normalizeAbsolutePath(path) : null;
  } catch (error) {
    console.warn("[OSP RClip Search] Could not resolve the active project path.", error);
    return null;
  }
}

function photoPath(projectPath, photo) {
  if (!projectPath || !photo || typeof photo.relPath !== "string") return "";
  const relative = photo.relPath.replace(/^\/+/, "");
  return normalizeAbsolutePath(`${projectPath}/${relative}`);
}

function notifyPanel() {
  if (typeof refreshPanel === "function") refreshPanel();
}

function registerLibraryContributions(api) {
  api.registerGridFilter({
    id: FILTER_ID,
    reads: ["relPath"],
    test(photo) {
      if (!searchState.active || !liveProjectPath || liveProjectPath !== searchState.projectPath) {
        return true;
      }
      return searchState.matchPaths.has(photoPath(searchState.projectPath, photo));
    },
    onClear() {
      clearSearch(api, "RClip search cleared by the Library's Clear filters action.");
    }
  });

  api.registerLibrarySort({
    id: SORT_ID,
    label: "RClip relevance",
    reads: ["relPath"],
    compare(a, b) {
      if (!searchState.active || !liveProjectPath || liveProjectPath !== searchState.projectPath) {
        return 0;
      }
      const rankA = searchState.rankByPath.get(photoPath(searchState.projectPath, a));
      const rankB = searchState.rankByPath.get(photoPath(searchState.projectPath, b));
      if (rankA === undefined && rankB === undefined) return 0;
      if (rankA === undefined) return 1;
      if (rankB === undefined) return -1;
      return rankA - rankB;
    }
  });
}

function clearSearch(api, message = "RClip search cleared. Showing the normal Library contents.") {
  const wasActive = searchState.active;
  const previousSort = searchState.previousSort;

  searchState.active = false;
  searchState.projectPath = null;
  searchState.matchPaths = new Set();
  searchState.rankByPath = new Map();
  searchState.previousSort = null;
  searchState.status = message;

  if (wasActive) {
    registerLibraryContributions(api);
    const ui = api.stores.useUIStore.getState();
    if (ui.sortField === SORT_ID && previousSort) {
      ui.setSort(previousSort.field, previousSort.direction);
    }
  }

  notifyPanel();
}

function makeCommandOutput() {
  return {
    print: (value) => console.log("[OSP RClip Search]", value),
    info: (value) => console.info("[OSP RClip Search]", value),
    warn: (value) => console.warn("[OSP RClip Search]", value),
    progress: (value) => ({
      update: (next) => console.info("[OSP RClip Search]", next || value),
      done: (last) => {
        if (last) console.info("[OSP RClip Search]", last);
      }
    })
  };
}

function validateBridgeResult(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.matches)) {
    throw new Error("The Bridge returned no usable search result. Check that OSP RClip Bridge is loaded and configured.");
  }
  if (typeof value.projectPath !== "string") {
    throw new Error("The Bridge result does not contain the active project path.");
  }
  if (!value.matches.every((item) =>
    item && typeof item.filepath === "string" && typeof item.score === "number"
  )) {
    throw new Error("The Bridge returned results in an unexpected format.");
  }
  return value;
}

async function runSearch(api, query, resultLimit) {
  const cleanQuery = String(query ?? "").trim();
  if (!cleanQuery) throw new Error("Enter a search phrase first.");
  if (!Number.isInteger(resultLimit) || resultLimit < 1 || resultLimit > 99) {
    throw new Error("Choose a whole number of results between 1 and 99.");
  }

  const project = api.stores.useProjectStore.getState();
  if (project.opening) throw new Error("Safelight is still opening the project.");
  if (!project.root) throw new Error("Open a local Safelight project before searching.");
  const activePath = projectPathOf(api, project.root);
  if (!activePath) throw new Error("Safelight did not provide a local project path. The desktop app is required.");

  const previousSort = searchState.active && searchState.previousSort
    ? searchState.previousSort
    : (() => {
        const ui = api.stores.useUIStore.getState();
        return { field: ui.sortField, direction: ui.sortDirection };
      })();

  // Remove an earlier result set before starting the next query. This leaves
  // the normal Library visible if the new search fails.
  clearSearch(api, "Running a new RClip search…");
  searchState.query = cleanQuery;
  searchState.status = `Searching the active project for “${cleanQuery}”…`;
  notifyPanel();

  const response = await api.commands.run(BRIDGE_COMMAND, {
    // Keep the entire query in one word, then pass the result limit as an
    // explicit Bridge option. The Bridge also accepts a normal CLI-style
    // multiword query followed by --top N.
    words: [cleanQuery, "--top", String(resultLimit)],
    photos: [],
    ...makeCommandOutput()
  });
  const data = validateBridgeResult(response?.result);

  const latestProject = api.stores.useProjectStore.getState();
  const latestPath = projectPathOf(api, latestProject.root);
  if (!latestPath || latestPath !== normalizeAbsolutePath(data.projectPath)) {
    throw new Error("The active project changed while RClip was searching. Run the search again.");
  }

  const catalog = api.stores.useCatalogStore.getState();
  if (catalog.loading) throw new Error("The Safelight catalogue is still loading. Run the search again when it has finished.");

  const cataloguePaths = new Set(
    catalog.photos.map((photo) => photoPath(latestPath, photo)).filter(Boolean)
  );
  const rankByPath = new Map();
  data.matches.forEach((match, index) => {
    const path = normalizeAbsolutePath(match.filepath);
    if (path && cataloguePaths.has(path) && !rankByPath.has(path)) {
      // The result's position, not its rounded score, is authoritative. RClip
      // already returns its JSON array in best-match-first order.
      rankByPath.set(path, index);
    }
  });

  if (rankByPath.size === 0) {
    searchState.status = `${data.matches.length} RClip result(s) returned, but none matched a photo in the current Safelight catalogue. The Library has been left unchanged.`;
    notifyPanel();
    return;
  }

  searchState.active = true;
  searchState.projectPath = latestPath;
  searchState.matchPaths = new Set(rankByPath.keys());
  searchState.rankByPath = rankByPath;
  searchState.previousSort = previousSort;

  registerLibraryContributions(api);
  api.stores.useUIStore.getState().setSort(SORT_ID, "asc");

  searchState.status = `${rankByPath.size} of ${data.matches.length} RClip result(s) matched the Safelight catalogue. The Library is filtered and ordered by RClip relevance.`;
  console.info("[OSP RClip Search] Applied results to the Safelight Library", {
    query: cleanQuery,
    rclipResults: data.matches.length,
    catalogueMatches: rankByPath.size
  });
  notifyPanel();
}

function SearchBar({ api }) {
  const h = api.react.createElement;
  const [query, setQuery] = api.react.useState(searchState.query);
  const [resultLimit, setResultLimit] = api.react.useState("10");
  const [busy, setBusy] = api.react.useState(false);
  const [, setRevision] = api.react.useState(0);
  const refresh = api.react.useCallback(() => setRevision((value) => value + 1), []);
  const projectRoot = api.stores.useProjectStore((state) => state.root);
  const projectPath = projectPathOf(api, projectRoot);
  const parsedLimit = Number(resultLimit);
  const validLimit = /^\d{1,2}$/.test(resultLimit) && parsedLimit >= 1 && parsedLimit <= 99;
  const canSearch = Boolean(projectPath) && !busy && validLimit;

  liveProjectPath = projectPath;

  api.react.useEffect(() => {
    refreshPanel = refresh;
    return () => {
      if (refreshPanel === refresh) refreshPanel = null;
    };
  }, [refresh]);

  api.react.useEffect(() => {
    if (searchState.active && projectPath !== searchState.projectPath) {
      clearSearch(api, "RClip search cleared because the active Safelight project changed.");
    }
  }, [api, projectPath]);

  const startSearch = async () => {
    if (!query.trim() || !validLimit || busy) return;
    setBusy(true);
    try {
      await runSearch(api, query, parsedLimit);
    } catch (error) {
      searchState.status = error instanceof Error ? error.message : String(error);
      notifyPanel();
    } finally {
      setBusy(false);
    }
  };

  const buttonStyle = {
    padding: "6px 11px",
    borderRadius: "6px",
    border: "1px solid var(--sl-border, #777)",
    cursor: busy ? "wait" : "pointer",
    color: "inherit",
    background: "var(--sl-panel, transparent)"
  };
  const inputStyle = {
    minWidth: "18rem",
    maxWidth: "38rem",
    flex: "1 1 18rem",
    padding: "7px 9px",
    borderRadius: "6px",
    border: "1px solid var(--sl-border, #777)",
    background: "var(--sl-input, transparent)",
    color: "inherit"
  };

  return h("div", {
      style: {
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px 10px",
        width: "100%"
      }
    },
    h("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" } },
      h("strong", { style: { whiteSpace: "nowrap" } }, "OSP RClip Search"),
      h("input", {
        type: "search",
        value: query,
        disabled: busy,
        style: inputStyle,
        placeholder: "Describe the photo you are looking for…",
        onChange: (event) => setQuery(event.target.value),
        onKeyDown: (event) => {
          if (event.key === "Enter") startSearch();
        }
      }),
      h("label", {
        style: { display: "flex", alignItems: "center", gap: "5px", fontSize: "0.82em", opacity: 0.9, whiteSpace: "nowrap" }
      },
        h("span", null, "Results"),
        h("input", {
          type: "text",
          inputMode: "numeric",
          pattern: "[0-9]*",
          maxLength: 2,
          value: resultLimit,
          disabled: busy,
          "aria-label": "Number of search results (1 to 99)",
          title: "Number of results: 1–99",
          style: {
            width: "3.2rem",
            boxSizing: "border-box",
            padding: "7px 5px",
            textAlign: "center",
            borderRadius: "6px",
            border: "1px solid var(--sl-border, #777)",
            background: "var(--sl-input, transparent)",
            color: "inherit"
          },
          onChange: (event) => setResultLimit(String(event.target.value ?? "").replace(/[^0-9]/g, "").slice(0, 2))
        })
      ),
      h("button", {
        type: "button",
        disabled: !canSearch || !query.trim(),
        style: buttonStyle,
        onClick: startSearch
      }, busy ? "Searching…" : "Search Library"),
      searchState.active ? h("button", {
        type: "button",
        disabled: busy,
        style: buttonStyle,
        onClick: () => clearSearch(api)
      }, "Clear search") : null
    ),
    h("div", {
      role: "status",
      "aria-live": "polite",
      style: { fontSize: "0.85em", opacity: 0.85, whiteSpace: "pre-wrap" }
    }, !validLimit ? "Choose a result count between 1 and 99." : searchState.status)
  );
}

export function activate(api) {
  extensionApi = api;
  registerLibraryContributions(api);
  api.registerSlot({
    id: SLOT_ID,
    slot: "library-subbar",
    order: 80,
    component: () => api.react.createElement(SearchBar, { api })
  });

  console.info("[OSP RClip Search] Loaded. It uses the local OSP RClip Bridge command and the existing Safelight Library.");
}

export function deactivate() {
  // If Safelight rescans or disables the extension during an active search,
  // restore the user's sort before the contributed sort disappears.
  if (extensionApi && searchState.active && searchState.previousSort) {
    const ui = extensionApi.stores.useUIStore.getState();
    if (ui.sortField === SORT_ID) {
      ui.setSort(searchState.previousSort.field, searchState.previousSort.direction);
    }
  }
  searchState.active = false;
  searchState.projectPath = null;
  searchState.matchPaths = new Set();
  searchState.rankByPath = new Map();
  searchState.previousSort = null;
  searchState.status = "Enter a description and search the active Safelight project.";
  liveProjectPath = null;
  refreshPanel = null;
  extensionApi = null;
}
