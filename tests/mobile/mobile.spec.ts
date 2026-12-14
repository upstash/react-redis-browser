import { test as base, expect } from "@playwright/test"

// Every command the mocked server received, and how many of its replies were HTTP errors
type MockLog = { commands: unknown[][]; failedResponses: number }

const test = base.extend<{ searchMode: boolean; folders: boolean; mockLog: MockLog }>({
  searchMode: [false, { option: true }],
  // Whether the mocked server supports SCAN ... DELIMITER, like Upstash Redis with folders
  folders: [false, { option: true }],
  // eslint-disable-next-line no-empty-pattern
  mockLog: async ({}, use) => use({ commands: [], failedResponses: 0 }),
})

const keys = Array.from({ length: 100 }, (_, index) => `customer:${String(index).padStart(3, "0")}`)
const hashKey = "customer:profile"
const fields = Array.from({ length: 60 }, (_, index) => `field-${index}`)
const longKey = `session:${"long-key-name-".repeat(8)}`

const encode = (value: unknown): unknown => {
  if (typeof value === "string") return Buffer.from(value).toString("base64")
  if (Array.isArray(value)) return value.map((item) => encode(item))
  return value
}

const getType = (key: string) => (key === hashKey ? "hash" : "string")

// An error reply of the mocked Redis server
class RedisError extends Error {}

/**
 * Lists `matching` like `SCAN ... DELIMITER d WITHCOUNT`: keys below `prefix` with another
 * delimiter are grouped into folders, including folders containing a single key.
 */
const scanFolders = (matching: string[], prefix: string, delimiter: string) => {
  const groups = new Map<string, string[]>()
  for (const key of matching) {
    const index = key.indexOf(delimiter, prefix.length)
    const name = index === -1 ? key : key.slice(0, index + delimiter.length)
    groups.set(name, [...(groups.get(name) ?? []), key])
  }
  return [...groups].flatMap(([name, inside]) =>
    inside[0].includes(delimiter, prefix.length)
      ? [name, "folder", inside.length > 10 ? "10+" : String(inside.length)]
      : [name, getType(name), "1"]
  )
}

