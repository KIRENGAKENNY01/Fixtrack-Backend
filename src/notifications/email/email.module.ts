import { Module } from '@nestjs/common';
import { EMAIL_SERVICE } from './email.interface.js';
import { ResendEmailService } from './resend-email.service.js';

@Module({
  providers: [{ provide: EMAIL_SERVICE, useClass: ResendEmailService }],
  exports: [EMAIL_SERVICE],
})
export class EmailModule {}
