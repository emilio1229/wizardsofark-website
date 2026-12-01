import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServersGateway } from './servers.gateway';
import { ServersService } from './servers.service';


@Injectable()
export class ServersPoller implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ServersPoller.name);
  private polling = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly serversService: ServersService,
    private readonly serversGateway: ServersGateway,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    const intervalMs = this.configService.get<number>('arkServerPollIntervalMs', 60_000);
    // Do not await the first poll — Nest blocks listen()/health until onModuleInit
    // resolves, which trips Railway healthchecks when the upstream API is slow.
    this.timer = setInterval(() => {
      void this.runOnce();
    }, intervalMs);
    this.timer.unref?.();
    void this.runOnce();
    this.logger.log(`ArkStatus poller started (interval=${intervalMs}ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async runOnce(): Promise<void> {
    if (this.polling) {
      this.logger.warn('Skipping overlapping ArkStatus poll');
      return;
    }

    this.polling = true;
    try {
      const result = await this.serversService.pollOnce();
      if (result.ok) {
        if (result.rosterChanged || result.changes.length > 0) {
          this.logger.log(
            `ArkStatus poll completed: matched=${result.matched} skipped=${result.skipped} changes=${result.changes.length}`,
          );
          await this.serversGateway.emitMeaningfulChanges(result.changes);
        } else {
          this.logger.debug(
            `ArkStatus poll completed with no meaningful changes (matched=${result.matched})`,
          );
        }
      } else {
        this.logger.error(`ArkStatus poll failed; retaining prior server states: ${result.error}`);
      }
    } catch (error) {
      this.logger.error('Unexpected ArkStatus poller failure', error instanceof Error ? error.stack : undefined);
    } finally {
      this.polling = false;
    }
  }
}
