// nodes/Sendbaze/transport.ts
/**
 * One place for every call to the Sendbaze API from the nodes: the base URL from the
 * credential, bearer auth through n8n, and API errors turned into the plain message the API
 * already wrote (`code: message`, plus the first field problem), so a workflow shows
 * "consent_missing: ..." rather than "Request failed with status 403".
 */
import {
  NodeApiError,
  type IDataObject,
  type IExecuteFunctions,
  type IHookFunctions,
  type IHttpRequestMethods,
  type IHttpRequestOptions,
  type ILoadOptionsFunctions,
  type JsonObject,
} from "n8n-workflow";

export const CREDENTIAL_NAME = "sendbazeApi";

type Context = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

interface ApiErrorBody {
  code?: string;
  message?: string;
  fields?: Record<string, string[]>;
}

/** How many field problems a message lists before it says "and N more". */
const MAX_FIELD_PROBLEMS = 4;

/**
 * The error text Sendbaze sent, or null when the response was not a Sendbaze error body.
 * The API answers `{ "error": { code, message, fields? } }`; the bare `{ code, message }`
 * form and a body that arrived as a JSON string are read too.
 */
export function describeApiError(body: unknown): string | null {
  if (typeof body === "string") {
    try {
      return describeApiError(JSON.parse(body) as unknown);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== "object") return null;
  const wrapped = (body as { error?: unknown }).error;
  const error = (wrapped && typeof wrapped === "object" ? wrapped : body) as ApiErrorBody;
  if (typeof error.code !== "string" || typeof error.message !== "string") return null;
  const problems = Object.entries(error.fields ?? {}).map(
    ([field, messages]) => `${field} ${messages?.[0] ?? "is invalid"}`,
  );
  const shown = problems.slice(0, MAX_FIELD_PROBLEMS).join("; ");
  const more =
    problems.length > MAX_FIELD_PROBLEMS
      ? `; and ${problems.length - MAX_FIELD_PROBLEMS} more`
      : "";
  return `${error.code}: ${error.message}${shown ? ` ${shown}${more}` : ""}`;
}

/** The response body of a failed request, wherever this version of n8n put it. */
export function errorResponseBody(error: unknown): unknown {
  type WithResponse = {
    response?: { data?: unknown; body?: unknown };
    error?: unknown;
    /** n8n's own NodeApiError keeps the body here. */
    context?: { data?: unknown };
  };
  const raw = (error ?? {}) as WithResponse & { cause?: WithResponse };
  return (
    raw.context?.data ??
    raw.response?.data ??
    raw.response?.body ??
    raw.cause?.response?.data ??
    raw.cause?.response?.body ??
    raw.error ??
    raw.cause?.error
  );
}

/** A parameter as trimmed text; an expression that found nothing gives "", not "undefined". */
export function text(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

export async function sendbazeRequest<T = IDataObject>(
  context: Context,
  method: IHttpRequestMethods,
  path: string,
  options: { body?: IDataObject; query?: IDataObject; idempotencyKey?: string } = {},
): Promise<T> {
  const credentials = await context.getCredentials(CREDENTIAL_NAME);
  const baseUrl = String(credentials.baseUrl || "https://api.sendbaze.com").replace(/\/$/, "");
  const request: IHttpRequestOptions = {
    method,
    url: `${baseUrl}${path}`,
    json: true,
    headers: {
      accept: "application/json",
      ...(options.idempotencyKey ? { "idempotency-key": options.idempotencyKey } : {}),
    },
    ...(options.body ? { body: options.body } : {}),
    ...(options.query ? { qs: options.query } : {}),
  };
  try {
    return (await context.helpers.httpRequestWithAuthentication.call(
      context,
      CREDENTIAL_NAME,
      request,
    )) as T;
  } catch (error) {
    const described = describeApiError(errorResponseBody(error));
    if (!described) throw new NodeApiError(context.getNode(), (error as JsonObject) ?? {});
    // n8n may have wrapped the failure in a NodeApiError already, and wrapping one again
    // hands the original back with its generic "Your request is invalid" text. A plain
    // object as the cause makes n8n build a new error that carries the API's own words.
    const status = (error as { httpCode?: unknown }).httpCode;
    throw new NodeApiError(
      context.getNode(),
      { message: described },
      {
        message: described,
        description:
          "See https://docs.sendbaze.com/errors for what the code means and how to fix it.",
        ...(typeof status === "string" && status ? { httpCode: status } : {}),
      },
    );
  }
}

/** Splits "a@x.com, b@y.com" (or newlines) into addresses; an array is returned as is. */
export function toAddressList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? "")
    .split(/[\n,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/** `[{ name, value }]` from a fixed collection, or a JSON object, into a flat string map. */
export function toStringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value) return out;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return toStringMap(parsed);
    } catch {
      return out;
    }
  }
  const entries = (value as { pairs?: { name?: string; value?: unknown }[] }).pairs;
  if (Array.isArray(entries)) {
    for (const pair of entries) {
      if (pair?.name) out[String(pair.name)] = pair.value === undefined ? "" : String(pair.value);
    }
    return out;
  }
  if (typeof value === "object") {
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (raw === null || raw === undefined) continue;
      if (typeof raw === "object") continue;
      out[key] = String(raw);
    }
  }
  return out;
}

/** Drops empty strings, so an optional field left blank is not sent as "". */
export function withoutEmpty(body: IDataObject): IDataObject {
  const out: IDataObject = {};
  for (const [key, value] of Object.entries(body)) {
    if (value === "" || value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value as object).length === 0
    )
      continue;
    out[key] = value;
  }
  return out;
}
