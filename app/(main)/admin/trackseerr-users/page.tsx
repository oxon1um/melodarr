import { requireCurrentAdmin } from "@/lib/auth/server";
import { TrackseerrUserMappings } from "@/components/trackseerr-user-mappings";

export default async function AdminTrackseerrUsersPage() {
  await requireCurrentAdmin();

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">Trackseerr users</h1>
      <p className="text-sm opacity-80">
        Link each Melodarr account to the Trackseerr user that should receive its requests.
        Requests are submitted as that user.
      </p>
      <TrackseerrUserMappings />
    </div>
  );
}