// test/nodes.test.ts
/**
 * The pieces that can go wrong quietly: the signature check, the field helpers, the API error
 * text, the node descriptions n8n will load (names, credentials, every parameter shown by a
 * resource that exists), and the request each Content mode, Identify By choice and Consent
 * entry produces.
 */
import { createHmac } from "node:crypto";
import type { IExecuteFunctions, IHttpRequestOptions } from "n8n-workflow";
import { describe, expect, it } from "vitest";
import { Sendbaze } from "../nodes/Sendbaze/Sendbaze.node";
import {
  describeApiError,
  errorResponseBody,
  text,
  toAddressList,
  toStringMap,
  withoutEmpty,
} from "../nodes/Sendbaze/transport";
import { SendbazeTrigger, verifySignature } from "../nodes/SendbazeTrigger/SendbazeTrigger.node";

describe("verifySignature", () => {
  const secret = "whsec_test";
  const body = '{"id":"evt_1","type":"email.delivered"}';
  const sign = (t: number, payload = body) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;

  it("accepts a fresh, correctly signed body (string or buffer)", () => {
    const now = 1_760_000_000_000;
    const header = sign(Math.floor(now / 1000) - 30);
    expect(verifySignature(body, header, secret, now)).toBe(true);
    expect(verifySignature(Buffer.from(body), header, secret, now)).toBe(true);
  });

  it("rejects a stale timestamp, a changed body, a wrong secret and a missing header", () => {
    const now = 1_760_000_000_000;
    expect(verifySignature(body, sign(Math.floor(now / 1000) - 600), secret, now)).toBe(false);
    expect(verifySignature(body + " ", sign(Math.floor(now / 1000)), secret, now)).toBe(false);
    expect(verifySignature(body, sign(Math.floor(now / 1000)), "whsec_other", now)).toBe(false);
    expect(verifySignature(body, undefined, secret, now)).toBe(false);
    expect(verifySignature(body, "t=abc,v1=", secret, now)).toBe(false);
  });
});

describe("field helpers", () => {
  it("splits address lists and keeps arrays", () => {
    expect(toAddressList("a@x.com, b@y.com\nc@z.com;")).toEqual(["a@x.com", "b@y.com", "c@z.com"]);
    expect(toAddressList(["a@x.com", " b@y.com "])).toEqual(["a@x.com", "b@y.com"]);
    expect(toAddressList(undefined)).toEqual([]);
  });

  it("turns fixed-collection pairs or JSON into a string map", () => {
    expect(
      toStringMap({
        pairs: [
          { name: "first_name", value: "Thandi" },
          { name: "", value: "x" },
        ],
      }),
    ).toEqual({
      first_name: "Thandi",
    });
    expect(toStringMap('{"town":"Pretoria","n":3,"nested":{"a":1}}')).toEqual({
      town: "Pretoria",
      n: "3",
    });
    expect(toStringMap("not json")).toEqual({});
  });

  it("drops empty values before the request", () => {
    expect(withoutEmpty({ a: "", b: undefined, c: [], d: {}, e: "x", f: ["y"], g: 0 })).toEqual({
      e: "x",
      f: ["y"],
      g: 0,
    });
  });

  it("describes an API error in the API's words", () => {
    expect(
      describeApiError({
        code: "consent_missing",
        message: "No consent for this number.",
        fields: { to: ["has no consent"] },
      }),
    ).toBe("consent_missing: No consent for this number. to has no consent");
    expect(describeApiError({ code: "validation_error", message: "Invalid." })).toBe(
      "validation_error: Invalid.",
    );
    expect(describeApiError({ message: "x" })).toBeNull();
    expect(describeApiError("<html>")).toBeNull();
  });

  it("reads the error the way the API sends it, wrapped in an error object", () => {
    const body = {
      error: {
        code: "validation_error",
        message: "The request has invalid fields.",
        docs: "https://docs.sendbaze.com/errors#validation_error",
        fields: { "to.0": ["must be a valid email address"], subject: ["is required"] },
      },
    };
    const expected =
      "validation_error: The request has invalid fields. to.0 must be a valid email address; subject is required";
    expect(describeApiError(body)).toBe(expected);
    expect(describeApiError(JSON.stringify(body))).toBe(expected);
    expect(
      describeApiError({ error: { code: "not_found", message: "No email with id em_1." } }),
    ).toBe("not_found: No email with id em_1.");
    // Not ours: a plain { error: "text" } from something in between stays undescribed.
    expect(describeApiError({ error: "Forbidden" })).toBeNull();
  });

  it("lists a few field problems and counts the rest", () => {
    const fields = Object.fromEntries(
      Array.from({ length: 7 }, (_, i) => ["to." + i, ["must be a valid email address"]]),
    );
    const described = describeApiError({
      error: { code: "validation_error", message: "Invalid.", fields },
    });
    expect(described).toContain("to.3 must be a valid email address; and 3 more");
    expect(described).not.toContain("to.4");
  });

  it("finds the response body wherever n8n put it", () => {
    const body = { error: { code: "insufficient_scope", message: "No." } };
    // n8n 2 and 3 wrap the failure in a NodeApiError and keep the body in context.data.
    expect(errorResponseBody({ context: { data: body }, httpCode: "403" })).toBe(body);
    // A bare axios error, and the older request-library shape.
    expect(errorResponseBody({ response: { data: body } })).toBe(body);
    expect(errorResponseBody({ cause: { response: { body } } })).toBe(body);
    expect(errorResponseBody({ error: body })).toBe(body);
    expect(errorResponseBody(new Error("socket hang up"))).toBeUndefined();
    expect(errorResponseBody(undefined)).toBeUndefined();
  });

  it("turns an expression that found nothing into an empty value, not the word undefined", () => {
    expect(text(undefined)).toBe("");
    expect(text(null)).toBe("");
    expect(text("  thandi@example.com ")).toBe("thandi@example.com");
    expect(text(27821234567)).toBe("27821234567");
  });
});

