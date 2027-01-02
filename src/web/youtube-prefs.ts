import {
  YOUTUBE_TOPICS,
  YouTubeLanguage,
  YouTubeRegion,
  YouTubeTopicId,
  YouTubeVideoItem,
} from './youtube-api';

export interface FollowedYouTubeChannel {
  channelId: string;
  channelTitle: string;
  followedAt: number;
}

export interface YouTubeUserPrefs {
  onboarded: boolean;
  topics: YouTubeTopicId[];
  language: YouTubeLanguage;
  region: YouTubeRegion;
  followedChannels: FollowedYouTubeChannel[];
  topicWeights: Record<string, number>;
  channelWeights: Record<string, number>;
  dismissedVideoIds: string[];
  recentKeywords: string[];
}

const VALID_TOPICS = new Set<string>(YOUTUBE_TOPICS.map((t) => t.id));
const VALID_LANGS = new Set<string>(['any', 'en', 'hi', 'te', 'ta', 'kn', 'ml', 'es']);
const VALID_REGIONS = new Set<string>(['IN', 'US', 'GB']);
const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{20,24}$/;

const TOPIC_KEYWORDS: Record<YouTubeTopicId, string[]> = {
  cricket: ['cricket', 'ipl', 'kohli', 'rohit', 'dhoni', 'bcci', 'wicket', 'six', 'match'],
  gaming: ['game', 'gaming', 'gameplay', 'bgmi', 'pubg', 'gta', 'minecraft', 'valorant', 'ps5'],
  tech: ['tech', 'phone', 'iphone', 'android', 'review', 'laptop', 'ai', 'gadget', 'unboxing'],
  movies: ['movie', 'trailer', 'teaser', 'cinema', 'film', 'bollywood', 'tollywood', 'kollywood', 'scene'],
  comedy: ['comedy', 'funny', 'standup', 'prank', 'sketch', 'roast', 'laugh', 'hilarious'],
  music: ['music', 'song', 'official video', 'lyrics', 'singer', 'remix', 'album', 'lofi', 'bgm'],
  anime: ['anime', 'naruto', 'one piece', 'luffy', 'goku', 'manga', 'edit', 'jjk', 'aot'],
  fitness: ['gym', 'workout', 'fitness', 'muscle', 'diet', 'weight', 'training', 'cardio'],
  cars: ['car', 'bike', 'supercar', 'bmw', 'lamborghini', 'ferrari', 'motorcycle', 'engine', 'drift'],
  food: ['food', 'recipe', 'cooking', 'street food', 'biryani', 'chef', 'eat', 'kitchen'],
  travel: ['travel', 'vlog', 'trip', 'tour', 'mountain', 'beach', 'adventure', 'explore'],
  science: ['science', 'space', 'nasa', 'isro', 'physics', 'universe', 'planet', 'experiment'],
  memes: ['meme', 'memes', 'relatable', 'viral', 'trending', 'troll', 'dank'],
  podcasts: ['podcast', 'interview', 'talk show', 'conversation', 'clips', 'story'],
  finance: ['finance', 'stock', 'invest', 'money', 'crypto', 'mutual fund', 'trading', 'market'],
  news: ['news', 'breaking', 'explained', 'update', 'report', 'headline', 'world'],
};

function storageKey(uid: string): string {
  return `rocket_yt_prefs_v1:${uid || 'anon'}`;
}

export function defaultYouTubePrefs(): YouTubeUserPrefs {
  return {
    onboarded: false,
    topics: [],
    language: 'any',
    region: 'IN',
    followedChannels: [],
    topicWeights: {},
    channelWeights: {},
    dismissedVideoIds: [],
    recentKeywords: [],
  };
}

export function loadYouTubePrefs(uid: string): YouTubeUserPrefs {
  const base = defaultYouTubePrefs();
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<YouTubeUserPrefs>;
    const topics = Array.isArray(parsed.topics)
      ? parsed.topics.filter((t): t is YouTubeTopicId => typeof t === 'string' && VALID_TOPICS.has(t)).slice(0, 8)
      : [];
    const language: YouTubeLanguage =
      typeof parsed.language === 'string' && VALID_LANGS.has(parsed.language)
        ? (parsed.language as YouTubeLanguage)
        : 'any';
    const region: YouTubeRegion =
      typeof parsed.region === 'string' && VALID_REGIONS.has(parsed.region)
        ? (parsed.region as YouTubeRegion)
        : 'IN';
    const followedChannels = Array.isArray(parsed.followedChannels)
      ? parsed.followedChannels
          .filter(
            (c): c is FollowedYouTubeChannel =>
              Boolean(c) &&
              typeof c.channelId === 'string' &&
              CHANNEL_ID_RE.test(c.channelId) &&
              typeof c.channelTitle === 'string',
          )
          .slice(0, 24)
      : [];
    const dismissedVideoIds = Array.isArray(parsed.dismissedVideoIds)
      ? parsed.dismissedVideoIds.filter((id): id is string => typeof id === 'string').slice(-120)
      : [];
    const recentKeywords = Array.isArray(parsed.recentKeywords)
      ? parsed.recentKeywords.filter((k): k is string => typeof k === 'string').slice(0, 6)
      : [];
    return {
      onboarded: Boolean(parsed.onboarded),
      topics,
      language,
      region,
      followedChannels,
      topicWeights:
        parsed.topicWeights && typeof parsed.topicWeights === 'object' ? parsed.topicWeights : {},
      channelWeights:
        parsed.channelWeights && typeof parsed.channelWeights === 'object'
          ? parsed.channelWeights
          : {},
      dismissedVideoIds,
      recentKeywords,
    };
  } catch {
    return base;
  }
}

