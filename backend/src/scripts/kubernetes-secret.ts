import { readFile } from 'node:fs/promises'

const SERVICE_ACCOUNT_DIR = '/var/run/secrets/kubernetes.io/serviceaccount'

/** A Secret's data, base64 handled. Used by the CronJobs that keep a mounted Secret current. */
export interface SecretData {
  /** The decoded values, unmodified. */
  read(): Promise<Record<string, string>>
  /** Merge-patches the given keys; other keys are left as they are. */
  patch(values: Record<string, string>): Promise<void>
}

/**
 * A Secret in the pod's own namespace, through the Kubernetes API with its service account
 * token. The API server's CA comes from NODE_EXTRA_CA_CERTS, set on the CronJob.
 * Errors report the status only, never the response body.
 */
export function kubernetesSecretData(
  name: string,
  fetchFn: typeof fetch = fetch,
  serviceAccountDir = SERVICE_ACCOUNT_DIR,
): SecretData {
  const request = async (method: 'GET' | 'PATCH', body?: unknown) => {
    const [namespace, token] = await Promise.all([
      readFile(`${serviceAccountDir}/namespace`, 'utf8'),
      readFile(`${serviceAccountDir}/token`, 'utf8'),
    ])
    const url = `https://kubernetes.default.svc/api/v1/namespaces/${namespace.trim()}/secrets/${name}`
    const response = await fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        'Content-Type': 'application/merge-patch+json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error(`${method} secret ${name} failed: HTTP ${response.status}`)
    }
    return (await response.json()) as { data?: Record<string, string> }
  }

  return {
    async read() {
      const { data } = await request('GET')
      return Object.fromEntries(
        Object.entries(data ?? {}).map(([key, value]) => [
          key,
          Buffer.from(value, 'base64').toString('utf8'),
        ]),
      )
    },
    async patch(values) {
      await request('PATCH', {
        data: Object.fromEntries(
          Object.entries(values).map(([key, value]) => [
            key,
            Buffer.from(value).toString('base64'),
          ]),
        ),
      })
    },
  }
}
