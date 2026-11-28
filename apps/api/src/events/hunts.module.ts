import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { HuntsController } from './hunts.controller';
import { HuntsService } from './hunts.service';

@Module({
  imports: [AuthModule],
  controllers: [HuntsController],
  providers: [HuntsService],
})
export class HuntsModule {}
