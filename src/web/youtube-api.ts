import { apiUrl } from './config';
import { getIdTokenOrNull } from './firebase';

export type YouTubeCategory =
  | 'for_you'
  | 'following'
  | 'shorts'
  | 'trending'
  | 'music'
  | 'comedy'
  | 'sports'
  | 'movies'
  | 'gaming'
  | 'tech';

export type YouTubeRegion = 'IN' | 'US' | 'GB';

export type YouTubeLanguage = 'any' | 'en' | 'hi' | 'te' | 'ta' | 'kn' | 'ml' | 'es';

export type YouTubeTopicId =
  | 'cricket'
  | 'gaming'
  | 'tech'
  | 'movies'
  | 'comedy'
  | 'music'
  | 'anime'
  | 'fitness'
  | 'cars'
  | 'food'
  | 'travel'
  | 'science'
  | 'memes'
  | 'podcasts'
  | 'finance'
  | 'news';

export const YOUTUBE_TOPICS: Array<{ id: YouTubeTopicId; label: string; emoji: string }> = [
  { id: 'cricket', label: 'Cricket', emoji: '🏏' },
  { id: 'gaming', label: 'Gaming', emoji: '🎮' },
  { id: 'tech', label: 'Tech', emoji: '💻' },
  { id: 'movies', label: 'Movies', emoji: '🎬' },
  { id: 'comedy', label: 'Comedy', emoji: '😂' },
  { id: 'music', label: 'Music', emoji: '🎵' },
  { id: 'anime', label: 'Anime', emoji: '⚡' },
  { id: 'fitness', label: 'Fitness', emoji: '💪' },
  { id: 'cars', label: 'Cars & Bikes', emoji: '🏎️' },
  { id: 'food', label: 'Food', emoji: '🍜' },
  { id: 'travel', label: 'Travel', emoji: '✈️' },
  { id: 'science', label: 'Science', emoji: '🚀' },
  { id: 'memes', label: 'Memes', emoji: '🔥' },
  { id: 'podcasts', label: 'Podcasts', emoji: '🎙️' },
  { id: 'finance', label: 'Finance', emoji: '📈' },
  { id: 'news', label: 'News', emoji: '📰' },
];

export const YOUTUBE_LANGUAGES: Array<{ code: YouTubeLanguage; label: string }> = [
  { code: 'any', label: 'All langs' },
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'te', label: 'Telugu' },
  { code: 'ta', label: 'Tamil' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'es', label: 'Spanish' },
];

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  thumbnailUrl: string;
  durationSec: number;
  durationLabel: string;
  viewCountLabel: string;
  publishedAt: string;
  isShort: boolean;
}

export interface YouTubeFeedResponse {
  ok: boolean;
  configured: boolean;
  items: YouTubeVideoItem[];
  cached: boolean;
  message?: string;
  error?: string;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getIdTokenOrNull();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function parseFeedJson(
  respOk: boolean,
  data: {
    configured?: boolean;
    items?: YouTubeVideoItem[];
    cached?: boolean;
    message?: string;
    error?: string;
  },
  fallbackError: string,
): YouTubeFeedResponse {
  if (!respOk) {
    return {
      ok: false,
      configured: true,
      items: [],
      cached: false,
      error: data.error || fallbackError,
    };
  }
  return {
    ok: true,
    configured: Boolean(data.configured),
    items: Array.isArray(data.items) ? data.items : [],
    cached: Boolean(data.cached),
    message: data.message,
  };
}

export async function fetchYouTubeFeed(params: {
  category: Exclude<YouTubeCategory, 'for_you' | 'following'>;
  region: YouTubeRegion;
  lang: YouTubeLanguage;
}): Promise<YouTubeFeedResponse> {
  const qs = new URLSearchParams({
    category: params.category,
    region: params.region,
    lang: params.lang,
  });
  try {
    const resp = await fetch(apiUrl(`/api/youtube/feed?${qs.toString()}`), {
      headers: await authHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    return parseFeedJson(resp.ok, data, 'Could not load YouTube videos right now.');
  } catch {
    return {
      ok: false,
      configured: true,
      items: [],
      cached: false,
      error: 'Could not reach the server. Check your internet connection.',
    };
  }
}

export async function fetchYouTubeForYou(params: {
  topics: YouTubeTopicId[];
  lang: YouTubeLanguage;
  region: YouTubeRegion;
  mode: 'all' | 'shorts';
  channels: string[];
}): Promise<YouTubeFeedResponse> {
  const qs = new URLSearchParams({
    topics: params.topics.slice(0, 4).join(','),
    lang: params.lang,
    region: params.region,
    mode: params.mode,
  });
  if (params.channels.length > 0) {
    qs.set('channels', params.channels.slice(0, 4).join(','));
  }
  try {
    const resp = await fetch(apiUrl(`/api/youtube/for-you?${qs.toString()}`), {
      headers: await authHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    return parseFeedJson(resp.ok, data, 'Could not build your personalized feed right now.');
  } catch {
    return {
      ok: false,
      configured: true,
      items: [],
      cached: false,
      error: 'Could not reach the server. Check your internet connection.',
    };
  }
}

export async function fetchYouTubeFollowing(params: {
  channels: string[];
  mode: 'all' | 'shorts';
}): Promise<YouTubeFeedResponse> {
  const qs = new URLSearchParams({
    channels: params.channels.slice(0, 12).join(','),
    mode: params.mode,
  });
  try {
    const resp = await fetch(apiUrl(`/api/youtube/following?${qs.toString()}`), {
      headers: await authHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    return parseFeedJson(resp.ok, data, 'Could not load followed channels right now.');
  } catch {
    return {
      ok: false,
      configured: true,
      items: [],
      cached: false,
      error: 'Could not reach the server. Check your internet connection.',
    };
  }
}

export async function searchYouTubeVideos(params: {
  query: string;
  shortsOnly: boolean;
  region: YouTubeRegion;
  lang: YouTubeLanguage;
}): Promise<YouTubeFeedResponse> {
  const qs = new URLSearchParams({
    q: params.query.trim(),
    shorts: params.shortsOnly ? '1' : '0',
    region: params.region,
    lang: params.lang,
  });
  try {
    const resp = await fetch(apiUrl(`/api/youtube/search?${qs.toString()}`), {
      headers: await authHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    return parseFeedJson(resp.ok, data, 'Could not search YouTube right now.');
  } catch {
    return {
      ok: false,
      configured: true,
      items: [],
      cached: false,
      error: 'Could not reach the server. Check your internet connection.',
    };
  }
}