/**
 * Runs the Sendbaze node on one item with the given parameters and returns the request it
 * made. Parameters that are not given fall back as they do in n8n, so a field the chosen mode
 * hides can be passed in to prove it is not sent.
 */
async function requestFor(parameters: Record<string, unknown>) {
  const requests: IHttpRequestOptions[] = [];
  const node = { name: "Sendbaze", type: "n8n-nodes-sendbaze.sendbaze", typeVersion: 1 };
  const context = {
    getInputData: () => [{ json: {} }],
    getNodeParameter: (name: string, _item: number, fallback?: unknown) =>
      name in parameters ? parameters[name] : fallback,
    getNode: () => node,
    continueOnFail: () => false,
    getCredentials: async () => ({ apiKey: "sk_test_x", baseUrl: "https://api.sendbaze.com" }),
    helpers: {
      httpRequestWithAuthentication: async function (_name: string, request: IHttpRequestOptions) {
        requests.push(request);
        return { id: "ok" };
      },
    },
  } as unknown as IExecuteFunctions;
  await new Sendbaze().execute.call(context);
  expect(requests).toHaveLength(1);
  return requests[0]!;
}

const bodyFor = async (parameters: Record<string, unknown>) =>
  (await requestFor(parameters)).body as Record<string, unknown>;

describe("email content modes", () => {
  const email = {
    resource: "email",
    operation: "send",
    from: "Shop <orders@shop.co.za>",
    to: "thandi@example.com",
    class: "transactional",
  };

  it("Subject and HTML sends the HTML, with the plain-text version from Options when given", async () => {
    const request = await requestFor({
      ...email,
      content: "body",
      subject: "Hello",
      html: "<p>Hi</p>",
      emailOptions: { text: "Hi" },
    });
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.sendbaze.com/v1/emails");
    expect(request.body).toEqual({
      from: "Shop <orders@shop.co.za>",
      to: ["thandi@example.com"],
      class: "transactional",
      subject: "Hello",
      html: "<p>Hi</p>",
      text: "Hi",
    });
  });

  it("Subject and HTML without a plain-text version sends no text, even if the top-level field holds one", async () => {
    const body = await bodyFor({
      ...email,
      content: "body",
      subject: "Hello",
      html: "<p>Hi</p>",
      text: "left over from Plain Text mode",
      emailOptions: {},
    });
    expect(body.html).toBe("<p>Hi</p>");
    expect(body).not.toHaveProperty("text");
  });

  it("Subject and Plain Text sends the text and no HTML", async () => {
    const body = await bodyFor({
      ...email,
      content: "text",
      subject: "Hello",
      text: "Hi",
      html: "<p>left over from HTML mode</p>",
      emailOptions: { text: "the HTML mode's plain-text version" },
    });
    expect(body.subject).toBe("Hello");
    expect(body.text).toBe("Hi");
    expect(body).not.toHaveProperty("html");
  });

  it("Saved Template sends the template, its variables and the subject override from Options", async () => {
    const withOverride = await bodyFor({
      ...email,
      content: "template",
      templateId: "tpl_1",
      variables: { pairs: [{ name: "first_name", value: "Thandi" }] },
      subject: "left over from HTML mode",
      html: "<p>left over</p>",
      emailOptions: { templateSubject: "Your order" },
    });
    expect(withOverride).toEqual({
      from: "Shop <orders@shop.co.za>",
      to: ["thandi@example.com"],
      class: "transactional",
      templateId: "tpl_1",
      subject: "Your order",
      variables: { first_name: "Thandi" },
    });
    const without = await bodyFor({
      ...email,
      content: "template",
      templateId: "tpl_1",
      emailOptions: {},
    });
    expect(without).not.toHaveProperty("subject");
    expect(without).not.toHaveProperty("html");
    expect(without).not.toHaveProperty("text");
  });
});

