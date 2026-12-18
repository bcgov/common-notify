import { Transform } from 'class-transformer'
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator'

/**
 * DTO for updating an existing event (Event settings tab)
 *
 * Text fields are trimmed before they are validated, so a name of only spaces is rejected here
 * rather than being silently ignored by the service or reaching chk_event_name.
 */
export class UpdateEventDto {
  /**
   * Tenant-unique integration identifier. Changing it requires callers to update integrations.
   * @example "permit-approved"
   */
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'notificationEventType must contain letters or digits separated by single hyphens',
  })
  notificationEventType?: string

  /**
   * Event name (must be unique within the tenant, case insensitively)
   * @example "Graduates Outcome Survey"
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string

  /**
   * Description of what the event is for
   * @example "Sent to graduates six months after program completion"
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  description?: string
}
