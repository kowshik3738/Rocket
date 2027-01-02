import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  ExternalLink,
  EyeOff,
  Film,
  Flame,
  Gamepad2,
  Globe,
  Laugh,
  Link2,
  Music,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import { useRocket } from '../store';
import {
  fetchYouTubeFeed,
  fetchYouTubeFollowing,
  fetchYouTubeForYou,
  searchYouTubeVideos,
  YOUTUBE_LANGUAGES,
  YOUTUBE_TOPICS,
  YouTubeCategory,
  YouTubeLanguage,
  YouTubeRegion,
  YouTubeTopicId,
  YouTubeVideoItem,
} from '../youtube-api';
import {
  applySearchSignal,
  applyVideoSignal,
  dismissVideoInPrefs,
  getTopChannelIds,
  getTopRankedTopics,
  loadYouTubePrefs,
  rankVideosForUser,
  saveYouTubePrefs,
  toggleFollowChannelInPrefs,
  YouTubeUserPrefs,
} from '../youtube-prefs';
import { ModalShell, RocketAvatar } from './ui';

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

const CATEGORIES: Array<{
  id: YouTubeCategory;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'for_you', label: 'For You', icon: Sparkles },
  { id: 'following', label: 'Following', icon: UserCheck },
  { id: 'shorts', label: 'Shorts', icon: Smartphone },
  { id: 'trending', label: 'Trending', icon: Flame },
  { id: 'music', label: 'Music', icon: Music },
  { id: 'comedy', label: 'Comedy', icon: Laugh },
  { id: 'sports', label: 'Sports', icon: Trophy },
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'gaming', label: 'Gaming', icon: Gamepad2 },
  { id: 'tech', label: 'Tech', icon: Cpu },
];

const REGIONS: Array<{ code: YouTubeRegion; label: string }> = [
  { code: 'IN', label: 'IN' },
  { code: 'US', label: 'US' },
  { code: 'GB', label: 'GB' },
];

function getWatchUrl(videoId: string): string {
  const safeId = VIDEO_ID_RE.test(videoId) ? videoId : '';
  return safeId ? `https://www.youtube.com/watch?v=${safeId}` : 'https://www.youtube.com';
}

