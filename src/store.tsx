import { createContext, useContext, useMemo, type PropsWithChildren } from "react"
import type { StoreApi, UseBoundStore } from "zustand"
import { create, useStore, type StateCreator } from "zustand"
import { persist } from "zustand/middleware"

import type { RedisBrowserStorage } from "./components/databrowser"
import { DEFAULT_FOLDER_DELIMITER, getFlatFolderMatch } from "./lib/folders"
import type { DataType } from "./types"

// Re-export for backward compatibility
export type { RedisCredentials } from "./redis-context"

type DatabrowserContextProps = {
  store: DatabrowserStoreObject
  rootRef: React.RefObject<HTMLDivElement>
}

const DatabrowserContext = createContext<DatabrowserContextProps | undefined>(undefined)

export const DatabrowserProvider = ({
  children,
  storage,
  rootRef,
}: PropsWithChildren<{
  storage?: RedisBrowserStorage
  rootRef: React.RefObject<HTMLDivElement>
}>) => {
  const store = useMemo(() => {
    if (!storage) return create<DatabrowserStore>(storeCreator)

    return create<DatabrowserStore>()(
      persist(storeCreator, {
        name: "redis-browser-data",
        storage: {
          getItem: () => {
            const data = storage.get()
            if (!data) return null

            try {
              return JSON.parse(data)
            } catch {
              console.error("Error while parsing stored data.")
              return null
            }
          },
          setItem: (_name, value) => storage.set(JSON.stringify(value)),
          removeItem: () => {},
        },
        version: 10,
        migrate: (originalState, version) => {
          const state = originalState as DatabrowserStore

          if (version <= 1) {
            state.tabs = state.tabs.map(([id, data]) => [id, { ...data, id }])
          }

          if (version <= 4) {
            // Migrate from selectedKey to selectedKeys
            state.tabs = state.tabs.map(([id, data]) => {
              const oldData = data as any
              if (oldData.selectedKeys && Array.isArray(oldData.selectedKeys)) return [id, data]
              return [
                id,
                { ...data, selectedKeys: oldData.selectedKey ? [oldData.selectedKey] : [] },
              ]
            })
          }

          if (version <= 5) {
            // Add the new valuesSearch and isValuesSearchSelected fields
            state.tabs = state.tabs.map(([id, data]) => {
              const oldData = data as any
              return [
                id,
                {
                  ...data,
                  valuesSearch: oldData.valuesSearch ?? { index: "", query: "" },
                  isValuesSearchSelected: oldData.isValuesSearchSelected ?? false,
                },
              ] as const
            })
          }

          if (version <= 6) {
            // Reset valuesSearch to new structure
            state.tabs = state.tabs.map(([id, data]) => [
              id,
              { ...data, valuesSearch: { index: "", queries: {}, queryBuilderMode: "ui" } },
            ])
          }

          if (version <= 7) {
            // Add AI consent field
            state.aiDataSharingConsent = state.aiDataSharingConsent ?? false
          }

          if (version <= 8) {
            // Add recently closed tabs stack
            state.closedTabs = state.closedTabs ?? []
          }

          if (version <= 9) {
            // Add the folder view of the key list
            state.keyListView = state.keyListView ?? "folders"
            state.folderDelimiter = state.folderDelimiter ?? DEFAULT_FOLDER_DELIMITER
          }

          return state
        },
      })
    )
  }, [])

  return (
    <DatabrowserContext.Provider value={{ store, rootRef }}>{children}</DatabrowserContext.Provider>
  )
}

export const useDatabrowserRootRef = () => {
  const { rootRef } = useDatabrowser()
  return rootRef
}

const useDatabrowser = (): DatabrowserContextProps => {
  const context = useContext(DatabrowserContext)
  if (!context) {
    throw new Error("useDatabrowser must be used within a DatabrowserProvider")
  }
  return context
}

export const useDatabrowserStore = () => {
  const { store } = useDatabrowser()

  return useStore(store)
}

export type SearchFilter = {
  key: string
  type: DataType | undefined
}

export type ValuesSearchFilter = {
  index: string

  // A map of <indexName, queryValue>
  queries: Record<string, string>

  // A map of <indexName, editor that wrote the query>. Queries typed in the code editor are
  // only opened in the query builder if that doesn't change them. Queries without a tag
  // (e.g. stored by older versions) could have been typed, so they count as "code".
  queryWrittenBy?: Record<string, "ui" | "code">

  queryBuilderMode: "ui" | "code"
}

export type SelectedItem = {
  key: string
  isNew?: boolean
}

export type TabData = {
  id: TabId
  selectedKeys: string[]
  selectedListItem?: SelectedItem

  search: SearchFilter
  valuesSearch: ValuesSearchFilter
  isValuesSearchSelected: boolean
  pinned?: boolean

  // The open folder in the folder view, like "user:1:". Empty for the root.
  folder?: string
}

