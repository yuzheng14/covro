export const readmeLocales = {
  'README.md': 'en',
  'README.zh-CN.md': 'zh-Hans',
  'README.ja.md': 'ja',
  'README.ko.md': 'ko',
} as const;

export type ReadmeLocale = (typeof readmeLocales)[keyof typeof readmeLocales];