function getEmbedUrl(videoId: string): string {
  const safeId = VIDEO_ID_RE.test(videoId) ? videoId : '';
  if (!safeId) return '';
  return `https://www.youtube.com/embed/${safeId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
}

export function YouTubeDiscoverView({
  onWatchTogether,
  onOpenLinkParty,
}: {
  onWatchTogether: (video: YouTubeVideoItem) => void;
  onOpenLinkParty: () => void;
}) {
  const {
    currentUser,
    users,
    friendIds,
    groups,
    openOrCreateConversation,
    sendDirectMessage,
    sendGroupMessage,
    showToast,
  } = useRocket();

  const uid = currentUser.uid;
  const [prefs, setPrefs] = useState<YouTubeUserPrefs>(() => loadYouTubePrefs(uid));
  const prefsRef = useRef<YouTubeUserPrefs>(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    setPrefs(loadYouTubePrefs(uid));
  }, [uid]);

  const commitPrefs = useCallback(
    (updater: (prev: YouTubeUserPrefs) => YouTubeUserPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        saveYouTubePrefs(uid, next);
        return next;
      });
    },
    [uid],
  );

  const [category, setCategory] = useState<YouTubeCategory>('for_you');
  const [feedMode, setFeedMode] = useState<'all' | 'shorts'>('shorts');
  const [searchDraft, setSearchDraft] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [shortsOnlySearch, setShortsOnlySearch] = useState(true);

  const [rawItems, setRawItems] = useState<YouTubeVideoItem[]>([]);
  const [configured, setConfigured] = useState<boolean>(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Fullscreen Player state
  const [activePlayerIndex, setActivePlayerIndex] = useState<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  // Modals
  const [tuneModalOpen, setTuneModalOpen] = useState(false);
  const [draftTopics, setDraftTopics] = useState<YouTubeTopicId[]>([]);
  const [draftLang, setDraftLang] = useState<YouTubeLanguage>('any');
  const [draftRegion, setDraftRegion] = useState<YouTubeRegion>('IN');
  const [shareVideo, setShareVideo] = useState<YouTubeVideoItem | null>(null);
  const [shareFilter, setShareFilter] = useState('');

  const followedIdSet = useMemo(
    () => new Set(prefs.followedChannels.map((c) => c.channelId)),
    [prefs.followedChannels],
  );

  const items = useMemo(() => {
    const valid = rawItems.filter((v) => VIDEO_ID_RE.test(v.videoId));
    return rankVideosForUser(valid, prefs);
  }, [rawItems, prefs]);

  // Stable keys for effect dependencies so minor weight bumps don't trigger constant refetches
  const topTopicsKey = useMemo(() => getTopRankedTopics(prefs).join(','), [prefs.topics, prefs.topicWeights]);
  const topChannelsKey = useMemo(() => getTopChannelIds(prefs, 4).join(','), [prefs.followedChannels, prefs.channelWeights]);
  const allFollowedKey = useMemo(() => prefs.followedChannels.map((c) => c.channelId).join(','), [prefs.followedChannels]);

  const isSearchMode = activeQuery.trim().length > 0;
  const useShortsGrid = isSearchMode
    ? shortsOnlySearch
    : category === 'shorts' || ((category === 'for_you' || category === 'following') && feedMode === 'shorts');

  const loadContent = useCallback(async () => {
    setLoading(true);
    setError(null);
    const trimmed = activeQuery.trim();
    const cur = prefsRef.current;

    let res;
    if (trimmed) {
      res = await searchYouTubeVideos({
        query: trimmed,
        shortsOnly: shortsOnlySearch,
        region: cur.region,
        lang: cur.language,
      });
    } else if (category === 'for_you') {
      const topics = topTopicsKey ? (topTopicsKey.split(',').filter(Boolean) as YouTubeTopicId[]) : [];
      const channels = topChannelsKey ? topChannelsKey.split(',').filter(Boolean) : [];
      res = await fetchYouTubeForYou({
        topics,
        lang: cur.language,
        region: cur.region,
        mode: feedMode,
        channels,
      });
    } else if (category === 'following') {
      const channels = allFollowedKey ? allFollowedKey.split(',').filter(Boolean) : [];
      res = await fetchYouTubeFollowing({
        channels,
        mode: feedMode,
      });
    } else {
      res = await fetchYouTubeFeed({
        category,
        region: cur.region,
        lang: cur.language,
      });
    }

    if (!res.ok) {
      setError(res.error || 'Could not load YouTube videos right now.');
      setRawItems([]);
      setLoading(false);
      return;
    }

    setConfigured(res.configured);
    setStatusMessage(res.message || null);
    setRawItems(res.items.filter((v) => VIDEO_ID_RE.test(v.videoId)));
    setActivePlayerIndex(null);
    setLoading(false);
  }, [activeQuery, category, feedMode, shortsOnlySearch, prefs.region, prefs.language, topTopicsKey, topChannelsKey, allFollowedKey]);

  useEffect(() => {
    // Avoid firing an empty /for-you fetch only when user explicitly hasn't picked anything yet?
    // Still fetch so they see videos right away beneath the quick picker banner (if configured).
    void loadContent();
  }, [loadContent]);

  const activePlayerVideo =
    activePlayerIndex !== null && activePlayerIndex >= 0 && activePlayerIndex < items.length
      ? items[activePlayerIndex]
      : null;

  const canGoPrev = activePlayerIndex !== null && activePlayerIndex > 0;
  const canGoNext = activePlayerIndex !== null && activePlayerIndex < items.length - 1;

  const handleOpenVideo = useCallback(
    (idx: number) => {
      const video = items[idx];
      if (!video) return;
      setActivePlayerIndex(idx);
      commitPrefs((prev) => applyVideoSignal(prev, video, 'watch'));
    },
    [items, commitPrefs],
  );

  const handlePlayerPrev = useCallback(() => {
    setActivePlayerIndex((idx) => (idx !== null && idx > 0 ? idx - 1 : idx));
  }, []);

  const handlePlayerNext = useCallback(() => {
    setActivePlayerIndex((idx) =>
      idx !== null && idx < items.length - 1 ? idx + 1 : idx,
    );
  }, [items.length]);

  useEffect(() => {
    if (activePlayerIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivePlayerIndex(null);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        handlePlayerNext();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        handlePlayerPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePlayerIndex, handlePlayerNext, handlePlayerPrev]);

  const handleOpenTuneModal = () => {
    setDraftTopics(prefs.topics);
    setDraftLang(prefs.language);
    setDraftRegion(prefs.region);
    setTuneModalOpen(true);
  };

  const handleToggleDraftTopic = (topicId: YouTubeTopicId) => {
    setDraftTopics((prev) => {
      if (prev.includes(topicId)) {
        return prev.filter((t) => t !== topicId);
      }
      if (prev.length >= 8) {
        showToast('Pick up to 8 favorite topics');
        return prev;
      }
      return [...prev, topicId];
    });
  };

  const handleSavePreferences = () => {
    commitPrefs((prev) => ({
      ...prev,
      onboarded: true,
      topics: draftTopics,
      language: draftLang,
      region: draftRegion,
    }));
    setTuneModalOpen(false);
    showToast('Feed tuned to your interests');
  };

  const handleQuickPickTopic = (topicId: YouTubeTopicId) => {
    commitPrefs((prev) => {
      const exists = prev.topics.includes(topicId);
      const nextTopics = exists
        ? prev.topics.filter((t) => t !== topicId)
        : [...prev.topics, topicId].slice(0, 8);
      return { ...prev, topics: nextTopics };
    });
  };

  const handleFinishQuickOnboarding = () => {
    commitPrefs((prev) => ({ ...prev, onboarded: true }));
    showToast('Your For You feed is ready');
  };

  const handleToggleFollow = (video: { channelId: string; channelTitle: string }) => {
    if (!video.channelId) {
      showToast('Channel info unavailable for this video');
      return;
    }
    const { next, followed } = toggleFollowChannelInPrefs(
      prefsRef.current,
      video.channelId,
      video.channelTitle,
    );
    saveYouTubePrefs(uid, next);
    setPrefs(next);
    showToast(followed ? `Following ${video.channelTitle}` : `Unfollowed ${video.channelTitle}`);
  };

  const handleDismissVideo = (video: YouTubeVideoItem) => {
    commitPrefs((prev) => dismissVideoInPrefs(prev, video.videoId));
    showToast('Hidden from your feed');
    if (activePlayerVideo?.videoId === video.videoId) {
      setActivePlayerIndex(null);
    }
  };

  const handleResetSignals = () => {
    commitPrefs((prev) => ({
      ...prev,
      topicWeights: {},
      channelWeights: {},
      dismissedVideoIds: [],
      recentKeywords: [],
    }));
    showToast('Activity signals reset');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = searchDraft.trim();
    if (!cleaned) {
      setActiveQuery('');
      return;
    }
    commitPrefs((prev) => applySearchSignal(prev, cleaned));
    setActiveQuery(cleaned);
  };

  const handleClearSearch = () => {
    setSearchDraft('');
    setActiveQuery('');
  };

  const handleSelectCategory = (cat: YouTubeCategory) => {
    setActiveQuery('');
    setSearchDraft('');
    setCategory(cat);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartYRef.current = t.clientY;
    touchStartXRef.current = t.clientX;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null || touchStartXRef.current === null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dy = touchStartYRef.current - t.clientY;
    const dx = Math.abs(touchStartXRef.current - t.clientX);
    touchStartYRef.current = null;
    touchStartXRef.current = null;
    if (Math.abs(dy) > 55 && Math.abs(dy) > dx * 1.2) {
      if (dy > 0 && canGoNext) {
        handlePlayerNext();
      } else if (dy < 0 && canGoPrev) {
        handlePlayerPrev();
      }
    }
  };

  const friendsList = useMemo(() => {
    const q = shareFilter.trim().toLowerCase();
    return friendIds
      .map((fuid) => users[fuid])
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .filter((u) =>
        q
          ? u.displayName.toLowerCase().includes(q) ||
            u.username.toLowerCase().includes(q)
          : true,
      );
  }, [friendIds, users, shareFilter]);

  const groupsList = useMemo(() => {
    const q = shareFilter.trim().toLowerCase();
    return groups.filter((g) => (q ? g.name.toLowerCase().includes(q) : true));
  }, [groups, shareFilter]);

  const handleSendToFriend = (fuid: string, name: string) => {
    if (!shareVideo) return;
    const convId = openOrCreateConversation(fuid);
    if (!convId) return;
    const url = getWatchUrl(shareVideo.videoId);
    sendDirectMessage(convId, `${shareVideo.title}\n${url}`);
    commitPrefs((prev) => applyVideoSignal(prev, shareVideo, 'share'));
    showToast(`Sent to ${name}`);
    setShareVideo(null);
    setShareFilter('');
  };

  const handleSendToGroup = (groupId: string, name: string) => {
    if (!shareVideo) return;
    const url = getWatchUrl(shareVideo.videoId);
    sendGroupMessage(groupId, `${shareVideo.title}\n${url}`);
    commitPrefs((prev) => applyVideoSignal(prev, shareVideo, 'share'));
    showToast(`Sent to ${name}`);
    setShareVideo(null);
    setShareFilter('');
  };

  const handleWatchTogetherClick = (video: YouTubeVideoItem) => {
    commitPrefs((prev) => applyVideoSignal(prev, video, 'watch_together'));
    setActivePlayerIndex(null);
    onWatchTogether(video);
  };

  const activeTopicLabels = useMemo(
    () =>
      getTopRankedTopics(prefs)
        .map((id) => YOUTUBE_TOPICS.find((t) => t.id === id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t)),
    [prefs],
  );

  return (
    <div className="space-y-4">
      {/* Search + Tune button */}
      <div className="space-y-2.5">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div
            className="flex-1 flex items-center gap-2 rounded-full border px-3.5 h-10 min-w-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border)',
            }}
          >
            <Search size={15} style={{ color: 'var(--rk-text-muted)' }} className="shrink-0" />
            <input
              type="text"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value.slice(0, 80))}
              placeholder="Search creators, topics, Shorts..."
              className="flex-1 min-w-0 bg-transparent text-xs outline-none"
              style={{ color: 'var(--rk-text)' }}
            />
            {searchDraft || activeQuery ? (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  color: 'var(--rk-text-muted)',
                }}
              >
                <X size={12} />
              </button>
            ) : null}
          </div>

          <button
            type="submit"
            className="h-10 px-4 rounded-full text-xs font-bold text-white cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Go
          </button>

          <button
            type="button"
            onClick={handleOpenTuneModal}
            title="Tune interests & followed channels"
            aria-label="Tune interests"
            className="w-10 h-10 rounded-full border flex items-center justify-center cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: prefs.topics.length > 0 ? 'var(--rk-accent)' : 'var(--rk-border)',
              color: prefs.topics.length > 0 ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
            }}
          >
            <SlidersHorizontal size={15} />
          </button>
        </form>

        {/* Language + Region + Mode Row */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
          <div
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: prefs.language !== 'any' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
            }}
          >
            <Globe size={12} style={{ color: prefs.language !== 'any' ? 'var(--rk-accent)' : 'var(--rk-text-muted)' }} />
            <select
              aria-label="Language"
              value={prefs.language}
              onChange={(e) => {
                const nextLang = e.target.value as YouTubeLanguage;
                commitPrefs((prev) => ({ ...prev, language: nextLang }));
              }}
              className="bg-transparent text-[11px] font-bold outline-none cursor-pointer"
              style={{ color: 'var(--rk-text)' }}
            >
              {YOUTUBE_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <select
            aria-label="Region"
            value={prefs.region}
            onChange={(e) => {
              const nextRegion = e.target.value as YouTubeRegion;
              commitPrefs((prev) => ({ ...prev, region: nextRegion }));
            }}
            className="h-8 px-2.5 rounded-full border text-[11px] font-bold outline-none cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text)',
            }}
          >
            {REGIONS.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>

          {isSearchMode ? (
            <button
              type="button"
              onClick={() => setShortsOnlySearch((prev) => !prev)}
              className="h-8 px-3 rounded-full border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ml-auto"
              style={{
                backgroundColor: shortsOnlySearch ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                borderColor: shortsOnlySearch ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                color: shortsOnlySearch ? '#FFFFFF' : 'var(--rk-text-secondary)',
              }}
            >
              <Smartphone size={12} /> Shorts only
            </button>
          ) : category === 'for_you' || category === 'following' ? (
            <div
              className="inline-flex items-center p-0.5 rounded-full border ml-auto shrink-0"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => setFeedMode('shorts')}
                className="h-7 px-3 rounded-full text-[11px] font-bold cursor-pointer transition-colors"
                style={{
                  backgroundColor: feedMode === 'shorts' ? 'var(--rk-accent)' : 'transparent',
                  color: feedMode === 'shorts' ? '#FFFFFF' : 'var(--rk-text-muted)',
                }}
              >
                Shorts
              </button>
              <button
                type="button"
                onClick={() => setFeedMode('all')}
                className="h-7 px-3 rounded-full text-[11px] font-bold cursor-pointer transition-colors"
                style={{
                  backgroundColor: feedMode === 'all' ? 'var(--rk-accent)' : 'transparent',
                  color: feedMode === 'all' ? '#FFFFFF' : 'var(--rk-text-muted)',
                }}
              >
                Videos
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Category Chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 no-scrollbar">
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const active = !isSearchMode && category === cat.id;
          const showFollowCount = cat.id === 'following' && prefs.followedChannels.length > 0;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelectCategory(cat.id)}
              className="h-8 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: active ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                borderColor: active ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                color: active ? '#FFFFFF' : 'var(--rk-text-secondary)',
              }}
            >
              <Icon size={13} />
              {cat.label}
              {showFollowCount ? (
                <span
                  className="px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none"
                  style={{
                    backgroundColor: active ? 'rgba(255,255,255,0.22)' : 'var(--rk-surface)',
                    color: active ? '#FFFFFF' : 'var(--rk-text-muted)',
                  }}
                >
                  {prefs.followedChannels.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* First-time Interests Picker Card inside For You */}
      {!isSearchMode && category === 'for_you' && !prefs.onboarded && configured ? (
        <section
          className="rounded-2xl border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'rgba(112, 82, 255, 0.4)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold" style={{ color: 'var(--rk-accent)' }}>
                <Sparkles size={13} /> PERSONALIZE YOUR FEED
              </div>
              <p className="text-xs leading-snug" style={{ color: 'var(--rk-text-secondary)' }}>
                Pick topics you actually like so Rocket stops showing random viral videos.
              </p>
            </div>
            <button
              type="button"
              onClick={handleFinishQuickOnboarding}
              className="text-[11px] font-bold cursor-pointer shrink-0"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              Skip
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {YOUTUBE_TOPICS.slice(0, 12).map((t) => {
              const selected = prefs.topics.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleQuickPickTopic(t.id)}
                  className="h-8 px-3 rounded-full border text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--rk-accent)' : 'var(--rk-surface)',
                    borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                    color: selected ? '#FFFFFF' : 'var(--rk-text-secondary)',
                  }}
                >
                  <span>{t.emoji}</span> {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
              {prefs.topics.length === 0
                ? 'Select 1–8 topics'
                : `${prefs.topics.length} selected`}
            </span>
            <button
              type="button"
              onClick={handleFinishQuickOnboarding}
              className="h-8 px-4 rounded-full text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Save My Feed
            </button>
          </div>
        </section>
      ) : null}

      {/* Active Interests Summary Strip on For You */}
      {!isSearchMode && category === 'for_you' && prefs.onboarded && activeTopicLabels.length > 0 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[11px] font-bold shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
            Tuned for:
          </span>
          {activeTopicLabels.map((t) => (
            <span
              key={t.id}
              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 border"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              {t.emoji} {t.label}
            </span>
          ))}
          <button
            type="button"
            onClick={handleOpenTuneModal}
            className="px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
            style={{ color: 'var(--rk-accent)' }}
          >
            Edit
          </button>
        </div>
      ) : null}

      {/* Active Search Label */}
      {isSearchMode ? (
        <div className="text-xs truncate" style={{ color: 'var(--rk-text-secondary)' }}>
          Results for{' '}
          <span className="font-bold" style={{ color: 'var(--rk-text)' }}>
            &ldquo;{activeQuery}&rdquo;
          </span>
        </div>
      ) : null}

      {/* Loading Skeletons */}
      {loading ? (
        useShortsGrid ? (
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[9/16] rounded-2xl border animate-pulse"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="rounded-2xl border overflow-hidden animate-pulse"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <div className="aspect-video w-full bg-black/20" />
                <div className="p-3.5 space-y-2">
                  <div className="h-3.5 w-3/4 rounded bg-white/10" />
                  <div className="h-3 w-1/3 rounded bg-white/10" />
                </div>
              </div>
            ))}
          </div>
        )
      ) : !configured ? (
        /* Honest Unconfigured State */
        <div
          className="rounded-2xl border p-6 text-center space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto"
            style={{ backgroundColor: 'rgba(239, 68, 68, 0.14)' }}
          >
            <Youtube size={24} className="text-red-500" />
          </div>
          <div className="space-y-1">
            <h3 className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              YouTube Feed Isn&apos;t Enabled Yet
            </h3>
            <p
              className="text-xs leading-relaxed max-w-sm mx-auto"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              {statusMessage ||
                'Live YouTube Shorts and trending feeds will appear here once the server YouTube connection is turned on.'}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenLinkParty}
              className="h-10 px-5 rounded-full text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <Link2 size={14} /> Start Party with YouTube Link
            </button>
            <button
              type="button"
              onClick={() => void loadContent()}
              className="h-10 px-4 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        </div>
      ) : category === 'following' && !isSearchMode && prefs.followedChannels.length === 0 ? (
        /* Following Empty State */
        <div
          className="rounded-2xl border p-6 text-center space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto"
            style={{ backgroundColor: 'var(--rk-accent-subtle)' }}
          >
            <UserPlus size={22} style={{ color: 'var(--rk-accent)' }} />
          </div>
          <div className="space-y-1">
            <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
              No followed creators yet
            </div>
            <p className="text-xs max-w-xs mx-auto leading-relaxed" style={{ color: 'var(--rk-text-secondary)' }}>
              Tap <strong>Follow</strong> on any video or inside the player to keep up with your favorite channels right here.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSelectCategory('for_you')}
            className="h-9 px-5 rounded-full text-xs font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Explore For You
          </button>
        </div>
      ) : error ? (
        /* Error State */
        <div
          className="rounded-2xl border p-6 text-center space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <Youtube size={28} className="mx-auto text-red-400" />
          <div className="space-y-1">
            <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
              Couldn&apos;t load videos
            </div>
            <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
              {error}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadContent()}
            className="h-9 px-4 rounded-full text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            <RefreshCw size={13} /> Try Again
          </button>
        </div>
      ) : items.length === 0 ? (
        /* Empty Results State */
        <div
          className="rounded-2xl border p-6 text-center space-y-3"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <Sparkles size={28} className="mx-auto" style={{ color: 'var(--rk-text-muted)' }} />
          <div className="space-y-1">
            <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
              No videos matched
            </div>
            <p className="text-xs max-w-xs mx-auto" style={{ color: 'var(--rk-text-secondary)' }}>
              {category === 'following' && feedMode === 'shorts'
                ? 'None of your followed channels posted recent Shorts — switch to Videos.'
                : isSearchMode
                  ? 'Try a different keyword or switch off Shorts only.'
                  : 'Try switching language to All langs or picking a different topic.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {category === 'following' && feedMode === 'shorts' ? (
              <button
                type="button"
                onClick={() => setFeedMode('all')}
                className="h-9 px-4 rounded-full text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                Show Videos
              </button>
            ) : isSearchMode && shortsOnlySearch ? (
              <button
                type="button"
                onClick={() => setShortsOnlySearch(false)}
                className="h-9 px-4 rounded-full text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                Show All Videos
              </button>
            ) : (
              <button
                type="button"
                onClick={handleOpenTuneModal}
                className="h-9 px-4 rounded-full text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                Tune Interests
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadContent()}
              className="h-9 px-4 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>
      ) : useShortsGrid ? (
        /* 2-Column Vertical 9:16 Shorts Grid */
        <div className="grid grid-cols-2 gap-3">
          {items.map((video, idx) => {
            const isFollowed = Boolean(video.channelId && followedIdSet.has(video.channelId));
            return (
              <div
                key={video.videoId}
                className="group relative aspect-[9/16] rounded-2xl overflow-hidden border bg-black"
                style={{ borderColor: 'var(--rk-border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => handleOpenVideo(idx)}
                  className="absolute inset-0 w-full h-full cursor-pointer text-left"
                >
                  {video.thumbnailUrl ? (
                    <img
                      src={video.thumbnailUrl}
                      alt={video.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : null}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/10" />

                  {video.durationLabel ? (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-bold text-white">
                      {video.durationLabel}
                    </span>
                  ) : null}

                  <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 backdrop-blur-xs border border-white/25 flex items-center justify-center text-white opacity-90 group-hover:opacity-100 transition-opacity">
                    <Play size={18} className="ml-0.5 fill-white" />
                  </span>

                  <div className="absolute inset-x-0 bottom-0 p-2.5 pr-9 space-y-1">
                    <div className="text-xs font-bold text-white leading-snug line-clamp-2 drop-shadow">
                      {video.title}
                    </div>
                    <div className="text-[10px] text-white/80 truncate flex items-center gap-1">
                      {isFollowed ? <Check size={10} className="text-emerald-400 shrink-0" /> : null}
                      <span className="truncate">
                        {video.channelTitle}
                        {video.viewCountLabel ? ` · ${video.viewCountLabel}` : ''}
                      </span>
                    </div>
                  </div>
                </button>

                {/* Quick Actions Overlay */}
                <div className="absolute top-2 right-2 flex flex-col gap-1.5 z-10">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleWatchTogetherClick(video);
                    }}
                    title="Watch Together"
                    aria-label="Watch Together"
                    className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-xs border border-white/20 flex items-center justify-center text-white cursor-pointer"
                  >
                    <Users size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShareVideo(video);
                    }}
                    title="Send to Chat"
                    aria-label="Send to Chat"
                    className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-xs border border-white/20 flex items-center justify-center text-white cursor-pointer"
                  >
                    <Send size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDismissVideo(video);
                    }}
                    title="Not interested"
                    aria-label="Not interested"
                    className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-xs border border-white/20 flex items-center justify-center text-white/80 cursor-pointer"
                  >
                    <EyeOff size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Widescreen 16:9 Video Cards */
        <div className="space-y-3.5">
          {items.map((video, idx) => {
            const isFollowed = Boolean(video.channelId && followedIdSet.has(video.channelId));
            return (
              <article
                key={video.videoId}
                className="rounded-2xl border overflow-hidden"
                style={{
                  backgroundColor: 'var(--rk-surface)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => handleOpenVideo(idx)}
                  className="relative block w-full aspect-video bg-black cursor-pointer group overflow-hidden"
                >
                  {video.thumbnailUrl ? (
                    <img
                      src={video.thumbnailUrl}
                      alt={video.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  ) : null}
                  <div className="absolute inset-0 bg-black/15 group-hover:bg-black/25 transition-colors" />
                  <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-black/65 border border-white/30 flex items-center justify-center text-white">
                    <Play size={22} className="ml-0.5 fill-white" />
                  </span>
                  {video.durationLabel ? (
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/80 text-[11px] font-bold text-white">
                      {video.durationLabel}
                    </span>
                  ) : null}
                </button>

                <div className="p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1 flex-1">
                      <h3
                        className="font-bold text-sm leading-snug line-clamp-2 cursor-pointer"
                        style={{ color: 'var(--rk-text)' }}
                        onClick={() => handleOpenVideo(idx)}
                      >
                        {video.title}
                      </h3>
                      <div className="text-xs truncate" style={{ color: 'var(--rk-text-muted)' }}>
                        {video.channelTitle}
                        {video.viewCountLabel ? ` · ${video.viewCountLabel}` : ''}
                      </div>
                    </div>

                    {video.channelId ? (
                      <button
                        type="button"
                        onClick={() => handleToggleFollow(video)}
                        className="h-7 px-2.5 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                        style={{
                          backgroundColor: isFollowed ? 'rgba(16, 185, 129, 0.14)' : 'var(--rk-surface-secondary)',
                          borderColor: isFollowed ? 'rgba(16, 185, 129, 0.45)' : 'var(--rk-border-subtle)',
                          color: isFollowed ? '#10B981' : 'var(--rk-text-secondary)',
                        }}
                      >
                        {isFollowed ? <Check size={11} /> : <UserPlus size={11} />}
                        {isFollowed ? 'Following' : 'Follow'}
                      </button>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleWatchTogetherClick(video)}
                      className="h-8 px-3.5 rounded-full text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      style={{ backgroundColor: 'var(--rk-accent)' }}
                    >
                      <Users size={12} /> Watch Together
                    </button>
                    <button
                      type="button"
                      onClick={() => setShareVideo(video)}
                      className="h-8 px-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                        color: 'var(--rk-text-secondary)',
                      }}
                    >
                      <Send size={12} /> Send
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDismissVideo(video)}
                      title="Not interested"
                      aria-label="Not interested"
                      className="w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer border ml-auto"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                        color: 'var(--rk-text-muted)',
                      }}
                    >
                      <EyeOff size={13} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Refresh button */}
      {!loading && configured && !error && items.length > 0 ? (
        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            onClick={() => void loadContent()}
            className="h-8 px-4 rounded-full border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border-subtle)',
              color: 'var(--rk-text-muted)',
            }}
          >
            <RefreshCw size={12} /> Refresh Feed
          </button>
        </div>
      ) : null}

      {/* Fullscreen Player Modal */}
      {activePlayerVideo ? (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Top Bar */}
          <div
            className="flex items-center justify-between gap-2.5 px-4 py-3 border-b border-white/10 shrink-0"
            style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-white truncate">
                {activePlayerVideo.title}
              </div>
              <div className="text-[11px] text-white/65 truncate">
                {activePlayerVideo.channelTitle}
                {activePlayerVideo.viewCountLabel ? ` · ${activePlayerVideo.viewCountLabel}` : ''}
                {activePlayerIndex !== null ? ` · ${activePlayerIndex + 1} / ${items.length}` : ''}
              </div>
            </div>

            {activePlayerVideo.channelId ? (
              <button
                type="button"
                onClick={() => handleToggleFollow(activePlayerVideo)}
                className="h-8 px-3 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                style={{
                  backgroundColor: followedIdSet.has(activePlayerVideo.channelId)
                    ? 'rgba(16, 185, 129, 0.25)'
                    : 'rgba(255, 255, 255, 0.14)',
                  color: followedIdSet.has(activePlayerVideo.channelId) ? '#6EE7B7' : '#FFFFFF',
                }}
              >
                {followedIdSet.has(activePlayerVideo.channelId) ? (
                  <>
                    <Check size={13} /> Following
                  </>
                ) : (
                  <>
                    <UserPlus size={13} /> Follow
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setActivePlayerIndex(null)}
              aria-label="Close player"
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>

          {/* Embedded YouTube Player */}
          <div className="flex-1 min-h-0 flex items-center justify-center px-2 sm:px-6 py-3 relative">
            <div
              className={
                activePlayerVideo.isShort || useShortsGrid
                  ? 'h-full max-h-[72vh] aspect-[9/16] max-w-full rounded-2xl overflow-hidden bg-black border border-white/10 shadow-2xl'
                  : 'w-full max-w-4xl aspect-video max-h-[70vh] rounded-2xl overflow-hidden bg-black border border-white/10 shadow-2xl'
              }
            >
              <iframe
                key={activePlayerVideo.videoId}
                src={getEmbedUrl(activePlayerVideo.videoId)}
                title={activePlayerVideo.title}
                className="w-full h-full border-0"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </div>

            {canGoPrev ? (
              <button
                type="button"
                onClick={handlePlayerPrev}
                aria-label="Previous video"
                className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center text-white cursor-pointer"
              >
                <ChevronLeft size={20} />
              </button>
            ) : null}
            {canGoNext ? (
              <button
                type="button"
                onClick={handlePlayerNext}
                aria-label="Next video"
                className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center text-white cursor-pointer"
              >
                <ChevronRight size={20} />
              </button>
            ) : null}
          </div>

          {/* Bottom Controls Bar */}
          <div
            className="px-4 pt-2 pb-4 border-t border-white/10 space-y-2.5 shrink-0"
            style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handlePlayerPrev}
                disabled={!canGoPrev}
                className="h-9 px-4 rounded-full bg-white/10 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <ChevronUp size={15} /> Prev
              </button>
              <button
                type="button"
                onClick={() => handleDismissVideo(activePlayerVideo)}
                className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white/75 inline-flex items-center gap-1 cursor-pointer"
              >
                <EyeOff size={12} /> Not interested
              </button>
              <button
                type="button"
                onClick={handlePlayerNext}
                disabled={!canGoNext}
                className="h-9 px-4 rounded-full bg-white/10 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                Next <ChevronDown size={15} />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleWatchTogetherClick(activePlayerVideo)}
                className="flex-1 h-10 rounded-full text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--rk-accent)' }}
              >
                <Users size={14} /> Watch Together
              </button>
              <button
                type="button"
                onClick={() => setShareVideo(activePlayerVideo)}
                className="h-10 px-4 rounded-full bg-white/15 hover:bg-white/25 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Send size={14} /> Send
              </button>
              <a
                href={getWatchUrl(activePlayerVideo.videoId)}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-3.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0"
                title="Open on YouTube"
                aria-label="Open on YouTube"
              >
                <ExternalLink size={14} />
                <span className="hidden sm:inline">YouTube</span>
              </a>
            </div>
          </div>
        </div>
      ) : null}

      {/* Tune Interests Modal */}
      <ModalShell
        open={tuneModalOpen}
        onClose={() => setTuneModalOpen(false)}
        title="Tune Your Feed"
      >
        <div className="p-4 space-y-5 overflow-y-auto max-h-[75vh]">
          {/* Topics */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
                Your Interests ({draftTopics.length}/8)
              </span>
              {draftTopics.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setDraftTopics([])}
                  className="text-[11px] font-bold cursor-pointer"
                  style={{ color: 'var(--rk-accent)' }}
                >
                  Clear all
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {YOUTUBE_TOPICS.map((t) => {
                const selected = draftTopics.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleToggleDraftTopic(t.id)}
                    className="h-8 px-3 rounded-full border text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--rk-accent)' : 'var(--rk-surface-secondary)',
                      borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                      color: selected ? '#FFFFFF' : 'var(--rk-text-secondary)',
                    }}
                  >
                    <span>{t.emoji}</span> {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Language & Region */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider block" style={{ color: 'var(--rk-text-muted)' }}>
                Language
              </label>
              <select
                value={draftLang}
                onChange={(e) => setDraftLang(e.target.value as YouTubeLanguage)}
                className="w-full h-10 px-3 rounded-xl border text-xs font-bold outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text)',
                }}
              >
                {YOUTUBE_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider block" style={{ color: 'var(--rk-text-muted)' }}>
                Region
              </label>
              <select
                value={draftRegion}
                onChange={(e) => setDraftRegion(e.target.value as YouTubeRegion)}
                className="w-full h-10 px-3 rounded-xl border text-xs font-bold outline-none"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                  color: 'var(--rk-text)',
                }}
              >
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Followed Channels */}
          <div className="space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider block" style={{ color: 'var(--rk-text-muted)' }}>
              Followed Channels ({prefs.followedChannels.length})
            </span>
            {prefs.followedChannels.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                Tap Follow on any video to add creators here.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {prefs.followedChannels.map((ch) => (
                  <div
                    key={ch.channelId}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border"
                    style={{
                      backgroundColor: 'var(--rk-surface-secondary)',
                      borderColor: 'var(--rk-border-subtle)',
                    }}
                  >
                    <span className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                      {ch.channelTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleFollow(ch)}
                      className="text-[11px] font-bold cursor-pointer shrink-0"
                      style={{ color: 'var(--rk-text-muted)' }}
                    >
                      Unfollow
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Reset Signals + Save */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--rk-border-subtle)' }}>
            <button
              type="button"
              onClick={handleResetSignals}
              className="h-10 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              <RotateCcw size={13} /> Reset Signals
            </button>
            <button
              type="button"
              onClick={handleSavePreferences}
              className="h-10 px-5 rounded-full text-xs font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              Save Feed
            </button>
          </div>
        </div>
      </ModalShell>

      {/* Send to Chat Modal */}
      <ModalShell
        open={Boolean(shareVideo)}
        onClose={() => {
          setShareVideo(null);
          setShareFilter('');
        }}
        title="Send to Chat"
      >
        {shareVideo ? (
          <div className="p-4 space-y-3 overflow-y-auto">
            <div
              className="flex items-center gap-3 p-2.5 rounded-xl border"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              {shareVideo.thumbnailUrl ? (
                <img
                  src={shareVideo.thumbnailUrl}
                  alt={shareVideo.title}
                  referrerPolicy="no-referrer"
                  className="w-16 h-11 rounded-lg object-cover shrink-0 bg-black"
                />
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold truncate" style={{ color: 'var(--rk-text)' }}>
                  {shareVideo.title}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--rk-text-muted)' }}>
                  {shareVideo.channelTitle}
                </div>
              </div>
            </div>

            <div
              className="flex items-center gap-2 rounded-full border px-3 h-9"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <Search size={14} style={{ color: 'var(--rk-text-muted)' }} />
              <input
                type="text"
                value={shareFilter}
                onChange={(e) => setShareFilter(e.target.value)}
                placeholder="Filter friends or groups..."
                className="flex-1 bg-transparent text-xs outline-none"
                style={{ color: 'var(--rk-text)' }}
              />
            </div>

            {friendsList.length === 0 && groupsList.length === 0 ? (
              <div className="py-6 text-center space-y-1">
                <div className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                  No matching chats
                </div>
                <div className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                  Add friends or create a group chat to share videos on Rocket.
                </div>
              </div>
            ) : (
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {friendsList.length > 0 ? (
                  <div className="space-y-1.5">
                    <div
                      className="text-[11px] font-bold uppercase tracking-wider px-1"
                      style={{ color: 'var(--rk-text-muted)' }}
                    >
                      Friends
                    </div>
                    {friendsList.map((friend) => (
                      <div
                        key={friend.uid}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          borderColor: 'var(--rk-border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <RocketAvatar uid={friend.uid} name={friend.displayName} size={34} />
                          <div className="min-w-0">
                            <div
                              className="text-xs font-bold truncate"
                              style={{ color: 'var(--rk-text)' }}
                            >
                              {friend.displayName}
                            </div>
                            <div
                              className="text-[11px] truncate"
                              style={{ color: 'var(--rk-text-muted)' }}
                            >
                              @{friend.username}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSendToFriend(friend.uid, friend.displayName)}
                          className="h-8 px-3.5 rounded-full text-xs font-bold text-white cursor-pointer shrink-0 inline-flex items-center gap-1"
                          style={{ backgroundColor: 'var(--rk-accent)' }}
                        >
                          <Send size={12} /> Send
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {groupsList.length > 0 ? (
                  <div className="space-y-1.5">
                    <div
                      className="text-[11px] font-bold uppercase tracking-wider px-1"
                      style={{ color: 'var(--rk-text-muted)' }}
                    >
                      Group Chats
                    </div>
                    {groupsList.map((group) => (
                      <div
                        key={group.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border"
                        style={{
                          backgroundColor: 'var(--rk-surface-secondary)',
                          borderColor: 'var(--rk-border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                            style={{ backgroundColor: 'var(--rk-accent-subtle)' }}
                          >
                            <Users size={14} style={{ color: 'var(--rk-accent)' }} />
                          </div>
                          <div className="min-w-0">
                            <div
                              className="text-xs font-bold truncate"
                              style={{ color: 'var(--rk-text)' }}
                            >
                              {group.name}
                            </div>
                            <div
                              className="text-[11px] truncate"
                              style={{ color: 'var(--rk-text-muted)' }}
                            >
                              {group.memberIds.length} members
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSendToGroup(group.id, group.name)}
                          className="h-8 px-3.5 rounded-full text-xs font-bold text-white cursor-pointer shrink-0 inline-flex items-center gap-1"
                          style={{ backgroundColor: 'var(--rk-accent)' }}
                        >
                          <Send size={12} /> Send
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </ModalShell>
    </div>
  );
}