test.beforeEach(async ({ page, baseURL, searchMode, folders, mockLog }) => {
  await page.addInitScript(() => {
    ;(window as any).__PLAYWRIGHT__ = true
  })
  const createdKeys = new Set<string>()
  const indexes = new Set(searchMode ? ["idx_customers"] : [])
  await page.route("**/*", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === new URL(baseURL!).origin) return route.continue()
    // Nothing in these tests can contact a real Redis database.
    if (url.hostname !== "mobile-test.invalid") return route.abort()

    const execute = (command: unknown[]) => {
      const [name, key] = command.map(String)
      switch (name.toUpperCase()) {
        case "SCAN": {
          const matchIndex = command.indexOf("MATCH")
          const prefix =
            matchIndex >= 0
              ? String(command[matchIndex + 1])
                  .replaceAll("*", "")
                  .replaceAll(/\\(.)/g, "$1")
              : ""
          const typeIndex = command.indexOf("TYPE")
          const type = typeIndex < 0 ? undefined : command[typeIndex + 1]
          const matching = [
            ...keys,
            ...createdKeys,
            ...indexes,
            hashKey,
            longKey,
            "",
            ...(folders ? ["cache[1]:item"] : []),
          ].filter((key) => key.startsWith(prefix) && (!type || getType(key) === type))
          const delimiterIndex = command.indexOf("DELIMITER")
          if (delimiterIndex >= 0) {
            // Servers without folder support reject DELIMITER
            if (!folders) throw new RedisError("ERR syntax error")
            return ["0", scanFolders(matching, prefix, String(command[delimiterIndex + 1]))]
          }
          const withType = command.includes("WITHTYPE")
          return ["0", withType ? matching.flatMap((key) => [key, getType(key)]) : matching]
        }
        case "SEARCH.LISTINDEXES": {
          return [...indexes].map((index) => ["name", index, "type", "STRING"])
        }
        case "SEARCH.CREATE": {
          indexes.add(key)
          return "OK"
        }
        case "SEARCH.DROP": {
          indexes.delete(key)
          return "OK"
        }
        case "SEARCH.DESCRIBE": {
          return [
            "name",
            key,
            "type",
            "STRING",
            "prefixes",
            ["customer:"],
            "language",
            "english",
            "schema",
            [["name", "TEXT"]],
          ]
        }
        case "SEARCH.QUERY": {
          if (!indexes.has(key)) throw new RedisError("ERR index not found")
          return [[keys[0], "1", []]]
        }
        case "HSCAN": {
          return ["0", fields.flatMap((field) => [field, `Value for ${field}`])]
        }
        case "HLEN": {
          return fields.length
        }
        case "HTTL": {
          return Array.from({ length: Number(command[3]) }, () => -1)
        }
        case "GET": {
          return `Value for ${key}`
        }
        case "TYPE": {
          return "string"
        }
        case "TTL": {
          return -1
        }
        case "MEMORY": {
          return 128
        }
        case "EXISTS": {
          return createdKeys.has(key) ? 1 : 0
        }
        case "SET": {
          createdKeys.add(key)
          return "OK"
        }
        default: {
          throw new Error(`Unexpected mocked command: ${name}`)
        }
      }
    }
    const run = (command: unknown[]): { result?: unknown; error?: string } => {
      mockLog.commands.push(command)
      try {
        return { result: encode(execute(command)) }
      } catch (error) {
        if (error instanceof RedisError) return { error: error.message }
        throw error
      }
    }
    const body = request.postDataJSON()
    // Like Upstash REST, the pipeline endpoint returns errors inside a 200 response, a
    // single command returns them with a 400.
    if (Array.isArray(body[0]))
      return route.fulfill({ json: body.map((command: unknown[]) => run(command)) })
    const response = run(body)
    if (response.error !== undefined) mockLog.failedResponses += 1
    await route.fulfill({ status: response.error === undefined ? 200 : 400, json: response })
  })
  // Folder tests install their own scan routes or storage before the first navigation.
  // Loading the Vite module graph twice can consume the whole CI timeout.
  if (folders) return
  await page.goto(`/tests/mobile/index.html${searchMode ? "?search" : ""}`)
  await expect(page.getByRole("button", { name: keys[0], exact: true })).toBeVisible()
})

test("touch opens a full-width detail, and Back restores list scroll", async ({ page }) => {
  const row = page.locator(`[data-key="${keys[40]}"]`)
  await row.scrollIntoViewIfNeeded()
  const scroll = page.locator("[data-radix-scroll-area-viewport]").first()
  const before = await scroll.evaluate((element) => element.scrollTop)
  expect(before).toBeGreaterThan(0)
  const box = await row.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(44)
  await row.tap()
  await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue(`Value for ${keys[40]}`)
  await expect(page.getByPlaceholder("Search")).not.toBeVisible()
  await expect(row).not.toBeVisible()
  await page.getByRole("button", { name: "Back to keys" }).tap()
  await expect(row).toBeVisible()
  expect(await scroll.evaluate((element) => element.scrollTop)).toBe(before)
  await row.tap()
  await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue(`Value for ${keys[40]}`)
})

test("search, long key details, and create dialog fit a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const search = page.getByPlaceholder("Search")
  await search.fill("session:")
  await search.press("Enter")
  await page.getByRole("button", { name: longKey, exact: true }).tap()
  await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue(`Value for ${longKey}`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.getByRole("button", { name: "Back to keys" }).tap()
  await expect(search).toHaveValue("session:")
  await page.getByTestId("add-key-button").tap()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(320)
  await page.getByRole("button", { name: "Close", exact: true }).tap()
})

