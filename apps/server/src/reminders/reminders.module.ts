import { Module } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module'
import { RolesModule } from '../roles/roles.module'
import { RemindersController } from './reminders.controller'
import { RemindersService } from './reminders.service'

@Module({
  imports: [RolesModule, NotificationsModule],
  controllers: [RemindersController],
  providers: [RemindersService]
})
export class RemindersModule {}
