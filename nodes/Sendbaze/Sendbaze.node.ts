// nodes/Sendbaze/Sendbaze.node.ts
/**
 * The Sendbaze node for n8n. Resources:
 *
 *   Email    send (HTML, plain text or a template with variables, class, tags, scheduledAt), get
 *   SMS      send (class, sender id, tags, scheduledAt), get
 *   Contact  create or update (by email address, phone number or both, with the consent they
 *            gave), get, opt out
 *
 * Fields a user must fill in are required and at the top level; everything optional sits in a
 * collection (Options, Fields, Consent), as n8n's node guidelines ask.
 *
 * Every operation is the same request the API takes, so the rules are the API's: a verified
 * domain for live email, consent for a marketing SMS, STOP replies honoured. Errors come back
 * as the API's code and message. "Continue on fail" puts the error on the item instead.
 */
import {
  NodeApiError,
  NodeConnectionTypes,
  NodeOperationError,
  type IDataObject,
  type IExecuteFunctions,
  type INodeExecutionData,
  type INodeType,
  type INodeTypeDescription,
} from "n8n-workflow";
import {
  CREDENTIAL_NAME,
  sendbazeRequest,
  text,
  toAddressList,
  toStringMap,
  withoutEmpty,
} from "./transport";

const show = (resource: string, operation?: string) => ({
  displayOptions: {
    show: { resource: [resource], ...(operation ? { operation: [operation] } : {}) },
  },
});

const messageClass = (resource: "email" | "sms", defaultValue: "transactional" | "marketing") => ({
  displayName: "Type",
  name: "class",
  type: "options" as const,
  options: [
    {
      name: "Transactional",
      value: "transactional",
      description: "Receipts, one-time passwords, notifications: sent at once, no consent check",
    },
    {
      name: "Marketing",
      value: "marketing",
      description:
        resource === "sms"
          ? "Needs a consent record for the number; gets a STOP footer and keeps to the 08:00 to 20:00 SAST window"
          : "Gets unsubscribe headers and a footer link; suppressed addresses are refused",
    },
  ],
  default: defaultValue,
  ...show(resource, "send"),
});

const fieldPairs = (
  name: string,
  displayName: string,
  description: string,
  resource: string,
  operation: string,
) => ({
  displayName,
  name,
  type: "fixedCollection" as const,
  typeOptions: { multipleValues: true },
  placeholder: "Add field",
  default: {},
  description,
  options: [
    {
      name: "pairs",
      displayName: "Field",
      values: [
        { displayName: "Name", name: "name", type: "string" as const, default: "" },
        { displayName: "Value", name: "value", type: "string" as const, default: "" },
      ],
    },
  ],
  ...show(resource, operation),
});

