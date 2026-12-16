import { Prisma, RequestProvider, RequestStatus, RequestType } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { LidarrClient } from "@/lib/lidarr/client";
import { getRuntimeConfig } from "@/lib/settings/store";
import { toSafeApiError } from "@/lib/http/upstream-errors";
import { TrackseerrClient } from "@/lib/trackseerr/client";
import {
  resolveTrackseerrUser,
  TrackseerrUserMappingError
} from "@/lib/trackseerr/user-mapping";
import {
  submitTrackseerrAlbumRequest,
  submitTrackseerrArtistRequest
} from "@/lib/trackseerr/requests";

export type CreateArtistRequestInput = {
  requestedById: string;
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
};

export type CreateAlbumRequestInput = {
  requestedById: string;
  artistName: string;
  albumTitle: string;
  foreignArtistId?: string;
  foreignAlbumId?: string;
};

export const ACTIVE_STATUSES: RequestStatus[] = [
  RequestStatus.PENDING,
  RequestStatus.APPROVED,
  RequestStatus.SUBMITTED,
  RequestStatus.ALREADY_EXISTS
];

type SubmittedAlbumRequest = {
  id: string;
  status: RequestStatus;
  requestType: RequestType;
  lidarrAlbumId?: number | null;
};

const REQUEST_SYNC_COOLDOWN_MS = 15_000;

const TRACKSEERR_STATUS_MAP: Record<string, RequestStatus> = {
  completed: RequestStatus.COMPLETED,
  complete: RequestStatus.COMPLETED,
  failed: RequestStatus.FAILED,
  failed_processing: RequestStatus.FAILED,
  cancelled: RequestStatus.REJECTED,
  canceled: RequestStatus.REJECTED
};

let lastSubmittedAlbumRequestSyncAt = 0;
let submittedAlbumRequestSyncPromise: Promise<string[]> | null = null;

const getLidarrClientOrThrow = async () => {
  const config = await getRuntimeConfig();
  if (!config.lidarrUrl || !config.lidarrApiKey) {
    throw new Error("Lidarr is not configured");
  }

  return {
    client: new LidarrClient(config.lidarrUrl, config.lidarrApiKey),
    config
  };
};

const hasDuplicateArtistRequest = async (foreignArtistId?: string) => {
  if (!foreignArtistId) return null;

  return prisma.request.findFirst({
    where: {
      requestType: RequestType.ARTIST,
      foreignArtistId,
      status: {
        in: ACTIVE_STATUSES
      }
    }
  });
};

const hasDuplicateAlbumRequest = async (input: {
  foreignAlbumId?: string;
  artistName: string;
  albumTitle: string;
}) => {
  if (input.foreignAlbumId) {
    return prisma.request.findFirst({
      where: {
        requestType: RequestType.ALBUM,
        foreignAlbumId: input.foreignAlbumId,
        status: {
          in: ACTIVE_STATUSES
        }
      }
    });
  }

  return prisma.request.findFirst({
    where: {
      requestType: RequestType.ALBUM,
      artistName: input.artistName,
      albumTitle: input.albumTitle,
      status: {
        in: ACTIVE_STATUSES
      }
    }
  });
};

const positiveNumber = (value?: number | null) =>
  typeof value === "number" && value > 0 ? value : undefined;

const nonEmptyText = (value?: string | null) =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

const toInputJsonValue = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const failRequest = async (requestId: string, error: unknown, backend: string) =>
  prisma.request.update({
    where: { id: requestId },
    data: {
      status: RequestStatus.FAILED,
      failureReason: toSafeApiError(error, `Unknown ${backend} error`).message
    }
  });

