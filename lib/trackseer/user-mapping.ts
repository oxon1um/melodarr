export type TrackseerUserMapping = {
  id: string;
  userId: string;
  trackseerUserId: number;
  trackseerUsername: string | null;
  linkedAt: Date;
  linkedBy: string | null;
  updatedAt: Date;
};

export type TrackseerUserResolution =
  | {
      ok: true;
      trackseerUserId: number;
      trackseerUsername: string | null;
      source: "mapping" | "default";
    }
  | {
      ok: false;
      reason: "unmapped";
      melodarrUserId: string;
      message: string;
    };

export class TrackseerUserMappingError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
    this.name = "TrackseerUserMappingError";
  }
}

export type MappingClient = {
  userTrackseerMapping: {
    create(args: {
      data: {
        userId: string;
        trackseerUserId: number;
        trackseerUsername: string | null;
        linkedBy: string;
      };
    }): Promise<TrackseerUserMapping>;
    delete(args: { where: { userId: string } }): Promise<TrackseerUserMapping>;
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
export const resolveTrackseerUser = (input: {
  mapping: TrackseerUserMapping | null;
  defaultTrackseerUserId?: number | null;
  melodarrUserId: string;
}): TrackseerUserResolution => {
  if (input.mapping) {
    return {
      ok: true,
      trackseerUserId: input.mapping.trackseerUserId,
      trackseerUsername: input.mapping.trackseerUsername,
      source: "mapping"
    };
  }

  if (input.defaultTrackseerUserId != null) {
    return {
      ok: true,
      trackseerUserId: input.defaultTrackseerUserId,
      trackseerUsername: null,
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

export const linkTrackseerUser = async (
  client: MappingWriteClient,
  input: {
    userId: string;
    trackseerUserId: number;
    trackseerUsername?: string | null;
    linkedBy: string;
  }
): Promise<TrackseerUserMapping> => {
  try {
    return await client.userTrackseerMapping.create({
      data: {
        userId: input.userId,
        trackseerUserId: input.trackseerUserId,
        trackseerUsername: input.trackseerUsername ?? null,
        linkedBy: input.linkedBy
      }
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new TrackseerUserMappingError(
        "This user or Trackseerr account is already linked.",
        409,
        "conflict"
      );
    }
    throw error;
  }
};

export const unlinkTrackseerUser = async (
  client: MappingWriteClient,
  userId: string
): Promise<void> => {
  try {
    await client.userTrackseerMapping.delete({ where: { userId } });
  } catch (error) {
    if (isRecordNotFound(error)) {
      throw new TrackseerUserMappingError(
        "No Trackseerr mapping is linked to this user.",
        404,
        "not_found"
      );
    }
    throw error;
  }
};