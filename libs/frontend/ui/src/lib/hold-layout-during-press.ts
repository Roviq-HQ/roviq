'use client';

import { type Ref, type RefCallback, useCallback } from 'react';

/**
 * A click lands only when the button is still under the pointer at mouse-up. Pressing a button
 * blurs the focused input, and its blur validation can add or remove an error line, moving the
 * button away before the release. So from mouse-down until the click (or the release, when no
 * click follows) every registered field keeps the height it had, apart from the one pressed.
 * Touch taps send mouse-down, mouse-up and click together, so they are covered the same way.
 */
const holdable = new Set<HTMLElement>();
let held: Array<{ element: HTMLElement; height: string }> = [];
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

function hold(event: Event): void {
  if (!(event instanceof MouseEvent) || event.button !== 0) return;
  release();
  const target = event.target instanceof Node ? event.target : null;
  // Read every height before writing any, so the page lays out once. The computed height is
  // exact and ignores transforms; it is `auto` for an element that is not rendered.
  const measured = [...holdable]
    .filter((element) => !target || !element.contains(target))
    .map((element) => ({ element, px: Number.parseFloat(getComputedStyle(element).height) }))
    .filter(({ px }) => Number.isFinite(px) && px > 0);
  held = measured.map(({ element, px }) => {
    const height = element.style.height;
    element.style.height = `${px}px`;
    return { element, height };
  });
}

function release(): void {
  if (releaseTimer !== undefined) {
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
  }
  for (const { element, height } of held) element.style.height = height;
  held = [];
}

// A release that ends no click (pressed on one element, let go on another) still lets go.
function releaseAfterThisEvent(): void {
  if (held.length === 0) return;
  releaseTimer = setTimeout(release, 0);
}

const listeners: Array<[keyof WindowEventMap, (event: Event) => void]> = [
  ['mousedown', hold],
  ['click', release],
  ['mouseup', releaseAfterThisEvent],
  ['dragend', release],
];

function register(element: HTMLElement): () => void {
  if (holdable.size === 0) {
    for (const [type, listener] of listeners) {
      window.addEventListener(type, listener, true);
    }
    window.addEventListener('blur', release);
  }
  holdable.add(element);
  return () => {
    holdable.delete(element);
    if (holdable.size > 0) return;
    release();
    for (const [type, listener] of listeners) {
      window.removeEventListener(type, listener, true);
    }
    window.removeEventListener('blur', release);
  };
}

/** A ref for a field's root element that keeps its height while a press is in progress. */
export function useHoldLayoutDuringPress<T extends HTMLElement>(ref?: Ref<T>): RefCallback<T> {
  return useCallback(
    (element: T | null) => {
      if (typeof ref === 'function') ref(element);
      else if (ref) ref.current = element;
      if (!element) return;
      const unregister = register(element);
      return () => {
        unregister();
        if (typeof ref === 'function') ref(null);
        else if (ref) ref.current = null;
      };
    },
    [ref],
  );
}
