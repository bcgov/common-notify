import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Equals, IsOptional } from 'class-validator'

/** The tenant's progress through the Homepage setup checklist. */
export class TenantTutorialDto {
  @ApiProperty({ description: 'The Get Started page was opened, or the step was ticked' })
  getStartedVisited: boolean

  @ApiProperty({ description: 'The Settings page was opened, or the step was ticked' })
  tenantSettingsVisited: boolean

  @ApiProperty({ description: 'A template was created, or the step was ticked' })
  templateCreated: boolean

  @ApiProperty({ description: 'A notification event was created, or the step was ticked' })
  eventCreated: boolean

  @ApiProperty({ description: 'The checklist was dismissed and is no longer shown' })
  dismissed: boolean
}

export type TutorialFlag = keyof TenantTutorialDto

/**
 * Steps to mark complete. Only `true` is accepted: a completed step stays complete, so there is
 * nothing to clear.
 */
export class UpdateTenantTutorialDto {
  @ApiPropertyOptional({ enum: [true] })
  @IsOptional()
  @Equals(true)
  getStartedVisited?: true

  @ApiPropertyOptional({ enum: [true] })
  @IsOptional()
  @Equals(true)
  tenantSettingsVisited?: true

  @ApiPropertyOptional({ enum: [true] })
  @IsOptional()
  @Equals(true)
  templateCreated?: true

  @ApiPropertyOptional({ enum: [true] })
  @IsOptional()
  @Equals(true)
  eventCreated?: true

  @ApiPropertyOptional({ enum: [true] })
  @IsOptional()
  @Equals(true)
  dismissed?: true
}
