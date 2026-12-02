import { ApiProperty } from '@nestjs/swagger'

export class SenderAddressDto {
  @ApiProperty({
    description: 'The address every email is sent from',
    example: 'notify_noreply@gov.bc.ca',
  })
  senderEmail: string
}
