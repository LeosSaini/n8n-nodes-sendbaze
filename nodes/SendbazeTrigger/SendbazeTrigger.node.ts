// nodes/SendbazeTrigger/SendbazeTrigger.node.ts
/**
 * Starts a workflow from Sendbaze events: deliveries, bounces, complaints, failures,
 * unsubscribes, STOP replies and the account events. On activation the node registers its
 * own webhook endpoint with POST /v1/webhooks and keeps the endpoint id and signing secret
 * in the workflow's static data; on deactivation it deletes the endpoint. Every delivery is
 * checked against the `Sendbaze-Signature` header (HMAC-SHA256 over "<t>.<raw body>", five
 * minutes of tolerance) before the event is handed to the workflow, and a `webhook.test`
 * event from the dashboard's "Send test event" button comes through too.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  NodeConnectionTypes,
  type IDataObject,
  type IHookFunctions,
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
} from "n8n-workflow";
import { CREDENTIAL_NAME, sendbazeRequest } from "../Sendbaze/transport";

export const SIGNATURE_HEADER = "sendbaze-signature";
const TOLERANCE_SECONDS = 300;
/** The endpoint's description on the Webhooks page when the option is not set. */
const DEFAULT_DESCRIPTION = "n8n workflow";

const EVENTS = [
  { name: "Email Sent", value: "email.sent" },
  { name: "Email Delivered", value: "email.delivered" },
  { name: "Email Bounced", value: "email.bounced" },
  { name: "Email Complained", value: "email.complained" },
  { name: "Email Failed", value: "email.failed" },
  { name: "Email Unsubscribed", value: "email.unsubscribed" },
  { name: "Email Opened", value: "email.opened" },
  { name: "SMS Sent", value: "sms.sent" },
  { name: "SMS Delivered", value: "sms.delivered" },
  { name: "SMS Failed", value: "sms.failed" },
  { name: "SMS Opted Out (STOP Reply)", value: "sms.opted_out" },
  { name: "Usage Threshold Reached", value: "usage.threshold" },
  { name: "Credits Low", value: "credits.low" },
  { name: "Billing Payment Failed", value: "billing.payment_failed" },
  { name: "Plan Limit Reached", value: "plan.limit_reached" },
];

/**
 * True when `header` signs `payload` with `secret` and its timestamp is within tolerance.
 * The same check as `verifyWebhookSignature` in @sendbaze/sdk.
 */
export function verifySignature(
  payload: string | Buffer,
  header: string | undefined,
  secret: string,
  now: number = Date.now(),
): boolean {
  if (!header || !secret) return false;
  let timestamp = Number.NaN;
  let given = "";
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=");
    if (key === "t") timestamp = Number(value);
    if (key === "v1") given = value ?? "";
  }
  if (!Number.isFinite(timestamp) || Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS)
    return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(payload)
    .digest("hex");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "utf8"), Buffer.from(expected, "utf8"));
}

interface Registration {
  endpointId: string;
  secret: string;
  url: string;
}

export class SendbazeTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Sendbaze Trigger",
    name: "sendbazeTrigger",
    icon: {
      light: "file:../Sendbaze/sendbaze.svg",
      dark: "file:../Sendbaze/sendbaze.dark.svg",
    },
    group: ["trigger"],
    version: 1,
    subtitle: '={{$parameter["events"].join(", ")}}',
    description:
      "Starts the workflow when Sendbaze reports a delivery, bounce, STOP reply or account event",
    defaults: { name: "Sendbaze Trigger" },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: CREDENTIAL_NAME, required: true }],
    webhooks: [
      {
        name: "default",
        httpMethod: "POST",
        responseMode: "onReceived",
        path: "webhook",
      },
    ],
    properties: [
      {
        displayName: "Events",
        name: "events",
        type: "multiOptions",
        options: EVENTS,
        default: ["email.delivered", "email.bounced", "sms.delivered", "sms.opted_out"],
        description: "Leave empty to receive every event, including types added later",
      },
      {
        displayName: "Options",
        name: "options",
        type: "collection",
        placeholder: "Add option",
        default: {},
        options: [
          {
            displayName: "Description",
            name: "description",
            type: "string",
            default: DEFAULT_DESCRIPTION,
            description:
              "Shown on the Webhooks page of the dashboard, so the endpoint can be told apart",
          },
        ],
      },
    ],
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        const saved = this.getWorkflowStaticData("node").registration as Registration | undefined;
        if (!saved?.endpointId) return false;
        try {
          const endpoint = await sendbazeRequest<IDataObject>(
            this,
            "GET",
            `/v1/webhooks/${encodeURIComponent(saved.endpointId)}`,
          );
          const current = this.getNodeWebhookUrl("default");
          return endpoint.url === current && saved.url === current;
        } catch (error) {
          // Gone or unreachable: report it missing so n8n registers a new endpoint.
          this.logger.warn("Sendbaze Trigger: could not read the webhook endpoint", {
            endpointId: saved.endpointId,
            error: error instanceof Error ? error.message : String(error),
          });
          return false;
        }
      },

      async create(this: IHookFunctions): Promise<boolean> {
        const url = this.getNodeWebhookUrl("default") as string;
        const events = this.getNodeParameter("events", []) as string[];
        const options = this.getNodeParameter("options", {}) as IDataObject;
        const description = String(options.description ?? DEFAULT_DESCRIPTION).slice(0, 200);
        const created = await sendbazeRequest<{ id: string; secret: string }>(
          this,
          "POST",
          "/v1/webhooks",
          {
            body: {
              url,
              ...(events.length > 0 ? { events } : {}),
              ...(description ? { description } : {}),
            },
          },
        );
        const data = this.getWorkflowStaticData("node");
        data.registration = {
          endpointId: created.id,
          secret: created.secret,
          url,
        } satisfies Registration;
        return true;
      },

      async delete(this: IHookFunctions): Promise<boolean> {
        const data = this.getWorkflowStaticData("node");
        const saved = data.registration as Registration | undefined;
        if (saved?.endpointId) {
          try {
            await sendbazeRequest(
              this,
              "DELETE",
              `/v1/webhooks/${encodeURIComponent(saved.endpointId)}`,
            );
          } catch (error) {
            // Usually already gone from the dashboard: nothing to undo, but leave a trace.
            this.logger.warn("Sendbaze Trigger: could not delete the webhook endpoint", {
              endpointId: saved.endpointId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        delete data.registration;
        return true;
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const saved = this.getWorkflowStaticData("node").registration as Registration | undefined;
    const request = this.getRequestObject() as { rawBody?: Buffer; body?: unknown };
    const response = this.getResponseObject();
    const header = this.getHeaderData()[SIGNATURE_HEADER] as string | undefined;
    // n8n keeps the raw bytes on the request; the signature covers them, not a re-serialisation.
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}), "utf8");
    if (!saved?.secret || !verifySignature(raw, header, saved.secret)) {
      response.status(401).send("bad signature");
      return { noWebhookResponse: true };
    }
    const event = (request.body ?? JSON.parse(raw.toString("utf8"))) as IDataObject;
    return { workflowData: [this.helpers.returnJsonArray([event])] };
  }
}
