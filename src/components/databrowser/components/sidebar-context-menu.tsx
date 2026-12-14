import { useRef, useState, type PropsWithChildren, type SyntheticEvent } from "react"
import { useDatabrowserStore } from "@/store"
import { useTab, useTabId } from "@/tab-provider"
import { ContextMenuSeparator } from "@radix-ui/react-context-menu"
import { IconCopy, IconExternalLink, IconFolderOpen, IconTrash } from "@tabler/icons-react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { toast } from "@/components/ui/use-toast"

import { useDeleteKey, useKeys } from "../hooks"
import { DeleteKeyModal } from "./delete-key-modal"

export const SidebarContextMenu = ({ children }: PropsWithChildren) => {
  const { mutateAsync: deleteKey } = useDeleteKey()
  const [isAlertOpen, setAlertOpen] = useState(false)
  const [contextKeys, setContextKeys] = useState<string[]>([])
  // Set instead of contextKeys when opening a folder menu
  const [contextFolder, setContextFolder] = useState<string>()
  const { addTab, openKeyInNewTab } = useDatabrowserStore()
  const { selectedKeys, isValuesSearchSelected, setFolder, search } = useTab()
  const tabId = useTabId()
  const { keys } = useKeys()

  // Radix opens a touch/pen long-press menu from pointerdown without a contextmenu
  // event. Remember the target, but only compute bulk actions when the menu opens.
  const target = useRef<HTMLElement | null>(null)
  const rememberTarget = (event: SyntheticEvent) => {
    const row = (event.target as Element).closest<HTMLElement>("[data-folder], [data-key]")
    target.current = row
    if (!row) event.preventDefault()
  }
  const handleOpenChange = (open: boolean) => {
    if (!open) return
    const { folder, key } = target.current?.dataset ?? {}
    setContextFolder(folder)
    if (key === undefined) {
      setContextKeys([])
    } else if (selectedKeys.includes(key)) {
      // A view change can hide a selection while its editor stays open. Never
      // include keys outside the current list in a bulk action.
      const listed = new Set(keys.map(([name]) => name))
      setContextKeys(selectedKeys.filter((name) => listed.has(name)))
    } else {
      setContextKeys([key])
    }
  }

  return (
    <>
      <DeleteKeyModal
        deletionType="key"
        count={contextKeys.length}
        open={isAlertOpen}
        onOpenChange={setAlertOpen}
        showReindex={isValuesSearchSelected}
        onDeleteConfirm={async (e, options) => {
          e.stopPropagation()
          await deleteKey({ keys: contextKeys, reindex: options?.reindex })
          setAlertOpen(false)
        }}
      />
      <ContextMenu modal={false} onOpenChange={handleOpenChange}>
        <ContextMenuTrigger
          onContextMenu={rememberTarget}
          onPointerDown={(event) => {
            if (event.pointerType !== "mouse") rememberTarget(event)
          }}
        >
          {children}
        </ContextMenuTrigger>
        {contextFolder === undefined ? (
          <ContextMenuContent>
            <ContextMenuItem
              onClick={() => {
                navigator.clipboard.writeText(contextKeys[0])
                toast({
                  description: "Key copied to clipboard",
                })
              }}
              className="gap-2"
              disabled={contextKeys.length !== 1}
            >
              <IconCopy size={16} />
              Copy key
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => openKeyInNewTab(tabId, contextKeys[0])}
              className="gap-2"
              disabled={contextKeys.length !== 1}
            >
              <IconExternalLink size={16} />
              Open in new tab
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => setAlertOpen(true)} className="gap-2">
              <IconTrash size={16} />
              {contextKeys.length > 1 ? `Delete ${contextKeys.length} keys` : "Delete key"}
            </ContextMenuItem>
          </ContextMenuContent>
        ) : (
          <ContextMenuContent>
            <ContextMenuItem onClick={() => setFolder(contextFolder)} className="gap-2">
              <IconFolderOpen size={16} />
              Open folder
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() =>
                addTab({ folder: contextFolder, search: { key: "", type: search.type } })
              }
              className="gap-2"
            >
              <IconExternalLink size={16} />
              Open in new tab
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => {
                navigator.clipboard.writeText(contextFolder)
                toast({ description: "Folder path copied to clipboard" })
              }}
              className="gap-2"
            >
              <IconCopy size={16} />
              Copy folder path
            </ContextMenuItem>
          </ContextMenuContent>
        )}
      </ContextMenu>
    </>
  )
}
