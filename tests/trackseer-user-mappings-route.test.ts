import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Role } from "@prisma/client";

const findManyUsers = vi.fn();
const createMapping = vi.fn();
const deleteMapping = vi.fn();
const requireAdmin = vi.fn();
const validateMutationRequest = vi.fn();

vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    user: {
      findMany: findManyUsers
    },
    userTrackseerMapping: {
      create: createMapping,
      delete: deleteMapping
    }
  }
}));

vi.mock("@/lib/auth/session", () => ({
  requireAdmin
}));

vi.mock("@/lib/http/mutation-guard", () => ({
  validateMutationRequest
}));

const admin = { id: "admin-1", username: "root", role: Role.ADMIN };
const mapping = {
  id: "mapping-1",
  userId: "user-1",
  trackseerUserId: 42,
  trackseerUsername: "doomcircus",
  linkedAt: new Date("2026-12-14T12:00:00.000Z"),
  linkedBy: "admin-1",
  updatedAt: new Date("2026-12-14T12:00:00.000Z")
};

const users = [
  {
    id: "user-1",
    username: "doom",
    role: Role.USER,
    trackseerMapping: mapping
  },
  {
    id: "user-2",
    username: "other",
    role: Role.USER,
    trackseerMapping: null
  }
];

const mappingJson = {
  ...mapping,
  linkedAt: mapping.linkedAt.toISOString(),
  updatedAt: mapping.updatedAt.toISOString()
};

const usersJson = users.map((user) => ({
  ...user,
  trackseerMapping: user.trackseerMapping
    ? {
        ...user.trackseerMapping,
        linkedAt: user.trackseerMapping.linkedAt.toISOString(),
        updatedAt: user.trackseerMapping.updatedAt.toISOString()
      }
    : null
}));

const mappingsUrl = "http://localhost:3000/api/admin/trackseer-user-mappings";

describe("GET /api/admin/trackseer-user-mappings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdmin.mockResolvedValue(admin);
    validateMutationRequest.mockResolvedValue(null);
    findManyUsers.mockResolvedValue(users);
  });

  it("lists users with their Trackseerr mappings", async () => {
    const { GET } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await GET(new NextRequest(mappingsUrl));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ users: usersJson });
    expect(findManyUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { username: "asc" },
        select: expect.objectContaining({
          id: true,
          username: true,
          role: true,
          trackseerMapping: expect.objectContaining({
            select: expect.objectContaining({
              trackseerUserId: true,
              trackseerUsername: true,
              linkedAt: true,
              linkedBy: true
            })
          })
        })
      })
    );
  });

  it("rejects unauthenticated requests without querying users", async () => {
    requireAdmin.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    const { GET } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await GET(new NextRequest(mappingsUrl));
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toEqual({ error: "Unauthorized" });
    expect(findManyUsers).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/trackseer-user-mappings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdmin.mockResolvedValue(admin);
    validateMutationRequest.mockResolvedValue(null);
    createMapping.mockResolvedValue(mapping);
  });

  const linkRequest = (body: unknown) =>
    new NextRequest(mappingsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

  it("links a Melodarr user to a Trackseerr account", async () => {
    const { POST } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await POST(linkRequest({ userId: "user-1", trackseerUserId: 42, trackseerUsername: "doomcircus" }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ mapping: mappingJson });
    expect(createMapping).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        trackseerUserId: 42,
        trackseerUsername: "doomcircus",
        linkedBy: "admin-1"
      }
    });
  });

  it("returns 409 when the mapping already exists", async () => {
    createMapping.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

    const { POST } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await POST(linkRequest({ userId: "user-1", trackseerUserId: 42 }));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload).toEqual({ error: "This user or Trackseerr account is already linked." });
  });

  it("rejects unauthenticated requests without creating a mapping", async () => {
    requireAdmin.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    const { POST } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await POST(linkRequest({ userId: "user-1", trackseerUserId: 42 }));
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toEqual({ error: "Unauthorized" });
    expect(createMapping).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/trackseer-user-mappings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdmin.mockResolvedValue(admin);
    validateMutationRequest.mockResolvedValue(null);
    deleteMapping.mockResolvedValue(mapping);
  });

  const unlinkRequest = (body: unknown) =>
    new NextRequest(mappingsUrl, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

  it("unlinks a user's Trackseerr account", async () => {
    const { DELETE } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await DELETE(unlinkRequest({ userId: "user-1" }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ ok: true });
    expect(deleteMapping).toHaveBeenCalledWith({ where: { userId: "user-1" } });
  });

  it("returns 404 when no mapping is linked", async () => {
    deleteMapping.mockRejectedValue(Object.assign(new Error("Record not found"), { code: "P2025" }));

    const { DELETE } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await DELETE(unlinkRequest({ userId: "user-2" }));
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload).toEqual({ error: "No Trackseerr mapping is linked to this user." });
  });

  it("rejects unauthenticated requests without deleting a mapping", async () => {
    requireAdmin.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    const { DELETE } = await import("../app/api/admin/trackseer-user-mappings/route");
    const response = await DELETE(unlinkRequest({ userId: "user-1" }));
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toEqual({ error: "Unauthorized" });
    expect(deleteMapping).not.toHaveBeenCalled();
  });
});