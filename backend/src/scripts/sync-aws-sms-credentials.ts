import { Logger } from '@nestjs/common'
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm'
import {
  ACCESS_KEY_ID,
  AwsAccessKey,
  SECRET_ACCESS_KEY,
} from '../adapters/implementations/delivery/sms/aws/aws-sms-credentials'
import { describeError } from '../common/utils/describe-error'
import { kubernetesSecretData } from './kubernetes-secret'

/**
 * Copies the SMS IAM user's current access key from Parameter Store into the Secret the backend
 * mounts. Run by the aws-sms-credentials-sync CronJob.
 *
 * The BC Gov IAM User Service creates a new key every two days, deletes the previous one two days
 * later, and writes both to `/iam_users/<user>_keys`. Reading that parameter takes a working key,
 * so the one already in the Secret fetches its successor: if this job fails for two days running,
 * the Secret's key is deleted and has to be re-seeded by hand from Parameter Store.
 */

export interface CredentialsSecret {
  read(): Promise<AwsAccessKey>
  write(key: AwsAccessKey): Promise<void>
}

export type FetchCurrentKey = (using: AwsAccessKey) => Promise<AwsAccessKey>

export async function syncAwsSmsCredentials(
  secret: CredentialsSecret,
  fetchCurrentKey: FetchCurrentKey,
): Promise<'updated' | 'unchanged'> {
  const stored = await secret.read()
  const current = await fetchCurrentKey(stored)
  if (current.accessKeyId === stored.accessKeyId) return 'unchanged'
  await secret.write(current)
  return 'updated'
}

/** The parameter holds `{ current: {...}, pending_deletion: {...} }`; only `current` is used. */
export function parseIamUserKeys(value: string): AwsAccessKey {
  const { current } = JSON.parse(value) as {
    current?: { AccessKeyID?: string; SecretAccessKey?: string }
  }
  if (!current?.AccessKeyID || !current.SecretAccessKey) {
    throw new Error('Parameter has no current access key')
  }
  return { accessKeyId: current.AccessKeyID, secretAccessKey: current.SecretAccessKey }
}

export function parameterStoreKeyFetcher(region: string, parameterName: string): FetchCurrentKey {
  return async (using) => {
    const ssm = new SSMClient({ region, credentials: using })
    const { Parameter } = await ssm.send(
      new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
    )
    if (!Parameter?.Value) throw new Error(`Parameter ${parameterName} has no value`)
    return parseIamUserKeys(Parameter.Value)
  }
}

/** The Secret the backend mounts, holding the two key fields. */
export function kubernetesSecret(
  name: string,
  fetchFn: typeof fetch = fetch,
  serviceAccountDir?: string,
): CredentialsSecret {
  const secret = kubernetesSecretData(name, fetchFn, serviceAccountDir)

  const required = (data: Record<string, string>, key: string) => {
    const value = data[key]?.trim()
    if (!value) throw new Error(`Secret ${name} has no ${key}`)
    return value
  }

  return {
    async read() {
      const data = await secret.read()
      return {
        accessKeyId: required(data, ACCESS_KEY_ID),
        secretAccessKey: required(data, SECRET_ACCESS_KEY),
      }
    },
    async write(key) {
      await secret.patch({
        [ACCESS_KEY_ID]: key.accessKeyId,
        [SECRET_ACCESS_KEY]: key.secretAccessKey,
      })
    },
  }
}

async function main(logger: Logger): Promise<void> {
  const { AWS_REGION, AWS_SMS_KEYS_PARAMETER, AWS_SMS_CREDENTIALS_SECRET } = process.env
  if (!AWS_REGION || !AWS_SMS_KEYS_PARAMETER || !AWS_SMS_CREDENTIALS_SECRET) {
    throw new Error(
      'AWS_REGION, AWS_SMS_KEYS_PARAMETER and AWS_SMS_CREDENTIALS_SECRET are required',
    )
  }
  const result = await syncAwsSmsCredentials(
    kubernetesSecret(AWS_SMS_CREDENTIALS_SECRET),
    parameterStoreKeyFetcher(AWS_REGION, AWS_SMS_KEYS_PARAMETER),
  )
  logger.log(
    result === 'updated'
      ? `Secret ${AWS_SMS_CREDENTIALS_SECRET} updated to the current access key`
      : `Secret ${AWS_SMS_CREDENTIALS_SECRET} already holds the current access key`,
  )
}

if (require.main === module) {
  const logger = new Logger('SyncAwsSmsCredentials')
  main(logger).catch((error: unknown) => {
    logger.error(`AWS SMS credential sync failed: ${describeError(error)}`)
    process.exitCode = 1
  })
}
