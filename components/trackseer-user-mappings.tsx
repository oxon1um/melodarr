"use client";

import { useEffect, useState } from "react";

type UserRow = {
  id: string;
  username: string;
  role: string;
  trackseerMapping: {
    trackseerUserId: number;
    trackseerUsername: string | null;
  } | null;
};

export function TrackseerUserMappings() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [userId, setUserId] = useState("");
  const [trackseerUserId, setTrackseerUserId] = useState("");
  const [trackseerUsername, setTrackseerUsername] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/trackseer-user-mappings");
      if (!response.ok) {
        throw new Error(await response.text());
      }
      const data = (await response.json()) as { users?: UserRow[] };
      setUsers(data.users ?? []);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load Trackseerr mappings");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const link = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/trackseer-user-mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          trackseerUserId: Number(trackseerUserId),
          trackseerUsername: trackseerUsername || undefined
        })
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? "Link failed");
      }
      setMessage("Linked.");
      setUserId("");
      setTrackseerUserId("");
      setTrackseerUsername("");
      await load();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Link failed");
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (targetUserId: string) => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/trackseer-user-mappings", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: targetUserId })
      });
      if (!response.ok) {
        throw new Error("Unlink failed");
      }
      setMessage("Unlinked.");
      await load();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Unlink failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={link} className="grid gap-3 rounded-lg border p-4 md:grid-cols-4">
        <label className="md:col-span-2">
          <span className="text-sm font-medium">Melodarr user</span>
          <select
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            required
            className="mt-1 w-full rounded border bg-transparent px-2 py-1"
          >
            <option value="">Select a user</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.username}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="text-sm font-medium">Trackseerr user ID</span>
          <input
            type="number"
            min={1}
            value={trackseerUserId}
            onChange={(event) => setTrackseerUserId(event.target.value)}
            required
            className="mt-1 w-full rounded border bg-transparent px-2 py-1"
          />
        </label>
        <label>
          <span className="text-sm font-medium">Trackseerr username (optional)</span>
          <input
            value={trackseerUsername}
            onChange={(event) => setTrackseerUsername(event.target.value)}
            className="mt-1 w-full rounded border bg-transparent px-2 py-1"
          />
        </label>
        <div className="md:col-span-4 flex items-center gap-3">
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50"
          >
            {busy ? "Working…" : "Link"}
          </button>
          {message && <span className="text-sm">{message}</span>}
        </div>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading ? (
        <p className="text-sm">Loading…</p>
      ) : (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left">
              <th className="border p-2">Melodarr user</th>
              <th className="border p-2">Trackseerr user</th>
              <th className="border p-2">Linked by</th>
              <th className="border p-2" />
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td className="border p-2">{user.username}</td>
                <td className="border p-2">
                  {user.trackseerMapping
                    ? `#${user.trackseerMapping.trackseerUserId}${
                        user.trackseerMapping.trackseerUsername
                          ? ` (${user.trackseerMapping.trackseerUsername})`
                          : ""
                      }`
                    : "Not linked"}
                </td>
                <td className="border p-2">
                  {user.trackseerMapping ? "Linked" : "—"}
                </td>
                <td className="border p-2">
                  {user.trackseerMapping && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void unlink(user.id)}
                      className="rounded border px-2 py-0.5 disabled:opacity-50"
                    >
                      Unlink
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}