export class Sendbaze implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Sendbaze",
    name: "sendbaze",
    icon: { light: "file:sendbaze.svg", dark: "file:sendbaze.dark.svg" },
    group: ["output"],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: "Send email and SMS from South Africa, and manage contacts and consent",
    defaults: { name: "Sendbaze" },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    usableAsTool: true,
    credentials: [{ name: CREDENTIAL_NAME, required: true }],
    properties: [
      {
        displayName: "Resource",
        name: "resource",
        type: "options",
        noDataExpression: true,
        options: [
          { name: "Email", value: "email" },
          { name: "SMS", value: "sms" },
          { name: "Contact", value: "contact" },
        ],
        default: "email",
      },

      // --- Email ----------------------------------------------------------------
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        options: [
          { name: "Send", value: "send", action: "Send an email", description: "Queue an email" },
          {
            name: "Get",
            value: "get",
            action: "Get an email",
            description: "Status and timeline of an email",
          },
        ],
        default: "send",
        ...show("email"),
      },
      {
        displayName: "From",
        name: "from",
        type: "string",
        default: "",
        required: true,
        placeholder: "Yourshop <orders@yourshop.co.za>",
        description:
          "An address on a verified domain, or Name &lt;address&gt;. The shared test address onboarding@sendbaze.com delivers to your own addresses only.",
        ...show("email", "send"),
      },
      {
        displayName: "To",
        name: "to",
        type: "string",
        default: "",
        required: true,
        placeholder: "thandi@example.com",
        description: "One address, or several separated by commas (up to 50)",
        ...show("email", "send"),
      },
      {
        displayName: "Content",
        name: "content",
        required: true,
        type: "options",
        options: [
          {
            name: "Subject and HTML",
            value: "body",
            description: "An HTML body; add a plain-text version under Options",
          },
          {
            name: "Subject and Plain Text",
            value: "text",
            description: "A plain-text body only",
          },
          { name: "Saved Template", value: "template" },
        ],
        default: "body",
        ...show("email", "send"),
      },
      {
        displayName: "Subject",
        name: "subject",
        type: "string",
        default: "",
        required: true,
        displayOptions: {
          show: { resource: ["email"], operation: ["send"], content: ["body", "text"] },
        },
      },
      {
        displayName: "HTML",
        name: "html",
        type: "string",
        typeOptions: { rows: 6 },
        default: "",
        required: true,
        description:
          "The HTML body. Spam filters read a plain-text version too: add one under Options.",
        displayOptions: { show: { resource: ["email"], operation: ["send"], content: ["body"] } },
      },
      {
        displayName: "Text",
        name: "text",
        type: "string",
        typeOptions: { rows: 4 },
        default: "",
        required: true,
        description: "The plain-text body",
        displayOptions: { show: { resource: ["email"], operation: ["send"], content: ["text"] } },
      },
      {
        displayName: "Template ID",
        name: "templateId",
        type: "string",
        default: "",
        required: true,
        placeholder: "tpl_…",
        description: "From the Templates page of the dashboard, or GET /v1/templates",
        displayOptions: {
          show: { resource: ["email"], operation: ["send"], content: ["template"] },
        },
      },
      {
        ...fieldPairs(
          "variables",
          "Variables",
          "A value for every {{placeholder}} the template uses; a missing one is refused",
          "email",
          "send",
        ),
        displayOptions: {
          show: { resource: ["email"], operation: ["send"], content: ["template"] },
        },
      },
      messageClass("email", "transactional"),
      {
        displayName: "Options",
        name: "emailOptions",
        type: "collection",
        placeholder: "Add option",
        default: {},
        ...show("email", "send"),
        options: [
          {
            displayName: "BCC",
            name: "bcc",
            type: "string",
            default: "",
            description: "Comma-separated",
          },
          {
            displayName: "CC",
            name: "cc",
            type: "string",
            default: "",
            description: "Comma-separated",
          },
          {
            displayName: "Idempotency Key",
            name: "idempotencyKey",
            type: "string",
            default: "",
            description:
              "Retries with the same key return the same message instead of sending twice",
          },
          {
            displayName: "Plain-Text Version",
            name: "text",
            type: "string",
            typeOptions: { rows: 4 },
            default: "",
            description: "Sent alongside the HTML body; spam filters read it",
            displayOptions: { show: { "/content": ["body"] } },
          },
          { displayName: "Reply-To", name: "replyTo", type: "string", default: "" },
          {
            displayName: "Send At",
            name: "scheduledAt",
            type: "dateTime",
            default: "",
            description: "Queue the email at this time, up to 30 days ahead",
          },
          {
            displayName: "Subject Override",
            name: "templateSubject",
            type: "string",
            default: "",
            description: "Replaces the template's subject when set",
            displayOptions: { show: { "/content": ["template"] } },
          },
          {
            displayName: "Tags",
            name: "tags",
            type: "string",
            default: "",
            description: "Comma-separated, up to 10; filter Logs and webhooks by them",
          },
        ],
      },
      {
        displayName: "Email ID",
        name: "emailId",
        type: "string",
        default: "",
        required: true,
        placeholder: "em_…",
        ...show("email", "get"),
      },

      // --- SMS ------------------------------------------------------------------
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        options: [
          { name: "Send", value: "send", action: "Send an SMS", description: "Queue an SMS" },
          {
            name: "Get",
            value: "get",
            action: "Get an SMS",
            description: "Status, segments and delivery timeline",
          },
        ],
        default: "send",
        ...show("sms"),
      },
      {
        displayName: "To",
        name: "smsTo",
        type: "string",
        default: "",
        required: true,
        placeholder: "+27821234567",
        description: "One number in E.164 form (country code first)",
        ...show("sms", "send"),
      },
      {
        displayName: "Message",
        name: "body",
        type: "string",
        typeOptions: { rows: 4 },
        default: "",
        required: true,
        description: "Up to 1,600 characters; 160 fit in one segment (70 with emoji or accents)",
        ...show("sms", "send"),
      },
      messageClass("sms", "transactional"),
      {
        displayName: "Options",
        name: "smsOptions",
        type: "collection",
        placeholder: "Add option",
        default: {},
        ...show("sms", "send"),
        options: [
          {
            displayName: "Sender ID",
            name: "senderId",
            type: "string",
            default: "",
            description:
              "An approved sender of your organisation (Senders page); blank sends from your default",
          },
          {
            displayName: "Tags",
            name: "tags",
            type: "string",
            default: "",
            description: "Comma-separated, up to 10",
          },
          {
            displayName: "Send At",
            name: "scheduledAt",
            type: "dateTime",
            default: "",
            description: "Queue the SMS at this time, up to 30 days ahead",
          },
          {
            displayName: "Idempotency Key",
            name: "idempotencyKey",
            type: "string",
            default: "",
            description:
              "Retries with the same key return the same message instead of sending twice",
          },
        ],
      },
      {
        displayName: "SMS ID",
        name: "smsId",
        type: "string",
        default: "",
        required: true,
        placeholder: "sm_…",
        ...show("sms", "get"),
      },

      // --- Contact --------------------------------------------------------------
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Create or Update",
            value: "upsert",
            action: "Create or update a contact",
            description:
              "Create a new record, or update the current one if it already exists (upsert)",
          },
          {
            name: "Get",
            value: "get",
            action: "Get a contact",
            description: "Fields, opt-outs and consent history",
          },
          {
            name: "Opt Out",
            value: "optOut",
            action: "Opt a contact out",
            description: "No more marketing on the channel; the consent is revoked",
          },
        ],
        default: "upsert",
        ...show("contact"),
      },
      {
        displayName: "Identify By",
        name: "identifyBy",
        required: true,
        type: "options",
        options: [
          { name: "Email Address", value: "email" },
          { name: "Phone Number", value: "phone" },
          { name: "Both", value: "both" },
        ],
        default: "email",
        description: "What the contact is found or created by",
        ...show("contact", "upsert"),
      },
      {
        displayName: "Email Address",
        name: "contactEmail",
        type: "string",
        default: "",
        required: true,
        placeholder: "thandi@example.com",
        displayOptions: {
          show: { resource: ["contact"], operation: ["upsert"], identifyBy: ["email", "both"] },
        },
      },
      {
        displayName: "Phone Number",
        name: "contactPhone",
        type: "string",
        default: "",
        required: true,
        placeholder: "+27821234567",
        description: "E.164 form",
        displayOptions: {
          show: { resource: ["contact"], operation: ["upsert"], identifyBy: ["phone", "both"] },
        },
      },
      fieldPairs(
        "attributes",
        "Fields",
        "Such as first_name; usable as {{first_name}} on the Send page",
        "contact",
        "upsert",
      ),
      {
        displayName: "Consent",
        name: "consent",
        type: "fixedCollection",
        // One entry only: a contact upsert records one consent.
        typeOptions: { multipleValues: false },
        placeholder: "Add consent",
        default: {},
        description:
          "Record that this person agreed to marketing messages. Leave empty to record nothing.",
        ...show("contact", "upsert"),
        options: [
          {
            name: "record",
            displayName: "Consent",
            values: [
              {
                displayName: "Channel",
                name: "channel",
                type: "multiOptions",
                required: true,
                options: [
                  { name: "Email", value: "email" },
                  { name: "SMS", value: "sms" },
                ],
                default: ["email", "sms"],
                description:
                  "Email consent needs the email address, SMS consent the phone number (Identify By)",
              },
              {
                displayName: "Source",
                name: "source",
                type: "options",
                required: true,
                options: [
                  { name: "Form (They Ticked a Box)", value: "form" },
                  { name: "Existing Customer", value: "existing_customer" },
                  { name: "Import", value: "import" },
                  { name: "Manual", value: "manual" },
                ],
                default: "form",
              },
              {
                displayName: "Evidence",
                name: "evidence",
                type: "collection",
                placeholder: "Add evidence",
                default: {},
                description:
                  "Kept with the consent and shown in the export a regulator can ask for",
                options: [
                  {
                    displayName: "Captured At",
                    name: "capturedAt",
                    type: "dateTime",
                    default: "",
                    description: "When they agreed; defaults to now",
                  },
                  { displayName: "Form ID", name: "formId", type: "string", default: "" },
                  { displayName: "Form URL", name: "url", type: "string", default: "" },
                  { displayName: "IP Address", name: "ip", type: "string", default: "" },
                  { displayName: "Note", name: "note", type: "string", default: "" },
                  { displayName: "Reference", name: "reference", type: "string", default: "" },
                  {
                    displayName: "Text They Agreed To",
                    name: "text",
                    type: "string",
                    default: "",
                  },
                  { displayName: "User Agent", name: "userAgent", type: "string", default: "" },
                ],
              },
            ],
          },
        ],
      },
      {
        displayName: "Contact ID",
        name: "contactId",
        type: "string",
        default: "",
        required: true,
        placeholder: "ct_…",
        displayOptions: { show: { resource: ["contact"], operation: ["get", "optOut"] } },
      },
      {
        displayName: "Channel",
        name: "optOutChannel",
        required: true,
        type: "options",
        options: [
          { name: "Email", value: "email" },
          { name: "SMS", value: "sms" },
        ],
        default: "sms",
        ...show("contact", "optOut"),
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const out: INodeExecutionData[] = [];
    const resource = this.getNodeParameter("resource", 0) as string;
    const operation = this.getNodeParameter("operation", 0) as string;

    for (let i = 0; i < items.length; i++) {
      try {
        const result = await run.call(this, resource, operation, i);
        out.push({ json: result, pairedItem: { item: i } });
      } catch (error) {
        if (this.continueOnFail()) {
          out.push({
            json: { error: error instanceof Error ? error.message : String(error) },
            pairedItem: { item: i },
          });
          continue;
        }
        // Errors from the API and from the checks above are already n8n errors; anything else
        // is wrapped so the editor shows it against this node and item.
        const nodeError =
          error instanceof NodeApiError || error instanceof NodeOperationError
            ? error
            : new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
        throw nodeError;
      }
    }
    return [out];
  }
}

