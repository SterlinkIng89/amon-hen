export const iconSizes = {
  metadata: 14,
  action: 16,
  navigation: 18,
  emphasis: 20,
  large: 24,
} as const;

export type IconSize = keyof typeof iconSizes;