export type KeyListView = "folders" | "flat"

export type TabId = string & { __tabId: true }

type DatabrowserStore = {
  selectedTab: TabId | undefined
  tabs: [TabId, TabData][]

  // Recently closed tabs, grouped by close action so that one reopen
  // restores everything a "Close Other Tabs" etc. closed at once
  closedTabs: TabData[][]

  addTab: (initial?: Pick<TabData, "folder" | "search">) => TabId
  // Opens `key` in a new tab that keeps the source tab's search, so the key is listed there too
  openKeyInNewTab: (sourceTabId: TabId, key: string, listItem?: SelectedItem) => TabId
  removeTab: (id: TabId) => void
  forceRemoveTab: (id: TabId) => void
  selectTab: (id: TabId) => void
  reorderTabs: (oldIndex: number, newIndex: number) => void

  // Tab context menu actions
  togglePinTab: (id: TabId) => void
  duplicateTab: (id: TabId) => TabId | undefined
  closeOtherTabs: (id: TabId) => void
  closeAllButPinned: () => void
  reopenClosedTab: () => TabId | undefined

  // Tab actions
  getSelectedKeys: (tabId: TabId) => string[]
  setSelectedKey: (tabId: TabId, key: string | undefined) => void
  setSelectedKeys: (tabId: TabId, keys: string[]) => void
  setSelectedListItem: (tabId: TabId, item?: { key: string; isNew?: boolean }) => void
  deselectKeys: (keys: string[]) => void

  setSearch: (tabId: TabId, search: SearchFilter, folder?: string) => void
  setSearchKey: (tabId: TabId, key: string) => void
  setSearchType: (tabId: TabId, type: DataType | undefined) => void
  setFolder: (tabId: TabId, folder: string) => void

  setValuesSearch: (tabId: TabId, search: ValuesSearchFilter) => void
  setValuesSearchIndex: (tabId: TabId, index: string) => void
  setValuesSearchQuery: (tabId: TabId, query: string, writtenBy: "ui" | "code") => void
  setIsValuesSearchSelected: (tabId: TabId, isSelected: boolean) => void
  setQueryBuilderMode: (tabId: TabId, mode: "ui" | "code") => void

  searchHistory: string[]
  addSearchHistory: (key: string) => void

  aiDataSharingConsent: boolean
  setAiDataSharingConsent: (consent: boolean) => void

  keyListView: KeyListView
  setKeyListView: (view: KeyListView) => void
  folderDelimiter: string
  setFolderDelimiter: (delimiter: string) => void
}

export type DatabrowserStoreObject = UseBoundStore<StoreApi<DatabrowserStore>>

const MAX_CLOSED_TAB_GROUPS = 10

/**
 * The tab to select after closing `id`: its left neighbour (or right, if it was first) in the
 * tab bar, which shows pinned tabs first rather than in stored order.
 */
const getTabToSelectAfterClose = (tabs: [TabId, TabData][], id: TabId): TabId | undefined => {
  const visualTabs = [
    ...tabs.filter(([, data]) => data.pinned),
    ...tabs.filter(([, data]) => !data.pinned),
  ]
  const index = visualTabs.findIndex(([tabId]) => tabId === id)
  return (visualTabs[index - 1] ?? visualTabs[index + 1])?.[0]
}

const createTabData = (id: TabId): TabData => ({
  id,
  selectedKeys: [],
  search: { key: "", type: undefined },
  valuesSearch: { index: "", queries: {}, queryBuilderMode: "ui" },
  isValuesSearchSelected: false,
  pinned: false,
})

// Changing the delimiter invalidates saved folder paths, including those in closed tabs.
// Keep open editors and searches that were not relative to the old folder.
const resetFolder = (tab: TabData, view: KeyListView): TabData =>
  tab.folder
    ? {
        ...tab,
        folder: "",
        search:
          view === "flat" || tab.search.type === "search" ? tab.search : { ...tab.search, key: "" },
      }
    : tab

// A view switch applies to every tab, including searches restored with Undo close.
const flattenFolder = (tab: TabData): TabData => {
  if (!tab.folder) return tab
  if (tab.search.type === "search") return { ...tab, folder: "" }
  return {
    ...tab,
    folder: "",
    search: { ...tab.search, key: getFlatFolderMatch(tab.folder, tab.search.key) },
  }
}

