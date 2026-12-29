// Exercise the real controls in isolation. No application route, server or user data.
import { RefreshCw } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../src/web/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../src/web/components/ui/select';
import { t, currentLocale } from '../../src/web/i18n';
import '../../src/web/styles.css';

document.documentElement.lang = currentLocale();
createRoot(document.querySelector('main')!).render(
  <section className="ui-card">
    <div className="ui-row">
      <strong>{t('teamRoles:set')}</strong>
      <Button className="ui-button" variant="ghost" size="icon" aria-label={t('teamRoles:refresh')}>
        <RefreshCw aria-hidden />
      </Button>
    </div>
    <div className="ui-field">
      <label htmlFor="role">{t('teamRoles:role')}</label>
      <input id="role" className="ui-input" aria-invalid="true" aria-describedby="error" />
      <div className="ui-error" role="alert" id="error">
        {t('teamRoles:missing')}
      </div>
    </div>
    <label className="ui-field">
      {t('teamRoles:responsibility')}
      <textarea className="ui-input" rows={2} defaultValue={t('teamRoles:notifyReady')} />
    </label>
    <div className="ui-field">
      <label htmlFor="review">{t('teamRoles:autoReview')}</label>
      <Select defaultValue="manual">
        <SelectTrigger id="review" className="ui-input">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="ui-popover">
          <SelectItem value="manual">{t('teamRoles:off')}</SelectItem>
          <SelectItem value="auto">{t('teamRoles:period')}</SelectItem>
          <SelectItem disabled value="paused">
            {t('teamRoles:pause')}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
    <div className="ui-actions">
      <Button className="ui-button" variant="secondary" disabled>
        {t('common:cancel')}
      </Button>
      <Button className="ui-button">{t('teams:save')}</Button>
    </div>
  </section>,
);