test("native mobile editing supports cancel and save", async ({ page }) => {
  await page.getByRole("button", { name: keys[0], exact: true }).tap()
  const editor = page.getByRole("textbox", { name: "editor" })
  await expect(editor).toHaveValue(`Value for ${keys[0]}`)
  await expect(editor).toHaveJSProperty("tagName", "TEXTAREA")
  await editor.fill("Updated\nmultiline value")
  await page.getByRole("button", { name: "Cancel", exact: true }).tap()
  await expect(editor).toHaveValue(`Value for ${keys[0]}`)
  await editor.fill("Updated value")
  const save = page.getByRole("button", { name: "Save", exact: true })
  await expect(save).toBeEnabled()
  const request = page.waitForRequest((request) => request.postData()?.includes('"set"') ?? false)
  await save.tap()
  await request
})

test("layout follows container width and preserves desktop split panes", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  const row = page.locator(`[data-key="${keys[0]}"]`)
  await row.click()
  await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue(`Value for ${keys[0]}`)
  await expect(row).toBeVisible()
  await expect(page.getByRole("button", { name: "Back to keys" })).not.toBeVisible()
  await page.locator("#root").evaluate((element) => {
    element.style.width = "390px"
  })
  await expect(page.getByRole("button", { name: "Back to keys" })).toBeVisible()
  await expect(row).not.toBeVisible()
  await page.getByRole("button", { name: "Back to keys" }).click()
  await expect(row).toBeVisible()
})

test("hash rows remain tappable after scrolling and returning from the item editor", async ({
  page,
}) => {
  await page.getByPlaceholder("Search").fill(hashKey)
  await page.getByPlaceholder("Search").press("Enter")
  await page.getByRole("button", { name: hashKey, exact: true }).tap()
  const row = page.getByRole("row", { name: "field-40 Value for field-40", exact: true })
  await row.scrollIntoViewIfNeeded()
  const viewport = page.locator(".browser-detail [data-radix-scroll-area-viewport]").last()
  const before = await viewport.evaluate((element) => element.scrollTop)
  expect(before).toBeGreaterThan(0)
  await row.getByText("field-40", { exact: true }).tap()
  await expect(page.getByRole("textbox", { name: "editor" }).nth(1)).toHaveValue(
    "Value for field-40"
  )
  await page.getByRole("button", { name: "Cancel", exact: true }).tap()
  await expect(row).toBeVisible()
  expect(await viewport.evaluate((element) => element.scrollTop)).toBe(before)
  await row.getByText("field-40", { exact: true }).tap()
  await expect(page.getByRole("textbox", { name: "editor" }).nth(1)).toHaveValue(
    "Value for field-40"
  )
})

test("empty key names open on touch", async ({ page }) => {
  const row = page.getByRole("button", { name: "(Empty Key)", exact: true })
  await row.scrollIntoViewIfNeeded()
  await row.tap()
  await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue("Value for ")
  await expect(page.locator('[id^="tab-"]')).toContainText("(Empty Key)")
})

test("unsaved string edits survive rotation in both directions", async ({ page }) => {
  await page.getByRole("button", { name: keys[0], exact: true }).tap()
  const editor = page.getByRole("textbox", { name: "editor" })
  const draft = "Unsaved string draft"
  await editor.fill(draft)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.getByRole("button", { name: "Back to keys" })).not.toBeVisible()
  await expect(editor).toHaveValue(draft)
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(editor).toHaveValue(draft)
  await page.getByRole("button", { name: "Cancel", exact: true }).tap()
  await expect(editor).toHaveValue(`Value for ${keys[0]}`)
})

test("unsaved hash field and value edits survive rotation", async ({ page }) => {
  await page.getByPlaceholder("Search").fill(hashKey)
  await page.getByPlaceholder("Search").press("Enter")
  await page.getByRole("button", { name: hashKey, exact: true }).tap()
  await page.getByRole("row", { name: "field-0 Value for field-0", exact: true }).tap()
  const editors = page.getByRole("textbox", { name: "editor" })
  await editors.nth(0).fill("renamed-field")
  await editors.nth(1).fill("Unsaved hash value")
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.getByRole("button", { name: "Back to keys" })).not.toBeVisible()
  await expect(editors.nth(0)).toHaveValue("renamed-field")
  await expect(editors.nth(1)).toHaveValue("Unsaved hash value")
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(editors.nth(0)).toHaveValue("renamed-field")
  await expect(editors.nth(1)).toHaveValue("Unsaved hash value")
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
})

