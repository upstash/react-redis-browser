import { useState, type PropsWithChildren } from "react"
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
  // Set instead of contextKeys when a folder row is right clicked
  const [contextFolder, setContextFolder] = useState<string>()
  const { addTab, openKeyInNewTab, setFolder: setFolderGlobal } = useDatabrowserStore()
  const { selectedKeys, isValuesSearchSelected, setFolder } = useTab()
  const tabId = useTabId()
  const { keys } = useKeys()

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
      <ContextMenu modal={false}>
        <ContextMenuTrigger
          // NOTE: We did not put the ContextMenu on every key because of performance reasons
          onContextMenu={(e) => {
            const el = e.target as HTMLElement

            const folder = el.closest("[data-folder]")
            if (folder instanceof HTMLElement && folder.dataset.folder !== undefined) {
              setContextFolder(folder.dataset.folder)
              setContextKeys([])
              return
            }
            setContextFolder(undefined)

            const key = el.closest("[data-key]")

            if (key && key instanceof HTMLElement && key.dataset.key !== undefined) {
              const clickedKey = key.dataset.key

              // A view change can hide a selection while its editor stays open. Never
              // include keys outside the current list in a bulk action.
              if (selectedKeys.includes(clickedKey)) {
                const listed = new Set(keys.map(([name]) => name))
                setContextKeys(selectedKeys.filter((name) => listed.has(name)))
              } else {
                // If right-clicking on an unselected key, only set context for context menu
                setContextKeys([clickedKey])
              }
            } else {
              throw new Error("Key not found")
            }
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
              onClick={() => setFolderGlobal(addTab(), contextFolder)}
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