async function run(
  this: IExecuteFunctions,
  resource: string,
  operation: string,
  i: number,
): Promise<IDataObject> {
  const param = (name: string, fallback: unknown = "") => this.getNodeParameter(name, i, fallback);

  if (resource === "email" && operation === "send") {
    const content = param("content") as string;
    const options = param("emailOptions", {}) as IDataObject;
    const body = withoutEmpty({
      from: param("from"),
      to: toAddressList(param("to")),
      cc: toAddressList(options.cc),
      bcc: toAddressList(options.bcc),
      replyTo: options.replyTo,
      class: param("class"),
      tags: toAddressList(options.tags),
      scheduledAt: isoOrEmpty(options.scheduledAt),
      ...emailContent(content, param, options),
    });
    return sendbazeRequest(this, "POST", "/v1/emails", {
      body,
      ...(options.idempotencyKey ? { idempotencyKey: String(options.idempotencyKey) } : {}),
    });
  }
  if (resource === "email" && operation === "get") {
    return sendbazeRequest(
      this,
      "GET",
      `/v1/emails/${encodeURIComponent(requiredId(this, i, "Email ID", param("emailId")))}`,
    );
  }

  if (resource === "sms" && operation === "send") {
    const options = param("smsOptions", {}) as IDataObject;
    const body = withoutEmpty({
      to: text(param("smsTo")).replace(/[\s()-]/g, ""),
      body: param("body"),
      class: param("class"),
      senderId: options.senderId,
      tags: toAddressList(options.tags),
      scheduledAt: isoOrEmpty(options.scheduledAt),
    });
    return sendbazeRequest(this, "POST", "/v1/sms", {
      body,
      ...(options.idempotencyKey ? { idempotencyKey: String(options.idempotencyKey) } : {}),
    });
  }
  if (resource === "sms" && operation === "get") {
    return sendbazeRequest(
      this,
      "GET",
      `/v1/sms/${encodeURIComponent(requiredId(this, i, "SMS ID", param("smsId")))}`,
    );
  }

  if (resource === "contact" && operation === "upsert") {
    // Only the identifiers "Identify By" shows are read: a value left in a hidden field is not
    // sent. With Both, one that an expression left empty is skipped and the other is used.
    const identifyBy = param("identifyBy", "email") as string;
    const email = identifyBy === "phone" ? "" : text(param("contactEmail"));
    const phone = identifyBy === "email" ? "" : text(param("contactPhone")).replace(/[\s()-]/g, "");
    if (!email && !phone) {
      const wanted =
        identifyBy === "both"
          ? "an email address or a phone number"
          : identifyBy === "phone"
            ? "a phone number"
            : "an email address";
      throw new NodeOperationError(this.getNode(), `Give ${wanted} for the contact.`, {
        itemIndex: i,
        description:
          "The field, or the expression in it, gave no value for this item. Identify By decides which of the two is used.",
      });
    }
    let consent: IDataObject | undefined;
    const record = consentRecord(param("consent", {}));
    if (record) {
      const channels = Array.isArray(record.channel) ? (record.channel as string[]) : [];
      const chosen = channels.filter((c) => (c === "email" ? !!email : !!phone));
      if (chosen.length === 0) {
        throw new NodeOperationError(
          this.getNode(),
          "A consent needs the matching identifier: an email address for email consent, a phone number for SMS consent.",
          { itemIndex: i },
        );
      }
      const { capturedAt, ...rest } = (record.evidence ?? {}) as IDataObject;
      consent = withoutEmpty({
        channel: chosen.length === 1 ? chosen[0] : chosen,
        source: record.source || "form",
        evidence: withoutEmpty(rest),
        capturedAt: isoOrEmpty(capturedAt),
      });
    }
    const body = withoutEmpty({
      email,
      phone,
      attributes: toStringMap(param("attributes", {})),
      ...(consent ? { consent } : {}),
    });
    return sendbazeRequest(this, "POST", "/v1/contacts", { body });
  }
  if (resource === "contact" && operation === "get") {
    return sendbazeRequest(
      this,
      "GET",
      `/v1/contacts/${encodeURIComponent(requiredId(this, i, "Contact ID", param("contactId")))}`,
    );
  }
  if (resource === "contact" && operation === "optOut") {
    return sendbazeRequest(
      this,
      "POST",
      `/v1/contacts/${encodeURIComponent(requiredId(this, i, "Contact ID", param("contactId")))}/opt-out`,
      {
        body: { channel: param("optOutChannel") },
      },
    );
  }

  throw new NodeOperationError(
    this.getNode(),
    `The operation "${operation}" is not supported for ${resource}.`,
    {
      itemIndex: i,
    },
  );
}