describe("contact create or update", () => {
  const contact = {
    resource: "contact",
    operation: "upsert",
    contactEmail: "thandi@example.com",
    contactPhone: "+27 82 123 4567",
  };

  it("Identify By Email Address sends the email address only", async () => {
    const request = await requestFor({ ...contact, identifyBy: "email" });
    expect(request.url).toBe("https://api.sendbaze.com/v1/contacts");
    expect(request.body).toEqual({ email: "thandi@example.com" });
  });

  it("Identify By Phone Number sends the phone number only", async () => {
    expect(await bodyFor({ ...contact, identifyBy: "phone" })).toEqual({ phone: "+27821234567" });
  });

  it("Identify By Both sends both, or the one an expression did find", async () => {
    expect(await bodyFor({ ...contact, identifyBy: "both" })).toEqual({
      email: "thandi@example.com",
      phone: "+27821234567",
    });
    expect(await bodyFor({ ...contact, identifyBy: "both", contactPhone: undefined })).toEqual({
      email: "thandi@example.com",
    });
  });

  it("refuses a contact whose chosen identifier is empty, without calling the API", async () => {
    await expect(
      requestFor({ ...contact, identifyBy: "phone", contactPhone: undefined }),
    ).rejects.toThrow("Give a phone number for the contact.");
    await expect(requestFor({ ...contact, identifyBy: "email", contactEmail: "" })).rejects.toThrow(
      "Give an email address for the contact.",
    );
    await expect(
      requestFor({ ...contact, identifyBy: "both", contactEmail: "", contactPhone: "" }),
    ).rejects.toThrow("Give an email address or a phone number for the contact.");
  });

  it("an empty Consent collection sends no consent fields at all", async () => {
    for (const consent of [undefined, {}, { record: {} }, { record: undefined }, { record: [] }]) {
      const body = await bodyFor({
        ...contact,
        identifyBy: "both",
        attributes: { pairs: [{ name: "first_name", value: "Thandi" }] },
        ...(consent === undefined ? {} : { consent }),
      });
      expect(body).toEqual({
        email: "thandi@example.com",
        phone: "+27821234567",
        attributes: { first_name: "Thandi" },
      });
      expect(JSON.stringify(body)).not.toMatch(/consent|channel|source|evidence|capturedAt/);
    }
  });

  it("a Consent entry is sent once, for the channels that have their identifier", async () => {
    const record = {
      channel: ["email", "sms"],
      source: "form",
      evidence: {
        url: "https://shop.co.za/join",
        note: "",
        capturedAt: "2026-12-01T10:00:00+02:00",
      },
    };
    expect(
      (await bodyFor({ ...contact, identifyBy: "both", consent: { record } })).consent,
    ).toEqual({
      channel: ["email", "sms"],
      source: "form",
      evidence: { url: "https://shop.co.za/join" },
      capturedAt: "2026-12-01T08:00:00.000Z",
    });
    // Identified by email only: the SMS consent has no number to attach to.
    expect(
      (await bodyFor({ ...contact, identifyBy: "email", consent: { record } })).consent,
    ).toMatchObject({ channel: "email" });
    await expect(
      requestFor({
        ...contact,
        identifyBy: "email",
        consent: { record: { channel: ["sms"], source: "form" } },
      }),
    ).rejects.toThrow("A consent needs the matching identifier");
  });
});

