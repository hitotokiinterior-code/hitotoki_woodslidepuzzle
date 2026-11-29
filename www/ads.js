/**
 * ads.js — AdMob helper for the wood-box-puzzle Capacitor app.
 *
 * Capacitorのグローバルブリッジ (window.Capacitor.Plugins.AdMob) を使うので、
 * バンドラ無しの <script> タグだけで動きます。
 * ブラウザ(Capacitorなし)で開いた場合は、すべての関数が何もしません。
 *
 * 変更点:
 *  - 初期化の完了を待ってからバナー/インタースティシャルを出す
 *  - バナーの高さ分だけ画面下に余白を作る（ボタンと重ならない）
 *  - 全画面広告は「ひとつ戻す」では出さない。クリア3回に1回、かつ前回から90秒以上
 *  - バナーの二重表示を防止
 */
(function () {
  "use strict";

  // Google公式のiOSテスト広告ID（開発中はこちらに切り替えると安全）
  var TEST_BANNER_ID = "ca-app-pub-3940256099942544/2934735716";
  var TEST_INTERSTITIAL_ID = "ca-app-pub-3940256099942544/4411468910";

  // 本番の広告ユニットID（木箱すべりパズル）
  var BANNER_AD_ID = "ca-app-pub-4044413836429156/8030070153";
  var INTERSTITIAL_AD_ID = "ca-app-pub-4044413836429156/5615484797";

  // リワード広告（ヒント用）のID。いまはGoogle公式のテストID。
  // ★ リリース前に、AdMobで「リワード」の広告ユニットを作り、そのIDに差し替えること。
  var TEST_REWARDED_ID = "ca-app-pub-3940256099942544/1712485313";
  var REWARDED_AD_ID = TEST_REWARDED_ID;

  // 全画面広告の頻度
  // 全画面広告：ステージ5から。いったん出したら、次まで10分あける。
  var INTERSTITIAL_SKIP_UP_TO_LEVEL = 4;       // 4 = レベル01〜04のクリアでは出さない（5から出す）
  var INTERSTITIAL_MIN_INTERVAL_MS = 10 * 60 * 1000; // 前回の全画面広告から最低10分（0で毎回）
  var AFTER_REWARDED_GUARD_MS = 30 * 1000;     // ヒント広告を見た直後の○秒は出さない（全画面広告の連続を避ける。0で無効）

  // バナーの高さは CSS変数 --ad-h に入れる。
  // 画面下の余白は style.css が --ad-h を使って確保している。
  // ここではクリア画面(#win)だけ、バナーに隠れないよう余白を足す。
  var style = document.createElement("style");
  style.textContent =
    "#win{padding-bottom:calc(20px + var(--ad-h, 0px)) !important}";
  document.head.appendChild(style);
  function setAdHeight(px) {
    document.documentElement.style.setProperty("--ad-h", (px || 0) + "px");
  }

  function getAdMob() {
    return (
      window.Capacitor &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.AdMob
    );
  }

  // 「広告削除」を購入済みなら、広告はすべて出さない（purchase.js）
  function noAds() {
    return !!(window.IAP && window.IAP.adsRemoved && window.IAP.adsRemoved());
  }

  var readyPromise = null;
  var bannerShown = false;
  var interstitialReady = false;
  var lastRewardedAt = 0;
  var lastInterstitialAt = 0;

  // 初期化は1回だけ。完了したら true、失敗したら false で解決する
  function initAds() {
    if (readyPromise) return readyPromise;
    var AdMob = getAdMob();
    if (!AdMob) {
      readyPromise = Promise.resolve(false);
      return readyPromise;
    }
    readyPromise = (async function () {
      try {
        await AdMob.initialize({
          initializeForTesting: BANNER_AD_ID === TEST_BANNER_ID,
        });
      } catch (e) {
        console.warn("[ads] initialize failed", e);
        return false;
      }

      // iOS14+ のATT（トラッキング許可）ダイアログ
      try {
        var status = await AdMob.trackingAuthorizationStatus();
        if (status && status.status === "notDetermined") {
          await AdMob.requestTrackingAuthorization();
        }
      } catch (e) {
        // 対応していない環境では無視
      }

      // バナーのサイズが決まったら、その高さぶん余白を取る
      try {
        AdMob.addListener("bannerAdSizeChanged", function (info) {
          if (info && info.height) setAdHeight(info.height);
        });
      } catch (e) {}

      preloadInterstitial();
      preloadRewarded();
      return true;
    })();
    return readyPromise;
  }

  async function showBannerAd() {
    var AdMob = getAdMob();
    if (!AdMob || bannerShown || noAds()) return;
    var ok = await initAds();
    if (!ok) return;
    bannerShown = true;
    try {
      await AdMob.showBanner({
        adId: BANNER_AD_ID,
        adSize: "ADAPTIVE_BANNER",
        position: "BOTTOM_CENTER",
        margin: 0,
      });
    } catch (e) {
      bannerShown = false;
      console.warn("[ads] showBanner failed", e);
    }
  }

  async function hideBannerAd() {
    var AdMob = getAdMob();
    if (!AdMob || !bannerShown) return;
    bannerShown = false;
    setAdHeight(0);
    try {
      await AdMob.hideBanner();
    } catch (e) {}
  }

  async function preloadInterstitial() {
    var AdMob = getAdMob();
    if (!AdMob) return;
    try {
      await AdMob.prepareInterstitial({ adId: INTERSTITIAL_AD_ID });
      interstitialReady = true;
    } catch (e) {
      interstitialReady = false;
      console.warn("[ads] prepareInterstitial failed", e);
    }
  }

  async function showInterstitialAdNow() {
    var AdMob = getAdMob();
    if (!AdMob || !interstitialReady) return;
    interstitialReady = false;
    lastInterstitialAt = Date.now();
    try {
      await AdMob.showInterstitial();
    } catch (e) {
      console.warn("[ads] showInterstitial failed", e);
    } finally {
      preloadInterstitial(); // 次の広告を先読み
    }
  }

  // ---- リワード広告（ヒント）：見終わったら報酬。途中で閉じたら報酬なし ----
  var rewardedReady = false;
  var rewardedLoading = false;

  async function preloadRewarded() {
    var AdMob = getAdMob();
    if (!AdMob || rewardedLoading) return;
    rewardedLoading = true;
    try {
      await AdMob.prepareRewardVideoAd({ adId: REWARDED_AD_ID });
      rewardedReady = true;
    } catch (e) {
      rewardedReady = false;
      console.warn("[ads] prepareRewardVideoAd failed", e);
    } finally {
      rewardedLoading = false;
    }
  }

  // 広告を見せて、報酬（最後まで視聴）が付いたら true で解決する
  function playRewarded() {
    var AdMob = getAdMob();
    return new Promise(function (resolve) {
      var earned = false;
      var handles = [];
      function done() {
        handles.forEach(function (h) { try { h.remove(); } catch (e) {} });
        handles = [];
        resolve(earned);
      }
      rewardedReady = false;
      Promise.all([
        AdMob.addListener("onRewardedVideoAdReward", function () { earned = true; }),
        AdMob.addListener("onRewardedVideoAdDismissed", done),
        AdMob.addListener("onRewardedVideoAdFailedToShow", done),
      ])
        .then(function (hs) {
          handles = hs;
          return AdMob.showRewardVideoAd();
        })
        .catch(function (e) {
          console.warn("[ads] showRewardVideoAd failed", e);
          done();
        });
    }).then(function (ok) {
      lastRewardedAt = Date.now(); // 直後のクリア広告と重ならないようにする
      preloadRewarded();               // 次の広告を先読み
      return ok;
    });
  }

  // 「広告を見る／やめる」の確認ダイアログ（見るかどうかは必ずユーザーが選ぶ）
  var hintDlg = null;
  var hintBusy = false;
  function buildHintDlg() {
    hintDlg = document.createElement("div");
    hintDlg.className = "ovl"; // style.css の既存オーバーレイ
    hintDlg.innerHTML =
      '<div class="sCard"><div class="sHead"><span>ヒントを見る</span></div><div class="sBody">' +
      '<div class="sText"><p id="hadMsg"></p></div>' +
      '<button class="sRow" id="hadGo"><span>広告を見る</span><span class="sR">›</span></button>' +
      '<button class="sRow" id="hadNo"><span>やめる</span></button></div></div>';
    document.body.appendChild(hintDlg);
    hintDlg.addEventListener("click", function (e) {
      if (e.target === hintDlg && !hintBusy) hintDlg.style.display = "none";
    });
    hintDlg.querySelector("#hadNo").onclick = function () {
      if (!hintBusy) hintDlg.style.display = "none";
    };
  }

  // game.js の「ヒント」ボタンから呼ばれる。報酬が付いたら onGranted() を呼ぶ。
  // ブラウザなど広告が無い環境では、確認なしでそのまま onGranted() する。
  function showRewardedForHint(onGranted, n) {
    if (noAds() || !getAdMob()) { onGranted(); return; } // 広告削除の購入済み／ブラウザでは、広告なしでヒント
    if (!hintDlg) buildHintDlg();
    var msg = hintDlg.querySelector("#hadMsg");
    var go = hintDlg.querySelector("#hadGo");
    msg.textContent = "動画広告を見ると、次の" + (n || 5) + "手ぶんのヒントが見られます。広告を見ますか？";
    hintDlg.style.display = "flex";
    go.onclick = async function () {
      if (hintBusy) return;
      hintBusy = true;
      try {
        var ok = await initAds();
        if (ok && !rewardedReady) await preloadRewarded();
        if (!ok || !rewardedReady) {
          msg.textContent = "広告の準備ができていません。通信を確認して、しばらくしてからもう一度お試しください。";
          preloadRewarded();
          return;
        }
        var earned = await playRewarded();
        if (earned) {
          hintDlg.style.display = "none";
          onGranted();
        } else {
          msg.textContent = "広告を最後まで見ると、ヒントが出ます。";
        }
      } finally {
        hintBusy = false;
      }
    };
  }

  // クリア画面のボタンを押したときに呼ばれる（levelNo は、いまクリアしたレベルの番号。1始まり）。
  // ステージ5以降のクリアで、前回の全画面広告から10分たっていれば表示。広告削除の購入済み・ヒント広告の直後は出さない。
  function showInterstitialOnClear(levelNo) {
    if (noAds() || !getAdMob()) return;
    if (levelNo <= INTERSTITIAL_SKIP_UP_TO_LEVEL) return;
    if (Date.now() - lastInterstitialAt < INTERSTITIAL_MIN_INTERVAL_MS) return;
    if (Date.now() - lastRewardedAt < AFTER_REWARDED_GUARD_MS) return;
    showInterstitialAdNow();
  }

  // 「ひとつ戻す」では全画面広告を出さない（index.html側の呼び出しはそのまま残してOK）
  function maybeShowInterstitialOnUndo() {}

  window.initAds = initAds;
  window.showBannerAd = showBannerAd;
  window.hideBannerAd = hideBannerAd;
  window.showInterstitialOnClear = showInterstitialOnClear;
  window.maybeShowInterstitialOnUndo = maybeShowInterstitialOnUndo;
  window.showRewardedForHint = showRewardedForHint;
})();
