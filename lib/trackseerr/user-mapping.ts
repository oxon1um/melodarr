export type TrackseerrUserMapping = {
  id: string;
  userId: string;
  trackseerrUserId: number;
  trackseerrUsername: string | null;
  linkedAt: Date;
  linkedBy: string | null;
  updatedAt: Date;
};

export type TrackseerrUserResolution =
  | {
      ok: true;
      trackseerrUserId: number;
      trackseerrUsername: string | null;
      source: "mapping" | "default";
    }
  | {
      ok: false;
      reason: "unmapped";
      melodarrUserId: string;
      message: string;
    };

export class TrackseerrUserMappingError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
    this.name = "TrackseerrUserMappingError";
  }
}

export type MappingClient = {
  userTrackseerrMapping: {
    create(args: {
      data: {
        userId: string;
        trackseerrUserId: number;
        trackseerrUsername: string | null;
        linkedBy: string;
      };
    }): Promise<TrackseerrUserMapping>;
    delete(args: { where: { userId: string } }): Promise<TrackseerrUserMapping>;
  };
};

type MappingWriteClient = MappingClient;

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: string }).code === code;

const isUniqueViolation = (error: unknown): boolean => isPrismaError(error, "P2002");

const isRecordNotFound = (error: unknown): boolean => isPrismaError(error, "P2025");

/**
 * Resolve the Trackseerr account that should own a request.
 *
 * A per-user mapping wins; otherwise the optional default is used; with neither
 * the request must fail closed rather than guessing an account.
 */
export const resolveTrackseerrUser = (input: {
  mapping: TrackseerrUserMapping | null;
  defaultTrackseerrUserId?: number | null;
  melodarrUserId: string;
}): TrackseerrUserResolution => {
  if (input.mapping) {
    return {
      ok: true,
      trackseerrUserId: input.mapping.trackseerrUserId,
      trackseerrUsername: input.mapping.trackseerrUsername,
      source: "mapping"
    };
  }

  if (input.defaultTrackseerrUserId != null) {
    return {
      ok: true,
      trackseerrUserId: input.defaultTrackseerrUserId,
      trackseerrUsername: null,
      source: "default"
    };
  }

  return {
    ok: false,
    reason: "unmapped",
    melodarrUserId: input.melodarrUserId,
    message: `No Trackseerr account is linked for user ${input.melodarrUserId}.`
  };
};

export const linkTrackseerrUser = async (
  client: MappingWriteClient,
  input: {
    userId: string;
    trackseerrUserId: number;
    trackseerrUsername?: string | null;
    linkedBy: string;
  }
): Promise<TrackseerrUserMapping> => {
  try {
    return await client.userTrackseerrMapping.create({
      data: {
        userId: input.userId,
        trackseerrUserId: input.trackseerrUserId,
        trackseerrUsername: input.trackseerrUsername ?? null,
        linkedBy: input.linkedBy
      }
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new TrackseerrUserMappingError(
        "This user or Trackseerr account is already linked.",
        409,
        "conflict"
      );
    }
    throw error;
  }
};

export const unlinkTrackseerrUser = async (
  client: MappingWriteClient,
  userId: string
): Promise<void> => {
  try {
    await client.userTrackseerrMapping.delete({ where: { userId } });
  } catch (error) {
    if (isRecordNotFound(error)) {
      throw new TrackseerrUserMappingError(
        "No Trackseerr mapping is linked to this user.",
        404,
        "not_found"
      );
    }
    throw error;
  }
};