import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common'
import { CurrentUser } from '../auth/current-user.decorator'
import { UnifiedAuthGuard } from '../auth/unified-auth.guard'
import { CreateSavedReplyDto, UpdateSavedReplyDto } from './dto'
import { SavedRepliesService } from './saved-replies.service'

@Controller('servers/:serverId/saved-replies')
@UseGuards(UnifiedAuthGuard)
export class SavedRepliesController {
  constructor(private readonly replies: SavedRepliesService) {}

  @Get()
  list(@Param('serverId', ParseUUIDPipe) serverId: string, @CurrentUser() user: { id: string }) {
    return this.replies.list(serverId, user.id)
  }

  @Post()
  create(
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @CurrentUser() user: { id: string },
    @Body() body: CreateSavedReplyDto
  ) {
    return this.replies.create(serverId, user.id, body.name, body.body)
  }

  @Patch(':id')
  update(
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string },
    @Body() body: UpdateSavedReplyDto
  ) {
    return this.replies.update(serverId, user.id, id, body)
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('serverId', ParseUUIDPipe) serverId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string }
  ) {
    await this.replies.remove(serverId, user.id, id)
  }
}
