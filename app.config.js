module.exports = ({ config } = {}) => {
  const baseConfig = config || require('./app.json').expo;

  const rawEnv = (
    process.env.APP_ENV ||
    process.env.EXPO_PUBLIC_APP_ENV ||
    process.env.EAS_BUILD_PROFILE ||
    'development'
  )
    .toLowerCase()
    .trim();

  const isProduction = rawEnv === 'production';

  // Android package:
  // Production -> com.kowshikreddy.rocket
  // Preview & default Development -> com.kowshikreddy.rocket.preview
  const androidPackage = isProduction
    ? 'com.kowshikreddy.rocket'
    : process.env.ANDROID_DEV_PACKAGE || 'com.kowshikreddy.rocket.preview';

  // Android googleServicesFile:
  // Production -> ./google-services.json
  // Preview & default Development -> ./google-services-preview.json
  const googleServicesFile = isProduction
    ? process.env.GOOGLE_SERVICES_PROD_JSON || process.env.GOOGLE_SERVICES_JSON || './google-services.json'
    : process.env.GOOGLE_SERVICES_PREVIEW_JSON || process.env.GOOGLE_SERVICES_DEV_JSON || './google-services-preview.json';

  const iosBundleIdentifier = isProduction
    ? 'com.kowshikreddy.rocket'
    : process.env.IOS_DEV_BUNDLE_IDENTIFIER || 'com.kowshikreddy.rocket.preview';

  return {
    ...baseConfig,
    ios: {
      ...baseConfig?.ios,
      bundleIdentifier: iosBundleIdentifier,
    },
    android: {
      ...baseConfig?.android,
      package: androidPackage,
      googleServicesFile,
    },
  };
};