test("Back resumes pagination after an in-flight page finishes while hidden", async ({ page }) => {
  const cursors: string[] = []
  let releaseSecondPage!: () => void
  const secondPage = new Promise<void>((resolve) => {
    releaseSecondPage = resolve
  })
  await page.route("https://mobile-test.invalid/**", async (route) => {
    const command = route.request().postDataJSON() as string[]
    if (
      typeof command[0] !== "string" ||
      command[0].toUpperCase() !== "SCAN" ||
      !command.includes("sparse:*")
    ) {
      return route.fallback()
    }
    const cursor = command[1]
    cursors.push(cursor)
    if (cursor === "1") await secondPage
    const nextCursor = cursor === "2" ? "0" : String(Number(cursor) + 1)
    await route.fulfill({
      json: { result: encode([nextCursor, [`sparse:00${cursor}`, "string"]]) },
    })
  })
  await page.getByPlaceholder("Search").fill("sparse:")
  await page.getByPlaceholder("Search").press("Enter")
  await expect.poll(() => cursors).toEqual(["0", "1"])
  await page.getByRole("button", { name: "sparse:000", exact: true }).tap()
  releaseSecondPage()
  await expect(page.locator('[data-key="sparse:001"]')).toBeAttached()
  // Allow the viewport-fill timer to run while the list is hidden.
  await page.waitForTimeout(250)
  expect(cursors).toEqual(["0", "1"])
  await page.getByRole("button", { name: "Back to keys" }).tap()
  await expect(page.getByRole("button", { name: "sparse:002", exact: true })).toBeVisible()
  expect(cursors).toEqual(["0", "1", "2"])
})

test("a failed next page waits for an explicit retry", async ({ page }) => {
  const cursors: string[] = []
  await page.route("https://mobile-test.invalid/**", async (route) => {
    const command = route.request().postDataJSON() as string[]
    if (
      typeof command[0] !== "string" ||
      command[0].toUpperCase() !== "SCAN" ||
      !command.includes("denied:*")
    ) {
      return route.fallback()
    }
    cursors.push(command[1])
    if (command[1] === "0") {
      return route.fulfill({ json: { result: encode(["1", ["denied:000", "string"]]) } })
    }
    await route.fulfill({ status: 400, json: { error: "NOPERM this user has no permissions" } })
  })
  await page.getByPlaceholder("Search").fill("denied:")
  await page.getByPlaceholder("Search").press("Enter")
  await expect.poll(() => cursors).toEqual(["0", "1"])
  // Rerenders and viewport-fill timers must not reissue the failed page.
  await page.waitForTimeout(1000)
  expect(cursors).toEqual(["0", "1"])
  await page.getByRole("button", { name: "Retry", exact: true }).tap()
  await expect.poll(() => cursors).toEqual(["0", "1", "1"])
  await page.waitForTimeout(500)
  expect(cursors).toEqual(["0", "1", "1"])
})

test("a server without folders gets the flat list from one folder scan that does not fail", async ({
  page,
  mockLog,
}) => {
  // Give a follow-up support check the time to go out
  await page.waitForTimeout(500)
  expect(mockLog.commands.filter((command) => command.includes("DELIMITER"))).toHaveLength(1)
  expect(mockLog.failedResponses).toBe(0)
  await expect(page.getByRole("button", { name: "View options" })).not.toBeAttached()
})

