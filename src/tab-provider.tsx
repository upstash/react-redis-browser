import { createContext, useContext, useMemo } from "react"

import type { SearchFilter, SelectedItem, ValuesSearchFilter } from "./store"
import { useDatabrowserStore, type TabId } from "./store"
import type { DataType } from "./types"

const TabIdContext = createContext<TabId | undefined>(undefined)

export const TabIdProvider = ({ children, value }: { children: React.ReactNode; value: TabId }) => {
  return <TabIdContext.Provider value={value}>{children}</TabIdContext.Provider>
}

export const useTabId = () => {
  const tabId = useContext(TabIdContext)
  if (!tabId) {
    throw new Error("useTabId must be used within a TabProvider")
  }
  return tabId
}

export const useTab = () => {
  const {
    selectedTab,
    tabs,
    setSelectedKey,
    setSelectedKeys,
    setSelectedListItem,
    setSearch,
    setSearchKey,
    setSearchType,
    setFolder,
    setValuesSearch,
    setValuesSearchIndex,
    setValuesSearchQuery,
    setIsValuesSearchSelected,
    setQueryBuilderMode,
  } = useDatabrowserStore()
  const tabId = useTabId()
  const tabData = useMemo(() => tabs.find(([id]) => id === tabId)?.[1], [tabs, tabId])

  if (!selectedTab) throw new Error("selectedTab is undefined when using useTab()")
  if (!tabData) throw new Error("tabData is undefined when using useTab()")

  return useMemo(
    () => ({
      active: selectedTab === tabId,
      selectedKey: tabData.selectedKeys?.[0], // Backwards compatibility - first selected key
      selectedKeys: tabData.selectedKeys ?? [],
      selectedListItem: tabData.selectedListItem,
      search: tabData.search,
      valuesSearch: {
        ...tabData.valuesSearch,
        query: tabData.valuesSearch.queries[tabData.valuesSearch.index] ?? "",
        // Queries without a tag could have been typed in the code editor
        queryWrittenBy: tabData.valuesSearch.queryWrittenBy?.[tabData.valuesSearch.index] ?? "code",
      },
      isValuesSearchSelected: tabData.isValuesSearchSelected,
      queryBuilderMode: tabData.valuesSearch.queryBuilderMode ?? "ui",
      pinned: tabData.pinned,
      folder: tabData.folder ?? "",

      setSelectedKey: (key: string | undefined) => setSelectedKey(tabId, key),
      setSelectedKeys: (keys: string[]) => setSelectedKeys(tabId, keys),
      setSelectedListItem: (item: SelectedItem | undefined) => setSelectedListItem(tabId, item),
      setSearch: (search: SearchFilter, folder?: string) => setSearch(tabId, search, folder),
      setSearchKey: (key: string) => setSearchKey(tabId, key),
      setSearchType: (type: DataType | undefined) => setSearchType(tabId, type),
      setFolder: (folder: string) => setFolder(tabId, folder),
      setValuesSearch: (search: ValuesSearchFilter) => setValuesSearch(tabId, search),
      setValuesSearchIndex: (index: string) => setValuesSearchIndex(tabId, index),
      setValuesSearchQuery: (query: string, writtenBy: "ui" | "code") =>
        setValuesSearchQuery(tabId, query, writtenBy),
      setIsValuesSearchSelected: (isSelected: boolean) =>
        setIsValuesSearchSelected(tabId, isSelected),
      setQueryBuilderMode: (mode: "ui" | "code") => setQueryBuilderMode(tabId, mode),
    }),
    [selectedTab, tabs, tabId]
  )
}
