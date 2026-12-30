import * as path from 'node:path'

function parseSentinels(value?: string): { host: string; port: number }[] | undefined {
  if (!value?.trim()) return undefined
  const sentinels = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const index = entry.lastIndexOf(':')
      const host = index === -1 ? entry : entry.slice(0, index)
      const port = index === -1 ? Number.NaN : Number.parseInt(entry.slice(index + 1), 10)
      return { host, port: Number.isFinite(port) ? port : 26379 }
    })
    .filter((entry) => entry.host.length > 0)
  return sentinels.length > 0 ? sentinels : undefined
}

/** The prefix on every SMS body and email subject, by ENVIRONMENT. */
const ENVIRONMENT_PREFIXES: Record<string, string> = { dev: '[DEV]', test: '[TEST]' }

export default function configuration() {
  const defaultEmailFrom = process.env.DEFAULT_EMAIL_FROM || 'notify_noreply@notify.gov.bc.ca'
  const defaultSmsFrom = process.env.DEFAULT_SMS_FROM_NUMBER || '+15551234567'
  const defaultTemplateSubject = process.env.DEFAULT_TEMPLATE_SUBJECT || 'Notification'

  const isProd = process.env.NODE_ENV === 'production'
  const defaultLogLevel = isProd ? 'info' : 'debug'

  return {
    // Application
    port: Number.parseInt(process.env.PORT || '3000', 10),
    environment: process.env.NODE_ENV || 'development',
    // Helm release name — common-notify-dev, common-notify-test, common-notify-<pr>. The
    // only value that tells the deployed environments apart: NODE_ENV is 'production'
    // everywhere. Used to label issued gateway credentials, since DEV, TEST and every PR
    // now issue into the same APS gateway and Environment.
    releaseName: process.env.RELEASE_NAME || 'local',
    /** Express `trust proxy` hop count when `TRUST_PROXY` is set (required behind API gateway / LB for correct client IP + rate limiting). */

    // Logging (trace, debug, info, warn, error, fatal)
    log: {
      level: process.env.LOG_LEVEL || defaultLogLevel,
    },

    // Database
    database: {
      url: process.env.DATABASE_URL,
    },

    // Redis & Job Queues
    redis: {
      host: process.env.REDIS_HOST || 'localhost',
      port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD,
      db: Number.parseInt(process.env.REDIS_DB || '0', 10),
      sentinels: parseSentinels(process.env.REDIS_SENTINELS),
      masterName: process.env.REDIS_MASTER_NAME || 'mymaster',
      sentinelPassword: process.env.REDIS_SENTINEL_PASSWORD,
    },

    // System defaults (used when sender store or provider override not set)
    defaults: {
      email: { from: defaultEmailFrom },
      sms: { fromNumber: defaultSmsFrom },
      templates: { defaultSubject: defaultTemplateSubject },
    },

    // Keycloak / JWT authentication
    auth: {
      jwksUri: process.env.JWKS_URI,
      frontendKeycloakIssuer: process.env.FRONTEND_KEYCLOAK_ISSUER,
      apiGatewayKeycloakIssuer: process.env.API_GATEWAY_KEYCLOAK_ISSUER,
      notifyClientId: process.env.NOTIFY_CLIENT_ID,
    },

    // CHES (Common Hosted Email Service)
    ches: {
      baseUrl: process.env.CHES_BASE_URL,
      clientId: process.env.CHES_CLIENT_ID,
      clientSecret: process.env.CHES_CLIENT_SECRET,
      tokenUrl: process.env.CHES_TOKEN_URL,
      from: process.env.DEFAULT_EMAIL_FROM || defaultEmailFrom,
      // Per request. Without one a CHES that accepts the connection but never answers holds a
      // worker until Node's own ~5-minute timeout, per message.
      timeoutMs: Number.parseInt(process.env.CHES_TIMEOUT_MS || '120000', 10),
      // Across every pod. CHES accepts messages at a fixed rate, so more callers only make each
      // call wait longer, until they pass timeoutMs. 0 turns the limit off.
      maxConcurrentRequests: Number.parseInt(process.env.CHES_MAX_CONCURRENT_REQUESTS || '5', 10),
    },

    // Notification events
    events: {
      // The only domain an event may send from. Tenant settings store a local part and append
      // this same domain (see the Settings > Email tab), so an event's own sender address is
      // held to it too rather than being free text.
      senderEmailDomain: process.env.EVENT_SENDER_EMAIL_DOMAIN || 'gov.bc.ca',
    },

    // Kong Admin API (for API key management)
    kong: {
      adminUrl: process.env.KONG_ADMIN_URL,
      adminTokenEndpoint: process.env.KONG_ADMIN_TOKEN_ENDPOINT,
      adminClientId: process.env.KONG_ADMIN_CLIENT_ID,
      adminClientSecret: process.env.KONG_ADMIN_CLIENT_SECRET,
    },

    // APS Directory API (API Programme Services) — Credential Issuer.
    // Lets Notify issue and regenerate gateway consumer credentials on behalf of a
    // tenant instead of the tenant requesting a key through the API Services Portal.
    // Requires an APS service account with the CredentialIssuer.Generate scope on the
    // gateway. When clientId/clientSecret are absent the issuer falls back to the local
    // Kong Admin API (dev only) — see credential-issuer.module.ts.
    aps: {
      baseUrl: process.env.APS_API_BASE_URL,
      gatewayId: process.env.APS_GATEWAY_ID,
      environmentAppId: process.env.APS_ENVIRONMENT_APP_ID,
      tokenUrl: process.env.APS_TOKEN_URL,
      clientId: process.env.APS_CLIENT_ID,
      clientSecret: process.env.APS_CLIENT_SECRET,
      // Optional. Left unset, Keycloak issues the service account's default scopes,
      // which already carry CredentialIssuer.Generate. Set it only if the realm
      // requires the scope to be requested explicitly.
      scope: process.env.APS_TOKEN_SCOPE,
      timeoutMs: Number.parseInt(process.env.APS_TIMEOUT_MS || '15000', 10),
      // Optional shared ACL group every issued credential joins, alongside the tenant's
      // own CSTAR id. Unset by default, and unset is fine: the tenant's group is what
      // carries identity upstream and is always sent. A shared group is only needed if
      // a route's acl plugin ever gains an allow-list to name.
      aclGroup: process.env.APS_ACL_GROUP,
    },

    // CSTAR (BC Services Card Authentication Service) - RBAC source of truth
    // Used to fetch user roles for role-based access control
    cstar: {
      baseUrl: process.env.CSTAR_API_URL || 'https://cstar-dev.apps.gold.devops.gov.bc.ca',
      // How long a user's CSTAR tenant list and roles stay reusable. Every tenant-scoped
      // frontend request verifies membership, so without this a user clicking quickly
      // through the nav fires a burst of identical calls at CSTAR.
      //
      // This caches an authorization input, so it is deliberately short: a user removed
      // from a tenant keeps access for at most this long. Entries live in Redis
      // (CstarCacheStore), shared across pods and deletable ahead of expiry. Set to 0 to
      // disable caching; concurrent identical requests are still coalesced into one call.
      userTenantsCacheTtlMs: Number.parseInt(
        process.env.CSTAR_USER_TENANTS_CACHE_TTL_MS || '15000',
        10,
      ),
      // Service account (client credentials) for the CSTAR routes that run with no user
      // present - resolving a saved CSTAR group's members at send time. CSTAR accepts it
      // only on GET tenants/{id}/groups and GET tenants/{id}/groups/{groupId}/users, and
      // only once the Notify shared service has allowServiceAccounts enabled with this
      // client as its serviceAccountClientIdentifier.
      tokenUrl: process.env.CSTAR_TOKEN_URL,
      clientId: process.env.CSTAR_CLIENT_ID,
      clientSecret: process.env.CSTAR_CLIENT_SECRET,
    },

    // Twilio SMS Service
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID,
      authToken: process.env.TWILIO_AUTH_TOKEN,
      fromNumber: process.env.TWILIO_FROM_NUMBER || defaultSmsFrom,
    },

    acs: {
      connectionString: process.env.ACS_CONNECTION_STRING,
      fromNumber: process.env.ACS_FROM_NUMBER || defaultSmsFrom,
    },

    // AWS End User Messaging SMS
    awsSms: {
      region: process.env.AWS_REGION || 'ca-central-1',
      // Where the access key Secret is mounted; unset (local dev) logs SMS instead of sending.
      credentialsDir: process.env.AWS_SMS_CREDENTIALS_DIR,
      fromNumber: defaultSmsFrom,
      // AWS's messages-per-second limit for each sending number; 0 sends unpaced.
      sendsPerSecondPerNumber: Number.parseInt(
        process.env.SMS_SENDS_PER_SECOND_PER_NUMBER || '1',
        10,
      ),
    },

    // Amazon SES. Shares the region with SMS but signs with its own IAM user's mounted key;
    // AWS_EMAIL_CREDENTIALS_DIR unset (local dev) logs email instead of sending.
    awsEmail: {
      region: process.env.AWS_REGION || 'ca-central-1',
      credentialsDir: process.env.AWS_EMAIL_CREDENTIALS_DIR,
      from: defaultEmailFrom,
      // This environment's share of the SES account's maximum send rate, in recipients per
      // second; 0 sends unpaced. DEV, TEST and PROD share one account, so their shares must not
      // add up to more than the account's rate.
      sendsPerSecond: Number.parseInt(process.env.AWS_EMAIL_SENDS_PER_SECOND || '1', 10),
      // This environment's SES configuration set; unset sends without one.
      configurationSet: process.env.AWS_EMAIL_CONFIGURATION_SET?.trim() || undefined,
    },

    // Delivery Adapter Selection
    delivery: {
      email: process.env.DELIVERY_EMAIL_ADAPTER || 'aws',
      sms: process.env.DELIVERY_SMS_ADAPTER || 'aws',
      // Marks DEV/TEST sends on SMS bodies and email subjects; empty in PROD
      environmentPrefix:
        ENVIRONMENT_PREFIXES[(process.env.ENVIRONMENT || '').trim().toLowerCase()] ?? '',
    },

    // Load-test-only switches. MUST stay false outside DEV / ephemeral PR dev envs.
    // When enabled, the api-key bind endpoint self-binds the calling key to a
    // throwaway load-test tenant without a user JWT / CSTAR membership check, so a
    // load test can authenticate without a manual binding step.
    //
    // Hard-gated to non-test/prod namespaces: all environments run NODE_ENV=production,
    // so the namespace (…-dev / …-test / …-prod) is the reliable discriminator. Even if
    // LOADTEST_AUTOBIND_ENABLED were somehow set in test/prod, this stays false there.
    smsNumbers: {
      // Dev, test and PR environments all send from DEFAULT_SMS_FROM_NUMBER, so approving a
      // tenant's number request there can assign it. Gated on the namespace like loadtest below:
      // NODE_ENV is 'production' everywhere.
      defaultNumberAssignable: !(process.env.NAMESPACE || '').includes('-prod'),
    },

    loadtest: {
      autobindEnabled:
        process.env.LOADTEST_AUTOBIND_ENABLED === 'true' &&
        !['-test', '-prod'].some((s) => (process.env.NAMESPACE || '').includes(s)),
    },

    // S3-compatible object storage
    s3: {
      endpoint: process.env.S3_ENDPOINT,
      bucket: process.env.S3_BUCKET,
      region: process.env.S3_REGION,
      accessKey: process.env.S3_ACCESS_KEY,
      secretKey: process.env.S3_SECRET_KEY,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    },

    emailLogo: {
      seedAssetDirectory:
        process.env.EMAIL_LOGO_SEED_ASSET_DIRECTORY ||
        path.resolve(process.cwd(), '../migrations/assets/email-logos'),
      publicBaseUrl:
        process.env.PUBLIC_API_GATEWAY_BASE_URL || process.env.VITE_API_GATEWAY_NOTIFY_URL,
      publicPathPrefix: process.env.PUBLIC_API_GATEWAY_PATH_PREFIX || '',
    },

    // ClamAV
    clamav: {
      host: process.env.CLAMAV_HOST || 'localhost',
      port: Number.parseInt(process.env.CLAMAV_PORT || '3310', 10),
      timeout: Number.parseInt(process.env.CLAMAV_TIMEOUT || '30000', 10),
      enabled: process.env.CLAMAV_ENABLED !== 'false',
      failClosed: process.env.CLAMAV_FAIL_CLOSED === 'true',
    },

    // Job Queue Worker Configuration
    queue: {
      ingestionWorkerConcurrency: Number.parseInt(
        process.env.INGESTION_WORKER_CONCURRENCY || '1',
        10,
      ),
      // Recipients per merge delivery job. Small enough that a job finishes in seconds, so a
      // pod stopping mid-send replays little and its drain fits the termination grace period.
      batchSize: Number.parseInt(process.env.BATCH_SIZE || '25', 10),
      emailDeliveryWorkerConcurrency: Number.parseInt(
        process.env.EMAIL_DELIVERY_WORKER_CONCURRENCY || '20',
        10,
      ),
      smsDeliveryWorkerConcurrency: Number.parseInt(
        process.env.SMS_DELIVERY_WORKER_CONCURRENCY || '2',
        10,
      ),
      jobRetries: Number.parseInt(process.env.JOB_RETRIES || '3', 10),
      jobBackoffDelay: Number.parseInt(process.env.JOB_BACKOFF_DELAY || '2000', 10),
      // BullMQ job priority per send priority; lower is processed first. See job-priority.ts.
      priority: {
        high: Number.parseInt(process.env.QUEUE_PRIORITY_HIGH || '5', 10),
        normal: Number.parseInt(process.env.QUEUE_PRIORITY_NORMAL || '10', 10),
        low: Number.parseInt(process.env.QUEUE_PRIORITY_LOW || '15', 10),
      },
    },

    // Identical sends (same tenant, recipients and content) within this window are answered with
    // the original notifyId instead of being sent again. 0 disables. See NotificationDedupService.
    dedup: {
      windowSeconds: Number.parseInt(process.env.NOTIFICATION_DEDUP_WINDOW_SECONDS || '300', 10),
    },

    // Encryption
    encryption: {
      key: process.env.WEBHOOK_ENCRYPTION_KEY,
    },
  }
}
