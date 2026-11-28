// Acme Stats: the fictional analytics vendor of the consent-kit demo.
//
// Served from the vendor's own origin (vendor.consent-kit.com) and run in the demo's page
// like any real tag, once the visitor accepts "Recipe statistics". It does what such tags
// do: sets a first-party visitor id cookie, keeps a localStorage key and sends a beacon to
// its own endpoint for every recipe opened. The endpoint answers 204 and stores nothing.
(function () {
  var COOKIE = '_stats_id';
  var MAX_AGE = 30 * 86400;
  var script = document.currentScript;
  var collect = new URL('/collect', script ? script.src : location.href).href;

  var match = document.cookie.match(new RegExp('(?:^|; )' + COOKIE + '=([^;]*)'));
  var id = match ? match[1] : Math.random().toString(36).slice(2, 12);
  document.cookie = COOKIE + '=' + id + '; Path=/; Max-Age=' + MAX_AGE + '; SameSite=Lax';

  function send(recipe) {
    try {
      localStorage.setItem('stats_last_recipe', recipe);
    } catch (e) {
      // storage unavailable or refused
    }
    var payload = JSON.stringify({ id: id, recipe: recipe });
    if (!(navigator.sendBeacon && navigator.sendBeacon(collect, payload))) {
      fetch(collect, { method: 'POST', body: payload, mode: 'no-cors', keepalive: true }).catch(function () {});
    }
  }

  // The notebook announces the recipe on screen; the tag counts it.
  var current = document.querySelector('[data-recipe][aria-pressed="true"]');
  send(current ? current.getAttribute('data-recipe') : 'none');
  document.addEventListener('notebook:recipe-open', function (event) {
    send(event.detail && event.detail.id ? String(event.detail.id) : 'unknown');
  });
})();
