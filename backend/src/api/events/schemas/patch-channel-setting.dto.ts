import { PartialType } from '@nestjs/swagger'
import { UpdateEmailChannelSettingDto } from './update-email-channel-setting.dto'
import { UpdateSmsChannelSettingDto } from './update-sms-channel-setting.dto'

/**
 * Partial update of an event's EMAIL channel settings (API-key callers).
 *
 * Only the fields sent change: an omitted field keeps its stored value. null clears
 * senderEmail, templateId or a header value; [] clears a recipient or group list (a null list
 * is treated as omitted). A list that is sent replaces that list as a whole. Activation is checked
 * against the merged result, so `{ "active": true }` succeeds when the stored settings are
 * already complete.
 */
export class PatchEmailChannelSettingDto extends PartialType(UpdateEmailChannelSettingDto) {}

/**
 * Partial update of an event's SMS channel settings (API-key callers). Same rules as
 * PatchEmailChannelSettingDto.
 */
export class PatchSmsChannelSettingDto extends PartialType(UpdateSmsChannelSettingDto) {}