test.describe("index changes with cached folders", () => {
  test.use({ folders: true, searchMode: true })

  test("a search-only embed does not scan keys before selecting an index", async ({
    page,
    mockLog,
  }) => {
    await page.goto("/tests/mobile/index.html?searchOnly")
    await expect(page.getByRole("button", { name: "customer:000 1.00" })).toBeVisible()
    expect(mockLog.commands.some(([name]) => name === "SCAN")).toBe(false)
  })

  test("creating an index refreshes a cached key listing", async ({ page }) => {
    await page.goto("/tests/mobile/index.html?search")
    const search = page.getByRole("button", { name: "Search", exact: true })
    const keysTab = page.getByRole("button", { name: "Keys", exact: true })
    const selector = page.locator(".browser-index-selector button", { hasText: "idx_customers" })
    await search.tap()
    await expect(selector).toBeVisible()
    await keysTab.tap()
    await expect(page.locator('[data-key="idx_customers"]')).toBeVisible()
    await search.tap()
    await selector.tap()
    await page.getByText("Create a new Index", { exact: true }).tap()
    await page.getByLabel("Index Key", { exact: true }).fill("idx_orders")
    await page.getByPlaceholder("user:, post:").fill("order:")
    await page.getByRole("button", { name: "Create", exact: true }).tap()
    await expect(page.getByLabel("Index Key", { exact: true })).not.toBeVisible()
    await keysTab.tap()
    await expect(page.locator('[data-key="idx_orders"]')).toBeVisible()
  })

  test("dropping an index does not query it again", async ({ page, mockLog }) => {
    await page.goto("/tests/mobile/index.html?search")
    await page.getByRole("button", { name: "Search", exact: true }).tap()
    await expect(page.getByRole("button", { name: "customer:000 1.00" })).toBeVisible()
    await page.getByRole("button", { name: "Index actions" }).tap()
    await page.getByRole("menuitem", { name: "Delete Index..." }).tap()
    mockLog.commands.length = 0
    await page.getByRole("button", { name: "Yes, Delete" }).tap()
    await expect(page.getByRole("button", { name: "Select an index" })).toBeVisible()
    expect(mockLog.commands).toContainEqual(["SEARCH.DROP", "idx_customers"])
    expect(mockLog.commands.some(([name]) => name === "SEARCH.QUERY")).toBe(false)
  })
})

