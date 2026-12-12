import { IsISO8601, IsOptional, IsUUID, ValidateIf } from 'class-validator'

export class CreateReminderDto {
  @ValidateIf((value) => value.messageId != null)
  @IsUUID('4')
  messageId?: string

  @ValidateIf((value) => value.eventId != null)
  @IsUUID('4')
  eventId?: string

  @IsISO8601()
  fireAt: string
}

export class CancelReminderDto {
  @IsOptional()
  @IsUUID('4')
  messageId?: string

  @IsOptional()
  @IsUUID('4')
  eventId?: string
}
