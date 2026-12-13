export interface LanguageFile {
  code: string;
  name: string;
  direction: 'ltr' | 'rtl';
  strings: Record<string, string>;
}
