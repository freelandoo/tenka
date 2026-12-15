export type CardRole = 'center' | 'previous' | 'next' | 'hidden';

export interface CardRoleVars {
  left: string;
  top: string;
  xPercent: number;
  yPercent: number;
  scale: number;
  rotationY: number;
  rotationZ: number;
  opacity: number;
  filter: string;
  zIndex: number;
}

const DESKTOP_ROLES: Record<Exclude<CardRole, 'hidden'>, CardRoleVars> = {
  center: {
    left: '50%',
    top: '53%',
    xPercent: -50,
    yPercent: -50,
    scale: 1,
    rotationY: 0,
    rotationZ: 0,
    opacity: 1,
    filter: 'blur(0px)',
    zIndex: 30,
  },
  previous: {
    left: '12%',
    top: '50%',
    xPercent: -50,
    yPercent: -50,
    scale: 0.6,
    rotationY: 18,
    rotationZ: -3,
    opacity: 0.72,
    filter: 'blur(2px)',
    zIndex: 15,
  },
  next: {
    left: '88%',
    top: '50%',
    xPercent: -50,
    yPercent: -50,
    scale: 0.6,
    rotationY: -18,
    rotationZ: 3,
    opacity: 0.72,
    filter: 'blur(2px)',
    zIndex: 15,
  },
};

const MOBILE_ROLES: typeof DESKTOP_ROLES = {
  center: {
    left: '50%',
    top: '43%',
    xPercent: -50,
    yPercent: -50,
    scale: 1,
    rotationY: 0,
    rotationZ: 0,
    opacity: 1,
    filter: 'blur(0px)',
    zIndex: 30,
  },
  previous: {
    left: '-6%',
    top: '45%',
    xPercent: -50,
    yPercent: -50,
    scale: 0.52,
    rotationY: 12,
    rotationZ: -2,
    opacity: 0.5,
    filter: 'blur(2px)',
    zIndex: 15,
  },
  next: {
    left: '106%',
    top: '45%',
    xPercent: -50,
    yPercent: -50,
    scale: 0.52,
    rotationY: -12,
    rotationZ: 2,
    opacity: 0.5,
    filter: 'blur(2px)',
    zIndex: 15,
  },
};

export function getRoleVars(role: CardRole, isMobile: boolean): CardRoleVars {
  const roles = isMobile ? MOBILE_ROLES : DESKTOP_ROLES;
  if (role === 'hidden') return { ...roles.center, scale: 0.44, opacity: 0, zIndex: 0 };
  return roles[role];
}

/** Resolves which showroom slot a slide occupies for a given active index. */
export function getCardRole(
  index: number,
  activeIndex: number,
  total: number,
): CardRole {
  if (index === activeIndex || total === 1) return 'center';
  if (index === (activeIndex + 1) % total) return 'next';
  if (index === (activeIndex - 1 + total) % total) return 'previous';
  return 'hidden';
}

/**
 * Role vars prepared for tweening: z-index is handled with `set()` at exact
 * timeline positions (never tweened), and x/y are reset so an interrupted
 * entrance animation can't leave a stray translation behind.
 */
export function toTweenVars(vars: CardRoleVars): Omit<CardRoleVars, 'zIndex'> & {
  x: number;
  y: number;
} {
  const { zIndex, ...rest } = vars;
  void zIndex;
  return { ...rest, x: 0, y: 0 };
}
