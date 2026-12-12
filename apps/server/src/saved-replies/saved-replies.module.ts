import { Module } from '@nestjs/common'
import { RolesModule } from '../roles/roles.module'
import { SavedRepliesController } from './saved-replies.controller'
import { SavedRepliesService } from './saved-replies.service'

@Module({
  imports: [RolesModule],
  controllers: [SavedRepliesController],
  providers: [SavedRepliesService]
})
export class SavedRepliesModule {}
