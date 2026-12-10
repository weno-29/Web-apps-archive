/* Billing — ログイン状態・契約状態に応じて画面を切り替える共通スクリプト
 *
 *   <div id="account"></div>               … ここにアカウント欄を描画
 *   <script src="/shared/billing.js"></script>
 *
 *   Billing.state            { available, loggedIn, pro, email, subscription, hasBilling }
 *   Billing.ready            最初の状態取得が終わると解決する Promise
 *   Billing.loadPro()        PRO 機能のスクリプトを読み込む（契約者のみ成功）
 *   Billing.showLogin(next)  ログイン用リンクの送信ダイアログ
 *   Billing.showPaywall(f)   「PRO 機能です」ダイアログ
 *   Billing.checkout() / portal() / logout()
 *   Billing.onChange(fn)     状態が変わるたびに呼ばれる
 *
 * サーバー（/api/*）がない環境（GitHub Pages など）では available=false となり、
 * アカウント欄は表示されない。
 */
(function () {
  "use strict";

  const state = { available: false, loggedIn: false, pro: false, email: null, subscription: null, hasBilling: false };
  const listeners = [];
  let proPromise = null;

  /* ---------- API ---------- */
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* JSON 以外 */ }
    if (!res.ok || !data) {
      const err = new Error((data && data.error) || `通信エラーが発生しました (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function refresh() {
    try {
      const d = await api("/api/me");
      Object.assign(state, {
        available: true, loggedIn: !!d.loggedIn, pro: !!d.pro, email: d.email || null,
        subscription: d.subscription || null, hasBilling: !!d.hasBilling,
      });
    } catch (e) {
      state.available = false;
    }
    render();
    listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
    if (state.pro) loadPro();
    return state;
  }

  function loadPro() {
    if (window.SCPro) return Promise.resolve(true);
    if (!state.pro) return Promise.resolve(false);
    if (!proPromise) {
      proPromise = new Promise((resolve) => {
        const s = document.createElement("script");
        s.src = "/api/premium";
        s.onload = () => resolve(!!window.SCPro);
        s.onerror = () => { proPromise = null; resolve(false); };
        document.head.appendChild(s);
      });
    }
    return proPromise;
  }

  async function checkout(button) {
    if (!state.loggedIn) return showLogin("/pricing/");
    if (button) { button.disabled = true; button.dataset.label = button.textContent; button.textContent = "決済画面を準備しています…"; }
    try {
      const { url } = await api("/api/create-checkout", { method: "POST" });
      location.href = url;
    } catch (e) {
      if (button) { button.disabled = false; button.textContent = button.dataset.label; }
      if (e.status === 401) return showLogin("/pricing/");
      if (e.status === 409) return portal();
      notice(e.message, true);
    }
  }

  async function portal() {
    try {
      const { url } = await api("/api/portal", { method: "POST" });
      location.href = url;
    } catch (e) { notice(e.message, true); }
  }

  async function logout() {
    try { await api("/api/logout", { method: "POST" }); } catch (e) { /* 失敗しても再取得 */ }
    location.reload();
  }

  /* ---------- 表示 ---------- */
  const css = `
  .bl-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 12px;
    margin:-8px 0 18px;font-size:.8rem;color:var(--ink-soft,#5A6068)}
  .bl-bar .who{font-family:var(--mono,monospace);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46vw}
  .bl-badge{font-family:var(--mono,monospace);font-size:.68rem;letter-spacing:.12em;padding:3px 8px;border-radius:3px;
    border:1px solid var(--line,#B9BEC4);color:var(--ink-soft,#5A6068);background:#fff}
  .bl-badge.pro{background:var(--ink,#17191C);border-color:var(--ink,#17191C);color:var(--led-amber,#FFA028)}
  .bl-link{all:unset;cursor:pointer;font-weight:700;color:var(--ink,#17191C);text-decoration:underline;text-underline-offset:3px}
  .bl-link:focus-visible{outline:2px solid var(--led-amber,#FFA028);outline-offset:2px}
  .bl-note{flex-basis:100%;text-align:right;font-size:.74rem}
  .bl-note.warn{color:#b3261e}
  dialog.bl-dialog{margin:auto;border:1px solid var(--ink,#17191C);border-radius:10px;padding:0;max-width:420px;width:calc(100% - 32px);
    background:#F4F5F6;color:var(--ink,#17191C);box-shadow:0 18px 50px rgba(0,0,0,.25)}
  dialog.bl-dialog::backdrop{background:rgba(23,25,28,.45)}
  .bl-dialog form,.bl-dialog .bl-body{padding:24px}
  .bl-dialog h2{font-size:1.05rem;margin:0 0 10px;letter-spacing:.03em}
  .bl-dialog p{font-size:.86rem;line-height:1.8;color:var(--ink-soft,#5A6068);margin:0 0 14px}
  .bl-dialog input[type=email]{width:100%;font:inherit;font-size:1rem;padding:10px 12px;border:1px solid var(--ink,#17191C);
    border-radius:5px;background:#fff;margin-bottom:12px}
  .bl-dialog .bl-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
  .bl-dialog .bl-err{color:#b3261e;font-size:.8rem;min-height:1.2em;margin:0 0 8px}
  .bl-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:50;max-width:calc(100% - 32px);
    background:var(--ink,#17191C);color:#fff;padding:12px 18px;border-radius:6px;font-size:.86rem;line-height:1.6;
    box-shadow:0 8px 24px rgba(0,0,0,.25)}
  .bl-toast.err{background:#8f1d17}`;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "onclick") e.addEventListener("click", v);
      else if (k === "class") e.className = v;
      else e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }
  const fmtDate = (sec) => {
    const d = new Date(sec * 1000);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  };

  function render() {
    const host = document.getElementById("account");
    if (!host) return;
    host.replaceChildren();
    if (!state.available) { host.hidden = true; return; }
    host.hidden = false;
    const bar = el("div", { class: "bl-bar" });
    const link = (label, fn) => el("button", { class: "bl-link", type: "button", onclick: fn }, label);

    if (!state.loggedIn) {
      bar.append(el("span", { class: "bl-badge" }, "FREE"),
        link("ログイン", () => showLogin(location.pathname)),
        link("PROにする", () => (location.href = "/pricing/")));
    } else if (!state.pro) {
      bar.append(el("span", { class: "who" }, state.email), el("span", { class: "bl-badge" }, "FREE"),
        link("PROにする", () => (location.href = "/pricing/")));
      if (state.hasBilling) bar.append(link("プラン管理", portal));
      bar.append(link("ログアウト", logout));
    } else {
      const sub = state.subscription || {};
      bar.append(el("span", { class: "who" }, state.email), el("span", { class: "bl-badge pro" }, "★ PRO"),
        link("プラン管理", portal), link("ログアウト", logout));
      if (sub.status === "past_due") {
        bar.append(el("span", { class: "bl-note warn" }, "お支払いを確認できていません。「プラン管理」からカード情報をご確認ください。"));
      } else if (sub.cancelAtPeriodEnd && sub.currentPeriodEnd) {
        bar.append(el("span", { class: "bl-note" }, `解約予約済み：${fmtDate(sub.currentPeriodEnd)}までご利用いただけます`));
      } else if (sub.currentPeriodEnd) {
        bar.append(el("span", { class: "bl-note" }, `次回更新日：${fmtDate(sub.currentPeriodEnd)}`));
      }
    }
    host.append(bar);
  }

  function dialog(content) {
    const d = el("dialog", { class: "bl-dialog" }, content);
    d.addEventListener("close", () => d.remove());
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
    d.showModal();
    return d;
  }

  function button(label, cls, onclick, type = "button") {
    const b = el("button", { type, onclick }, label);
    if (cls) b.className = cls;
    return b;
  }

  function showLogin(next) {
    const input = el("input", { type: "email", required: "", autocomplete: "email", placeholder: "you@example.com", "aria-label": "メールアドレス" });
    const err = el("p", { class: "bl-err", role: "alert" });
    const submit = button("ログイン用リンクを送る", "primary", null, "submit");
    const form = el("form", {},
      el("h2", {}, "ログイン / 新規登録"),
      el("p", {}, "メールアドレスにログイン用のリンクをお送りします。パスワードは不要です。はじめての方もこちらから登録できます。"),
      input, err,
      el("div", { class: "bl-actions" }, button("閉じる", "ghost", () => d.close()), submit));
    const d = dialog(form);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      submit.disabled = true;
      try {
        await api("/api/login", { method: "POST", body: JSON.stringify({ email: input.value, next: next || location.pathname }) });
        form.replaceChildren(
          el("h2", {}, "メールを送信しました"),
          el("p", {}, `${input.value} 宛てにログイン用リンクを送りました。メール内のリンクを開いてログインを完了してください（有効期限15分・1回限り）。届かない場合は迷惑メールフォルダもご確認ください。`),
          el("div", { class: "bl-actions" }, button("閉じる", "primary", () => d.close())));
      } catch (ex) {
        err.textContent = ex.message;
        submit.disabled = false;
      }
    });
    input.focus();
  }

  function showPaywall(feature) {
    const body = el("div", { class: "bl-body" },
      el("h2", {}, "★ PROプランの機能です"),
      el("p", {}, `${feature || "この機能"}は PROプラン（月額500円・税込）でご利用いただけます。いつでも解約できます。`),
      el("div", { class: "bl-actions" },
        button("閉じる", "ghost", () => d.close()),
        state.available
          ? button("プランの詳細を見る", "primary", () => (location.href = "/pricing/"))
          : null));
    if (!state.available) body.insertBefore(el("p", {}, "現在、このページではPROプランのお申し込みを受け付けていません。"), body.lastChild);
    const d = dialog(body);
  }

  let toastTimer;
  function notice(msg, isErr = false) {
    document.querySelectorAll(".bl-toast").forEach((t) => t.remove());
    const t = el("div", { class: "bl-toast" + (isErr ? " err" : ""), role: "status" }, msg);
    document.body.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 6000);
  }

  /* ---------- 戻り先の URL パラメータ ---------- */
  async function handleReturnParams() {
    const params = new URLSearchParams(location.search);
    const login = params.get("login");
    const co = params.get("checkout");
    if (!login && !co) return;
    ["login", "checkout"].forEach((k) => params.delete(k));
    history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : "") + location.hash);

    if (login === "ok") notice("ログインしました");
    if (co === "cancel") notice("お申し込みは完了していません。内容をご確認のうえ、改めてお手続きください。");
    if (co === "success") {
      notice("お申し込みを受け付けました。PRO機能を有効にしています…");
      // Webhook の反映を最大20秒待つ
      for (let i = 0; i < 10 && !state.pro; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        await refresh();
      }
      notice(state.pro
        ? "ご契約ありがとうございます。PRO機能が有効になりました。"
        : "決済は完了しています。反映まで少し時間がかかっています。数分後にページを再読み込みしてください。", !state.pro);
    }
  }

  const ready = refresh().then(() => handleReturnParams()).then(() => state);

  window.Billing = {
    state, ready, refresh, loadPro, showLogin, showPaywall, checkout, portal, logout, notice,
    onChange(fn) { listeners.push(fn); },
  };
})();
