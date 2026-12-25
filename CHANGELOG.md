# Changelog

## 0.2.1

- Changed the package author contact email to hello@sendbaze.com. No functional changes.

Required fields now sit at the top level of the node and everything optional sits in a collection, as n8n's node guidelines ask. This moves some fields, so workflows built with 0.1.x need a look after the update.

### Breaking changes

n8n drops a value whose field has moved, and it does so without a warning. Three cases keep running and quietly do less than before:

- **Consent is no longer recorded until it is re-entered under Consent.** Record Consent, Consent Channel, Consent Source and Consent Evidence are replaced by one Consent entry on Contact → Create or Update (**Add consent**). The contact is still created or updated, but no consent is stored, so a later marketing SMS to that number is refused with `consent_missing`.
- **Contacts that had both an email address and a phone number lose the phone number until Identify By is set to Both.** The new Identify By field defaults to Email Address, and the phone number is then not sent.
- **HTML emails that had a plain-text version are sent without it until it is re-added under Options.** The Text field next to HTML is now **Options → Plain-Text Version**.

Two more values are dropped in the same quiet way:

- **Subject Override** of a template email moved to **Options → Subject Override**; until it is re-entered the template's own subject is used.
- **Description** of the Sendbaze Trigger moved to **Options → Description**; an endpoint registered after the update is named "n8n workflow" until it is re-entered.

Two cases stop with an error instead, so they cannot be missed:

- An email that had only a Text body: set Content to **Subject and Plain Text** and enter the text again.
- A contact that had only a phone number: set Identify By to **Phone Number**.

HTML emails without a plain-text version, template emails without a subject override, contacts identified by email address alone, and every SMS workflow are unchanged.

### Changes

- Email → Send: Content is now **Subject and HTML**, **Subject and Plain Text** or **Saved Template**. HTML is required in the first and Text in the second.
- Contact → Create or Update: **Identify By** chooses Email Address, Phone Number or Both, and the chosen fields are required. With Both, an identifier that an expression left empty is skipped and the other is used.
- Contact → Create or Update: **Consent** takes a single entry with its channel, source and evidence. With no entry the request carries no consent fields.
- `npm run lint` passes with no warnings (`@n8n/community-nodes/non-required-fields-in-collection`).

## 0.1.1

- Errors now show the Sendbaze API's own code and message, with the fields that failed, instead of n8n's generic text. Example: `validation_error: The request has invalid fields. to.0 must be a valid email address`.
- An empty expression in a phone number, email address or ID field is no longer sent as the word "undefined". Empty IDs stop the item with a clear message.
- The trigger offers the Email Opened event.
- The README covers installing on n8n 3.x, n8n Cloud, the public address the trigger needs, and test keys raising no events.
- The package is now built with `@n8n/node-cli` and published from GitHub Actions with npm provenance.

## 0.1.0

- First release: Sendbaze node (email send and get, SMS send and get, contact create or update, get and opt-out), Sendbaze Trigger with signature verification, and the Sendbaze API credential.
