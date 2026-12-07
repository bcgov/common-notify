import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kubernetesSecretData } from './kubernetes-secret'

const b64 = (value: string) => Buffer.from(value).toString('base64')

describe('kubernetesSecretData', () => {
  let serviceAccountDir: string
  const url = 'https://kubernetes.default.svc/api/v1/namespaces/f6bc3f-dev/secrets/my-secret'

  const respond = (status: number, body: unknown = {}) =>
    vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))

  beforeEach(async () => {
    serviceAccountDir = await mkdtemp(join(tmpdir(), 'serviceaccount-'))
    await writeFile(join(serviceAccountDir, 'namespace'), 'f6bc3f-dev\n')
    await writeFile(join(serviceAccountDir, 'token'), 'sa-token\n')
  })

  afterEach(async () => {
    await rm(serviceAccountDir, { recursive: true, force: true })
  })

  it('decodes every key of the Secret in its own namespace', async () => {
    const fetchFn = respond(200, { data: { a: b64('one'), b: b64('two\n') } })

    expect(await kubernetesSecretData('my-secret', fetchFn, serviceAccountDir).read()).toEqual({
      a: 'one',
      b: 'two\n',
    })
    expect(fetchFn).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer sa-token' }),
      }),
    )
  })

  it('reads a Secret with no data as empty', async () => {
    expect(await kubernetesSecretData('my-secret', respond(200), serviceAccountDir).read()).toEqual(
      {},
    )
  })

  it('merge-patches only the given keys, encoded', async () => {
    const fetchFn = respond(200)

    await kubernetesSecretData('my-secret', fetchFn, serviceAccountDir).patch({ a: 'new' })

    const [calledUrl, init] = fetchFn.mock.calls[0]
    expect(calledUrl).toBe(url)
    expect(init.method).toBe('PATCH')
    expect(init.headers['Content-Type']).toBe('application/merge-patch+json')
    expect(JSON.parse(init.body)).toEqual({ data: { a: b64('new') } })
  })

  it('fails on an API error without echoing the response', async () => {
    await expect(
      kubernetesSecretData(
        'my-secret',
        respond(403, { message: 'forbidden' }),
        serviceAccountDir,
      ).read(),
    ).rejects.toThrow(/^GET secret my-secret failed: HTTP 403$/)
  })
})
