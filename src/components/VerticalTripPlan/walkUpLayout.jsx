// Sizes shared by the walk-up screens on the shared tablet and the large shared screen.
import { Global } from '@emotion/react';
import { useLayoutEffect } from 'react';
import { isTabletKiosk } from '../../models/kiosk-layout';

// Screens at least this wide (the shared tablet and the large shared screen)
// get bigger text, buttons and spacing. Phone width keeps the compact sizes.
const BIG_SCREEN_MIN_WIDTH = 700;

// Height of the on-screen keyboard while this form is open on a large screen.
export const BIG_KEYBOARD_HEIGHT = 410;

const COMPACT = {
  big: false,
  heading: undefined,
  title: undefined,
  body: '20px',
  label: '20px',
  hint: '18px',
  error: 'lg',
  button: '20px',
  buttonH: isTabletKiosk ? '56px' : '64px',
  input: '20px',
  inputH: isTabletKiosk ? '56px' : '64px',
  gap: 4,
  fieldGap: 4,
  rowGap: 2,
  close: isTabletKiosk ? '56px' : '64px',
  chooseH: isTabletKiosk ? '56px' : '64px',
  maxW: '560px',
};

const TABLET_BIG = {
  big: true,
  heading: '46px',
  title: '38px',
  body: '30px',
  label: '30px',
  hint: '26px',
  error: '28px',
  button: '32px',
  buttonH: '90px',
  input: '32px',
  inputH: '84px',
  gap: 6,
  fieldGap: 6,
  rowGap: 5,
  close: '96px',
  chooseH: '160px',
  imageH: '230px',
  maxW: '720px',
};

const LARGE_BIG = {
  big: true,
  heading: '64px',
  title: '48px',
  body: '34px',
  label: '34px',
  hint: '28px',
  error: '32px',
  button: '36px',
  buttonH: '128px',
  input: '36px',
  inputH: '112px',
  gap: 10,
  fieldGap: 8,
  rowGap: 6,
  close: '104px',
  chooseH: '230px',
  imageH: '340px',
  maxW: '900px',
};

// Read when a screen draws, so it follows the window the form opens in.
export const getSizes = () => {
  if (typeof window === 'undefined' || window.innerWidth < BIG_SCREEN_MIN_WIDTH) return COMPACT;
  return isTabletKiosk ? TABLET_BIG : LARGE_BIG;
};

// Where a form sits on a big screen: it covers the whole screen (above the
// on-screen keyboard when there is one). The top padding is the same on every
// screen, so the heading stays in the same place.
export const bigFormProps = (bannerHeight, aboveKeyboard) => ({
  position: 'fixed',
  top: `${bannerHeight}px`,
  left: 0,
  right: 0,
  bottom: aboveKeyboard ? `${BIG_KEYBOARD_HEIGHT}px` : 0,
  transform: 'none',
  w: '100%',
  h: 'auto',
  paddingX: '48px',
  paddingTop: `${isTabletKiosk ? 48 : 72}px`,
  paddingBottom: '24px',
  alignItems: 'flex-start',
  justifyContent: 'center',
  overflowY: 'auto',
  borderRadius: 0,
});

// Makes the on-screen keyboard taller, with larger keys, while a form is open
// on a large screen.
export const BigKeyboardStyles = () => (
  <Global
    styles={{
      '[data-test-id="keyboard"]': { height: `${BIG_KEYBOARD_HEIGHT}px !important` },
      '[data-test-id="keyboard"] > div:last-of-type': { maxWidth: '1000px !important' },
      '[data-test-id="keyboard"] .hg-theme-default': { fontSize: '30px' },
      '[data-test-id="keyboard"] .hg-button': { height: '64px !important' },
      '[data-test-id="keyboard"] .hg-row': { marginBottom: '8px !important' },
    }}
  />
);

// At or below this visible height the footer buttons and spacing shrink so
// the body keeps room to scroll.
export const COMPACT_MAX_HEIGHT = 800;

// Every open form shares one set of listeners and one set of numbers on the
// page root, so one form closing never clears what another still needs.
let openForms = 0;
let stopWatching = null;

// Under this visible height a focused text field gets most of the room: the
// footer is capped lower so the field stays on screen.
export const TYPING_MAX_HEIGHT = 340;

const isField = el => !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !!el.closest && !!el.closest('.walkup-dialog');