describe("node descriptions", () => {
  it("keeps every optional field in a collection and lets Consent take one entry", () => {
    const properties = new Sendbaze().description.properties;
    const find = (name: string, content?: string) =>
      properties.find(
        (p) =>
          p.name === name &&
          (!content ||
            (p.displayOptions?.show?.content as string[] | undefined)?.includes(content)),
      )!;
    const names = properties.map((p) => p.name);
    for (const moved of [
      "templateSubject",
      "recordConsent",
      "consentChannel",
      "consentSource",
      "consentEvidence",
    ]) {
      expect(names).not.toContain(moved);
    }
    expect(find("html").required).toBe(true);
    expect(find("html").displayOptions?.show?.content).toEqual(["body"]);
    expect(find("text").required).toBe(true);
    expect(find("text").displayOptions?.show?.content).toEqual(["text"]);
    expect(find("subject").displayOptions?.show?.content).toEqual(["body", "text"]);
    expect((find("content").options as { value: string }[]).map((o) => o.value)).toEqual([
      "body",
      "text",
      "template",
    ]);
    const emailOptions = (find("emailOptions").options as { name: string }[]).map((o) => o.name);
    expect(emailOptions).toContain("text");
    expect(emailOptions).toContain("templateSubject");

    expect(find("identifyBy").required).toBe(true);
    expect((find("identifyBy").options as { value: string }[]).map((o) => o.value)).toEqual([
      "email",
      "phone",
      "both",
    ]);
    expect(find("contactEmail").required).toBe(true);
    expect(find("contactEmail").displayOptions?.show?.identifyBy).toEqual(["email", "both"]);
    expect(find("contactPhone").required).toBe(true);
    expect(find("contactPhone").displayOptions?.show?.identifyBy).toEqual(["phone", "both"]);

    const consent = find("consent");
    expect(consent.type).toBe("fixedCollection");
    expect(consent.typeOptions?.multipleValues).toBe(false);
    expect(consent.default).toEqual({});
    const groups = consent.options as { name: string; values: { name: string }[] }[];
    expect(groups.map((g) => g.name)).toEqual(["record"]);
    expect(groups[0]!.values.map((v) => v.name)).toEqual(["channel", "source", "evidence"]);

    const triggerProperties = new SendbazeTrigger().description.properties;
    expect(triggerProperties.map((p) => p.name)).toEqual(["events", "options"]);
    expect((triggerProperties[1]!.options as { name: string }[]).map((o) => o.name)).toEqual([
      "description",
    ]);
  });

  it("name the credential and show every parameter under a known resource", () => {
    const node = new Sendbaze().description;
    expect(node.name).toBe("sendbaze");
    expect(node.credentials).toEqual([{ name: "sendbazeApi", required: true }]);
    const resources = (
      node.properties.find((p) => p.name === "resource")!.options as { value: string }[]
    ).map((o) => o.value);
    expect(resources).toEqual(["email", "sms", "contact"]);
    for (const property of node.properties) {
      const shown = property.displayOptions?.show?.resource as string[] | undefined;
      if (shown) for (const r of shown) expect(resources).toContain(r);
    }
    // A name may repeat (operation, class) only when each copy is shown for different resources.
    const byName = new Map<string, string[]>();
    for (const property of node.properties) {
      const key = JSON.stringify(property.displayOptions?.show ?? {});
      const seen = byName.get(property.name) ?? [];
      expect(seen).not.toContain(key);
      byName.set(property.name, [...seen, key]);
    }
  });

  it("the trigger subscribes to the documented events and verifies on the default webhook", () => {
    const trigger = new SendbazeTrigger().description;
    expect(trigger.name).toBe("sendbazeTrigger");
    expect(trigger.webhooks?.[0]).toMatchObject({ httpMethod: "POST", path: "webhook" });
    const events = (
      trigger.properties.find((p) => p.name === "events")!.options as { value: string }[]
    ).map((o) => o.value);
    expect(events).toEqual([
      "email.sent",
      "email.delivered",
      "email.bounced",
      "email.complained",
      "email.failed",
      "email.unsubscribed",
      "email.opened",
      "sms.sent",
      "sms.delivered",
      "sms.failed",
      "sms.opted_out",
      "usage.threshold",
      "credits.low",
      "billing.payment_failed",
      "plan.limit_reached",
    ]);
  });
});
