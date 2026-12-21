# Changelog

## 0.1.1

- Errors now show the Sendbaze API's own code and message, with the fields that failed, instead of n8n's generic text. Example: `validation_error: The request has invalid fields. to.0 must be a valid email address`.
- An empty expression in a phone number, email address or ID field is no longer sent as the word "undefined". Empty IDs stop the item with a clear message.
- The trigger offers the Email Opened event.
- The README covers installing on n8n 3.x, n8n Cloud, the public address the trigger needs, and test keys raising no events.
- The package is now built with `@n8n/node-cli` and published from GitHub Actions with npm provenance.

## 0.1.0

- First release: Sendbaze node (email send and get, SMS send and get, contact create or update, get and opt-out), Sendbaze Trigger with signature verification, and the Sendbaze API credential.
