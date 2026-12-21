# MCP console rollout

Notify now delegates gateway registration, tool discovery and tool calls to ContextForge.
The admin screen requires NOTIFY_ADMIN and MCP_CONSOLE_URL; tenant selection has no
bearing on access. Tool activation is global.

## Token configuration

The current chart mounts two rotating credentials:

- MCP_CONSOLE_RUNTIME_TOKEN_FILE: used only to list and invoke tools.
- MCP_CONSOLE_ADMIN_TOKEN_FILE: used for gateway administration and tool activation.

Both are read on every request, including the single retry after a console 401.
MCP_CONSOLE_TOKEN_FILE remains supported for environments using the earlier single-token
setup. A missing or empty token produces a 503 with a configuration error, never a
startup failure. No Notify operation calls the console token-management API.

After a new deploy, trigger the first rotation immediately if needed:

```sh
oc create job --from=cronjob/<release>-mcp-console-token-rotate <release>-token-now
```

## PR 337 database cleanup

The removed registry migrations ran only in the ephemeral PR environment. Deleting
migration files or running Flyway repair does not drop the tables they created.
Main now also has unrelated V90 (ministry logos) and V91 (tenant tutorial) migrations,
so do not blindly repair checksums: that could mark those main migrations applied
without running them.

Inspect Flyway history for app-337 before the next deployment. Reset and recreate this
ephemeral database through the environment's normal database reset process, then run
the current migrations from scratch. This removes the old registry tables and feature
flag as well as resolving the version collisions. Preserve the unrelated migrations
from main, and do not reuse the removed branch migrations' versions for new work.

A reset is destructive to PR data. This cleanup has not been executed from the local
workspace. Neither the OpenShift CLI nor Flyway CLI is available here.

## Environment validation

1. Deploy the updated backend, frontend and CSTAR adapter with the console enabled in DEV.
2. Sign in as NOTIFY_ADMIN, open MCP Servers and add the gateway named `cstar` at
   `http://<release>-cstar-mcp:3101/mcp`, supplying the adapter's bearer key.
3. Confirm discovery succeeds without a tenant header and shows `cstar-list-groups`
   and `cstar-get-recipients`. Enable both tools.
4. Test event group listing and recipient expansion as two different tenants. Check
   tenant isolation and existing missing-group handling. Test a send through the API too.
5. Confirm URL-only updates fail; a URL update with a replacement key succeeds.
   Reopening the editor must show an empty key field. Responses must contain no keys.
6. Rotate each console token and confirm the backend continues without a restart.
7. Confirm non-admin access fails and disabled environments hide the screen and reject
   its management API. Check access with no tenant selected.
8. Confirm Flyway succeeds and the old registry tables are absent in app-337.

Repeat CSTAR registration and tool activation in each environment. Once these checks
and the required test/lint/build checks pass, provision the PROD console secrets and
set `mcpConsole.enabled: true` in `charts/app/values-prod.yaml`. PROD remains disabled
until those deployment checks are complete.
