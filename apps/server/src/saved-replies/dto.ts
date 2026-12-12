import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator'
import { Transform } from 'class-transformer'

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export class CreateSavedReplyDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  @Matches(NAME, { message: 'name must be lowercase letters, numbers, and hyphens' })
  name: string

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body: string
}

export class UpdateSavedReplyDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  @Matches(NAME, { message: 'name must be lowercase letters, numbers, and hyphens' })
  name?: string

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body?: string
}