const submitTrackseerrRequest = async (
  input: CreateArtistRequestInput | CreateAlbumRequestInput,
  kind: "artist" | "album",
  requestId: string
) => {
  const config = await getRuntimeConfig();
  const mapping = await prisma.userTrackseerrMapping.findUnique({
    where: { userId: input.requestedById }
  });
  const resolution = resolveTrackseerrUser({
    mapping,
    defaultTrackseerrUserId: null,
    melodarrUserId: input.requestedById
  });

  if (!resolution.ok) {
    throw new TrackseerrUserMappingError(resolution.message, 422, "unmapped");
  }
  if (!config.trackseerrUrl || !config.feedToken) {
    throw new Error("Trackseerr is not configured.");
  }

  const client = new TrackseerrClient(config.trackseerrUrl, config.feedToken);
  const submission =
    kind === "artist"
      ? await submitTrackseerrArtistRequest({
          artistName: input.artistName,
          foreignArtistId: input.foreignArtistId,
          userId: resolution.trackseerrUserId,
          client
        })
      : await submitTrackseerrAlbumRequest({
          artistName: input.artistName,
          albumTitle: (input as CreateAlbumRequestInput).albumTitle,
          foreignArtistId: input.foreignArtistId,
          foreignAlbumId: (input as CreateAlbumRequestInput).foreignAlbumId,
          userId: resolution.trackseerrUserId,
          client
        });

  // TODO(request-schema): Trackseerr ids are UUID strings against the real API,
  // but the Request columns are still Int. Non-numeric ids are stored as null
  // until the schema migrates to String; sync and cancel then skip the request
  // via the existing null handling instead of failing the submission.
  const toStoredTrackseerrId = (value: string | number | null | undefined): number | null =>
    typeof value === "number" ? value : null;

  return prisma.request.update({
    where: { id: requestId },
    data: {
      status: RequestStatus.SUBMITTED,
      provider: RequestProvider.TRACKSEERR,
      trackseerrRequestId: toStoredTrackseerrId(submission.trackseerrRequestId),
      trackseerrUserId: resolution.trackseerrUserId,
      trackseerrArtistId: toStoredTrackseerrId(submission.trackseerrArtistId ?? null),
      trackseerrAlbumId: toStoredTrackseerrId(
        "trackseerrAlbumId" in submission ? submission.trackseerrAlbumId : null
      ),
      failureReason: null
    }
  });
};

