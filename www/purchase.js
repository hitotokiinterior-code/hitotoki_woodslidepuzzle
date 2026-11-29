/* purchase.js：アプリ内課金「広告削除」（買い切り）。
   購入済みなら、バナー・全画面広告・ヒントの動画広告をすべて出さない（広告側は ads.js が IAP.adsRemoved() を見る）。
   プラグイン：@capgo/native-purchases（Capacitor.Plugins.NativePurchases）。ブラウザなど課金できない環境では、設定に項目を出さない。 */
(function () {
  // ★ App Store Connect の「アプリ内課金」（非消耗型）で作る商品IDと、完全に同じにすること
  var PRODUCT_ID = "com.hitotoki.woodslidepuzzle.removeads";
  var TYPE = "inapp"; // 買い切り（PURCHASE_TYPE.INAPP）
  var KEY = "wood-ads-removed";

  var removed = false;
  var priceStr = "";
  var listeners = [];
  try { removed = localStorage.getItem(KEY) === "1"; } catch (e) {}

  function plugin() {
    return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativePurchases;
  }

  function setRemoved(v) {
    if (v === removed) return;
    removed = v;
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch (e) {}
    if (v && window.hideBannerAd) window.hideBannerAd(); // 表示中のバナーを消して、余白も戻す
    listeners.forEach(function (f) { try { f(removed); } catch (e) {} });
    // バナー分の余白が空くので、画面の大きさを測り直して、盤面を大きく表示する（game.js の resize 処理）
    try { window.dispatchEvent(new Event("resize")); } catch (e) {}
  }

  // App Storeに購入履歴を確認する。購入あり=true、なし=false、確認できなかった=null
  async function checkOwned() {
    var P = plugin();
    if (!P) return null;
    try {
      var r = await P.getPurchases({ productType: TYPE });
      var list = (r && r.purchases) || [];
      return list.some(function (t) { return t.productIdentifier === PRODUCT_ID; });
    } catch (e) {
      console.warn("[iap] getPurchases failed", e);
      return null;
    }
  }

  async function loadPrice() {
    var P = plugin();
    if (!P) return "";
    try {
      var r = await P.getProduct({ productIdentifier: PRODUCT_ID, productType: TYPE });
      priceStr = (r && r.product && r.product.priceString) || "";
    } catch (e) {
      console.warn("[iap] getProduct failed", e);
    }
    return priceStr;
  }

  async function buy() {
    var P = plugin();
    if (!P) return { ok: false, msg: "この環境では購入できません。" };
    try {
      await P.purchaseProduct({ productIdentifier: PRODUCT_ID, productType: TYPE, quantity: 1 });
      setRemoved(true);
      return { ok: true, msg: "ありがとうございます！広告を表示しないようにしました。" };
    } catch (e) {
      var m = String((e && e.message) || e || "");
      if (/cancel/i.test(m)) return { ok: false, msg: "購入をキャンセルしました。" };
      if (/pending/i.test(m)) return { ok: false, msg: "購入は承認待ちです。承認されたあとに「購入を復元」を押してください。" };
      console.warn("[iap] purchase failed", e);
      return { ok: false, msg: "購入できませんでした。通信を確認して、もう一度お試しください。" };
    }
  }

  async function restore() {
    var P = plugin();
    if (!P) return { ok: false, msg: "この環境では復元できません。" };
    try { await P.restorePurchases(); } catch (e) { console.warn("[iap] restorePurchases failed", e); }
    var owned = await checkOwned();
    if (owned) { setRemoved(true); return { ok: true, msg: "購入を復元しました。広告を表示しないようにしました。" }; }
    if (owned === null) return { ok: false, msg: "復元できませんでした。通信を確認して、もう一度お試しください。" };
    return { ok: false, msg: "復元できる購入が見つかりませんでした。" };
  }

  window.IAP = {
    available: function () { return !!plugin(); },
    adsRemoved: function () { return removed; },
    price: function () { return priceStr; },
    loadPrice: loadPrice,
    buy: buy,
    restore: restore,
    onChange: function (f) { listeners.push(f); },
  };

  // 起動時：端末に購入履歴があれば、自動で広告を止める（再インストール・機種変更のあと用。外す処理はしない）
  if (plugin() && !removed) {
    checkOwned().then(function (o) { if (o) setRemoved(true); });
  }
})();
