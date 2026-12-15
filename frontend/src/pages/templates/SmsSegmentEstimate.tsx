import type { FC } from 'react'
import { Callout } from '@bcgov/design-system-react-components'
import { segmentSms } from '@/utils/smsSegments'

export const SMS_TEMPLATE_CHARACTER_LIMIT = 1_000
const SMS_CHARACTER_COUNT_DOCS_URL =
  'https://developer.gov.bc.ca/docs/default/component/notify/README_REPO/'

interface SmsSegmentEstimateProps {
  /** Raw template body, without substituting variable values. */
  body: string
}

const SmsSegmentEstimate: FC<SmsSegmentEstimateProps> = ({ body }) => {
  const { characters, segments } = segmentSms(body)

  return (
    <div className="template-form__sms-estimate" aria-live="polite">
      <p className="template-form__sms-estimate-counts">
        Estimated character count: {characters.toLocaleString('en-CA')} /{' '}
        {SMS_TEMPLATE_CHARACTER_LIMIT.toLocaleString('en-CA')} (excluding variable values)
        <br />
        Estimated SMS parts: {Math.max(1, segments)}
      </p>
      <div className="mt-4">
        <Callout variant="lightGrey">
          <div className="bcds-Callout--Container">
            <div className="bcds-Callout--Description">
              <strong>About message parts</strong>
              <p>
                Each SMS message part typically contains up to 160 characters. Longer messages may
                be split into multiple parts. The number of characters per part can vary depending
                on special characters.
              </p>
              <strong>
                <em>Why it matters:</em>
              </strong>
              <p>
                Each message part counts toward your daily and annual sending limits and will incur
                additional costs. More parts mean fewer messages you can send within those limits.
              </p>
              <strong>
                <em>What to expect:</em>
              </strong>
              <ul>
                <li>
                  Special characters, such as emojis, may reduce the available character count.
                </li>
                <li>Message splitting may break sentences.</li>
                <li>Delivery format may vary by carrier.</li>
              </ul>
              <a href={SMS_CHARACTER_COUNT_DOCS_URL} target="_blank" rel="noopener noreferrer">
                Learn more about character count and message parts
              </a>
            </div>
          </div>
        </Callout>
      </div>
    </div>
  )
}

export default SmsSegmentEstimate
