import { IsOptional, IsString, IsUrl, Matches, MaxLength } from 'class-validator'

export class SaveMcpServerDto {
  @Matches(/^[a-z][a-z0-9_-]{0,99}$/)
  name: string

  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  url: string

  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(8192)
  key?: string
}
