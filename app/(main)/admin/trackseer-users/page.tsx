import { requireCurrentAdmin } from "@/lib/auth/server";
import { TrackseerUserMappings } from "@/components/trackseer-user-mappings";

export default async function AdminTrackseerUsersPage() {
  await requireCurrentAdmin();

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <h1 className="text-2xl font-semibold">Trackseerr users</h1>
      <p className="text-sm opacity-80">
        Link each Melodarr account to the Trackseerr user that should receive its requests.
        Requests are submitted as that user.
      </p>
      <TrackseerUserMappings />
    </div>
  );
}