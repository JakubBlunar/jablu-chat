import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator'
import { Transform } from 'class-transformer'

export class CreateServerDto {
  @IsString()
  @Length(1, 100)
  name: string
}

export class UpdateServerDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string

  @IsOptional()
  @IsString()
  @Length(3, 32)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'vanityCode must be lowercase letters, numbers, and hyphens' })
  @Transform(({ value }) => (value === '' ? null : value))
  vanityCode?: string | null

  @IsOptional()
  @IsUUID('4')
  @Transform(({ value }) => (value === '' ? null : value))
  welcomeChannelId?: string | null

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  @Transform(({ value }) => (value === '' ? null : value))
  welcomeMessage?: string | null

  @IsOptional()
  @IsUUID('4')
  @Transform(({ value }) => (value === '' ? null : value))
  afkChannelId?: string | null

  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  afkTimeout?: number

  @IsOptional()
  @IsBoolean()
  xpEnabled?: boolean
}

export class UpdateMemberRolesDto {
  @IsArray()
  @IsUUID('4', { each: true })
  roleIds: string[]
}

export class UpdateServerProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  displayName?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(280)
  @Transform(({ value }) => (value === '' ? null : value))
  note?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Transform(({ value }) => (value === '' ? null : value))
  timezone?: string | null

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(({ value }) => (value === '' ? null : value))
  sentence?: string | null

  @IsOptional()
  @IsBoolean()
  introDismissed?: boolean
}

export class TimeoutMemberDto {
  @IsInt()
  @Min(1)
  @Max(2_419_200) // 28 days in seconds
  duration: number

  @IsOptional()
  @IsString()
  @MaxLength(512)
  reason?: string
}

export class UpdateOnboardingDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean

  @IsOptional()
  @IsString()
  @Length(0, 2000)
  @Transform(({ value }) => (value === '' ? null : value))
  message?: string | null

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  selfAssignableRoleIds?: string[]
}

export class CompleteOnboardingDto {
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  roleIds?: string[]
}

export class ChangeSelfRolesDto {
  @IsArray()
  @IsUUID('4', { each: true })
  roleIds: string[]
}
