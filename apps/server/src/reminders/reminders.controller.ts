import { Body, Controller, Delete, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common'
import { CurrentUser } from '../auth/current-user.decorator'
import { UnifiedAuthGuard } from '../auth/unified-auth.guard'
import { CancelReminderDto, CreateReminderDto } from './dto'
import { RemindersService } from './reminders.service'

@Controller('reminders')
@UseGuards(UnifiedAuthGuard)
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Post()
  create(@CurrentUser() user: { id: string }, @Body() body: CreateReminderDto) {
    return this.reminders.create(user.id, body)
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@CurrentUser() user: { id: string }, @Query() query: CancelReminderDto) {
    await this.reminders.cancel(user.id, query)
  }
}
