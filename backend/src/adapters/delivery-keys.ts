import { redisKey } from '../common/redis/redis-namespace'

/** CHES email requests in flight across all pods (RedisConcurrencyLimiter). */
export const CHES_IN_FLIGHT_KEY = redisKey('ches:in-flight')
/** The circuit breaker in front of CHES (RedisCircuitBreaker); read by admin monitoring. */
export const CHES_CIRCUIT_KEY = redisKey('ches:circuit')
/** The circuit breaker in front of any email provider but CHES; read by admin monitoring. */
export const EMAIL_CIRCUIT_KEY = redisKey('email:circuit')
/** The circuit breaker in front of the SMS provider; read by admin monitoring. */
export const SMS_CIRCUIT_KEY = redisKey('sms:circuit')
/** A sending number's next free send slot; see SmsSendPacer. */
export const smsPaceKey = (from: string) => redisKey(`sms:pace:${from}`)
/** The SES account's next free send slot; see EmailSendPacer. */
export const EMAIL_PACE_KEY = redisKey('email:pace')
