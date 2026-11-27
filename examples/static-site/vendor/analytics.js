// Fake third-party analytics ("Acme Analytics"). Served from the vendor origin,
// runs in the site's page like any real tag: sets a first-party visitor cookie,
// keeps a localStorage key and sends a beacon to its own collect endpoint.
(function () {
  var COOKIE = '_acme_id';
  var COOKIE_DAYS = 90;
  var script = document.currentScript;
  var collect = new URL('/collect', script.src).href;

  var match = document.cookie.match(new RegExp('(?:^|; )' + COOKIE + '=([^;]*)'));
  var id = match ? match[1] : Math.random().toString(36).slice(2, 12);
  document.cookie = COOKIE + '=' + id + '; Path=/; Max-Age=' + COOKIE_DAYS * 86400 + '; SameSite=Lax';

  try {
    localStorage.setItem('acme_last_page', location.pathname);
  } catch (e) {
    // storage unavailable or refused
  }

  var payload = JSON.stringify({ id: id, page: location.pathname });
  if (!(navigator.sendBeacon && navigator.sendBeacon(collect, payload))) {
    fetch(collect, { method: 'POST', body: payload, mode: 'no-cors', keepalive: true }).catch(function () {});
  }
})();