test.describe("folders", () => {
  test.use({ folders: true })

  test("folders open on touch and show the keys inside", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    const folder = page.locator('[data-folder="customer:"]')
    await expect(folder).toContainText("10+")
    await expect(page.getByRole("button", { name: "View options" })).toBeVisible()
    await expect(page.locator('[data-folder="session:"]')).toContainText("1")
    await expect(page.locator(`[data-key="${longKey}"]`)).not.toBeAttached()
    const row = page.locator(`[data-key="${keys[0]}"]`)
    await expect(row).not.toBeAttached()
    await folder.tap()
    await expect(row).toHaveText("000")
    await expect(page.locator(`[data-key="${hashKey}"]`)).toBeAttached()
    await row.tap()
    await expect(page.getByRole("textbox", { name: "editor" })).toHaveValue(`Value for ${keys[0]}`)
    await page.getByRole("button", { name: "Back to keys" }).tap()
    await expect(row).toBeVisible()
    await page.getByRole("button", { name: "Top level" }).tap()
    await expect(folder).toBeVisible()
    await expect(row).not.toBeAttached()
  })

  test("opening a folder in another tab keeps its type filter", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    await page.getByRole("combobox").tap()
    await page.getByRole("option", { name: "Hash", exact: true }).tap()
    const folder = page.locator('[data-folder="customer:"]')
    await expect(folder).toContainText("1")
    await folder.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Open in new tab" }).click()
    await expect(page.locator(`[data-key="${hashKey}"]`)).toBeVisible()
    await expect(page.getByRole("combobox")).toHaveText("Hash")
    await expect(page.locator(`[data-key="${keys[0]}"]`)).not.toBeAttached()
  })

  test("a new tab refreshes a cached folder after a key is added", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    await page.setViewportSize({ width: 1200, height: 800 })
    const folder = page.locator('[data-folder="customer:"]')
    await folder.click()
    await expect(page.locator(`[data-key="${keys[0]}"]`)).toBeVisible()
    await page.getByRole("button", { name: "Top level" }).click()
    await page.getByTestId("add-key-button").click()
    const input = page.getByPlaceholder("mykey")
    await input.fill("customer:new")
    await input.press("Enter")
    await expect(page.getByRole("dialog")).not.toBeAttached()
    await folder.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Open in new tab" }).click()
    await expect(page.locator('[data-key="customer:new"]')).toBeAttached()
  })

  test("opening a cached folder clears an unsubmitted search and resets scroll", async ({
    page,
  }) => {
    await page.route("https://mobile-test.invalid/**", async (route) => {
      const [cmd] = route.request().postDataJSON()
      const rows = cmd.includes("customer:*")
        ? keys.flatMap((key) => [key, "string", "1"])
        : ["customer:", "folder", "10+", ...keys.flatMap((key) => ["other" + key, "folder", "1"])]
      await route.fulfill({ json: [{ result: encode(["0", rows]) }] })
    })
    await page.goto("/tests/mobile/index.html")
    await page.locator('[data-folder="customer:"]').tap()
    await page.locator(`[data-key="${keys.at(-1)}"]`).scrollIntoViewIfNeeded()
    const viewport = page.locator(".browser-sidebar [data-radix-scroll-area-viewport]")
    expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await page.getByPlaceholder("Search in customer").fill("draft")
    await page.getByRole("button", { name: "Top level" }).tap()
    await expect(page.getByPlaceholder("Search", { exact: true })).toHaveValue("")
    const first = page.locator('[data-folder="customer:"]')
    await expect(first).toBeInViewport()

    const changeDelimiter = async (value: string) => {
      await page.getByRole("button", { name: "View options" }).tap()
      const input = page.getByLabel("Folder delimiter")
      await input.fill(value)
      await input.press("Enter")
      await expect(page.getByRole("button", { name: `${value} Top level` })).toBeVisible()
    }
    await changeDelimiter("/")
    await page.locator("[data-folder]").last().scrollIntoViewIfNeeded()
    expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await changeDelimiter(":")
    await expect(first).toBeInViewport()
  })

  test("long-press opens folder actions without a native contextmenu event", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    await page
      .locator('[data-folder="customer:"]')
      .dispatchEvent("pointerdown", { pointerType: "touch" })
    await expect(page.getByRole("menuitem", { name: "Open folder" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: /Delete/ })).not.toBeAttached()
  })

  test("a saved folder search keeps its scope from the first scan", async ({ page, mockLog }) => {
    // This case intentionally loads the whole app twice to test a real persisted session.
    test.slow()
    await page.goto("/tests/mobile/index.html?persist")
    await page.locator('[data-folder="customer:"]').tap()
    const search = page.getByPlaceholder("Search in customer")
    await search.fill("*00*")
    await search.press("Enter")
    const first = page.locator(`[data-key="${keys[0]}"]`)
    await expect(first).toBeVisible()
    mockLog.commands.length = 0
    await page.reload()
    await expect(first).toBeVisible()
    expect(
      mockLog.commands
        .filter((cmd) => cmd.includes("MATCH"))
        .map((cmd) => cmd[cmd.indexOf("MATCH") + 1])
    ).toEqual(["customer:*00*"])
  })

  test("disabling folders preserves the scope of a restored search", async ({ page, mockLog }) => {
    test.slow()
    await page.goto("/tests/mobile/index.html?persist")
    await page.locator('[data-folder="customer:"]').tap()
    const search = page.getByRole("textbox", { name: /Search/ })
    await search.fill("000")
    await search.press("Enter")
    await expect(page.locator("[data-key]")).toHaveCount(1)
    mockLog.commands.length = 0
    await page.goto("/tests/mobile/index.html?persist&disableFolders")
    await expect(search).toHaveValue("customer:000")
    await expect(page.locator('[data-key="customer:000"]')).toBeVisible()
    expect(mockLog.commands.filter(([name]) => name === "SCAN")).toEqual([
      ["SCAN", "0", "MATCH", "customer:000*", "COUNT", "100", "WITHTYPE"],
    ])
  })

  test("flat fallback preserves an escaped folder search", async ({ page, mockLog }) => {
    await page.goto("/tests/mobile/index.html")
    await page.locator('[data-folder="cache[1]:"]').tap()
    const search = page.getByRole("textbox", { name: /Search/ })
    await search.fill("item")
    await page.route(
      "https://mobile-test.invalid/pipeline",
      (route) => route.fulfill({ json: [{ error: "ERR syntax error" }] }),
      { times: 1 }
    )
    await search.press("Enter")
    await expect(search).toHaveValue("cache[1]:item")
    await expect(page.locator('[data-key="cache[1]:item"]')).toBeVisible()
    expect(mockLog.commands.at(-1)).toContain(String.raw`cache\[1\]:item*`)
    expect(mockLog.commands.at(-1)).not.toContain("DELIMITER")
    await search.fill("customer:000")
    await search.press("Enter")
    await expect(page.locator('[data-key="customer:000"]')).toBeVisible()
  })

  test("a failed folder scan offers retry instead of an empty folder", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    const folder = page.locator('[data-folder="customer:"]')
    await expect(folder).toBeVisible()
    await page.route(
      "https://mobile-test.invalid/pipeline",
      (route) => route.fulfill({ json: [{ error: "NOPERM this user has no permissions" }] }),
      { times: 1 }
    )
    await folder.tap()
    const retry = page.getByRole("button", { name: "Retry", exact: true })
    await expect(retry).toBeVisible()
    await expect(page.getByText("This folder is empty")).not.toBeAttached()
    await retry.tap()
    await expect(page.locator('[data-key="customer:000"]')).toBeVisible()
  })

  test("history replays literal folder names from the root", async ({ page, mockLog }) => {
    await page.goto("/tests/mobile/index.html")
    await page.locator('[data-folder="cache[1]:"]').tap()
    const search = page.getByRole("textbox", { name: /Search/ })
    await search.fill("item")
    await search.press("Enter")
    await page.getByRole("button", { name: "Top level" }).tap()
    await search.tap()
    await page.getByText("cache[1]:item", { exact: true }).tap()
    await expect(page.locator('[data-key="cache[1]:item"]')).toBeVisible()
    expect(mockLog.commands.at(-1)).toContain(String.raw`cache\[1\]:item*`)
  })

  test("a later page of folders appears below already loaded keys", async ({ page }) => {
    await page.route("https://mobile-test.invalid/**", async (route) => {
      const [cmd] = route.request().postDataJSON()
      const result =
        cmd[1] === "0"
          ? ["1", keys.flatMap((key) => [key, "string", "1"])]
          : ["0", ["z:", "folder", "2"]]
      await route.fulfill({ json: [{ result: encode(result) }] })
    })
    await page.goto("/tests/mobile/index.html")
    await page.locator(`[data-key="${keys.at(-1)}"]`).scrollIntoViewIfNeeded()
    const last = page.locator("[data-key], [data-folder]").last()
    await expect(last).toHaveAttribute("data-folder", "z:")
  })

  test("bulk actions cannot include a selection hidden by a folder change", async ({ page }) => {
    await page.goto("/tests/mobile/index.html")
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.locator('[data-folder="customer:"]').click()
    await page.locator(`[data-key="${keys[0]}"]`).click()
    await page.getByRole("button", { name: "Top level" }).click()
    await page.locator('[data-folder="session:"]').click()
    const row = page.locator(`[data-key="${longKey}"]`)
    await row.click({ modifiers: ["Control"] })
    await row.click({ button: "right" })
    await expect(page.getByRole("menuitem", { name: "Delete key", exact: true })).toBeVisible()
  })
})

