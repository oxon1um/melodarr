// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiscoverClient } from "../components/discover-client";
import { ToastProvider } from "../components/ui/toast-provider";
import type { DiscoverHomeData } from "../lib/discover/home";

vi.mock("next/navigation", () => ({
  usePathname: () => "/discover",
  useSearchParams: () => new URLSearchParams(window.location.search)
}));

const homeData: DiscoverHomeData = {
  freshPickCount: 0,
  queuedRequestCount: 0,
  readyToPlayCount: 0,
  freshThisWeek: [],
  libraryStatus: "connected"
};

const results = {
  artists: [],
  albums: [
    { title: "First Album", artistName: "Example", releaseDate: "2020-01-01" },
    { title: "Second Album", artistName: "Example", releaseDate: "2024-01-01" }
  ],
  singles: [{ title: "Example Single", artistName: "Example" }]
};

const navigateHistory = async (direction: "back" | "forward") => {
  await act(async () => {
    const navigation = new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });
    window.history[direction]();
    await navigation;
  });
};

beforeEach(() => {
  window.history.replaceState(null, "", "/discover");
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Discover history", () => {
  it("restores search results, filters and sorting when navigating back and forward", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(results)));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<ToastProvider><DiscoverClient homeData={homeData} /></ToastProvider>);
    const input = screen.getByPlaceholderText<HTMLInputElement>("Search artists, albums, singles...");
    await user.type(input, "Example");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Second Album")).toBeDefined();
    expect(window.location.search).toBe("?q=Example");
    expect(screen.getByText("Example Single")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Albums (2)" }));
    expect(window.location.search).toBe("?q=Example&filter=albums");
    expect(screen.queryByText("Example Single")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Newest first" }));
    await user.click(screen.getByRole("option", { name: "Oldest first" }));
    expect(window.location.search).toBe("?q=Example&filter=albums&sort=oldest");
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent))
      .toEqual(["First Album", "Second Album"]);

    await navigateHistory("back");
    expect(screen.getByRole("button", { name: "Newest first" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Albums (2)" }).getAttribute("aria-pressed")).toBe("true");
    await navigateHistory("back");
    expect(screen.getByText("Example Single")).toBeDefined();
    await navigateHistory("back");
    expect(input.value).toBe("");
    expect(screen.getByText("Freshly added this week")).toBeDefined();

    await navigateHistory("forward");
    expect(input.value).toBe("Example");
    expect(screen.getByText("Second Album")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("restores a matching session snapshot when returning from another route", () => {
    const href = "/discover?q=Example&filter=albums&sort=oldest";
    window.history.replaceState(null, "", href);
    window.sessionStorage.setItem("melodarr:discover-snapshot", JSON.stringify({
      [href]: { query: "Example", filter: "albums", sort: "oldest", results }
    }));

    render(<ToastProvider><DiscoverClient homeData={homeData} /></ToastProvider>);

    expect(screen.getByRole("button", { name: "Albums (2)" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Oldest first" })).toBeDefined();
    expect(screen.getByText("First Album")).toBeDefined();
    expect(screen.queryByText("Example Single")).toBeNull();
  });
});
