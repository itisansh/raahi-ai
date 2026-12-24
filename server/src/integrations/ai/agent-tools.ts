import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { GeoService } from "../../services/geo/geo-service";
import type { LodgingService } from "../../services/lodging/lodging-service";
import type {
  AgentToolApplyResult,
  PendingPatch,
} from "../../services/rules/agent";
import type { FileStorage } from "../../services/storage";
import {
  isTripMediaStoragePath,
  storageNamespaceOf,
  storagePathFromPublicUrl,
} from "../../services/storage";
import { listWriteOps } from "../../services/trip/ops";
import type { WeatherService } from "../../services/weather/weather-service";
import { startSpan as startObservabilitySpan } from "../observability";

function providerCall<T>(
  provider: string,
  operation: string,
  call: () => Promise<T>,
): Promise<T> {
  return startObservabilitySpan(
    `raahi.provider.${provider}.${operation}`,
    { provider, providerOperation: operation },
    async () => call(),
  );
}

/** Build AI SDK toolApproval from the trip ops catalog. */
export function buildWriteToolApproval(canEdit: boolean) {
  const denied = {
    type: "denied" as const,
    reason: "Only editors and owners can apply trip changes",
  };
  const entry = canEdit ? ("user-approval" as const) : denied;
  return Object.fromEntries(
    listWriteOps().map((op) => [op.toolName, entry]),
  ) as Record<string, typeof entry>;
}

/**
 * Generate write tools from the trip ops catalog (Novu/Mastra-style registry
 * projection). Execute only runs after AI SDK tool approval.
 */
export function buildWriteTools(
  applyPatch: (patch: PendingPatch) => Promise<AgentToolApplyResult>,
): ToolSet {
  return Object.fromEntries(
    listWriteOps().map((op) => [
      op.toolName,
      tool({
        description: op.description,
        inputSchema: op.inputSchema,
        execute: async (input: unknown) => {
          const patch = op.toPatch(input as never);
          return applyPatch(patch);
        },
      }),
    ]),
  );
}

const coordinateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const travelModeSchema = z
  .enum(["driving", "walking", "cycling", "transit"])
  .optional();

/** Exported for focused wiring tests. */
export function buildWeatherReadTools(weatherService: WeatherService): ToolSet {
  return {
    checkWeather: tool({
      description:
        "Get the forecast/observed weather at a coordinate for an ISO date and optional HH:MM time.",
      inputSchema: z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        time: z.string().optional(),
      }),
      execute: async ({ lat, lng, date, time }) => {
        const weather = await providerCall("weather", "get", () =>
          weatherService.getWeather(lat, lng, date, time),
        );
        return weather ?? { unavailable: true };
      },
    }),
  };
}

/** Read-only geo tools. Place inserts still go through insertStop + approval. */
export function buildGeoReadTools(geoService: GeoService): ToolSet {
  return {
    placeSearch: tool({
      description:
        "Search places by free-text query. Optionally bias results near a lat/lng.",
      inputSchema: z.object({
        query: z.string().min(2),
        limit: z.number().int().min(1).max(20).optional(),
        lang: z.string().optional(),
        near: coordinateSchema.optional(),
      }),
      execute: async (input) =>
        providerCall("geo", "place_search", () => geoService.placeSearch(input)),
    }),
    placeNearby: tool({
      description:
        "Find places near a coordinate within a radius in meters. Optional category filters (e.g. cafe, museum).",
      inputSchema: z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        radiusMeters: z.number().positive().max(50_000).optional(),
        categories: z.array(z.string()).optional(),
        limit: z.number().int().min(1).max(30).optional(),
        lang: z.string().optional(),
      }),
      execute: async (input) =>
        providerCall("geo", "place_nearby", () => geoService.placeNearby(input)),
    }),
    placeDetail: tool({
      description:
        "Get details for a place id returned by placeSearch or placeNearby (OSM type/id or Google place id).",
      inputSchema: z.object({
        placeId: z.string().min(1),
        lang: z.string().optional(),
      }),
      execute: async (input) => {
        const place = await providerCall("geo", "place_detail", () =>
          geoService.placeDetail(input),
        );
        return place ?? { unavailable: true };
      },
    }),
    routeCompute: tool({
      description:
        "Compute a route between ordered waypoints. Coordinates are lat/lng. Modes: driving, walking, cycling, transit.",
      inputSchema: z.object({
        waypoints: z.array(coordinateSchema).min(2).max(25),
        mode: travelModeSchema,
        includeGeometry: z.boolean().optional(),
      }),
      execute: async (input) => {
        const route = await providerCall("geo", "route_compute", () =>
          geoService.routeCompute(input),
        );
        return route ?? { unavailable: true };
      },
    }),
    routeMatrix: tool({
      description:
        "Compute a travel-time/distance matrix between origins and destinations (lat/lng).",
      inputSchema: z.object({
        origins: z.array(coordinateSchema).min(1).max(10),
        destinations: z.array(coordinateSchema).min(1).max(10),
        mode: travelModeSchema,
      }),
      execute: async (input) =>
        providerCall("geo", "route_matrix", () => geoService.routeMatrix(input)),
    }),
    reviewLookup: tool({
      description:
        "Look up reviews for a place id. Unsupported providers return supported=false with an empty list.",
      inputSchema: z.object({
        placeId: z.string().min(1),
        limit: z.number().int().min(1).max(20).optional(),
        lang: z.string().optional(),
      }),
      execute: async (input) =>
        providerCall("geo", "review_lookup", () => geoService.reviewLookup(input)),
    }),
  };
}

