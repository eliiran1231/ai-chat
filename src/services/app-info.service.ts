import { LoggerService } from './logger.service';
import { Injectable, computed, inject, signal } from '@angular/core';

import { ElectronInvocationError, ElectronService } from './electron.service';

const FALLBACK_VERSION = '';

@Injectable({
  providedIn: 'root',
})
export class AppInfoService {
  private readonly logger = inject(LoggerService);
  private readonly electronService = inject(ElectronService);

  private readonly loadedVersion = signal(FALLBACK_VERSION);
  readonly version = computed(() => this.loadedVersion() || 'common.unavailable');

  constructor() {
    void this.loadVersion();
  }

  private async loadVersion(): Promise<void> {
    if (!this.electronService.isElectronAvailable()) {
      return;
    }

    try {
      this.loadedVersion.set(await this.electronService.invoke<string>('system:getAppVersion'));
    } catch (error) {
      if (!(error instanceof ElectronInvocationError)) this.logger.error('ui.app_info_failed', error);
    }
  }
}
