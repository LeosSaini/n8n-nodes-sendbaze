// test/nodes.test.ts
/**
 * The pieces that can go wrong quietly: the signature check, the field helpers, the API error
 * text, and the node descriptions n8n will load (names, credentials, every parameter shown
 * by a resource that exists).
 */
import { createHmac } from "node:crypto";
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

describe("node descriptions", () => {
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
