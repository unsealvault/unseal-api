import { Global, Module } from "@nestjs/common";
import { TurnstileService } from "./turnstile.service";
import { GuestTurnstileGuard, TurnstileGuard } from "./turnstile.guard";

@Global()
@Module({
  providers: [TurnstileService, TurnstileGuard, GuestTurnstileGuard],
  exports: [TurnstileService, TurnstileGuard, GuestTurnstileGuard],
})
export class CaptchaModule {}
