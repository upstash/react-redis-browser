import { createRoot } from "react-dom/client"

import { RedisBrowser } from "../../src/components/databrowser"

// Only the restore test persists tabs, within its own page session.
const params = new URLSearchParams(location.search)
const storage = params.has("persist")
  ? {
      get: () => sessionStorage.getItem("mock-browser") ?? "",
      set: (data: string) => sessionStorage.setItem("mock-browser", data),
    }
  : undefined
createRoot(document.querySelector("#root")!).render(
  <RedisBrowser
    url="https://mobile-test.invalid"
    token="mock-token"
    storage={storage}
    tabType={params.has("searchOnly") ? "search" : params.has("search") ? "all" : "keys"}
    disableFolders={params.has("disableFolders")}
    disableTelemetry
  />
)
