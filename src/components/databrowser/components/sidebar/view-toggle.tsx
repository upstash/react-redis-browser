import { useState } from "react"
import { useDatabrowserStore, type KeyListView } from "@/store"
import { useTab } from "@/tab-provider"
import { IconCheck, IconChevronDown, IconFolder, IconList } from "@tabler/icons-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SimpleTooltip } from "@/components/ui/tooltip"

import { useKeys } from "../../hooks/use-keys"

const options: { view: KeyListView; label: string; icon: React.ReactNode }[] = [
  { view: "folders", label: "Folders", icon: <IconFolder size={16} /> },
  { view: "flat", label: "Flat list", icon: <IconList size={16} /> },
]

/**
 * The one control of the bar above the key list: picks folders or a flat list, and holds the
 * folder delimiter, so the setting stays in the same place in both views.
 */
export const ViewMenu = () => {
  const { keyListView, setKeyListView, folderDelimiter, setFolderDelimiter } = useDatabrowserStore()
  const [open, setOpen] = useState(false)
  const [delimiter, setDelimiter] = useState(folderDelimiter)

  const current = options.find((option) => option.view === keyListView) ?? options[0]

  const saveDelimiter = () => {
    if (delimiter && delimiter !== folderDelimiter) setFolderDelimiter(delimiter)
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen)
        if (isOpen) setDelimiter(folderDelimiter)
      }}
    >
      <SimpleTooltip content={open ? undefined : "View options"}>
        <PopoverTrigger asChild>
          <button
            aria-label="View options"
            className={cn(
              "browser-view-menu flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-300",
              open && "bg-zinc-200 text-zinc-900 dark:bg-zinc-300"
            )}
          >
            {current.icon}
            <IconChevronDown size={12} />
          </button>
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent align="end" className="w-60 p-1.5">
        <div role="radiogroup" aria-label="Key list view" className="flex flex-col">
          {options.map(({ view, label, icon }) => (
            <button
              key={view}
              role="radio"
              aria-checked={keyListView === view}
              onClick={() => {
                setKeyListView(view)
                setOpen(false)
              }}
              className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-zinc-700 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-200"
            >
              <span className="text-zinc-500">{icon}</span>
              <span className="grow text-left">{label}</span>
              {keyListView === view && <IconCheck size={16} className="text-emerald-600" />}
            </button>
          ))}
        </div>

        <div className="-mx-1.5 my-1.5 h-px bg-zinc-200" />

        <form
          className="flex flex-col gap-1.5 px-2 pb-1"
          onSubmit={(e) => {
            e.preventDefault()
            saveDelimiter()
          }}
        >
          <label htmlFor="folder-delimiter" className="text-xs font-medium text-zinc-700">
            Folder delimiter
          </label>
          <div className="flex gap-1.5">
            <Input
              id="folder-delimiter"
              value={delimiter}
              onChange={(e) => setDelimiter(e.target.value)}
              maxLength={8}
              className="h-8 font-mono"
            />
            <Button type="submit" size="default" variant="primary" disabled={!delimiter}>
              Save
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Keys are split into folders at this text, like <code>:</code> in{" "}
            <code>user:1:profile</code>.
          </p>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** Whether the list can switch views: the server supports folders and the list holds keys */
export const useShowViewToggle = () => {
  const { folderView } = useKeys()
  const { search, isValuesSearchSelected } = useTab()
  return folderView.supported === true && search.type !== "search" && !isValuesSearchSelected
}

/** The bar above the flat list, so the view can be switched back to folders */
export const FlatListBar = () => {
  const { search } = useTab()
  const filtered = search.key !== "" || search.type !== undefined

  return (
    <div className="browser-flat-bar flex h-10 shrink-0 items-center gap-1 border-b border-zinc-200 pl-3.5 pr-1.5 text-[13px] dark:border-zinc-300">
      <span className="min-w-0 grow truncate font-medium text-zinc-900">
        {filtered ? "Matching keys" : "All keys"}
      </span>
      <ViewMenu />
    </div>
  )
}
