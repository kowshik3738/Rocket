import React from 'react';
import { Image, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRocketTheme } from '../hooks/useRocketTheme';
import { Radius } from '../tokens/radius';
import { SpacingScale } from '../tokens/spacing';

export interface RocketBrandProps {
  compact?: boolean;
  showSpark?: boolean;
  useAssetLogo?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Rocket Brand Mark and Logotype
 * Refined, balanced header branding with dark violet/pink aesthetic.
 */
export function RocketBrand({
  compact = false,
  showSpark = false,
  useAssetLogo = false,
  style,
}: RocketBrandProps) {
  const { colors } = useRocketTheme();

  return (
    <View style={[styles.brand, style]}>
      {useAssetLogo ? (
        <Image
          source={require('@/assets/images/rocket-logo.png')}
          style={[styles.assetLogo, compact && styles.assetLogoCompact]}
          resizeMode="cover"
        />
      ) : (
        <View
          style={[
            styles.brandMark,
            compact && styles.brandMarkCompact,
            {
              backgroundColor: colors.primaryAccentSubtle,
              borderColor: 'rgba(112, 82, 255, 0.28)',
            },
          ]}>
          <Ionicons
            name="rocket"
            size={compact ? 15 : 18}
            color={colors.primaryAccent}
          />
        </View>
      )}

      <View style={styles.textWrap}>
        <Text
          style={[
            styles.brandText,
            { color: colors.primaryText },
            compact && styles.brandTextCompact,
          ]}>
          Rocket
        </Text>
        {showSpark ? (
          <Text
            style={[
              styles.sparkMark,
              { color: colors.highlight },
            ]}>
            ✦
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm + 1,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkCompact: {
    width: 28,
    height: 28,
    borderRadius: Radius.sm,
  },
  assetLogo: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm + 1,
  },
  assetLogoCompact: {
    width: 28,
    height: 28,
    borderRadius: Radius.sm,
  },
  textWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  brandText: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  brandTextCompact: {
    fontSize: 20,
    letterSpacing: -0.4,
  },
  sparkMark: {
    fontSize: 12,
    marginLeft: 1,
  },
});