/**
 * The content fields of an email for the chosen Content mode. Only the fields that mode shows
 * are read, so a value left behind in a hidden field is never sent.
 */
function emailContent(
  content: string,
  param: (name: string, fallback?: unknown) => IDataObject[string],
  options: IDataObject,
): IDataObject {
  if (content === "template") {
    return {
      templateId: param("templateId"),
      subject: options.templateSubject,
      variables: toStringMap(param("variables", {})),
    };
  }
  if (content === "text") return { subject: param("subject"), text: param("text") };
  return { subject: param("subject"), html: param("html"), text: options.text };
}

/**
 * The single entry of the Consent fixed collection, or undefined when none was added. n8n
 * gives `{}` for an empty collection and `{ record: { … } }` for a filled one.
 */
function consentRecord(value: unknown): IDataObject | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = (value as { record?: unknown }).record;
  const entry: unknown = Array.isArray(record) ? record[0] : record;
  if (!entry || typeof entry !== "object") return undefined;
  return Object.keys(entry).length > 0 ? (entry as IDataObject) : undefined;
}

/** An id for the path; an empty one is refused here instead of calling the list endpoint. */
function requiredId(context: IExecuteFunctions, i: number, label: string, value: unknown): string {
  const id = text(value);
  if (!id) {
    throw new NodeOperationError(context.getNode(), `${label} is empty.`, {
      itemIndex: i,
      description: "The field, or the expression in it, gave no value for this item.",
    });
  }
  return id;
}

/** n8n's dateTime field gives an ISO string or ""; the API wants ISO 8601 with an offset. */
function isoOrEmpty(value: unknown): string {
  if (!value) return "";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}
