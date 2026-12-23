import { Capacitor } from '@capacitor/core';

const RAW_SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').trim().replace(/\/+$/, '');

export const SERVER_URL = RAW_SERVER_URL;
export const isMissingNativeServerUrl = Capacitor.isNativePlatform() && !RAW_SERVER_URL;

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return RAW_SERVER_URL ? `${RAW_SERVER_URL}${normalized}` : normalized;
}

export function resolveMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  if (url.startsWith('/')) return apiUrl(url);
  return url;
}

export function wsUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (RAW_SERVER_URL) {
    return `${RAW_SERVER_URL.replace(/^http/i, 'ws')}${normalized}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalized}`;
}
