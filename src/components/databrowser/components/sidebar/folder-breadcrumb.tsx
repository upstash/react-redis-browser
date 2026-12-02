import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTab } from "@/tab-provider"
import { IconChevronRight, IconDots } from "@tabler/icons-react"
import { flushSync } from "react-dom"

import { collapseCrumbs, getFolderCrumbs } from "@/lib/folders"
import { cn } from "@/lib/utils"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SimpleTooltip } from "@/components/ui/tooltip"

import { useKeys } from "../../hooks/use-keys"
import { ViewMenu } from "./view-toggle"

// Longer paths keep the first and the last crumbs and fold the middle into a menu. Narrow
// sidebars fold more, so that the open folder stays readable.
const MAX_VISIBLE_CRUMBS = 3

const crumbClassName =
  "flex h-6 shrink-0 items-center rounded-md px-1.5 text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-300"

const CrumbName = ({ name }: { name: string }) =>
  name ? <span className="truncate">{name}</span> : <span className="italic">(empty)</span>

export const FolderBreadcrumb = () => {
  const { folderView } = useKeys()
  const { setFolder } = useTab()
  const { folder, delimiter } = folderView

  const crumbs = getFolderCrumbs(folder, delimiter)
  const current = crumbs.at(-1)
  const parents = crumbs.slice(0, -1)

  const navRef = useRef<HTMLElement>(null)
  const currentRef = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)
  // Bumped when web fonts finish loading, since text widths change with them
  const [fontsLoaded, setFontsLoaded] = useState(0)

  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    // Render the new width right away, so the fold below applies before paint
    const observer = new ResizeObserver(([entry]) => {
      flushSync(() => setWidth(Math.round(entry.contentRect.width)))
    })
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (typeof document === "undefined" || !("fonts" in document)) return
    let cancelled = false
    const refit = () => {
      if (!cancelled) setFontsLoaded((count) => count + 1)
    }
    void document.fonts.ready.then(refit)
    document.fonts.addEventListener("loadingdone", refit)
    return () => {
      cancelled = true
      document.fonts.removeEventListener("loadingdone", refit)
    }
  }, [])

  // Start from the most crumbs for every folder and width, then fold one more parent
  // before paint while the open folder name is cut off.
  const fitKey = `${folder}|${delimiter}|${width}|${fontsLoaded}`
  const [fit, setFit] = useState({ key: fitKey, max: MAX_VISIBLE_CRUMBS })
  const maxParents = fit.key === fitKey ? fit.max : MAX_VISIBLE_CRUMBS

  useLayoutEffect(() => {
    const element = currentRef.current
    if (!element || maxParents === 0 || parents.length === 0) return
    if (element.scrollWidth > element.clientWidth) {
      setFit({ key: fitKey, max: Math.min(maxParents, parents.length) - 1 })
    }
  })

  const { visible, hidden } = collapseCrumbs(parents, maxParents)

  const separator = <IconChevronRight size={14} className="shrink-0 text-zinc-400" />

  return (
    <nav
      ref={navRef}
      aria-label="Folder path"
      className="browser-folder-path flex h-10 shrink-0 items-center gap-1 border-b border-zinc-200 pl-2 pr-1.5 text-[13px] dark:border-zinc-300"
    >
      <div className="flex min-w-0 grow items-center gap-0.5 overflow-hidden">
        {/* The top level is named by the delimiter, like "/" is the root of a file path */}
        <SimpleTooltip content="Top level">
          <button
            className={cn(
              crumbClassName,
              "min-w-6 justify-center font-mono font-semibold text-zinc-700",
              !folder && "text-zinc-900"
            )}
            onClick={() => setFolder("")}
            aria-label={`${delimiter} Top level`}
            aria-current={folder ? undefined : "page"}
          >
            {/* Show spaces, so a space delimiter is not a blank button */}
            {delimiter.replaceAll(" ", "␣")}
          </button>
        </SimpleTooltip>
        {!folder && <span className="truncate px-1 font-medium text-zinc-900">All keys</span>}

        {visible.map((crumb) => (
          <Fragment key={crumb === "hidden" ? "hidden" : crumb.folder}>
            {separator}
            {crumb === "hidden" ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button className={cn(crumbClassName, "shrink-0")} aria-label="Show hidden path">
                    <IconDots size={14} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {hidden.map((item) => (
                    <DropdownMenuItem key={item.folder} onSelect={() => setFolder(item.folder)}>
                      <CrumbName name={item.name} />
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <button
                className={cn(crumbClassName, "max-w-[120px]")}
                onClick={() => setFolder(crumb.folder)}
                title={crumb.folder}
              >
                <CrumbName name={crumb.name} />
              </button>
            )}
          </Fragment>
        ))}

        {current && (
          <>
            {separator}
            <span
              ref={currentRef}
              className="h-6 min-w-0 shrink truncate px-1.5 font-medium leading-6 text-zinc-900"
              aria-current="page"
              title={current.folder}
            >
              {current.name || <span className="italic">(empty)</span>}
            </span>
          </>
        )}
      </div>

      <ViewMenu />
    </nav>
  )
}
