// The only script /playground/ loads up front. consent-kit itself (validator, compiler, documents)
// is fetched when the browser is idle or the visitor reaches for the editor, whichever comes first;
// until then the page shows what the build rendered for the default example.
const root = document.querySelector<HTMLElement>('[data-playground]');

if (root) {
  let started = false;
  // An example picked before the editor code arrived is applied when it does.
  let picked: string | undefined;
  const onClick = (event: Event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-example]') : null;
    if (button?.dataset.example) picked = button.dataset.example;
  };
  root.addEventListener('click', onClick);
  const start = () => {
    if (started) return;
    started = true;
    import('./client')
      .then(({ startPlayground }) => {
        root.removeEventListener('click', onClick);
        startPlayground(root, picked);
      })
      .catch((error: unknown) => {
        root.setAttribute('data-load-failed', '');
        console.error('playground: could not load', error);
      });
  };
  root.addEventListener('focusin', start, { once: true });
  root.addEventListener('pointerdown', start, { once: true });
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 1500);
}
