// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import { useVisualViewport, COMPACT_MAX_HEIGHT } from '../components/VerticalTripPlan/walkUpLayout';
import ShuttleSuccessModal from '../components/VerticalTripPlan/ShuttleSuccessModal';
import ShuttleSummonModal from '../components/VerticalTripPlan/ShuttleSummonModal';

const root = document.documentElement;
const heightVar = () => root.style.getPropertyValue('--walkup-viewport-height');

const Probe = ({ isOpen = true }) => {
  useVisualViewport(isOpen);
  return (
    <div className="walkup-dialog">
      <div className="walkup-scroll"><input aria-label="field" /></div>
    </div>
  );
};

// A visual viewport that counts its listeners.
const makeViewport = (height = 704) => {
  const target = new EventTarget();
  const live = { resize: 0, scroll: 0 };
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  target.addEventListener = (type, fn, opts) => { live[type] += 1; add(type, fn, opts); };
  target.removeEventListener = (type, fn, opts) => { live[type] -= 1; remove(type, fn, opts); };
  target.height = height;
  target.offsetTop = 0;
  target.live = live;
  return target;
};

const useViewport = viewport =>
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 1280 });
});

afterEach(() => {
  cleanup();
  delete window.visualViewport;
});

describe('visible height tracking', () => {
  test('adds each listener once and removes them all on unmount', () => {
    const viewport = makeViewport();
    useViewport(viewport);
    const { rerender, unmount } = render(<Probe />);
    rerender(<Probe />);
    expect(viewport.live).toEqual({ resize: 1, scroll: 1 });
    unmount();
    expect(viewport.live).toEqual({ resize: 0, scroll: 0 });
    expect(heightVar()).toBe('');
    expect(root.classList.contains('walkup-compact')).toBe(false);
  });

  test('removes the listeners when the form closes', () => {
    const viewport = makeViewport();
    useViewport(viewport);
    const { rerender } = render(<Probe isOpen />);
    rerender(<Probe isOpen={false} />);
    expect(viewport.live).toEqual({ resize: 0, scroll: 0 });
    expect(heightVar()).toBe('');
  });

  test('two open forms share the numbers and the first to close does not clear them', () => {
    const viewport = makeViewport(500);
    useViewport(viewport);
    const first = render(<Probe />);
    const second = render(<Probe />);
    expect(viewport.live).toEqual({ resize: 1, scroll: 1 });
    first.unmount();
    expect(heightVar()).toBe('500px');
    viewport.height = 420;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(heightVar()).toBe('420px');
    second.unmount();
    expect(heightVar()).toBe('');
    expect(viewport.live).toEqual({ resize: 0, scroll: 0 });
  });

  test('uses the compact layout from the visible height, not the window height', () => {
    const viewport = makeViewport(COMPACT_MAX_HEIGHT + 1);
    useViewport(viewport);
    window.innerHeight = 1920;
    render(<Probe />);
    expect(root.classList.contains('walkup-compact')).toBe(false);
    viewport.height = COMPACT_MAX_HEIGHT;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(root.classList.contains('walkup-compact')).toBe(true);
    viewport.height = 900;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(root.classList.contains('walkup-compact')).toBe(false);
  });

  test('without a visual viewport it follows the window and leaves the height to CSS', () => {
    window.innerHeight = 640;
    const { unmount } = render(<Probe />);
    expect(root.classList.contains('walkup-compact')).toBe(true);
    expect(heightVar()).toBe('');
    window.innerHeight = 1000;
    act(() => { fireEvent(window, new Event('resize')); });
    expect(root.classList.contains('walkup-compact')).toBe(false);
    unmount();
    const removed = vi.spyOn(window, 'removeEventListener');
    render(<Probe />).unmount();
    expect(removed.mock.calls.filter(c => c[0] === 'resize').length).toBe(1);
    removed.mockRestore();
  });

  test('brings a focused field into view', () => {
    useViewport(makeViewport());
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<Probe />);
    fireEvent.focusIn(screen.getByLabelText('field'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ block: 'nearest' });
    delete Element.prototype.scrollIntoView;
  });

  test('centers the focused field again when the keyboard resizes the screen', () => {
    const viewport = makeViewport(700);
    useViewport(viewport);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<Probe />);
    const field = screen.getByLabelText('field');
    field.focus();
    scrollIntoView.mockClear();
    viewport.height = 400;
    act(() => viewport.dispatchEvent(new Event('resize')));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ block: 'center' });
    delete Element.prototype.scrollIntoView;
  });

  test('stops watching focus when the form closes', () => {
    useViewport(makeViewport());
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { unmount } = render(<Probe />);
    unmount();
    const outside = document.body.appendChild(document.createElement('input'));
    fireEvent.focusIn(outside);
    expect(scrollIntoView).not.toHaveBeenCalled();
    outside.remove();
    delete Element.prototype.scrollIntoView;
  });
});

describe('shared forms', () => {
  const store = () => {
    const uiStore = new UIStore({});
    uiStore.ux = 'kiosk';
    return { uiStore, trip: { request: { destination: { title: 'T', address: 'A', point: { lat: 1, lng: 1 } } } } };
  };
  const wrap = ui => render(<ChakraProvider><StoreProvider store={store()}>{ui}</StoreProvider></ChakraProvider>);

  test('the success form keeps its buttons below the scroll area and keeps its roles', () => {
    useViewport(makeViewport());
    wrap(<ShuttleSuccessModal isOpen onClose={() => {}} successMessage="Done" kioskInfo={{}} timerStarted={false} secondsLeft={0} />);
    const scroll = document.querySelector('.walkup-scroll');
    const footer = document.querySelector('.walkup-footer');
    expect(scroll.contains(footer)).toBe(false);
    expect(scroll.parentElement).toBe(footer.parentElement);
    expect(screen.getByRole('button', { name: 'Close modal' })).toBeTruthy();
  });

  test('the PIN form keeps its footer inside the dialog and outside the scroll area', () => {
    useViewport(makeViewport());
    wrap(
      <ShuttleSummonModal isOpen onClose={() => {}} onSuccess={() => {}} onBack={() => {}}
        pin="" setPin={() => {}} areaCode="" setAreaCode={() => {}} phone1="" setPhone1={() => {}}
        phone2="" setPhone2={() => {}} error="" setError={() => {}} />
    );
    const dialog = document.querySelector('.walkup-dialog');
    const scroll = dialog.querySelector('.walkup-scroll');
    const footer = dialog.querySelector('.walkup-footer');
    expect(scroll.contains(footer)).toBe(false);
    expect(footer.parentElement).toBe(dialog);
    expect(scroll.parentElement).toBe(dialog);
  });

  test('the footer may scroll when it is taller than the space it has', () => {
    useViewport(makeViewport());
    wrap(<ShuttleSuccessModal isOpen onClose={() => {}} successMessage="Done" kioskInfo={{}} timerStarted={false} secondsLeft={0} />);
    const css = Array.from(document.querySelectorAll('style')).map(s => s.textContent).join('\n');
    expect(css).toMatch(/\.walkup-footer\{[^}]*max-height:[^;}]*walkup-viewport-height[^;}]*;[^}]*overflow-y:auto/);
  });
});
