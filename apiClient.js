/**
 * Shared API client.
 *
 * Keeps the signed session token in localStorage and attaches it as a Bearer
 * header to every same-origin /api request. Existing page code can keep using
 * plain fetch() without any changes.
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'knowASpotToken';
  var localPreview = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && ['5500','5501'].includes(location.port);
  window.yatrikaApi = location.protocol === 'file:' ? 'http://localhost:3000/api'
    : localPreview ? location.protocol + '//' + location.hostname + ':3000/api' : location.origin + '/api';
  var nativeFetch = window.fetch.bind(window);

  function getAuthToken() {
    try { return localStorage.getItem(TOKEN_KEY); }
    catch (_) { return null; } // Public searches also work when browser storage is blocked.
  }

  function setAuthToken(token) {
    if (!token || token!==getAuthToken()) {
      localStorage.removeItem('yatrika-offline');
      for (const key of Object.keys(localStorage)) if (key.startsWith('saved-trip-')) localStorage.removeItem(key);
    }
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem('currentUser');
    }
  }

  // Other tabs share the token but each has its own transient user pointer.
  window.addEventListener('storage', function (event) {
    if (event.storageArea !== localStorage || (event.key !== TOKEN_KEY && event.key !== null)) return;
    sessionStorage.removeItem('currentUser');
    window.dispatchEvent(new Event('yatrika-session-change'));
  });

  window.getAuthToken = getAuthToken;
  window.setAuthToken = setAuthToken;

  window.fetch = function (input, init) {
    init = init || {};
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var target = new URL(url, location.href);
    if (target.origin !== new URL(window.yatrikaApi).origin || !target.pathname.startsWith('/api/')) return nativeFetch(input, init);
    if (/^\/api\/auth\/(signup|login|recovery)(\/|$)/.test(target.pathname)) return nativeFetch(input, init);

    var token = getAuthToken();
    var options = init;
    if (token) {
      var headers = new Headers(init.headers || (typeof input !== 'string' && input.headers) || {});
      if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);
      options = Object.assign({}, init, { headers: headers });
    }

    return nativeFetch(input, options).then(function (response) {
      if (response.status === 401 && token && token === getAuthToken() &&
          options.headers.get('Authorization') === 'Bearer ' + token) setAuthToken(null);
      return response;
    });
  };
})();
