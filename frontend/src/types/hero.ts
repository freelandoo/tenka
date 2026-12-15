export interface TenkaHeroSlide {
  id: string;
  order: number;
  division: 'games' | 'multimidia' | 'desenvolvimento' | 'innovation';

  navLabel: string;
  eyebrow: string;
  headline: string;
  description: string;

  backgroundColor: string;
  accentColor: string;
  placeholderColor: string;
  textColor: string;

  imageUrl: string | null;
  imageAlt: string;

  ctaLabel: string;
  ctaHref: string;

  isActive: boolean;
}

export type TenkaDivision = TenkaHeroSlide['division'];
