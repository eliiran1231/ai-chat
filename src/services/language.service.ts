import { LoggerService } from './logger.service';
import { Injectable, computed, inject, signal } from '@angular/core';
import english from '../../public/languages/en.json';
import { ElectronInvocationError, ElectronService } from './electron.service';

export interface LanguageSummary {
  code: string;
  name: string;
  direction: 'ltr' | 'rtl';
}

interface Language extends LanguageSummary { strings: Record<string, string>; }

@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly logger = inject(LoggerService);
  private readonly electron = inject(ElectronService);
  private readonly languages = signal<Language[]>([english as Language]);
  readonly availableLanguages = computed<LanguageSummary[]>(() =>
    this.languages().map(({ code, name, direction }) => ({ code, name, direction })),
  );
  readonly isLoading = signal(true);
  private readonly activeLanguage = signal<Language>(this.languages()[0]);
  readonly activeLanguageCode = computed(() => this.activeLanguage().code);

  constructor() { void this.load(); }

  async selectLanguage(code: string): Promise<void> {
    const language = this.languages().find((item) => item.code === code);
    if (!language) return;
    this.activeLanguage.set(language);
    document.documentElement.lang = language.code;
    document.documentElement.dir = language.direction;
    localStorage.setItem('ai-chat-language', language.code);
  }

  translate(key: string, params?: Record<string, string | number>): string {
    const template = this.activeLanguage().strings[key] ?? (english as Language).strings[key] ?? key;

    if (!params) {
      return template;
    }

    return Object.entries(params).reduce(
      (translated, [name, value]) => translated.replaceAll(`{${name}}`, String(value)),
      template,
    );
  }

  private async load(): Promise<void> {
    try {
      if (this.electron.isElectronAvailable()) {
        this.languages.set(await this.electron.invoke<Language[]>('languages:getAll'));
      }
      await this.selectLanguage(localStorage.getItem('ai-chat-language') ?? 'en');
    } catch (error) {
      if (!(error instanceof ElectronInvocationError)) this.logger.error('ui.language_failed', error);
      await this.selectLanguage('en');
    } finally { this.isLoading.set(false); }
  }
}
