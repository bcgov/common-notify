# Event short names

An event has a display `name` and an integration identifier, `eventShortName`.
Choose the same short name in TEST and PROD to keep caller configuration readable
even though each environment assigns a different event UUID.

## Configure an event

In Event Settings, enter a short name such as `permit-approved`. Creation suggests
a value from the display name until you edit the short name yourself. The saved
API short name has a copy button, including for users with read-only access.

Short names must contain 1–64 ASCII letters or digits, with single hyphens between
segments. Spaces, underscores, leading/trailing hyphens, and consecutive hyphens
are invalid. API input is trimmed and converted to lowercase before validation.
Names are unique among non-deleted events within a tenant; different tenants can
use the same name. A deleted event's short name can be reused.

Event creation requires `eventShortName`. Event updates may omit it to keep the
existing value. Event responses include both `id` and `eventShortName`.
Changing a display name keeps the short name unchanged. Changing the short name
requires integrations to use the new value; the old name is not an alias.

## Send an event notification

The existing frontend-authenticated routes accept exactly one of `eventId` or
`eventShortName`. Their authentication, role requirements, and events feature
flag still apply. These routes are not API-key service endpoints.

```http
POST /api/v1/frontend/notifysimple/event
Content-Type: application/json

{
  "eventShortName": "permit-approved",
  "params": { "firstName": "Alice" }
}
```

Lookup is case insensitive: `PERMIT-Approved` resolves to `permit-approved`.
The tenant comes from authentication; do not include a tenant identifier in the
request body. The event's active email settings supply its template, sender,
header, and recipients. UUID-based sends continue to work:

```json
{
  "eventId": "550e8400-e29b-41d4-a716-446655440000",
  "params": { "firstName": "Alice" }
}
```

For a test send, use the same identifier selection with the existing test route:

```http
POST /api/v1/frontend/notifysimple/event/test
Content-Type: application/json

{
  "eventShortName": "permit-approved",
  "to": ["alice@gov.bc.ca"],
  "params": { "firstName": "Alice" }
}
```

Existing test-recipient restrictions apply. Omit `to` to send to the caller's
email, or use the existing `mergeArray` format for personalized test messages.
Successful submissions return `202`; delivery remains asynchronous. Both identifier
forms resolve to the same event UUID for notification history and delivery settings.

## Errors

| Status | Meaning |
| --- | --- |
| `400` | Both identifiers, neither identifier, an invalid UUID, or an invalid short-name format. |
| `404` | No non-deleted event with that short name exists in the authenticated tenant. A name belonging only to another tenant gives the same response. |
| `409` | Creating or updating an event with a short name already held by a non-deleted event in the tenant. |
| `422` | The event cannot be sent, for example because email settings are inactive or incomplete. |

A short-name conflict has a field-specific response:

```json
{
  "statusCode": 409,
  "code": "EVENT_SHORT_NAME_EXISTS",
  "field": "eventShortName",
  "message": "Event Short Name already exists"
}
```

## Existing events

Migration V89 generates short names from existing display names, uses `event` when
no ASCII letters or digits remain, and adds numeric suffixes to avoid collisions.
Values are limited to 64 characters. It backfills deleted events too, then enforces
`NOT NULL`. Review generated names in Event Settings before using them in callers;
set matching values explicitly across environments where needed.
