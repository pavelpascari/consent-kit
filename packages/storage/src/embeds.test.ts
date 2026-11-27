// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { syncEmbeds, type IsAccepted } from './index.ts';

function consent(...accepted: string[]) {
  const state = new Set(accepted);
  const isAccepted: IsAccepted = (category, service) => state.has(service === undefined ? category : `${category}/${service}`);
  return { state, isAccepted };
}

const PLACEHOLDER =
  '<div id="slot" data-ck-embed data-category="media" data-service="acme-video" data-src="https://player.example/embed/42?x=1&amp;y=2" data-title="Acme player">' +
  '<p id="notice">Loading this sends your IP address to Acme.</p></div>';

beforeEach(() => {
  document.body.innerHTML = PLACEHOLDER;
});

const slot = () => document.getElementById('slot') as HTMLElement;
const frame = () => slot().querySelector('iframe');

describe('syncEmbeds', () => {
  it('leaves the placeholder inert while the category or the service is not accepted', () => {
    expect(syncEmbeds(consent().isAccepted)).toEqual({ loaded: 0, unloaded: 0 });
    expect(syncEmbeds(consent('media').isAccepted)).toEqual({ loaded: 0, unloaded: 0 });
    expect(syncEmbeds(consent('media/acme-video').isAccepted)).toEqual({ loaded: 0, unloaded: 0 });
    expect(frame()).toBeNull();
    expect(slot().getAttribute('data-ck-embed')).toBe('');
  });

  it('swaps in the iframe once category and service are accepted, and hides the placeholder content', () => {
    expect(syncEmbeds(consent('media', 'media/acme-video').isAccepted)).toEqual({ loaded: 1, unloaded: 0 });
    expect(frame()?.getAttribute('src')).toBe('https://player.example/embed/42?x=1&y=2');
    expect(frame()?.title).toBe('Acme player');
    expect(slot().getAttribute('data-ck-embed')).toBe('loaded');
    expect(document.getElementById('notice')?.hidden).toBe(true);
  });

  it('is idempotent: a second call neither reloads nor duplicates the iframe', () => {
    const { isAccepted } = consent('media', 'media/acme-video');
    syncEmbeds(isAccepted);
    const first = frame();
    expect(syncEmbeds(isAccepted)).toEqual({ loaded: 0, unloaded: 0 });
    expect(frame()).toBe(first);
    expect(slot().querySelectorAll('iframe')).toHaveLength(1);
  });

  it('removes the iframe and restores the placeholder on withdrawal', () => {
    const { state, isAccepted } = consent('media', 'media/acme-video');
    syncEmbeds(isAccepted);
    state.delete('media/acme-video');
    expect(syncEmbeds(isAccepted)).toEqual({ loaded: 0, unloaded: 1 });
    expect(frame()).toBeNull();
    expect(slot().getAttribute('data-ck-embed')).toBe('');
    expect(document.getElementById('notice')?.hidden).toBe(false);
  });

  it('keeps content hidden that the page itself had hidden', () => {
    document.getElementById('notice')!.hidden = true;
    const { state, isAccepted } = consent('media', 'media/acme-video');
    syncEmbeds(isAccepted);
    state.clear();
    syncEmbeds(isAccepted);
    expect(document.getElementById('notice')?.hidden).toBe(true);
  });

  it('needs only the category when the placeholder names no service', () => {
    slot().removeAttribute('data-service');
    expect(syncEmbeds(consent('media').isAccepted).loaded).toBe(1);
  });

  it('fails closed: no category, no src, or an isAccepted that throws never loads anything', () => {
    document.body.innerHTML =
      '<div data-ck-embed data-src="https://a.example/"></div><div data-ck-embed data-category="media"></div>' + PLACEHOLDER;
    expect(syncEmbeds(() => { throw new Error('boom'); })).toEqual({ loaded: 0, unloaded: 0 });
    expect(syncEmbeds(() => true)).toEqual({ loaded: 1, unloaded: 0 });
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('only looks inside the given root', () => {
    const other = document.createElement('section');
    document.body.append(other);
    expect(syncEmbeds(() => true, other)).toEqual({ loaded: 0, unloaded: 0 });
    expect(frame()).toBeNull();
  });
});
