import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TrayHoverApp } from "./tray-hover"

const api = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }))
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }))
vi.mock("@tauri-apps/api/event", () => ({ listen: api.listen }))

const model = (name: string) => ({
  dark: true, glass: false,
  groups: [{ name, items: [{ label: "Weekly", caption: "42%" }] }],
})

beforeEach(() => {
  api.invoke.mockReset()
  api.listen.mockReset()
  api.listen.mockResolvedValue(vi.fn())
})
afterEach(() => {
  cleanup()
  document.documentElement.classList.remove("dark", "glass")
})

describe("tray hover", () => {
  it("renders provider text without interpreting markup", async () => {
    const name = '<img src=x onerror="alert(1)">'
    api.invoke.mockResolvedValue(model(name))
    render(<TrayHoverApp />)
    expect(await screen.findByText(name)).toBeTruthy()
    expect(document.querySelector("img")).toBeNull()
    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })

  it("keeps a live update when an older snapshot arrives later", async () => {
    let update: (event: { payload: ReturnType<typeof model> }) => void = () => {}
    let resolveSnapshot: (value: ReturnType<typeof model>) => void = () => {}
    api.listen.mockImplementation(async (_event, callback) => {
      update = callback
      return vi.fn()
    })
    api.invoke.mockReturnValue(new Promise((resolve) => { resolveSnapshot = resolve }))
    render(<TrayHoverApp />)
    await waitFor(() => expect(api.invoke).toHaveBeenCalledWith("tray_hover_model"))
    await act(async () => update({ payload: model("Current") }))
    await act(async () => resolveSnapshot(model("Stale")))
    expect(screen.getByText("Current")).toBeTruthy()
    expect(screen.queryByText("Stale")).toBeNull()
  })

  it("removes a subscription that resolves after unmount", async () => {
    let resolveSubscription: (stop: () => void) => void = () => {}
    const stop = vi.fn()
    api.listen.mockReturnValue(new Promise((resolve) => { resolveSubscription = resolve }))
    const { unmount } = render(<TrayHoverApp />)
    unmount()
    await act(async () => resolveSubscription(stop))
    expect(stop).toHaveBeenCalledOnce()
    expect(api.invoke).not.toHaveBeenCalled()
  })
})