export function saveYouTubePrefs(uid: string, prefs: YouTubeUserPrefs): void {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function inferTopicsFromText(text: string): YouTubeTopicId[] {
  const lower = text.toLowerCase();
  const matched: YouTubeTopicId[] = [];
  for (const [topic, words] of Object.entries(TOPIC_KEYWORDS) as Array<[YouTubeTopicId, string[]]>) {
    if (words.some((w) => lower.includes(w))) {
      matched.push(topic);
    }
  }
  return matched;
}

export function applyVideoSignal(
  prefs: YouTubeUserPrefs,
  video: YouTubeVideoItem,
  action: 'watch' | 'share' | 'watch_together',
): YouTubeUserPrefs {
  const boost = action === 'watch_together' ? 3 : action === 'share' ? 2 : 1;
  const nextTopicWeights = { ...prefs.topicWeights };
  const matchedTopics = inferTopicsFromText(`${video.title} ${video.channelTitle}`);
  for (const t of matchedTopics) {
    nextTopicWeights[t] = Math.min(50, (nextTopicWeights[t] || 0) + boost);
  }
  const nextChannelWeights = { ...prefs.channelWeights };
  if (video.channelId && CHANNEL_ID_RE.test(video.channelId)) {
    nextChannelWeights[video.channelId] = Math.min(
      50,
      (nextChannelWeights[video.channelId] || 0) + boost,
    );
  }
  return {
    ...prefs,
    topicWeights: nextTopicWeights,
    channelWeights: nextChannelWeights,
  };
}

export function applySearchSignal(prefs: YouTubeUserPrefs, query: string): YouTubeUserPrefs {
  const cleaned = query.trim().slice(0, 50);
  if (!cleaned) return prefs;
  const nextTopicWeights = { ...prefs.topicWeights };
  for (const t of inferTopicsFromText(cleaned)) {
    nextTopicWeights[t] = Math.min(50, (nextTopicWeights[t] || 0) + 2);
  }
  const recentKeywords = [
    cleaned,
    ...prefs.recentKeywords.filter((k) => k.toLowerCase() !== cleaned.toLowerCase()),
  ].slice(0, 6);
  return {
    ...prefs,
    topicWeights: nextTopicWeights,
    recentKeywords,
  };
}

export function toggleFollowChannelInPrefs(
  prefs: YouTubeUserPrefs,
  channelId: string,
  channelTitle: string,
): { next: YouTubeUserPrefs; followed: boolean } {
  if (!CHANNEL_ID_RE.test(channelId)) return { next: prefs, followed: false };
  const exists = prefs.followedChannels.some((c) => c.channelId === channelId);
  if (exists) {
    return {
      followed: false,
      next: {
        ...prefs,
        followedChannels: prefs.followedChannels.filter((c) => c.channelId !== channelId),
      },
    };
  }
  const nextChannel: FollowedYouTubeChannel = {
    channelId,
    channelTitle: (channelTitle || 'Creator').slice(0, 80),
    followedAt: Date.now(),
  };
  return {
    followed: true,
    next: {
      ...prefs,
      followedChannels: [nextChannel, ...prefs.followedChannels].slice(0, 24),
    },
  };
}

export function dismissVideoInPrefs(prefs: YouTubeUserPrefs, videoId: string): YouTubeUserPrefs {
  if (!videoId || prefs.dismissedVideoIds.includes(videoId)) return prefs;
  return {
    ...prefs,
    dismissedVideoIds: [...prefs.dismissedVideoIds, videoId].slice(-120),
  };
}

export function getTopRankedTopics(prefs: YouTubeUserPrefs): YouTubeTopicId[] {
  const scored = new Map<YouTubeTopicId, number>();
  for (const t of prefs.topics) {
    scored.set(t, (scored.get(t) || 0) + 10);
  }
  for (const [k, v] of Object.entries(prefs.topicWeights)) {
    if (VALID_TOPICS.has(k) && typeof v === 'number' && v > 0) {
      const id = k as YouTubeTopicId;
      scored.set(id, (scored.get(id) || 0) + v);
    }
  }
  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([id]) => id);
}

export function getTopChannelIds(prefs: YouTubeUserPrefs, limit = 4): string[] {
  const scores = new Map<string, number>();
  for (const c of prefs.followedChannels) {
    scores.set(c.channelId, 20 + (prefs.channelWeights[c.channelId] || 0));
  }
  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

export function rankVideosForUser(
  items: YouTubeVideoItem[],
  prefs: YouTubeUserPrefs,
): YouTubeVideoItem[] {
  const dismissed = new Set(prefs.dismissedVideoIds);
  const followed = new Set(prefs.followedChannels.map((c) => c.channelId));
  return items
    .filter((v) => !dismissed.has(v.videoId))
    .map((v, idx) => {
      let score = 0;
      if (followed.has(v.channelId)) score += 12;
      if (v.channelId && prefs.channelWeights[v.channelId]) {
        score += Math.min(10, prefs.channelWeights[v.channelId]);
      }
      const matched = inferTopicsFromText(`${v.title} ${v.channelTitle}`);
      for (const t of matched) {
        if (prefs.topics.includes(t)) score += 4;
        if (prefs.topicWeights[t]) score += Math.min(6, prefs.topicWeights[t] * 0.5);
      }
      return { v, score, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((x) => x.v);
}
