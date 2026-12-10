import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius } from '@/design-system/tokens/radius';
import { useRocketTheme } from '@/design-system/hooks/useRocketTheme';

type TabBarProp = NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>;
type FloatingTabBarProps = Parameters<TabBarProp>[0];

type TabConfig = {
  activeIcon: keyof typeof Ionicons.glyphMap;
  inactiveIcon: keyof typeof Ionicons.glyphMap;
  label: string;
  isCenterAction?: boolean;
};

const TAB_CONFIG: Record<string, TabConfig> = {
  index: {
    activeIcon: 'home',
    inactiveIcon: 'home-outline',
    label: 'Home',
  },
  together: {
    activeIcon: 'play-circle',
    inactiveIcon: 'play-circle-outline',
    label: 'Together',
  },
  search: {
    activeIcon: 'people',
    inactiveIcon: 'people-outline',
    label: 'Find Friends',
  },
  'create-post': {
    activeIcon: 'add',
    inactiveIcon: 'add',
    label: 'Post',
    isCenterAction: true,
  },
  chats: {
    activeIcon: 'chatbubbles',
    inactiveIcon: 'chatbubbles-outline',
    label: 'Chats',
  },
  profile: {
    activeIcon: 'person',
    inactiveIcon: 'person-outline',
    label: 'Profile',
  },
};

function AnimatedTabItem({
  config,
  isFocused,
  onPress,
  onLongPress,
}: {
  config: TabConfig;
  isFocused: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useRocketTheme();
  const scaleAnim = useMemo(() => new Animated.Value(1), []);

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.9,
      friction: 18,
      tension: 340,
      useNativeDriver: true,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      friction: 14,
      tension: 280,
      useNativeDriver: true,
    }).start();
  };

  if (config.isCenterAction) {
    return (
      <Animated.View style={[styles.centerActionWrap, { transform: [{ scale: scaleAnim }] }]}>
        <Pressable
          accessibilityHint="Create a new post in your orbit"
          accessibilityLabel="Create Post"
          accessibilityRole="button"
          onLongPress={onLongPress}
          onPress={onPress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          style={[styles.centerActionButton, { backgroundColor: colors.primaryAccent }]}>
          <Ionicons color="#FFFFFF" name={config.activeIcon} size={28} />
        </Pressable>
      </Animated.View>
    );
  }

  const iconName = isFocused ? config.activeIcon : config.inactiveIcon;
  const tintColor = isFocused ? colors.primaryAccent : colors.secondaryText;

  return (
    <Animated.View style={[styles.tabItem, { transform: [{ scale: scaleAnim }] }]}>
      <Pressable
        accessibilityLabel={`${config.label}, tab${isFocused ? ', selected' : ''}`}
        accessibilityRole="tab"
        accessibilityState={{ selected: isFocused }}
        onLongPress={onLongPress}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={styles.tabPressable}>
        <View style={styles.iconContainer}>
          <Ionicons color={tintColor} name={iconName} size={22} />
        </View>
        <Text
          numberOfLines={1}
          style={[
            styles.tabLabel,
            { color: tintColor, fontWeight: isFocused ? '700' : '500' },
          ]}>
          {config.label}
        </Text>
        {isFocused ? (
          <View style={[styles.activeDot, { backgroundColor: colors.primaryAccent }]} />
        ) : (
          <View style={styles.dotPlaceholder} />
        )}
      </Pressable>
    </Animated.View>
  );
}

function FloatingTabBar({ state, descriptors, navigation }: FloatingTabBarProps) {
  const insets = useSafeAreaInsets();
  const [isKeyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardVisible(true),
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardVisible(false),
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Gracefully dock/hide the floating tab bar when the software keyboard is active
  if (isKeyboardVisible) {
    return null;
  }

  const bottomInset = Math.max(insets.bottom, Platform.OS === 'android' ? 10 : 6);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.barContainer,
        {
          bottom: bottomInset + 8,
        },
      ]}>
      <View style={styles.floatingBar}>
        {state.routes.map((route, index) => {
          const config = TAB_CONFIG[route.name] ?? {
            activeIcon: 'ellipse' as const,
            inactiveIcon: 'ellipse-outline' as const,
            label: route.name,
          };
          const isFocused = state.index === index;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          const onLongPress = () => {
            navigation.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <AnimatedTabItem
              config={config}
              isFocused={isFocused}
              key={route.key}
              onLongPress={onLongPress}
              onPress={onPress}
            />
          );
        })}
      </View>
    </View>
  );
}

export default function AppTabs() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
      }}
      tabBar={(props) => <FloatingTabBar {...props} />}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
        }}
      />
      <Tabs.Screen
        name="together"
        options={{
          title: 'Together',
        }}
      />
      <Tabs.Screen
        name="create-post"
        options={{
          title: 'Post',
        }}
      />
      <Tabs.Screen
        name="chats"
        options={{
          title: 'Chats',
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Find Friends',
          href: null,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  barContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 1000,
  },
  floatingBar: {
    width: '92%',
    maxWidth: 480,
    height: 64,
    borderRadius: Radius.xxl,
    backgroundColor: 'rgba(17, 22, 37, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(112, 82, 255, 0.25)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    ...Platform.select({
      android: {
        elevation: 10,
      },
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.42,
        shadowRadius: 14,
      },
      default: {},
    }),
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  tabPressable: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    paddingVertical: 4,
  },
  iconContainer: {
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10,
    marginTop: 2,
    letterSpacing: -0.1,
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    marginTop: 3,
  },
  dotPlaceholder: {
    width: 4,
    height: 4,
    marginTop: 3,
  },
  centerActionWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  centerActionButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    ...Platform.select({
      android: {
        elevation: 6,
      },
      ios: {
        shadowColor: '#7052FF',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.5,
        shadowRadius: 8,
      },
      default: {},
    }),
  },
});