// Scrolls the body of the form (never the page behind it) so the field is in view.
const revealField = (field, center) => {
  const body = field.closest('.walkup-scroll');
  if (!body) {
    if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: center ? 'center' : 'nearest' });
    return;
  }
  const box = body.getBoundingClientRect();
  const rect = field.getBoundingClientRect();
  let delta = 0;
  if (center) delta = (rect.top + rect.bottom) / 2 - (box.top + box.bottom) / 2;
  else if (rect.bottom > box.bottom) delta = rect.bottom - box.bottom;
  else if (rect.top < box.top) delta = rect.top - box.top;
  if (delta !== 0) body.scrollTop += delta;
};

const watchVisibleHeight = () => {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const currentHeight = () => (viewport ? viewport.height : window.innerHeight);
  let lastHeight = currentHeight();
  // The cap is only needed when the buttons would take most of the visible
  // height (about 70 percent or more); a short footer already leaves room.
  const setTyping = field => {
    const footer = field && field.closest('.walkup-dialog').querySelector('.walkup-footer');
    const height = currentHeight();
    const needed = !!footer && height < TYPING_MAX_HEIGHT && footer.scrollHeight > height * 0.7;
    root.classList.toggle('walkup-typing', needed);
  };
  const update = () => {
    if (viewport) {
      root.style.setProperty('--walkup-viewport-height', `${viewport.height}px`);
      root.style.setProperty('--walkup-viewport-top', `${viewport.offsetTop}px`);
    }
    root.classList.toggle('walkup-compact', currentHeight() <= COMPACT_MAX_HEIGHT);
    setTyping(isField(document.activeElement) ? document.activeElement : null);
  };
  // Only a real change in height (the keyboard opening or closing) moves the
  // field. Panning the visual viewport does not, or it would fight the person.
  const onResize = () => {
    update();
    const height = currentHeight();
    if (Math.abs(height - lastHeight) <= 1) return;
    lastHeight = height;
    const active = document.activeElement;
    if (isField(active)) revealField(active, true);
  };
  const onFocus = event => {
    if (!isField(event.target)) return;
    setTyping(event.target);
    revealField(event.target, false);
  };
  const onBlur = event => setTyping(isField(event.relatedTarget) ? event.relatedTarget : null);
  update();
  const source = viewport || window;
  source.addEventListener('resize', onResize);
  if (viewport) viewport.addEventListener('scroll', update);
  document.addEventListener('focusin', onFocus);
  document.addEventListener('focusout', onBlur);
  return () => {
    source.removeEventListener('resize', onResize);
    if (viewport) viewport.removeEventListener('scroll', update);
    document.removeEventListener('focusin', onFocus);
    document.removeEventListener('focusout', onBlur);
    root.style.removeProperty('--walkup-viewport-height');
    root.style.removeProperty('--walkup-viewport-top');
    root.classList.remove('walkup-compact');
    root.classList.remove('walkup-typing');
  };
};

// Keep the dialog within the part of the screen above the device keyboard.
export const useVisualViewport = isOpen => {
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    if (openForms === 0) stopWatching = watchVisibleHeight();
    openForms += 1;
    return () => {
      openForms -= 1;
      if (openForms === 0 && stopWatching) {
        stopWatching();
        stopWatching = null;
      }
    };
  }, [isOpen]);
};

export const WalkUpLayoutStyles = () => (
  <Global styles={{
    ':root': { '--walkup-fallback-height': '100vh', '@supports (height: 100dvh)': { '--walkup-fallback-height': '100dvh' } },
    '.walkup-footer': {
      maxHeight: 'calc(var(--walkup-viewport-height, var(--walkup-fallback-height, 100vh)) * 0.85)',
      overflowY: 'auto',
    },
    '.walkup-typing .walkup-footer': {
      maxHeight: 'calc(var(--walkup-viewport-height, var(--walkup-fallback-height, 100vh)) * 0.45)',
    },
    '.walkup-compact .walkup-close': { minHeight: '56px !important', minWidth: '56px !important' },
    '.walkup-compact .walkup-footer': { paddingTop: '4px', paddingBottom: '8px' },
    '.walkup-compact .walkup-footer > div': { gap: '4px !important' },
    '.walkup-compact .walkup-footer button': { minHeight: '56px !important', paddingTop: '4px', paddingBottom: '4px' },
    '.walkup-compact .walkup-footer > div > :not(style) ~ :not(style)': { marginTop: '0 !important' },
  }} />
);
