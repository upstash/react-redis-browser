import { useEffect, useRef } from "react"
import { useTab } from "@/tab-provider"

import { getParentFolder } from "@/lib/folders"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

import { InfiniteScroll } from "../../../common/infinite-scroll"
import { useKeys } from "../../hooks/use-keys"
import { Empty, FolderEmpty } from "./empty"
import { FolderBreadcrumb } from "./folder-breadcrumb"
import { KeysList } from "./keys-list"
import { KeepScanningSlot, ScanEmpty } from "./scan-status"
import { LoadingSkeleton } from "./skeleton-buttons"
import { FlatListBar, useShowViewToggle } from "./view-toggle"

export function Sidebar() {
  const { entries, query, scan, folderView } = useKeys()
  const { search, setFolder, active } = useTab()
  const showViewToggle = useShowViewToggle()

  const inFolder =
    folderView.enabled &&
    (folderView.folder !== "" || search.key !== "" || search.type !== undefined)

  const hasBar = folderView.enabled || showViewToggle

  const sidebarRef = useRef<HTMLDivElement>(null)
  const parentFolder =
    folderView.enabled && folderView.folder
      ? getParentFolder(folderView.folder, folderView.delimiter)
      : undefined

  // Backspace or Alt+Up goes up one folder, from the list or from nowhere in particular: opening
  // a folder removes the row that had focus, so focus falls back to the page body.
  useEffect(() => {
    // Hidden tabs and the list hidden behind an open key in the compact layout stay mounted
    if (parentFolder === undefined || !active) return
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return
      const isUp = e.altKey ? e.key === "ArrowUp" : e.key === "Backspace"
      if (!isUp) return
      const sidebar = sidebarRef.current
      if (!sidebar || sidebar.getClientRects().length === 0) return
      const target = e.target as HTMLElement | null
      const fromList = target !== null && sidebar.contains(target)
      if (!fromList && target !== document.body) return
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return
      e.preventDefault()
      setFolder(parentFolder)
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [parentFolder, setFolder, active])

  return (
    // The bar is the header of the list, both in one card
    <div
      ref={sidebarRef}
      className={cn(
        "relative flex h-full flex-col",
        hasBar && "overflow-hidden rounded-xl bg-zinc-100 dark:bg-zinc-200"
      )}
    >
      {folderView.enabled ? <FolderBreadcrumb /> : showViewToggle && <FlatListBar />}
      <div
        className={cn("min-h-0 grow", hasBar && entries.length === 0 && !query.isLoading && "p-2")}
      >
        {query.isLoading && entries.length === 0 ? (
          <LoadingSkeleton />
        ) : entries.length > 0 ? (
          // Infinite scroll already has a loader at the bottom
          <InfiniteScroll
            // Reset the viewport and range anchor even if the new list is already cached.
            key={JSON.stringify([
              folderView.enabled,
              folderView.folder,
              folderView.delimiter,
              search.key,
              search.type,
            ])}
            query={query}
            // Pause runaway auto-fetching when a sparse type filter stops matching;
            // the user resumes via the "keep scanning" slot.
            autoFetch={!scan.paused}
            endSlot={scan.paused ? <KeepScanningSlot /> : undefined}
            disableRoundedInherit
            className={cn(
              "browser-sidebar h-full min-h-0 px-2 pr-4",
              hasBar ? "pb-5 pt-2" : "rounded-xl bg-zinc-100 py-5 dark:bg-zinc-200"
            )}
            scrollBarClassName={cn("browser-sidebar-scrollbar", hasBar ? "pb-5 pt-2" : "py-5")}
          >
            <KeysList />
          </InfiniteScroll>
        ) : query.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 rounded-md border bg-white">
            <p className="text-sm text-zinc-500">Could not load results.</p>
            <Button disabled={query.isFetching} onClick={() => query.refetch()}>
              Retry
            </Button>
          </div>
        ) : query.hasNextPage ? (
          // No matches yet, but keyspace remains (e.g. sparse type filter).
          <ScanEmpty />
        ) : inFolder ? (
          <FolderEmpty />
        ) : (
          <Empty />
        )}
      </div>
    </div>
  )
}
