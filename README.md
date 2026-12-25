# n8n-nodes-sendbaze

The [Sendbaze](https://www.sendbaze.com) community node for [n8n](https://n8n.io): send email and SMS from South Africa, keep contacts and their consent, and start workflows from delivery, bounce and STOP-reply events.

## Install

In n8n open **Settings → Community Nodes → Install**, enter `n8n-nodes-sendbaze` and confirm. Self-hosted instances can also run `npm install n8n-nodes-sendbaze` in the n8n user folder. The node needs n8n 1.0 or later.

Recent n8n versions (3.x) install only packages n8n has verified unless you allow others: if the install is refused with _not vetted for installation_, start n8n with `N8N_UNVERIFIED_PACKAGES_ENABLED=true`. n8n Cloud installs verified nodes only, so until this node is verified it runs on self-hosted n8n.

## Credentials

Create a **Sendbaze API** credential with an API key from the [API keys page](https://dashboard.sendbaze.com/keys) of your dashboard. A test key (`sk_test_…`) validates and stores messages without sending anything, which is the right key while you build the workflow. n8n checks the key against `GET /v1/usage` when you save it.

## Sendbaze node

| Resource | Operations                     | Notes                                                                                                                                            |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Email    | Send, Get                      | HTML, plain text, or a saved template with variables; transactional or marketing; CC, BCC, Reply-To, tags, send at a later time, idempotency key |
| SMS      | Send, Get                      | One E.164 number; transactional or marketing; sender id, tags, send at a later time, idempotency key                                             |
| Contact  | Create or Update, Get, Opt Out | By email address, phone number or both, with fields and the consent the person gave (channel, source, evidence)                                  |

Fields you must fill in are at the top of the node; everything optional is under **Options** (or **Fields** and **Consent** on a contact):

- **Email → Send**: _Content_ is _Subject and HTML_, _Subject and Plain Text_ or _Saved Template_. A plain-text version of an HTML email and a template's subject override are under **Options**.
- **Contact → Create or Update**: _Identify By_ chooses the email address, the phone number or both. **Add consent** records that the person agreed to marketing messages; leave it out and no consent is recorded.

Everything goes through the same API your code would call, so the rules are the API's: live email needs a verified domain, a marketing SMS needs a consent record for the number, STOP replies and unsubscribes are honoured, and errors come back with the API's code and message (for example `consent_missing: …`). Turn on **Continue on fail** to keep going and put the error on the item instead.

## Sendbaze Trigger

Starts a workflow when Sendbaze reports an event: email sent, delivered, bounced, complained, failed or unsubscribed; SMS sent, delivered, failed or opted out (a STOP reply); and the account events usage threshold, credits low and payment failed. Choose the events, or leave the list empty for all of them.

When the workflow is activated the node registers its own endpoint with `POST /v1/webhooks` and keeps the signing secret; when it is deactivated the endpoint is removed. Every delivery is verified against the `Sendbaze-Signature` header before the event reaches your workflow, and the dashboard's **Send test event** button reaches it too. n8n's webhook URL has to be a public `https://` address, and messages sent with a test key raise no events (only **Send test event** arrives). The event has `id`, `type`, `occurredAt` and `data` as documented under [Webhooks](https://docs.sendbaze.com/learn/webhooks/events).

## Example: SMS after a form

1. **Form Trigger** collects a name, a number and a consent tick box.
2. **Sendbaze → Contact → Create or Update**, _Identify By_ Phone Number, with `first_name` as a field and a **Consent** entry (channel _SMS_, source _Form_, evidence the form URL).
3. **Sendbaze → SMS → Send**, marketing, `Hi {{ $json.first_name }}, thanks for signing up.`
4. **Sendbaze Trigger** on _SMS Opted Out_ updates your CRM when someone replies STOP.

## Upgrading from 0.1.x to 0.2.0

0.2.0 moves the optional fields into collections. n8n drops a value whose field has moved, without a warning, so open each workflow that uses the node after updating.

### Breaking changes

These three keep running and quietly do less than before:

- **Consent is no longer recorded until it is re-entered under Consent.** On Contact → Create or Update, choose **Add consent** and set the channel, source and evidence again. Until then the contact is saved without a consent, and a marketing SMS to that number is refused with `consent_missing`.
- **Contacts that had both an email address and a phone number lose the phone number until _Identify By_ is set to _Both_.** _Identify By_ defaults to _Email Address_, and the phone number is then not sent.
- **HTML emails that had a plain-text version are sent without it until it is re-added under Options.** Add **Options → Plain-Text Version** and enter the text again.

Also re-enter, if you used them: a template email's **Subject Override** (now under **Options**; the template's own subject is used until then) and the trigger's **Description** (now under **Options**).

Two cases stop with an error until they are fixed: an email with only a text body (set _Content_ to _Subject and Plain Text_ and enter the text again) and a contact with only a phone number (set _Identify By_ to _Phone Number_).

Nothing changes for HTML emails without a plain-text version, template emails without a subject override, contacts identified by email address alone, or SMS.

## Documentation

[docs.sendbaze.com/resources/n8n](https://docs.sendbaze.com/resources/n8n). Support: support@sendbaze.com.

## License

MIT