const normalizeIdentity = (value?: string | null) =>
  (value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const matchesRequestedAlbum = (
  album: {
    title?: string;
    artistName?: string;
    foreignAlbumId?: string;
    foreignArtistId?: string;
  },
  input: {
    artistName: string;
    albumTitle: string;
    foreignArtistId?: string;
    foreignAlbumId?: string;
  }
) => {
  if (input.foreignAlbumId && album.foreignAlbumId === input.foreignAlbumId) {
    return true;
  }

  const sameTitle = normalizeIdentity(album.title) === normalizeIdentity(input.albumTitle);
  const sameArtist = normalizeIdentity(album.artistName) === normalizeIdentity(input.artistName);
  const sameForeignArtist = !input.foreignArtistId || album.foreignArtistId === input.foreignArtistId;

  return sameTitle && sameArtist && sameForeignArtist;
};


const resolveRequestedAlbum = async (
  client: LidarrClient,
  input: {
    artistName: string;
    albumTitle: string;
    foreignArtistId?: string;
    foreignAlbumId?: string;
  },
  lidarrArtistId?: number
) => {
  if (lidarrArtistId && lidarrArtistId > 0) {
    const trackedArtistAlbums = await client.getAlbumsByArtistId(lidarrArtistId);
    const trackedMatch = trackedArtistAlbums.find((album) => matchesRequestedAlbum(album, input));

    if (trackedMatch?.id) {
      return await client.getAlbumById(trackedMatch.id) ?? trackedMatch;
    }
  }

  if (input.foreignAlbumId) {
    const byForeignId = await client.getExistingAlbumByForeignId(input.foreignAlbumId);
    if (byForeignId) {
      return byForeignId;
    }
  }

  if (!input.foreignArtistId) {
    return null;
  }

  const artistAlbums = await client.getAlbumsByArtistForeignId(input.foreignArtistId, input.artistName);
  const match = artistAlbums.find((album) => matchesRequestedAlbum(album, input));

  if (match?.id) {
    return await client.getAlbumById(match.id) ?? match;
  }

  if (match?.foreignAlbumId) {
    return await client.getExistingAlbumByForeignId(match.foreignAlbumId);
  }

  return null;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const resolveRequestedAlbumWithRetries = async (
  client: LidarrClient,
  input: {
    artistName: string;
    albumTitle: string;
    foreignArtistId?: string;
    foreignAlbumId?: string;
  },
  lidarrArtistId?: number
) => {
  const delays = [0, 150, 300, 600, 900];

  for (const delayMs of delays) {
    if (delayMs > 0) {
      await wait(delayMs);
    }

    const resolved = await resolveRequestedAlbum(client, input, lidarrArtistId);
    if (resolved?.id) {
      return resolved;
    }
  }

  return null;
};

const canSyncSubmittedAlbumRequest = (
  request: SubmittedAlbumRequest
): request is SubmittedAlbumRequest & { lidarrAlbumId: number } => (
  request.requestType === RequestType.ALBUM
  && request.status === RequestStatus.SUBMITTED
  && typeof request.lidarrAlbumId === "number"
  && request.lidarrAlbumId > 0
);

const isRequestAlbumCompleted = async (
  client: LidarrClient,
  request: SubmittedAlbumRequest & { lidarrAlbumId: number }
) => {
  const album = await client.getAlbumById(request.lidarrAlbumId);
  if (!album) {
    return false;
  }

  return client.isAlbumFullyAvailable(album);
};

export const syncSubmittedAlbumRequests = async () => {
  const submittedRequests = await prisma.request.findMany({
    where: {
      requestType: RequestType.ALBUM,
      status: RequestStatus.SUBMITTED
    },
    select: {
      id: true,
      status: true,
      requestType: true,
      lidarrAlbumId: true
    }
  });

  const requestsToCheck = submittedRequests.filter(canSyncSubmittedAlbumRequest);
  if (requestsToCheck.length === 0) {
    return [];
  }

  const { client } = await getLidarrClientOrThrow();
  const completedRequestIds: string[] = [];

  for (const request of requestsToCheck) {
    try {
      const isCompleted = await isRequestAlbumCompleted(client, request);
      if (!isCompleted) {
        continue;
      }

      const updated = await prisma.request.updateMany({
        where: { id: request.id, status: RequestStatus.SUBMITTED },
        data: { status: RequestStatus.COMPLETED, failureReason: null }
      });
      if (updated.count === 1) {
        completedRequestIds.push(request.id);
      }
    } catch {
      // Isolate per-row failures so one Lidarr error cannot block later rows.
    }
  }

  return completedRequestIds;
};

export const syncSubmittedAlbumRequestsIfStale = async () => {
  const now = Date.now();
  if (submittedAlbumRequestSyncPromise) {
    return submittedAlbumRequestSyncPromise;
  }

  if (now - lastSubmittedAlbumRequestSyncAt < REQUEST_SYNC_COOLDOWN_MS) {
    return [];
  }

  submittedAlbumRequestSyncPromise = syncSubmittedAlbumRequests()
    .then((result) => {
      return result;
    })
    .finally(() => {
      lastSubmittedAlbumRequestSyncAt = Date.now();
      submittedAlbumRequestSyncPromise = null;
    });

  return submittedAlbumRequestSyncPromise;
};

export const syncTrackseerrRequests = async () => {
  const tracked = await prisma.request.findMany({
    where: {
      provider: RequestProvider.TRACKSEERR,
      status: {
        in: [
          RequestStatus.PENDING,
          RequestStatus.APPROVED,
          RequestStatus.SUBMITTED
        ]
      }
    },
    select: {
      id: true,
      status: true,
      trackseerrRequestId: true
    }
  });

  const trackedWithRemoteId = tracked.filter(
    (request): request is typeof request & { trackseerrRequestId: number } =>
      request.trackseerrRequestId !== null
  );
  if (trackedWithRemoteId.length === 0) {
    return [];
  }

  const config = await getRuntimeConfig();
  if (!config.trackseerrUrl || !config.feedToken) {
    return [];
  }

  const client = new TrackseerrClient(config.trackseerrUrl, config.feedToken);
  const remoteRequests = await client.getRequests();
  const remoteById = new Map(remoteRequests.map((request) => [request.id, request]));

  const updatedIds: string[] = [];
  for (const request of trackedWithRemoteId) {
    const remote = remoteById.get(request.trackseerrRequestId);
    if (!remote) continue;

    const mapped = TRACKSEERR_STATUS_MAP[(remote.status ?? "").toLowerCase()];
    if (!mapped || mapped === request.status) continue;

    const updated = await prisma.request.updateMany({
      where: { id: request.id, status: request.status },
      data: {
        status: mapped,
        failureReason: mapped === RequestStatus.FAILED ? remote.status : null
      }
    });
    if (updated.count === 1) {
      updatedIds.push(request.id);
    }
  }

  return updatedIds;
};

let lastTrackseerrRequestSyncAt = 0;
let trackseerrRequestSyncPromise: Promise<string[]> | null = null;

export const syncTrackseerrRequestsIfStale = async () => {
  const now = Date.now();
  if (trackseerrRequestSyncPromise) {
    return trackseerrRequestSyncPromise;
  }

  if (now - lastTrackseerrRequestSyncAt < REQUEST_SYNC_COOLDOWN_MS) {
    return [];
  }

  trackseerrRequestSyncPromise = syncTrackseerrRequests()
    .then((result) => result)
    .finally(() => {
      lastTrackseerrRequestSyncAt = Date.now();
      trackseerrRequestSyncPromise = null;
    });

  return trackseerrRequestSyncPromise;
};

export const cancelTrackseerrRequest = async (requestId: string) => {
  const request = await prisma.request.findUnique({ where: { id: requestId } });
  if (!request) {
    throw new Error("Request not found");
  }

  if (request.provider !== RequestProvider.TRACKSEERR) {
    throw new Error("Only Trackseerr requests can be cancelled in Trackseerr");
  }

  if (request.trackseerrRequestId === null) {
    throw new Error("This request is not linked to a Trackseerr request");
  }

  if (!ACTIVE_STATUSES.includes(request.status)) {
    throw new Error(`Request is already ${request.status} and cannot be cancelled`);
  }

  const config = await getRuntimeConfig();
  if (!config.trackseerrUrl || !config.feedToken) {
    throw new Error("Trackseerr is not configured.");
  }

  const client = new TrackseerrClient(config.trackseerrUrl, config.feedToken);
  const result = await client.cancelRequest(request.trackseerrRequestId);

  if (!result.success) {
    return prisma.request.update({
      where: { id: requestId },
      data: {
        status: RequestStatus.FAILED,
        failureReason: result.error ?? "Failed to cancel the Trackseerr request"
      }
    });
  }

  return prisma.request.update({
    where: { id: requestId },
    data: {
      status: RequestStatus.REJECTED,
      failureReason: null
    }
  });
};

const submitArtistToLidarr = async (input: {
  artistName: string;
  foreignArtistId?: string;
  mbid?: string;
}) => {
  const { client, config } = await getLidarrClientOrThrow();
  const defaults = await client.getEffectiveAddDefaults({
    rootFolderPath: config.lidarrRootFolder,
    qualityProfileId: config.lidarrQualityProfileId,
    metadataProfileId: config.lidarrMetadataProfileId
  });

  if (!defaults.rootFolderPath || !defaults.qualityProfileId) {
    throw new Error("Lidarr root folder and quality profile are required");
  }

  if (input.foreignArtistId) {
    const existing = await client.getExistingArtistByForeignId(input.foreignArtistId);
    if (existing) {
      return { exists: true, lidarrArtistId: existing.id, payload: existing };
    }
  }

  const created = await client.addArtist({
    artistName: input.artistName,
    foreignArtistId: input.foreignArtistId,
    mbid: input.mbid,
    qualityProfileId: defaults.qualityProfileId,
    metadataProfileId: defaults.metadataProfileId,
    rootFolderPath: defaults.rootFolderPath,
    monitorMode: config.lidarrMonitorMode
  });

  return { exists: false, lidarrArtistId: created.id, payload: created };
};

const submitAlbumToLidarr = async (input: {
  artistName: string;
  albumTitle: string;
  foreignArtistId?: string;
  foreignAlbumId?: string;
}) => {
  const { client, config } = await getLidarrClientOrThrow();
  let existingArtist = input.foreignArtistId
    ? await client.getExistingArtistByForeignId(input.foreignArtistId)
    : null;
  const defaults = await client.getEffectiveAddDefaults({
    rootFolderPath: nonEmptyText(existingArtist?.rootFolderPath) ?? config.lidarrRootFolder,
    qualityProfileId: positiveNumber(existingArtist?.qualityProfileId) ?? config.lidarrQualityProfileId,
    metadataProfileId: positiveNumber(existingArtist?.metadataProfileId) ?? config.lidarrMetadataProfileId
  });
  const qualityProfileId = defaults.qualityProfileId;
  const metadataProfileId = defaults.metadataProfileId;
  const rootFolderPath = defaults.rootFolderPath;

  if (input.foreignAlbumId) {
    const existingAlbum = await client.getExistingAlbumByForeignId(input.foreignAlbumId);
    if (existingAlbum) {
      const wasAlreadyMonitored = existingAlbum.monitored === true;
      await client.setAlbumsMonitored([existingAlbum.id], true);
      await client.triggerAlbumSearch([existingAlbum.id]);

      return {
        exists: wasAlreadyMonitored,
        lidarrArtistId: existingArtist?.id,
        lidarrAlbumId: existingAlbum.id,
        payload: existingAlbum
      };
    }
  }

  if (!existingArtist && (!qualityProfileId || !rootFolderPath)) {
    throw new Error("Lidarr root folder and quality profile are required");
  }

  if (!existingArtist) {
    existingArtist = await client.addArtist({
      artistName: input.artistName,
      foreignArtistId: input.foreignArtistId,
      qualityProfileId: qualityProfileId!,
      metadataProfileId,
      rootFolderPath: rootFolderPath!,
      monitorMode: "none",
      monitored: false,
      searchForMissingAlbums: false
    });
  }

  const resolvedAlbum = await resolveRequestedAlbumWithRetries(client, input, existingArtist?.id);

  if (!resolvedAlbum?.id) {
    throw new Error("Selected Lidarr release could not be resolved for monitoring");
  }

  await client.setAlbumsMonitored([resolvedAlbum.id], true);
  await client.triggerAlbumSearch([resolvedAlbum.id]);

  return {
    exists: false,
    lidarrArtistId: existingArtist?.id,
    lidarrAlbumId: resolvedAlbum.id,
    payload: resolvedAlbum
  };
};

export const deleteRequestFromLidarr = async (requestId: string) => {
  const request = await prisma.request.findUnique({ where: { id: requestId } });
  if (!request) {
    throw new Error("Request not found");
  }

  const { client } = await getLidarrClientOrThrow();

  if (request.requestType === RequestType.ALBUM) {
    const album = request.lidarrAlbumId ? await client.getAlbumById(request.lidarrAlbumId) : null;
    if (!album) {
      throw new Error("Lidarr album not found for this request");
    }
    if (request.foreignAlbumId && album.foreignAlbumId !== request.foreignAlbumId) {
      throw new Error("Lidarr album does not match this request");
    }

    await client.deleteAlbum(album.id, true);

    return prisma.request.update({
      where: { id: requestId },
      data: {
        lidarrArtistId: null,
        lidarrAlbumId: null,
        lidarrResponse: Prisma.JsonNull,
        failureReason: null
      }
    });
  }

  const artist = request.lidarrArtistId ? await client.getArtistById(request.lidarrArtistId) : null;
    if (!artist) {
      throw new Error("Lidarr artist not found for this request");
    }
    if (request.foreignArtistId && artist.foreignArtistId !== request.foreignArtistId) {
      throw new Error("Lidarr artist does not match this request");
    }

    await client.deleteArtist(artist.id, true);

    return prisma.request.update({
      where: { id: requestId },
      data: {
        lidarrArtistId: null,
        lidarrAlbumId: null,
        lidarrResponse: Prisma.JsonNull,
        failureReason: null
      }
    });
};

const createPendingArtistRequest = async (
  input: CreateArtistRequestInput,
  provider: RequestProvider = RequestProvider.LIDARR
) => {
  return prisma.request.create({
    data: {
      requestType: RequestType.ARTIST,
      requestedById: input.requestedById,
      artistName: input.artistName,
      foreignArtistId: input.foreignArtistId,
      mbid: input.mbid,
      status: RequestStatus.PENDING,
      provider
    }
  });
};

const createPendingAlbumRequest = async (
  input: CreateAlbumRequestInput,
  provider: RequestProvider = RequestProvider.LIDARR
) => {
  return prisma.request.create({
    data: {
      requestType: RequestType.ALBUM,
      requestedById: input.requestedById,
      artistName: input.artistName,
      albumTitle: input.albumTitle,
      foreignArtistId: input.foreignArtistId,
      foreignAlbumId: input.foreignAlbumId,
      status: RequestStatus.PENDING,
      provider
    }
  });
};

export const createArtistRequest = async (input: CreateArtistRequestInput) => {
  const duplicate = await hasDuplicateArtistRequest(input.foreignArtistId);
  if (duplicate) {
    return {
      request: duplicate,
      duplicate: true
    };
  }

  const config = await getRuntimeConfig();

  if (!config.requestAutoApprove) {
      const provider = config.libraryManager === "trackseerr"
        ? RequestProvider.TRACKSEERR
        : RequestProvider.LIDARR;
      const pending = await createPendingArtistRequest(input, provider);
      return { request: pending, duplicate: false };
    }

  const created = await prisma.request.create({
    data: {
      requestType: RequestType.ARTIST,
      requestedById: input.requestedById,
      artistName: input.artistName,
      foreignArtistId: input.foreignArtistId,
      mbid: input.mbid,
      status: RequestStatus.APPROVED
    }
  });

  try {
      if (config.libraryManager === "trackseerr") {
        try {
          const updated = await submitTrackseerrRequest(input, "artist", created.id);
          return { request: updated, duplicate: false };
        } catch (error) {
          return { request: await failRequest(created.id, error, "Trackseerr"), duplicate: false };
        }
      }

      const result = await submitArtistToLidarr(input);
    const updated = await prisma.request.update({
      where: { id: created.id },
      data: {
        status: result.exists ? RequestStatus.ALREADY_EXISTS : RequestStatus.SUBMITTED,
        lidarrArtistId: result.lidarrArtistId,
        lidarrResponse: toInputJsonValue(result.payload),
        failureReason: null
      }
    });

    return { request: updated, duplicate: false };
  } catch (error) {
    const updated = await prisma.request.update({
      where: { id: created.id },
      data: {
        status: RequestStatus.FAILED,
        failureReason: toSafeApiError(error, "Unknown Lidarr error").message
      }
    });

    return { request: updated, duplicate: false };
  }
};

export const createAlbumRequest = async (input: CreateAlbumRequestInput) => {
  const duplicate = await hasDuplicateAlbumRequest({
    foreignAlbumId: input.foreignAlbumId,
    artistName: input.artistName,
    albumTitle: input.albumTitle
  });

  if (duplicate) {
    return {
      request: duplicate,
      duplicate: true
    };
  }

  const config = await getRuntimeConfig();

  if (!config.requestAutoApprove) {
      const provider = config.libraryManager === "trackseerr"
        ? RequestProvider.TRACKSEERR
        : RequestProvider.LIDARR;
      const pending = await createPendingAlbumRequest(input, provider);
      return { request: pending, duplicate: false };
    }

  const created = await prisma.request.create({
    data: {
      requestType: RequestType.ALBUM,
      requestedById: input.requestedById,
      artistName: input.artistName,
      albumTitle: input.albumTitle,
      foreignArtistId: input.foreignArtistId,
      foreignAlbumId: input.foreignAlbumId,
      status: RequestStatus.APPROVED
    }
  });

  try {
      if (config.libraryManager === "trackseerr") {
        try {
          const updated = await submitTrackseerrRequest(input, "album", created.id);
          return { request: updated, duplicate: false };
        } catch (error) {
          return { request: await failRequest(created.id, error, "Trackseerr"), duplicate: false };
        }
      }

      const result = await submitAlbumToLidarr(input);
    const updated = await prisma.request.update({
      where: { id: created.id },
      data: {
        status: result.exists ? RequestStatus.ALREADY_EXISTS : RequestStatus.SUBMITTED,
        lidarrArtistId: result.lidarrArtistId ?? null,
        lidarrAlbumId: result.lidarrAlbumId,
        lidarrResponse: toInputJsonValue(result.payload),
        failureReason: null
      }
    });

    return { request: updated, duplicate: false };
  } catch (error) {
    const updated = await prisma.request.update({
      where: { id: created.id },
      data: {
        status: RequestStatus.FAILED,
        failureReason: toSafeApiError(error, "Unknown Lidarr error").message
      }
    });

    return { request: updated, duplicate: false };
  }
};

export const approvePendingRequest = async (requestId: string) => {
  const request = await prisma.request.findUnique({ where: { id: requestId } });
  if (!request) {
    throw new Error("Request not found");
  }

  const approved = await prisma.request.updateMany({
    where: { id: requestId, status: RequestStatus.PENDING },
    data: { status: RequestStatus.APPROVED }
  });
  if (approved.count === 0) {
    return request;
  }

  try {
      if (request.provider === RequestProvider.TRACKSEERR) {
        try {
          const updated = await submitTrackseerrRequest(
            request.requestType === RequestType.ALBUM
              ? {
                  requestedById: request.requestedById,
                  artistName: request.artistName,
                  albumTitle: request.albumTitle ?? "",
                  foreignArtistId: request.foreignArtistId ?? undefined,
                  foreignAlbumId: request.foreignAlbumId ?? undefined
                }
              : {
                  requestedById: request.requestedById,
                  artistName: request.artistName,
                  foreignArtistId: request.foreignArtistId ?? undefined
                },
            request.requestType === RequestType.ALBUM ? "album" : "artist",
            request.id
          );
          return updated;
        } catch (error) {
          return failRequest(request.id, error, "Trackseerr");
        }
      }

      if (request.requestType === RequestType.ALBUM) {
      if (!request.albumTitle) {
        throw new Error("Album title is missing for this request");
      }

      const result = await submitAlbumToLidarr({
        artistName: request.artistName,
        albumTitle: request.albumTitle,
        foreignArtistId: request.foreignArtistId ?? undefined,
        foreignAlbumId: request.foreignAlbumId ?? undefined
      });

      return prisma.request.update({
        where: { id: requestId },
        data: {
          status: result.exists ? RequestStatus.ALREADY_EXISTS : RequestStatus.SUBMITTED,
          lidarrArtistId: result.lidarrArtistId ?? null,
          lidarrAlbumId: result.lidarrAlbumId,
          lidarrResponse: toInputJsonValue(result.payload),
          failureReason: null
        }
      });
    }

    const result = await submitArtistToLidarr({
      artistName: request.artistName,
      foreignArtistId: request.foreignArtistId ?? undefined,
      mbid: request.mbid ?? undefined
    });

    return prisma.request.update({
      where: { id: requestId },
      data: {
        status: result.exists ? RequestStatus.ALREADY_EXISTS : RequestStatus.SUBMITTED,
        lidarrArtistId: result.lidarrArtistId,
        lidarrResponse: toInputJsonValue(result.payload),
        failureReason: null
      }
    });
  } catch (error) {
    return prisma.request.update({
      where: { id: requestId },
      data: {
        status: RequestStatus.FAILED,
        failureReason: toSafeApiError(error, "Unknown Lidarr error").message
      }
    });
  }
};
