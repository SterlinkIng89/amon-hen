import { describe, expect, it } from 'vitest';
import {
  Camera,
  ChartNoAxesCombined,
  CloudUpload,
  Gamepad2,
  HardDrive,
  History,
  LibraryBig,
  ListVideo,
  RefreshCw,
  Scissors,
  Settings2,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { iconSizes, type IconSize } from '../iconSizes';

describe('iconSizes', () => {
  it('defines the expected pixel sizes for each icon role', () => {
    const expected: Record<IconSize, number> = {
      metadata: 14,
      action: 16,
      navigation: 18,
      emphasis: 20,
      large: 24,
    };

    expect(iconSizes).toEqual(expected);
  });

  it('supports explicit named Lucide icon imports without a dynamic registry', () => {
    const icons = [
      LibraryBig,
      ChartNoAxesCombined,
      CloudUpload,
      RefreshCw,
      HardDrive,
      Gamepad2,
      ListVideo,
      Scissors,
      Camera,
      Settings2,
      SlidersHorizontal,
      History,
      Star,
    ];

    expect(icons).toHaveLength(13);
    for (const icon of icons) {
      expect(icon).toBeDefined();
    }
  });
});
