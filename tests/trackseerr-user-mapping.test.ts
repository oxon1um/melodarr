import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  linkTrackseerrUser,
  resolveTrackseerrUser,
  unlinkTrackseerrUser,
  type MappingClient,
  type TrackseerrUserMapping
} from "@/lib/trackseerr/user-mapping";

const create = vi.fn();
const deleteMapping = vi.fn();

const client = {
  userTrackseerrMapping: {
    create,
    delete: deleteMapping
  }
} as unknown as MappingClient;

const mapping: TrackseerrUserMapping = {
  id: "map-1",
  userId: "user-1",
  trackseerrUserId: 42,
  trackseerrUsername: "doomcircus",
  linkedAt: new Date("2026-12-14T12:00:00.000Z"),
  linkedBy: "admin-1",
  updatedAt: new Date("2026-12-14T12:00:00.000Z")
};

describe("resolveTrackseerrUser", () => {
  it("uses the per-user mapping when present", () => {
    expect(
      resolveTrackseerrUser({
        mapping,
        defaultTrackseerrUserId: 7,
        melodarrUserId: "user-1"
      })
    ).toEqual({
      ok: true,
      trackseerrUserId: 42,
      trackseerrUsername: "doomcircus",
      source: "mapping"
    });
  });

  it("rejects an unmapped user when no default is configured", () => {
    const result = resolveTrackseerrUser({
      mapping: null,
      defaultTrackseerrUserId: null,
      melodarrUserId: "user-2"
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("unmapped");
    expect(result.melodarrUserId).toBe("user-2");
    expect(result.message).toContain("user-2");
  });

  it("falls back to the configured default when the user is unmapped", () => {
    expect(
      resolveTrackseerrUser({
        mapping: null,
        defaultTrackseerrUserId: 7,
        melodarrUserId: "user-3"
      })
    ).toEqual({
      ok: true,
      trackseerrUserId: 7,
      trackseerrUsername: null,
      source: "default"
    });
  });
});

describe("linkTrackseerrUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a mapping with the acting admin recorded", async () => {
    create.mockResolvedValue(mapping);

    await expect(
      linkTrackseerrUser(client, {
        userId: "user-1",
        trackseerrUserId: 42,
        trackseerrUsername: "doomcircus",
        linkedBy: "admin-1"
      })
    ).resolves.toEqual(mapping);

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        trackseerrUserId: 42,
        trackseerrUsername: "doomcircus",
        linkedBy: "admin-1"
      }
    });
  });

  it("rejects a duplicate mapping as a conflict", async () => {
    const error = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    create.mockRejectedValue(error);

    await expect(
      linkTrackseerrUser(client, {
        userId: "user-1",
        trackseerrUserId: 42,
        linkedBy: "admin-1"
      })
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});

describe("unlinkTrackseerrUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes the mapping", async () => {
    deleteMapping.mockResolvedValue(mapping);

    await expect(unlinkTrackseerrUser(client, "user-1")).resolves.toBeUndefined();
    expect(deleteMapping).toHaveBeenCalledWith({ where: { userId: "user-1" } });
  });

  it("reports a missing mapping as not found", async () => {
    const error = Object.assign(new Error("Record not found"), { code: "P2025" });
    deleteMapping.mockRejectedValue(error);

    await expect(unlinkTrackseerrUser(client, "user-1")).rejects.toMatchObject({
      status: 404,
      code: "not_found"
    });
  });
});