export const storeCreator: StateCreator<DatabrowserStore> = (set, get) => {
  const pushClosedTabs = (tabs: TabData[]) =>
    tabs.length > 0 ? [...get().closedTabs, tabs].slice(-MAX_CLOSED_TAB_GROUPS) : get().closedTabs

  return {
    selectedTab: undefined,
    tabs: [],
    closedTabs: [],

    addTab: (initial) => {
      const id = crypto.randomUUID() as TabId

      set((old) => ({
        tabs: [...old.tabs, [id, { ...createTabData(id), ...initial }]],
        selectedTab: id,
      }))

      return id
    },

    openKeyInNewTab: (sourceTabId, key, listItem) => {
      const id = crypto.randomUUID() as TabId

      set((old) => {
        const source = old.tabs.find(([tabId]) => tabId === sourceTabId)?.[1]
        const newTabData: TabData = {
          ...createTabData(id),
          ...(source && {
            folder: source.folder,
            search: source.search,
            valuesSearch: source.valuesSearch,
            isValuesSearchSelected: source.isValuesSearchSelected,
          }),
          selectedKeys: [key],
          selectedListItem: listItem,
        }

        return { tabs: [...old.tabs, [id, newTabData]], selectedTab: id }
      })

      return id
    },

    reorderTabs: (oldIndex, newIndex) => {
      set((old) => {
        // Don't allow reordering pinned tabs
        const [, oldTabData] = old.tabs[oldIndex]
        const [, newTabData] = old.tabs[newIndex]
        if (oldTabData.pinned || newTabData.pinned) return old

        const newTabs = [...old.tabs]
        const [movedTab] = newTabs.splice(oldIndex, 1)
        newTabs.splice(newIndex, 0, movedTab)
        return { ...old, tabs: newTabs }
      })
    },

    removeTab: (id) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([tabId]) => tabId === id)
        if (tabIndex === -1) return old

        // Don't remove pinned tabs via X button
        const [, tabData] = old.tabs[tabIndex]
        if (tabData.pinned) return old

        const newTabs = [...old.tabs]
        newTabs.splice(tabIndex, 1)

        // If we're removing the selected tab, select the tab to the left
        const selectedTab =
          old.selectedTab === id ? getTabToSelectAfterClose(old.tabs, id) : old.selectedTab

        return {
          tabs: newTabs,
          selectedTab,
          closedTabs: pushClosedTabs([tabData]),
        }
      })
    },

    forceRemoveTab: (id) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([tabId]) => tabId === id)
        if (tabIndex === -1) return old

        const [, tabData] = old.tabs[tabIndex]

        const newTabs = [...old.tabs]
        newTabs.splice(tabIndex, 1)

        // If we're removing the selected tab, select the tab to the left
        const selectedTab =
          old.selectedTab === id ? getTabToSelectAfterClose(old.tabs, id) : old.selectedTab

        return {
          tabs: newTabs,
          selectedTab,
          closedTabs: pushClosedTabs([tabData]),
        }
      })
    },

    togglePinTab: (id) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([tabId]) => tabId === id)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [tabId, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, pinned: !tabData.pinned }]

        return { ...old, tabs: newTabs }
      })
    },

    duplicateTab: (id) => {
      let newId: TabId | undefined
      set((old) => {
        const tabIndex = old.tabs.findIndex(([tabId]) => tabId === id)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newId = crypto.randomUUID() as TabId
        const duplicated: [TabId, TabData] = [newId, { ...tabData, id: newId }]

        // Insert right after the original tab
        newTabs.splice(tabIndex + 1, 0, duplicated)

        return { ...old, tabs: newTabs, selectedTab: newId }
      })
      return newId
    },

    closeOtherTabs: (id) => {
      set((old) => {
        const exists = old.tabs.some(([tabId]) => tabId === id)
        if (!exists) return old

        const closed = old.tabs.filter(([tabId]) => tabId !== id).map(([, data]) => data)

        const newTabs: [TabId, TabData][] = old.tabs.filter(([tabId]) => tabId === id)
        return {
          ...old,
          tabs: newTabs,
          selectedTab: id,
          closedTabs: pushClosedTabs(closed),
        }
      })
    },

    closeAllButPinned: () => {
      set((old) => {
        const closed = old.tabs.filter(([, data]) => !data.pinned).map(([, data]) => data)

        const newTabs = old.tabs.filter(([, data]) => data.pinned)
        const newSelected = newTabs.length > 0 ? newTabs[0][0] : undefined
        return {
          ...old,
          tabs: newTabs,
          selectedTab: newSelected,
          closedTabs: pushClosedTabs(closed),
        }
      })
    },

    reopenClosedTab: () => {
      let reopenedId: TabId | undefined
      set((old) => {
        const group = old.closedTabs.at(-1)
        if (!group) return old

        reopenedId = group.at(-1)?.id
        return {
          ...old,
          tabs: [...old.tabs, ...group.map((tab) => [tab.id, tab] as [TabId, TabData])],
          selectedTab: reopenedId,
          closedTabs: old.closedTabs.slice(0, -1),
        }
      })
      return reopenedId
    },

    selectTab: (id) => {
      set({ selectedTab: id })
    },

    getSelectedKeys: (tabId) => {
      return get().tabs.find(([id]) => id === tabId)?.[1]?.selectedKeys ?? []
    },

    setSelectedKey: (tabId, key) => {
      get().setSelectedKeys(tabId, key === undefined ? [] : [key])
    },

    setSelectedKeys: (tabId, keys) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, selectedKeys: keys, selectedListItem: undefined }]

        return { ...old, tabs: newTabs }
      })
    },

    // Drops keys (e.g. deleted ones) from every tab's selection, closed tabs included
    deselectKeys: (keys) => {
      const prune = (data: TabData): TabData =>
        data.selectedKeys?.some((key) => keys.includes(key))
          ? {
              ...data,
              selectedKeys: data.selectedKeys.filter((key) => !keys.includes(key)),
              selectedListItem: undefined,
            }
          : data

      set((old) => ({
        tabs: old.tabs.map(([id, data]) => [id, prune(data)]),
        closedTabs: old.closedTabs.map((group) => group.map((data) => prune(data))),
      }))
    },

    setSelectedListItem: (tabId, item) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, selectedListItem: item }]

        return { ...old, tabs: newTabs }
      })
    },

    setSearch: (tabId, search, folder) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, search, folder: folder ?? tabData.folder }]

        return { ...old, tabs: newTabs }
      })
    },

    setSearchKey: (tabId, key) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            search: { ...tabData.search, key },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    setSearchType: (tabId, type) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            search: { ...tabData.search, type },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    setFolder: (tabId, folder) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        // Selection ranges and relative searches belong to the folder they started in.
        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            folder,
            selectedKeys: [],
            selectedListItem: undefined,
            search: { ...tabData.search, key: "" },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    setValuesSearch: (tabId, valuesSearch) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, valuesSearch }]

        return { ...old, tabs: newTabs }
      })
    },

    setValuesSearchIndex: (tabId, index) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            valuesSearch: { ...tabData.valuesSearch, index },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    setValuesSearchQuery: (tabId, query, writtenBy) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        const currentIndex = tabData.valuesSearch.index
        // Writing the same string again is not an edit, so it keeps the editor that wrote it
        // (e.g. the code editor reports its unchanged value when it refreshes its types)
        if (tabData.valuesSearch.queries[currentIndex] === query) return old

        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            valuesSearch: {
              ...tabData.valuesSearch,
              queries: { ...tabData.valuesSearch.queries, [currentIndex]: query },
              queryWrittenBy: { ...tabData.valuesSearch.queryWrittenBy, [currentIndex]: writtenBy },
            },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    setIsValuesSearchSelected: (tabId, isSelected) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [tabId, { ...tabData, isValuesSearchSelected: isSelected }]

        return { ...old, tabs: newTabs }
      })
    },

    setQueryBuilderMode: (tabId, mode) => {
      set((old) => {
        const tabIndex = old.tabs.findIndex(([id]) => id === tabId)
        if (tabIndex === -1) return old

        const newTabs = [...old.tabs]
        const [, tabData] = newTabs[tabIndex]
        newTabs[tabIndex] = [
          tabId,
          {
            ...tabData,
            valuesSearch: { ...tabData.valuesSearch, queryBuilderMode: mode },
          },
        ]

        return { ...old, tabs: newTabs }
      })
    },

    searchHistory: [],
    addSearchHistory: (key) => {
      set((old) => ({ ...old, searchHistory: [key, ...old.searchHistory] }))
    },

    aiDataSharingConsent: false,
    setAiDataSharingConsent: (consent) => {
      set({ aiDataSharingConsent: consent })
    },

    keyListView: "folders",
    setKeyListView: (view) => {
      set((old) => {
        if (old.keyListView === view) return old
        if (view === "folders") return { keyListView: view }
        return {
          keyListView: view,
          tabs: old.tabs.map(([id, tab]): [TabId, TabData] => [id, flattenFolder(tab)]),
          closedTabs: old.closedTabs.map((group) => group.map((tab) => flattenFolder(tab))),
        }
      })
    },

    folderDelimiter: DEFAULT_FOLDER_DELIMITER,
    setFolderDelimiter: (delimiter) => {
      set((old) => ({
        folderDelimiter: delimiter,
        tabs: old.tabs.map(([id, data]) => [id, resetFolder(data, old.keyListView)]),
        closedTabs: old.closedTabs.map((group) =>
          group.map((tab) => resetFolder(tab, old.keyListView))
        ),
      }))
    },
  }
}