test.describe("search", () => {
  test.use({ searchMode: true })

  test("dynamic search panels retain their identities and resize after mode changes", async ({
    page,
  }) => {
    const warnings: string[] = []
    page.on("console", (message) => {
      if (message.type() === "warning" && message.text().includes("Panel id and order")) {
        warnings.push(message.text())
      }
    })
    await page.setViewportSize({ width: 1200, height: 900 })
    const results = page.locator('[data-panel-id^="panel-results-"]')
    await expect(results).toBeVisible()
    const resultId = await results.getAttribute("data-panel-id")
    for (let cycle = 0; cycle < 2; cycle++) {
      await page.getByRole("button", { name: "Search", exact: true }).click()
      const query = page.locator('[data-panel-id^="panel-query-"]')
      await expect(query).toBeVisible()
      await expect(page.getByRole("button", { name: "Index actions", exact: true })).toBeEnabled()
      await expect(results).toHaveAttribute("data-panel-id", resultId!)
      const before = await query.boundingBox()
      const handle = page.locator(
        '[data-panel-group-direction="vertical"] > [data-panel-resize-handle-id]'
      )
      const handleBox = await handle.boundingBox()
      await page.mouse.move(
        handleBox!.x + handleBox!.width / 2,
        handleBox!.y + handleBox!.height / 2
      )
      await page.mouse.down()
      await page.mouse.move(
        handleBox!.x + handleBox!.width / 2,
        handleBox!.y + handleBox!.height / 2 + 40,
        { steps: 5 }
      )
      await page.mouse.up()
      await expect
        .poll(async () => (await query.boundingBox())!.height)
        .toBeGreaterThan(before!.height + 20)
      await page.getByRole("button", { name: "Keys", exact: true }).click()
      await expect(query).not.toBeAttached()
      await expect(results).toHaveAttribute("data-panel-id", resultId!)
    }
    expect(warnings).toEqual([])
  })

  test("search results stay inside a short mobile embed", async ({ page }) => {
    await page.locator("#root").evaluate((element) => {
      element.style.height = "384px"
    })
    await page.getByRole("button", { name: "Search", exact: true }).tap()
    const result = page.getByRole("button", { name: "customer:000 1.00", exact: true })
    await expect(result).toBeVisible()
    const frame = (await page.locator("#root").boundingBox())!
    const box = (await result.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
      await page.evaluate(() => window.innerHeight)
    )
  })

  test("edit-index dialog fits a short landscape phone viewport", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    await page.getByRole("button", { name: "Search", exact: true }).tap()
    await expect(page.getByRole("button", { name: "customer:000 1.00", exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Index actions", exact: true }).tap()
    // Safari can deliver focus to the trigger after opening on touch pointerdown.
    await page.getByRole("menu").focus()
    await page.getByRole("button", { name: "Index actions", exact: true }).focus()
    await expect(page.getByRole("menu")).toHaveAttribute("data-state", "open")
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).not.toBeVisible()
    await page.getByRole("button", { name: "Index actions", exact: true }).tap()
    await expect(page.getByRole("menu")).toBeVisible()
    await page.getByRole("button", { name: "Search", exact: true }).tap()
    await expect(page.getByRole("menu")).not.toBeVisible()
    await page.getByRole("button", { name: "Index actions", exact: true }).tap()
    await page.getByRole("menuitem", { name: "Edit Index...", exact: true }).tap()
    const dialog = page.getByRole("dialog", { name: "Edit Index", exact: true })
    await expect(dialog).toBeVisible()
    // Wait for the opening animation before measuring the actual bounds.
    await expect.poll(async () => (await dialog.boundingBox())!.y).toBeGreaterThanOrEqual(15)
    const box = await dialog.boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual(375)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(844)
    await dialog.getByRole("button", { name: "Close", exact: true }).tap()
    await expect(dialog).not.toBeVisible()
  })
})
