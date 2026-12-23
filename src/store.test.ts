import { describe, expect, test } from "bun:test"
import { create } from "zustand"

import { storeCreator, type TabId } from "./store"

const setup = () => {
  const store = create(storeCreator)
  const ids = [store.getState().addTab(), store.getState().addTab(), store.getState().addTab()]
  return { store, ids }
}

describe("deselectKeys", () => {
  test("removes keys from open and closed tab selections", () => {
    const { store, ids } = setup()
    const [a, b, c] = ids
    store.getState().setSelectedKeys(a, ["k1", "k2", "k3"])
    store.getState().setSelectedKeys(b, ["k1"])
    store.getState().setSelectedKeys(c, ["k2"])
    store.getState().removeTab(c)

    store.getState().deselectKeys(["k1", "k2"])

    const selected = (id: TabId) => store.getState().getSelectedKeys(id)
    expect(selected(a)).toEqual(["k3"])
    expect(selected(b)).toEqual([])
    expect(store.getState().closedTabs.at(-1)?.[0].selectedKeys).toEqual([])
  })
})

describe("removeTab", () => {
  test("selects the left neighbour, or the right one for the first tab", () => {
    const { store, ids } = setup()
    const [a, b, c] = ids

    store.getState().selectTab(b)
    store.getState().removeTab(b)
    expect(store.getState().selectedTab).toBe(a)

    store.getState().removeTab(a)
    expect(store.getState().selectedTab).toBe(c)
  })

  test("follows the tab bar order, where pinned tabs come first", () => {
    // Stored order a, b, p; shown as p (pinned), a, b
    const { store, ids } = setup()
    const [a, b, p] = ids
    store.getState().togglePinTab(p)

    store.getState().selectTab(a)
    store.getState().removeTab(a)
    expect(store.getState().selectedTab).toBe(p)

    store.getState().selectTab(b)
    store.getState().forceRemoveTab(b)
    expect(store.getState().selectedTab).toBe(p)
  })
})

describe("folders", () => {
  test("navigation clears the old selection and relative pattern but keeps the type", () => {
    const {
      store,
      ids: [id],
    } = setup()
    const state = store.getState()
    state.setSelectedKeys(id, ["one", "two"])
    state.setSelectedListItem(id, { key: "field" })
    state.setSearch(id, { key: "u*", type: "hash" })
    state.setFolder(id, "user:")
    const tab = store.getState().tabs[0][1]
    expect(tab.selectedKeys).toEqual([])
    expect(tab.selectedListItem).toBeUndefined()
    expect(tab.search).toEqual({ key: "", type: "hash" })
    state.setSearchKey(id, "item*")
    state.openKeyInNewTab(id, "user:item1")
    expect(store.getState().tabs.at(-1)?.[1]).toMatchObject({
      folder: "user:",
      search: { key: "item*", type: "hash" },
      selectedKeys: ["user:item1"],
    })
  })

  test("switching views keeps open and closed searches scoped to the same keys", () => {
    const {
      store,
      ids: [a, b],
    } = setup()
    const state = store.getState()
    state.setFolder(a, "customer:")
    state.setSearch(a, { key: "000*", type: "string" })
    state.setFolder(b, String.raw`logs\Error:`)
    state.removeTab(b)
    state.setKeyListView("flat")
    expect(store.getState().tabs[0][1]).toMatchObject({
      folder: "",
      search: { key: "customer:000*", type: "string" },
    })
    state.reopenClosedTab()
    expect(store.getState().tabs.at(-1)?.[1]).toMatchObject({
      folder: "",
      search: { key: String.raw`logs[\\]Error:*` },
    })
    state.setSearchKey(a, "order:123*")
    state.setKeyListView("folders")
    expect(store.getState().tabs[0][1]).toMatchObject({ folder: "", search: { key: "order:123*" } })
  })

  test("changing the delimiter in flat mode preserves the global search", () => {
    const {
      store,
      ids: [id],
    } = setup()
    const state = store.getState()
    state.setFolder(id, "user:")
    state.setKeyListView("flat")
    state.setSearchKey(id, "global*")
    state.setFolderDelimiter("/")
    expect(store.getState().tabs[0][1]).toMatchObject({ folder: "", search: { key: "global*" } })
  })

  test("changing the delimiter resets closed folders too, without clearing root searches", () => {
    const {
      store,
      ids: [a, b, c],
    } = setup()
    const state = store.getState()
    state.setFolder(a, "user:1:")
    state.setSearchKey(a, "item*")
    state.removeTab(a)
    state.setFolder(b, "order:")
    state.setSearchKey(c, "keep*")
    state.setFolderDelimiter("/")
    state.reopenClosedTab()
    expect(store.getState().tabs.map(([, tab]) => [tab.folder ?? "", tab.search.key])).toEqual([
      ["", ""],
      ["", "keep*"],
      ["", ""],
    ])
  })
})
