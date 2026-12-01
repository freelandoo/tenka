import { apiRequest } from '../../lib/api/client';

export interface PersonalReportSettings {
  phone: string;
  verified: boolean;
  enabled: boolean;
  localTimes: string[];
  timeZone: string;
}

export const fetchPersonalReportSettings = () =>
  apiRequest<PersonalReportSettings>('/personal-reports/me');

export const savePersonalReportSettings = (settings: Pick<PersonalReportSettings, 'phone' | 'enabled' | 'localTimes'>) =>
  apiRequest<PersonalReportSettings>('/personal-reports/me', { method: 'PUT', body: settings });

export const requestPersonalReportCode = () =>
  apiRequest('/personal-reports/me/verification', { method: 'POST' });

export const confirmPersonalReportCode = (code: string) =>
  apiRequest('/personal-reports/me/confirm', { method: 'POST', body: { code } });

export const sendPersonalReportTest = () =>
  apiRequest('/personal-reports/me/test', { method: 'POST' });