const lodgingPropertyTypeSchema = z.enum([
  "entire_home",
  "private_room",
  "shared_room",
  "hotel_room",
]);

const lodgingGuestsSchema = {
  adults: z.number().int().min(0).max(50).optional(),
  children: z.number().int().min(0).max(50).optional(),
  infants: z.number().int().min(0).max(50).optional(),
  pets: z.number().int().min(0).max(50).optional(),
};

/** Read-only Airbnb lodging tools (openbnb-style scrape, in-process). */
export function buildLodgingReadTools(
  lodgingService: LodgingService,
): ToolSet {
  return {
    airbnbSearch: tool({
      description:
        "Search Airbnb vacation rentals by location with optional dates, guests, price range, and property type. Returns listing ids, URLs, ratings, and price summaries. Provide listing URLs to the member.",
      inputSchema: z.object({
        location: z
          .string()
          .min(2)
          .describe('Location to search (e.g. "Paris, France")'),
        placeId: z
          .string()
          .optional()
          .describe("Google Maps Place ID; skips client-side geocoding"),
        checkin: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        checkout: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        ...lodgingGuestsSchema,
        minPrice: z.number().min(0).optional(),
        maxPrice: z.number().min(0).optional(),
        cursor: z
          .string()
          .optional()
          .describe("Pagination cursor from a prior search"),
        propertyType: lodgingPropertyTypeSchema.optional(),
      }),
      execute: async (input) =>
        providerCall("lodging", "search", () => lodgingService.search(input)),
    }),
    airbnbListingDetails: tool({
      description:
        "Get amenities, house rules, description, and location for an Airbnb listing id from airbnbSearch.",
      inputSchema: z.object({
        id: z.string().min(1).describe("Airbnb listing id"),
        checkin: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        checkout: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        ...lodgingGuestsSchema,
      }),
      execute: async (input) =>
        providerCall("lodging", "listing_details", () =>
          lodgingService.listingDetails(input),
        ),
    }),
  };
}

type TripMediaToolResult =
  | { error: string }
  | { mediaType: string; data: string; filename?: string };

/** Read trip-owned uploads into multimodal tool output (AI SDK toModelOutput). */
export function buildTripMediaReadTools(
  fileStorage: FileStorage,
  tripId: string,
): ToolSet {
  const tripNamespace = storageNamespaceOf(tripId);
  return {
    readTripMedia: tool({
      description:
        "Read a trip-owned uploaded image, PDF, or text file so you can see its contents. Pass a URL from a chat attachment or a stop note that points at this trip's /api/uploads/trips/... path. External URLs are rejected.",
      inputSchema: z.object({
        url: z.string().min(1).describe("Public upload URL for this trip"),
      }),
      execute: async ({ url }): Promise<TripMediaToolResult> => {
        const path = storagePathFromPublicUrl(url);
        if (
          !path ||
          !isTripMediaStoragePath(path) ||
          path.split("/")[1] !== tripNamespace
        ) {
          return {
            error:
              "URL is not a managed media file for this trip. Use a /api/uploads/trips/... URL from this trip.",
          };
        }
        const file = await startObservabilitySpan(
          "raahi.agent.attachment_resolution",
          { tripId, storagePath: path },
          async () => fileStorage.read(path),
        );
        if (!file) {
          return { error: "File not found" };
        }
        return {
          mediaType: file.contentType,
          data: bytesToBase64(file.content),
          filename: path.split("/").pop(),
        };
      },
      toModelOutput: ({ output }: { output: TripMediaToolResult }) => {
        if ("error" in output) {
          return { type: "text" as const, value: output.error };
        }
        return {
          type: "content" as const,
          value: [
            {
              type: "file" as const,
              mediaType: output.mediaType,
              data: { type: "data" as const, data: output.data },
              ...(output.filename ? { filename: output.filename } : {}),
            },
          ],
        };
      },
    }),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
