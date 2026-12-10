import React, { useState } from 'react';
import { Home, MessageCircle, PlayCircle, Plus, User } from 'lucide-react';
import { RocketProvider, useRocket } from './store';
import { TabId } from './types';
import { HomeScreen } from './screens/HomeScreen';
import { TogetherScreen } from './screens/TogetherScreen';
import { CreatePostScreen } from './screens/CreatePostScreen';
import { ChatsScreen } from './screens/ChatsScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { FriendsScreen } from './screens/FriendsScreen';
import { AuthScreen } from './screens/AuthScreen';

function RocketShell() {
  const { signedIn, toastMessage, openOrCreateConversation } = useRocket();
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [showFriends, setShowFriends] = useState(false);
  const [pendingChat, setPendingChat] = useState<{ id: string; isGroup: boolean } | null>(null);

  if (!signedIn) {
    return <AuthScreen />;
  }

  const handleOpenDirectChat = (uid: string) => {
    const convId = openOrCreateConversation(uid);
    setShowFriends(false);
    setPendingChat({ id: convId, isGroup: false });
    setActiveTab('chats');
  };

  return (
    <div
      className="min-h-screen w-full flex justify-center"
      style={{ backgroundColor: 'var(--rk-bg)' }}
    >
      {/* Centered Responsive Orbit Column */}
      <main
        className="w-full max-w-[540px] min-h-screen relative sm:border-x"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        {showFriends ? (
          <FriendsScreen
            onBack={() => setShowFriends(false)}
            onStartChat={handleOpenDirectChat}
          />
        ) : activeTab === 'home' ? (
          <HomeScreen
            onOpenChats={() => setActiveTab('chats')}
            onOpenFriends={() => setShowFriends(true)}
            onOpenCreatePost={() => setActiveTab('create')}
            onOpenDirectChat={handleOpenDirectChat}
          />
        ) : activeTab === 'together' ? (
          <TogetherScreen />
        ) : activeTab === 'create' ? (
          <CreatePostScreen onDone={() => setActiveTab('home')} />
        ) : activeTab === 'chats' ? (
          <ChatsScreen
            initialActiveChat={pendingChat}
            onClearInitialChat={() => setPendingChat(null)}
            onOpenFriends={() => setShowFriends(true)}
            onOpenProfile={() => setActiveTab('profile')}
          />
        ) : (
          <ProfileScreen
            onOpenFriends={() => setShowFriends(true)}
            onOpenCreatePost={() => setActiveTab('create')}
          />
        )}

        {/* Toast Notification */}
        {toastMessage ? (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full text-xs font-bold text-white shadow-xl border border-white/15 bg-[#182033]">
            {toastMessage}
          </div>
        ) : null}

        {/* Floating Bottom Tab Bar (matching src/components/app-tabs.tsx) */}
        <nav
          aria-label="Primary navigation"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 w-[92%] max-w-[480px] h-16 rounded-3xl border backdrop-blur-md flex items-center justify-around px-2 shadow-2xl"
          style={{
            backgroundColor: 'var(--rk-dock-bg)',
            borderColor: 'var(--rk-dock-border)',
          }}
        >
          {(
            [
              { id: 'home', label: 'Home', icon: Home },
              { id: 'together', label: 'Together', icon: PlayCircle },
              { id: 'create', label: 'Post', icon: Plus, isCenter: true },
              { id: 'chats', label: 'Chats', icon: MessageCircle },
              { id: 'profile', label: 'Profile', icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const focused = !showFriends && activeTab === item.id;

            if ('isCenter' in item && item.isCenter) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setShowFriends(false);
                    setActiveTab('create');
                  }}
                  aria-label="Create Post"
                  className="w-11 h-11 rounded-full flex items-center justify-center text-white border border-white/20 shadow-lg cursor-pointer transition-transform active:scale-90"
                  style={{
                    backgroundColor: 'var(--rk-accent)',
                    boxShadow: '0 4px 16px rgba(112, 82, 255, 0.45)',
                  }}
                >
                  <Icon size={24} strokeWidth={2.5} />
                </button>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setShowFriends(false);
                  setActiveTab(item.id);
                }}
                aria-label={item.label}
                className="flex-1 flex flex-col items-center justify-center h-full cursor-pointer transition-transform active:scale-90"
              >
                <Icon
                  size={21}
                  style={{
                    color: focused ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                  }}
                />
                <span
                  className="text-[10px] mt-0.5"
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
      </main>
    </div>
  );
}

export default function App() {
  return (
    <RocketProvider>
      <RocketShell />
    </RocketProvider>
  );
}
