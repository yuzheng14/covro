import { changeLocale, currentLocale, t } from '../i18n';
import { localeNames, supportedLocales, type Locale } from '../i18n/locales';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

export function LanguageSelect() {
  return (
    <Select value={currentLocale()} onValueChange={(value) => void changeLocale(value as Locale)}>
      <SelectTrigger aria-label={t('common:language')} data-value={currentLocale()}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {supportedLocales.map((locale) => (
          <SelectItem key={locale} value={locale} lang={locale}>
            {localeNames[locale]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
