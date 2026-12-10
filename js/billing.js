/* 課金ステータス共通モジュール（各アプリから読み込む）
 *
 *   Billing.enabled   … 課金バックエンドがあるホストか（GitHub Pages では false＝全機能無料のまま）
 *   Billing.me()      … { loggedIn, email, isPremium, plan, currentPeriodEnd, cancelAtPeriodEnd }
 *   Billing.checkout(), Billing.portal(), Billing.requestLogin(email), Billing.logout()
 *
 * 注意：ブラウザ側の制限は表示の切り替えにすぎません。本当に守るべき Pro 機能は
 * /api/premium/* のようにサーバー側で課金状態を確認してください。
 */
(function () {
  'use strict';
  var enabled = !/\.github\.io$/.test(location.hostname);
  var FREE = { loggedIn: false, isPremium: false, plan: 'free' };
  var cached = null;

  function request(method, path, body) {
    return fetch(path, {
      method: method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var e = new Error((data.error && data.error.message) || ('通信エラー（' + res.status + '）'));
          e.status = res.status;
          e.code = data.error && data.error.code;
          throw e;
        }
        return data;
      });
    });
  }

  function me(force) {
    if (!enabled) return Promise.resolve(Object.assign({ enabled: false }, FREE));
    if (cached && !force) return cached;
    cached = request('GET', '/api/me').then(function (d) {
      return Object.assign({ enabled: true }, d);
    }).catch(function () {
      cached = null;
      return Object.assign({ enabled: true, unreachable: true }, FREE);
    });
    return cached;
  }

  function go(path) {
    return request('POST', path).then(function (d) { location.href = d.url; return d; });
  }

  window.Billing = {
    enabled: enabled,
    me: me,
    request: request,
    checkout: function () { return go('/api/create-checkout'); },
    portal: function () { return go('/api/portal'); },
    requestLogin: function (email) { return request('POST', '/api/auth/request', { email: email }); },
    logout: function () { cached = null; return request('POST', '/api/auth/logout'); },
    formatDate: function (unix) {
      if (!unix) return '';
      var d = new Date(unix * 1000);
      return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
    },
  };
})();
