import React, { useEffect, useRef, useState } from 'react';
import { Home, MessageCircle, PlayCircle, Plus, Sparkles, User, Users } from 'lucide-react';
import { RocketProvider, useRocket } from './store';
import { TogetherProvider, useTogether } from './together-client';
import { initPushNotifications, setPushHandlers } from './push';
import { TabId } from './types';
import { HomeScreen } from './screens/HomeScreen';
import { TogetherScreen } from './screens/TogetherScreen';
import { CreatePostScreen } from './screens/CreatePostScreen';
import { ChatsScreen } from './screens/ChatsScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { FriendsScreen } from './screens/FriendsScreen';
import { UserProfileScreen } from './screens/UserProfileScreen';
import { AuthScreen } from './screens/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CallOverlay } from './components/CallOverlay';
import { MessageNotificationBanner } from './components/MessageNotificationBanner';
import { OfflineIndicator } from './components/PWAUI';
import { AppLockScreen } from './components/AppLockScreen';
import { checkCurrentAccountLocked } from './admin-api';
import { checkAdminAppLockReset, isAppLockEnabled, syncAppLockToServer } from './app-lock';
import { RocketBrand } from './components/ui';

function RocketShell() {
  const {
    authReady,
    currentUser,
    signedIn,
    toastMessage,
    messageNotification,
    showToast,
    triggerMessageNotification,
    dismissMessageNotification,
    incomingRequestIds,
    totalUnreadChats,
    openOrCreateConversation,
    signOut,
  } = useRocket();
  const {
    activeRoom,
    incomingInvite,
    joinRoom,
    dismissInvite,
    activeGame,
    incomingGameInvite,
    joinGame,
    dismissGameInvite,
    openIncomingCallFromPush,
    activeCall,
    isCallMinimized,
    minimizeCall,
    isIncomingCallExpanded,
    collapseIncomingCall,
    leaveRoom,
    leaveGame,
  } = useTogether();
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [showFriends, setShowFriends] = useState(false);
  const [viewingUserUid, setViewingUserUid] = useState<string | null>(null);
  const [pendingChat, setPendingChat] = useState<{ id: string; isGroup: boolean } | null>(null);
  const [chatThreadOpen, setChatThreadOpen] = useState(false);
  const [homeOverlayOpen, setHomeOverlayOpen] = useState(false);
  const [appLocked, setAppLocked] = useState(() => isAppLockEnabled());
  const hiddenAtRef = useRef<number | null>(null);
  const activeChatRef = useRef<{ id: string; isGroup: boolean } | null>(null);
  const chatBackHandlerRef = useRef<(() => boolean) | null>(null);
  const homeBackHandlerRef = useRef<(() => boolean) | null>(null);
  const backHandlerImplRef = useRef<() => boolean>(() => false);

  // Re-lock after leaving Rocket for >8s (skips brief system pickers like Gallery) and support "Lock now"
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;
      if (hiddenAt && Date.now() - hiddenAt >= 8000 && isAppLockEnabled()) {
        setAppLocked(true);
      }
    };
    const onLockNow = () => {
      if (isAppLockEnabled()) {
        setAppLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('rocket-lock-now', onLockNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('rocket-lock-now', onLockNow);
    };
  }, []);

  // Keep server-side App Lock status synced (never sends PIN) and honor remote admin resets
  useEffect(() => {
    if (!signedIn || !currentUser.uid) return;
    if (!isAppLockEnabled()) return;
    void (async () => {
      const check = await checkAdminAppLockReset();
      if (check.wasReset) {
        setAppLocked(false);
        showToast('Your App Lock was reset by the admin');
        return;
      }
      await syncAppLockToServer({
        displayName: currentUser.displayName,
        username: currentUser.username,
      });
    })();
  }, [signedIn, currentUser.uid, currentUser.displayName, currentUser.username, showToast]);

  // Immediately enforce admin account locks on load, focus, and periodically
  useEffect(() => {
    if (!signedIn || !currentUser.uid) return;
    let active = true;
    const verifyNotLocked = async () => {
      const res = await checkCurrentAccountLocked();
      if (!active || !res.locked) return;
      void signOut();
      showToast(
        res.reason ||
          'Your account has been locked by the app admin. Contact rocketapp.contact@gmail.com for help.',
      );
    };
    void verifyNotLocked();
    const onFocus = () => {
      void verifyNotLocked();
    };
    const interval = window.setInterval(() => {
      void verifyNotLocked();
    }, 60_000);
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [signedIn, currentUser.uid, signOut, showToast]);

  useEffect(() => {
    const openChatFromNotification = ({ chatId, isGroup }: { chatId: string; isGroup: boolean }) => {
      const exitFs = (window as unknown as { __rocketExitPlayerFullscreen?: () => boolean })
        .__rocketExitPlayerFullscreen;
      if (typeof exitFs === 'function') exitFs();
      dismissMessageNotification();
      setShowFriends(false);
      setViewingUserUid(null);
      setPendingChat({ id: chatId, isGroup });
      setActiveTab('chats');
    };
    setPushHandlers({
      getActiveChat: () => activeChatRef.current,
      onOpenChat: openChatFromNotification,
      onIncomingMessagePush: (payload) => {
        triggerMessageNotification(payload);
      },
      onOpenIncomingCall: (payload) => {
        openIncomingCallFromPush(payload);
      },
      onForegroundToast: (msg) => {
        showToast(msg);
      },
    });
    return () => setPushHandlers(null);
  }, [dismissMessageNotification, openIncomingCallFromPush, showToast, triggerMessageNotification]);

  useEffect(() => {
    if (!signedIn || !currentUser.uid) return;
    void initPushNotifications(currentUser.uid);
  }, [signedIn, currentUser.uid]);

  const hideBottomBar =
    (activeTab === 'chats' && !showFriends && !viewingUserUid && chatThreadOpen) ||
    (activeTab === 'together' && !showFriends && !viewingUserUid && Boolean(activeRoom || activeGame));

  // If a user joins a watch party or game via deep link or invite, open the Together tab automatically
  useEffect(() => {
    if (activeRoom || activeGame) {
      setShowFriends(false);
      setViewingUserUid(null);
      setActiveTab('together');
    }
  }, [activeRoom, activeGame]);

  // Step-by-step Back navigation handler (Android hardware/gesture Back + browser/PWA popstate)
  backHandlerImplRef.current = () => {
    if (activeCall?.status === 'incoming' && isIncomingCallExpanded) {
      collapseIncomingCall();
      return true;
    }
    if (
      activeCall &&
      (activeCall.status === 'outgoing' ||
        activeCall.status === 'connecting' ||
        activeCall.status === 'connected') &&
      !isCallMinimized
    ) {
      minimizeCall();
      return true;
    }
    if (viewingUserUid) {
      setViewingUserUid(null);
      return true;
    }
    if (showFriends) {
      setShowFriends(false);
      return true;
    }
    if (activeTab === 'home' && homeBackHandlerRef.current?.()) {
      return true;
    }
    if (activeTab === 'chats' && chatBackHandlerRef.current?.()) {
      return true;
    }
    if (activeTab === 'together' && activeGame) {
      leaveGame();
      return true;
    }
    if (activeTab === 'together' && activeRoom) {
      const exitFs = (window as unknown as { __rocketExitPlayerFullscreen?: () => boolean })
        .__rocketExitPlayerFullscreen;
      if (typeof exitFs === 'function' && exitFs()) {
        return true;
      }
      leaveRoom();
      return true;
    }
    if (activeTab !== 'home') {
      setActiveTab('home');
      return true;
    }
    return false;
  };

  useEffect(() => {
    const win = window as unknown as { __rocketHandleBack?: () => boolean };
    win.__rocketHandleBack = () => backHandlerImplRef.current();
    return () => {
      if (win.__rocketHandleBack) delete win.__rocketHandleBack;
    };
  }, []);

  // Push a lightweight sentinel entry in browser/PWA history whenever not on Home root
  const hasBackStep =
    Boolean(viewingUserUid) ||
    showFriends ||
    chatThreadOpen ||
    homeOverlayOpen ||
    activeTab !== 'home' ||
    Boolean(activeCall?.status === 'incoming' && isIncomingCallExpanded) ||
    Boolean(
      activeCall &&
        (activeCall.status === 'outgoing' ||
          activeCall.status === 'connecting' ||
          activeCall.status === 'connected') &&
        !isCallMinimized,
    ) ||
    Boolean(activeRoom) ||
    Boolean(activeGame);

  useEffect(() => {
    if (!signedIn) return;
    if (hasBackStep && !window.history.state?.rocketBackGuard) {
      window.history.pushState({ rocketBackGuard: true }, '');
    }
  }, [signedIn, hasBackStep]);

  useEffect(() => {
    if (!signedIn) return;
    const onPopState = () => {
      const handled = backHandlerImplRef.current();
      if (handled) {
        window.history.pushState({ rocketBackGuard: true }, '');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [signedIn]);

  if (!authReady) {
    return (
      <div
        className="min-h-screen w-full flex flex-col items-center justify-center gap-4"
        style={{ backgroundColor: 'var(--rk-bg)' }}
      >
        <RocketBrand showSpark />
        <p className="text-xs font-semibold animate-pulse" style={{ color: 'var(--rk-text-secondary)' }}>
          Connecting to your orbit...
        </p>
      </div>
    );
  }

  if (!signedIn) {
    return <AuthScreen />;
  }

  if (appLocked) {
    return (
      <AppLockScreen
        mode="unlock"
        userName={currentUser.displayName}
        username={currentUser.username}
        onSuccess={() => setAppLocked(false)}
        onAdminReset={() => {
          setAppLocked(false);
          showToast('Your App Lock was reset by the admin');
        }}
      />
    );
  }

  const handleOpenDirectChat = (uid: string) => {
    const convId = openOrCreateConversation(uid);
    setShowFriends(false);
    setViewingUserUid(null);
    setPendingChat({ id: convId, isGroup: false });
    setActiveTab('chats');
  };

  const handleViewUserProfile = (uid: string) => {
    if (uid === currentUser.uid) {
      setViewingUserUid(null);
      setShowFriends(false);
      setActiveTab('profile');
      return;
    }
    setViewingUserUid(uid);
  };

  const handleJoinPartyFromChat = (roomId: string, code: string) => {
    joinRoom({ roomId, code });
    setShowFriends(false);
    setViewingUserUid(null);
    setActiveTab('together');
  };

  return (
    <div className="rk-app-shell min-h-screen w-full max-w-full overflow-x-hidden flex justify-center">
      {/* Centered Responsive Orbit Column */}
      <main
        className="w-full max-w-[540px] min-w-0 min-h-screen relative overflow-x-hidden sm:border-x"
        style={{
          borderColor: 'var(--rk-border-subtle)',
          paddingTop: activeCall && isCallMinimized ? '36px' : undefined,
        }}
      >
        {/* Live 1-on-1 Voice & Video Calls */}
        <CallOverlay inChatsTab={activeTab === 'chats' && !showFriends && !viewingUserUid} />

        {/* Offline Connectivity Indicator */}
        <OfflineIndicator />

        {/* Real-time Incoming Watch Party Invite Banner */}
        {incomingInvite ? (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-[460px] rounded-2xl border p-3.5 shadow-2xl flex items-center justify-between gap-3 bg-[#111625] border-[#7052FF]/50"
            style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
          >
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#38BDF8]">
                <Sparkles size={11} /> Watch Party Invite
              </div>
              <div className="text-xs font-bold text-white truncate">
                {incomingInvite.hostName} invited you to {incomingInvite.title}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  joinRoom({ roomId: incomingInvite.roomId, code: incomingInvite.code });
                  setShowFriends(false);
                  setActiveTab('together');
                }}
                className="px-3 py-1.5 rounded-full text-xs font-bold text-white bg-[#7052FF] cursor-pointer"
              >
                Join
              </button>
              <button
                type="button"
                onClick={dismissInvite}
                className="w-7 h-7 rounded-full text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        ) : incomingGameInvite ? (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-[460px] rounded-2xl border p-3.5 shadow-2xl flex items-center justify-between gap-3 bg-[#111625] border-[#10B981]/50"
            style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
          >
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#10B981]">
                <Sparkles size={11} /> Game Invite
              </div>
              <div className="text-xs font-bold text-white truncate">
                {incomingGameInvite.hostName} challenged you to {incomingGameInvite.title}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  joinGame({ gameId: incomingGameInvite.gameId, code: incomingGameInvite.code });
                  setShowFriends(false);
                  setActiveTab('together');
                }}
                className="px-3 py-1.5 rounded-full text-xs font-bold text-white bg-[#10B981] cursor-pointer"
              >
                Play
              </button>
              <button
                type="button"
                onClick={dismissGameInvite}
                className="w-7 h-7 rounded-full text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        ) : null}

        {viewingUserUid ? (
          <UserProfileScreen
            uid={viewingUserUid}
            onBack={() => setViewingUserUid(null)}
            onStartChat={handleOpenDirectChat}
          />
        ) : showFriends ? (
          <FriendsScreen
            onBack={() => setShowFriends(false)}
            onStartChat={handleOpenDirectChat}
            onViewProfile={handleViewUserProfile}
          />
        ) : activeTab === 'home' ? (
          <HomeScreen
            onOpenChats={() => setActiveTab('chats')}
            onOpenFriends={() => setShowFriends(true)}
            onOpenCreatePost={() => setActiveTab('create')}
            onOpenDirectChat={handleOpenDirectChat}
            backHandlerRef={homeBackHandlerRef}
            onOverlayChange={setHomeOverlayOpen}
          />
        ) : activeTab === 'together' ? (
          <TogetherScreen />
        ) : activeTab === 'create' ? (
          <CreatePostScreen onDone={() => setActiveTab('home')} />
        ) : activeTab === 'chats' ? (
          <ChatsScreen
            initialActiveChat={pendingChat}
            onClearInitialChat={() => setPendingChat(null)}
            onActiveChatChange={setChatThreadOpen}
            onActiveChatTargetChange={(target) => {
              activeChatRef.current = target;
            }}
            onOpenFriends={() => setShowFriends(true)}
            onOpenProfile={() => setActiveTab('profile')}
            onJoinWatchParty={handleJoinPartyFromChat}
            backHandlerRef={chatBackHandlerRef}
          />
        ) : (
          <ProfileScreen
            onOpenFriends={() => setShowFriends(true)}
            onOpenCreatePost={() => setActiveTab('create')}
          />
        )}

        {/* Interactive In-App Message Notification Banner */}
        {messageNotification ? (
          <MessageNotificationBanner
            notification={messageNotification}
            onOpen={(n) => {
              const exitFs = (
                window as unknown as { __rocketExitPlayerFullscreen?: () => boolean }
              ).__rocketExitPlayerFullscreen;
              if (typeof exitFs === 'function') exitFs();
              dismissMessageNotification();
              setShowFriends(false);
              setViewingUserUid(null);
              setPendingChat({ id: n.chatId, isGroup: n.isGroup });
              setActiveTab('chats');
            }}
            onDismiss={dismissMessageNotification}
          />
        ) : null}

        {/* Toast Notification */}
        {toastMessage && !messageNotification ? (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full text-xs font-bold text-white shadow-xl border border-white/15 bg-[#182033]"
            style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }}
          >
            {toastMessage}
          </div>
        ) : null}

        {/* Floating Bottom Tab Bar (hidden while inside a chat thread) */}
        {!hideBottomBar ? (
        <nav
          aria-label="Primary navigation"
          className="fixed left-1/2 -translate-x-1/2 z-30 w-[94%] max-w-[500px] h-16 rounded-3xl border backdrop-blur-md flex items-center justify-around px-1.5 shadow-2xl"
          style={{
            bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
            backgroundColor: 'var(--rk-dock-bg)',
            borderColor: 'var(--rk-dock-border)',
          }}
        >
          {(
            [
              { id: 'home', label: 'Home', icon: Home },
              { id: 'together', label: 'Together', icon: PlayCircle },
              { id: 'create', label: 'Post', icon: Plus, isCenter: true },
              { id: 'friends', label: 'Find', icon: Users, isFriends: true },
              { id: 'chats', label: 'Chats', icon: MessageCircle },
              { id: 'profile', label: 'Profile', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isFriendsItem = 'isFriends' in item && item.isFriends;
            const focused = isFriendsItem
              ? showFriends && !viewingUserUid
              : !showFriends && !viewingUserUid && activeTab === item.id;

            if ('isCenter' in item && item.isCenter) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setShowFriends(false);
                    setViewingUserUid(null);
                    setActiveTab('create');
                  }}
                  aria-label="Create Post"
                  className="w-11 h-11 rounded-full shrink-0 mx-0.5 flex items-center justify-center text-white border border-white/20 shadow-lg cursor-pointer transition-transform active:scale-90"
                  style={{
                    backgroundColor: 'var(--rk-accent)',
                    boxShadow: '0 4px 16px rgba(112, 82, 255, 0.45)',
                  }}
                >
                  <Icon size={23} strokeWidth={2.5} />
                </button>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setViewingUserUid(null);
                  if (item.id === 'friends') {
                    setShowFriends(true);
                  } else {
                    setShowFriends(false);
                    setActiveTab(item.id);
                  }
                }}
                aria-label={isFriendsItem ? 'Find Friends' : item.label}
                className="flex-1 min-w-0 flex flex-col items-center justify-center h-full cursor-pointer transition-transform active:scale-90"
              >
                <span className="relative flex items-center justify-center">
                  <Icon
                    size={20}
                    style={{
                      color: focused ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                    }}
                  />
                  {isFriendsItem && incomingRequestIds.length > 0 ? (
                    <span
                      className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
                      style={{ backgroundColor: 'var(--rk-highlight)' }}
                    >
                      {incomingRequestIds.length}
                    </span>
                  ) : item.id === 'chats' && totalUnreadChats > 0 ? (
                    <span
                      className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-extrabold flex items-center justify-center"
                      style={{ backgroundColor: '#10B981', color: '#051B11' }}
                    >
                      {totalUnreadChats > 99 ? '99+' : totalUnreadChats}
                    </span>
                  ) : null}
                </span>
                <span
                  className="text-[10px] mt-0.5 truncate max-w-full"
                  style={{
                    color: focused ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                    fontWeight: focused ? 700 : 500,
                  }}
                >
                  {item.label}
                </span>
                <span
                  className="w-1 h-1 rounded-full mt-0.5"
                  style={{
                    backgroundColor: focused ? 'var(--rk-accent)' : 'transparent',
                  }}
                />
              </button>
            );
          })}
        </nav>
        ) : null}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RocketProvider>
        <TogetherProvider>
          <RocketShell />
        </TogetherProvider>
      </RocketProvider>
    </ErrorBoundary>
  );
}
