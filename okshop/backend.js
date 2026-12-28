/* okshop. backend wiring — Google login, Supabase save, payment/admin APIs.
   The Mira doodle page (index.html) is untouched apart from loading this
   file; all wiring reuses its existing builder / pay / admin UI.
   Config (Supabase URL + anon key, UPI id, price) comes from /api/config.
   If config is unavailable the page keeps its original demo behaviour,
   except builder entry, which asks for login first once config is ready. */
(function () {
  "use strict";

  var LS_SHOP = "okshop.doodle.v1.shop";
  var LS_SUBS = "okshop.doodle.v1.subs";
  var LS_PAYS = "okshop.doodle.v1.payments";
  var LS_SYNC = "okshop.backend.synced";
  var LS_DETAILS = "okshop.backend.details";
  var LS_OWNER = "okshop.backend.ownerId"; // whose dashboard local state belongs to
  var SS_INTENT = "okshop.backend.intent";
  var SS_SLUG = "okshop.backend.slug";
  var DAY = 86400000;

  var cfg = null, sb = null, user = null, ready = false, configFailed = false;
  var shopId = null, saving = false, saveQueued = false, savePromise = null;
  var detailsDone = null, pendingEntry = null; // null = not checked yet
  var lastRaw = null, lastChangeAt = 0, lastSavedRaw = null, lastErrAt = 0;

  function $(s, c) { return (c || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function lsGet(k, fb) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function toast(msg) {
    var el = $("#bToast"); if (!el) return;
    el.textContent = msg; el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 3000);
  }
  function fmtDate(ts) {
    return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  function localShop() { return lsGet(LS_SHOP, null); }
  function slugOk(slug) { return /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug || ""); }

  /* Per-user isolation: builder state in localStorage belongs to ONE
     Google user. On logout or user switch, wipe it all and reload so
     the builder closure can never show (or autosave) another user's
     shop, products, details or subscription. */
  function clearUserState() {
    [LS_SHOP, LS_SUBS, LS_PAYS, LS_SYNC, LS_DETAILS, LS_OWNER].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    shopId = null; detailsDone = null; pendingEntry = null;
    lastRaw = null; lastSavedRaw = null; saveQueued = false;
  }
  function storedOwner() { try { return localStorage.getItem(LS_OWNER); } catch (e) { return null; } }
  // Returns true if a reload was triggered (state belonged to someone else).
  function bindUser(u) {
    if (!u) return false;
    var prev = storedOwner();
    if (prev && prev !== u.id) {
      var intent = null, slug = null;
      try {
        intent = sessionStorage.getItem(SS_INTENT);
        slug = sessionStorage.getItem(SS_SLUG);
      } catch (e) {}
      clearUserState();
      try {
        localStorage.setItem(LS_OWNER, u.id);
        if (intent) sessionStorage.setItem(SS_INTENT, intent);
        if (slug) sessionStorage.setItem(SS_SLUG, slug);
      } catch (e) {}
      window.location.reload();
      return true;
    }
    try { localStorage.setItem(LS_OWNER, u.id); } catch (e) {}
    return false;
  }
  function emptyShop() {
    return {
      name: "", slug: "yourbrand", tagline: "", about: "", whatsapp: "",
      template: "doodle", accent: "green", custom: "#2f5d46", font: "doodle",
      announce: "", logo: "", cover: "", gallery: [], timings: "",
      location: "", instagram: "", delivery: "", rating: 0, reviewCount: 0,
      sections: { announce: true, cover: true, products: true, gallery: true, reviews: true, info: true, qr: true, order: true },
      categories: [], products: []
    };
  }

  /* Mobile hint: builder is easier on desktop. English, dismissible,
     dismissal remembered on this device. */
  var LS_DESKTOP_HINT = "okshop.desktopHint.dismissed";
  function maybeShowDesktopHint() {
    try { if (localStorage.getItem(LS_DESKTOP_HINT)) return; } catch (e) {}
    if (window.innerWidth > 820) return;
    if ($("#desktopHint")) return;
    var wrap = document.createElement("div");
    wrap.id = "desktopHint";
    wrap.style.cssText = "position:fixed;inset:0;z-index:160;background:rgba(22,21,19,.45);" +
      "display:flex;align-items:center;justify-content:center;padding:22px 16px";
    wrap.innerHTML =
      '<div class="pay-card" role="dialog" aria-modal="true" aria-label="Use desktop for a better experience" style="text-align:center;max-width:420px">' +
      '<button class="pay-x" type="button" id="desktopHintClose" aria-label="Close">×</button>' +
      '<h3>use desktop for a better experience ↑</h3>' +
      '<p class="pay-sub">Building your shop is easier on a desktop or laptop — bigger screen, faster editing. ' +
      'You can continue here on mobile too, everything works.</p>' +
      '<div class="pay-row"><button class="b-btn yellow" type="button" id="desktopHintOk">Continue on mobile →</button></div>' +
      '</div>';
    document.body.appendChild(wrap);
    function dismiss() {
      try { localStorage.setItem(LS_DESKTOP_HINT, "1"); } catch (e) {}
      wrap.remove();
    }
    $("#desktopHintClose", wrap).addEventListener("click", dismiss);
    $("#desktopHintOk", wrap).addEventListener("click", dismiss);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) dismiss(); });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { setTimeout(maybeShowDesktopHint, 600); });
  } else {
    setTimeout(maybeShowDesktopHint, 600);
  }

  /* ---------------------------------------------------------- login UI */
  var loginBtn = document.createElement("button");
  loginBtn.type = "button";
  loginBtn.className = "b-mini";
  loginBtn.id = "bLoginBtn";
  loginBtn.textContent = "Login with Google";
  var adminBtn = $("#bAdminBtn");
  if (adminBtn && adminBtn.parentNode) adminBtn.parentNode.insertBefore(loginBtn, adminBtn);

  function paintLogin() {
    if (user) {
      var who = (user.email || "logged in").split("@")[0];
      loginBtn.textContent = who + " · Logout";
      loginBtn.title = user.email || "";
    } else {
      loginBtn.textContent = "Login with Google";
      loginBtn.title = "";
    }
    if (!user) {
      [adminBtn, $("#menuAdmin")].forEach(function (el) { if (el) el.style.display = "none"; });
    }
    if (ready) {
      if (adminBtn) adminBtn.textContent = "Admin";
      var ma = $("#menuAdmin");
      if (ma) ma.textContent = "Admin panel →";
    }
  }

  /* Google Identity Services (One Tap / button) on okcool.in, so the
     consent screen shows okcool.in — not the Supabase project domain.
     The ID token is exchanged with Supabase via signInWithIdToken.
     Redirect OAuth stays as fallback if GIS is blocked/unavailable. */
  var gisPromise = null, pendingNonce = null, loginPop = null;

  function loadGis() {
    if (window.google && google.accounts && google.accounts.id) return Promise.resolve(true);
    if (gisPromise) return gisPromise;
    gisPromise = new Promise(function (resolve) {
      var done = false;
      function finish(ok) { if (!done) { done = true; resolve(ok); } }
      var t = setTimeout(function () { finish(false); }, 6000);
      var sc = document.createElement("script");
      sc.src = "https://accounts.google.com/gsi/client";
      sc.async = true; sc.defer = true;
      sc.onload = function () { clearTimeout(t); finish(!!(window.google && google.accounts && google.accounts.id)); };
      sc.onerror = function () { clearTimeout(t); finish(false); };
      document.head.appendChild(sc);
    });
    return gisPromise;
  }

  function makeNonce() {
    var raw = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(32)), function (b) {
      return ("0" + b.toString(16)).slice(-2);
    }).join("");
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)).then(function (buf) {
      var hashed = Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ("0" + b.toString(16)).slice(-2);
      }).join("");
      return { raw: raw, hashed: hashed };
    });
  }

  function closeLoginPop() { if (loginPop) { loginPop.remove(); loginPop = null; } }

  function oauthFallback() {
    closeLoginPop();
    toast("login with Google first ↑");
    sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname + "?builder=1" }
    }).then(function (r) {
      if (r && r.error) toast("login failed — " + r.error.message);
    });
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) { toast("login cancelled — try again ↑"); return; }
    toast("logging in…");
    sb.auth.signInWithIdToken({
      provider: "google",
      token: response.credential,
      nonce: pendingNonce || undefined
    }).then(function (r) {
      if (r && r.error) throw r.error;
      user = (r.data && r.data.user) || user;
      closeLoginPop();
      paintLogin();
      if (user) afterLogin();
    }).catch(function (err) {
      toast("login failed — " + ((err && err.message) || "try again"));
    });
  }

  function showGoogleLogin() {
    closeLoginPop();
    loginPop = document.createElement("div");
    loginPop.id = "loginPop";
    loginPop.style.cssText = "position:fixed;inset:0;z-index:150;background:rgba(22,21,19,.45);" +
      "overflow-y:auto;-webkit-overflow-scrolling:touch;padding:22px 16px";
    loginPop.innerHTML =
      '<div class="pay-card" role="dialog" aria-modal="true" aria-label="Login with Google" style="text-align:center">' +
      '<button class="pay-x" type="button" id="loginClose" aria-label="Close">×</button>' +
      '<h3>login to okshop.</h3>' +
      '<p class="pay-sub">one tap — then your builder opens ↑</p>' +
      '<div id="gBtn" style="display:flex;justify-content:center;min-height:44px;margin:14px 0"></div>' +
      '<div class="pay-row"><button class="b-mini" type="button" id="loginFallback">trouble? continue with Google redirect →</button></div>' +
      '<p class="pay-small">By continuing, you agree to our ' +
      '<button class="small-link" type="button" data-policy="terms">Terms</button> · ' +
      '<button class="small-link" type="button" data-policy="privacy">Privacy Policy</button></p>' +
      '</div>';
    document.body.appendChild(loginPop);
    $("#loginClose", loginPop).addEventListener("click", closeLoginPop);
    $("#loginFallback", loginPop).addEventListener("click", oauthFallback);
    loginPop.addEventListener("click", function (e) { if (e.target === loginPop) closeLoginPop(); });

    return Promise.all([loadGis(), makeNonce()]).then(function (res) {
      if (!res[0] || !loginPop) { if (loginPop) oauthFallback(); return; }
      pendingNonce = res[1].raw;
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: onGoogleCredential,
        nonce: res[1].hashed,
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true
      });
      google.accounts.id.renderButton($("#gBtn", loginPop), {
        type: "standard", theme: "outline", size: "large",
        text: "continue_with", shape: "pill", logo_alignment: "left",
        width: Math.min(320, Math.max(240, window.innerWidth - 96))
      });
      google.accounts.id.prompt(); // One Tap, where the browser allows it
    }).catch(function () { if (loginPop) oauthFallback(); });
  }

  function signIn(intent, slug) {
    try {
      sessionStorage.setItem(SS_INTENT, intent || "builder");
      if (slug) sessionStorage.setItem(SS_SLUG, slug);
      else sessionStorage.removeItem(SS_SLUG);
    } catch (e) {}
    if (!sb) { toast("login setup is still loading — try again in a second"); return; }
    if (cfg && cfg.googleClientId && window.isSecureContext && crypto.subtle) {
      showGoogleLogin();
    } else {
      oauthFallback();
    }
  }

  loginBtn.addEventListener("click", function () {
    if (!ready) { toast(configFailed ? "login setup pending — config missing" : "login setup is still loading — try again in a second"); return; }
    if (user) {
      sb.auth.signOut().then(function () {
        user = null;
        clearUserState();
        try { sessionStorage.removeItem(SS_INTENT); sessionStorage.removeItem(SS_SLUG); } catch (e) {}
        paintLogin(); toast("logged out");
        window.location.reload(); // builder closure must drop this user's data
      });
    } else {
      signIn("builder");
    }
  });

  /* Builder entry = login first. Intercept every way into the builder
     (menu, "edit Mira", claim-link form, admin) before it opens. */
  function proceedEntry(intent, slug) {
    if (intent === "admin") { openRealAdmin(); return; }
    if (window.__openBuilder) window.__openBuilder(slug || undefined);
    if (intent === "publish") {
      var pub = $("#bPublish");
      if (pub) setTimeout(function () { pub.click(); }, 80);
    }
  }
  function guardEntry(e, intent, slug) {
    if (configFailed) {
      e.preventDefault(); e.stopPropagation();
      toast("login setup pending — please try again shortly");
      return true;
    }
    if (ready && user && detailsDone === true && intent !== "admin") return false;
    e.preventDefault(); e.stopPropagation();
    if (!ready) { toast("login setup is still loading — try again in a second"); return true; }
    if (!user) { signIn(intent, slug); return true; }
    if (detailsDone === true) { proceedEntry(intent, slug); return true; }
    pendingEntry = { intent: intent, slug: slug };
    checkDetails().then(function (done) {
      if (done) { var p = pendingEntry; pendingEntry = null; proceedEntry(p.intent, p.slug); }
      else showDetailsForm();
    });
    return true;
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest("#menuBuilder") || t.closest("#editMira")) guardEntry(e, "builder");
    else if (t.closest("#menuAdmin") || t.closest("#bAdminBtn")) guardEntry(e, "admin");
    else if (t.closest("#bPublish") || t.closest("#bSubPay")) guardEntry(e, "publish");
  }, true);

  /* Basic details after login — brand name, description,
     owner / team member name, number. Nothing more. */
  function checkDetails() {
    if (!user) return Promise.resolve(false);
    var saved = lsGet(LS_DETAILS, null);
    if (saved && saved.userId === user.id && saved.brand && saved.ownerName && saved.number) {
      detailsDone = true;
      return Promise.resolve(true);
    }
    return Promise.all([
      sb.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
      sb.from("shops").select("id,name,about,whatsapp,sections").eq("owner_id", user.id)
        .order("created_at").limit(1).maybeSingle()
    ]).then(function (res) {
      var profile = res[0].data, shop = res[1].data;
      if (shop) shopId = shop.id;
      var extra = (shop && shop.sections && shop.sections._extra) || {};
      var ownerName = extra.ownerName || (profile && profile.display_name) || "";
      if (shop && shop.name && ownerName && shop.whatsapp) {
        lsSet(LS_DETAILS, {
          userId: user.id, brand: shop.name, description: shop.about || "",
          ownerName: ownerName, number: shop.whatsapp
        });
        detailsDone = true;
        return true;
      }
      detailsDone = false;
      return false;
    }).catch(function () { detailsDone = false; return false; });
  }

  function showDetailsForm() {
    var savedAll = lsGet(LS_DETAILS, {}) || {};
    var saved = (user && savedAll.userId === user.id) ? savedAll : {};
    var st = (user && storedOwner() === user.id) ? (localShop() || {}) : {};
    var brand = saved.brand || (st.slug !== "mirasbakes" ? st.name || "" : "");
    var wrap = document.createElement("div");
    wrap.id = "detailsPop";
    wrap.style.cssText = "position:fixed;inset:0;z-index:140;background:rgba(22,21,19,.45);" +
      "overflow-y:auto;-webkit-overflow-scrolling:touch;padding:22px 16px";
    wrap.innerHTML =
      '<div class="pay-card" role="dialog" aria-modal="true" aria-label="Your basic details">' +
      '<h3>your basic details</h3>' +
      '<p class="pay-sub">just these — then your builder opens ↑</p>' +
      '<div class="b-field"><label for="dBrand">Brand name</label>' +
      '<input class="b-input" id="dBrand" type="text" autocomplete="organization" placeholder="e.g. Mira\'s Bakes" value="' + esc(brand) + '"></div>' +
      '<div class="b-field"><label for="dDesc">Description</label>' +
      '<textarea class="b-input" id="dDesc" rows="3" placeholder="what do you sell? one-two lines">' +
      esc(saved.description || (st.slug !== "mirasbakes" ? st.about || "" : "")) + '</textarea></div>' +
      '<div class="b-field"><label for="dOwner">Owner / team member name</label>' +
      '<input class="b-input" id="dOwner" type="text" autocomplete="name" placeholder="your name" value="' + esc(saved.ownerName || "") + '"></div>' +
      '<div class="b-field"><label for="dNumber">Mobile / WhatsApp number</label>' +
      '<input class="b-input" id="dNumber" type="tel" inputmode="tel" autocomplete="tel" placeholder="98XXXXXXXX" value="' + esc(saved.number || (st.slug !== "mirasbakes" ? String(st.whatsapp || "").replace(/^91(?=\d{10}$)/, "") : "")) + '">' +
      '<p class="b-note">Use the same number as your UPI / PhonePe — payment check will be easy ↑</p></div>' +
      '<div class="pay-row"><button class="b-btn yellow" type="button" id="dSave">Save + open builder →</button></div>' +
      '</div>';
    document.body.appendChild(wrap);
    $("#dBrand", wrap).focus();
    $("#dSave", wrap).addEventListener("click", function () {
      var brandName = $("#dBrand", wrap).value.trim();
      var description = $("#dDesc", wrap).value.trim();
      var ownerName = $("#dOwner", wrap).value.trim();
      var number = $("#dNumber", wrap).value.replace(/\D/g, "");
      if (number.length === 12 && number.indexOf("91") === 0) number = number.slice(2);
      if (!brandName) { toast("enter your brand name ↑"); $("#dBrand", wrap).focus(); return; }
      if (!ownerName) { toast("enter owner / team member name ↑"); $("#dOwner", wrap).focus(); return; }
      if (!/^[6-9]\d{9}$/.test(number)) { toast("enter your 10-digit mobile number ↑"); $("#dNumber", wrap).focus(); return; }
      var btn = $("#dSave", wrap);
      btn.disabled = true; btn.textContent = "Saving…";
      lsSet(LS_DETAILS, {
        userId: user.id, brand: brandName, description: description,
        ownerName: ownerName, number: number
      });
      // Seed the builder shop with these details. Start from an empty
      // template unless local state is this user's own non-demo shop.
      var existing = localShop();
      var shop = (existing && existing.slug !== "mirasbakes" && storedOwner() === user.id)
        ? existing : emptyShop();
      var pendingSlug = pendingEntry && pendingEntry.slug;
      shop.name = brandName;
      if (description) shop.about = description;
      shop.whatsapp = "91" + number;
      if (!shop.slug || shop.slug === "mirasbakes") {
        shop.slug = pendingSlug ||
          brandName.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || "yourbrand";
      }
      lsSet(LS_SHOP, shop);
      detailsDone = true;
      sb.from("profiles").update({ display_name: ownerName }).eq("id", user.id)
        .then(function () {}, function () {});
      wrap.remove();
      toast("details saved ✓");
      var p = pendingEntry || { intent: "builder" };
      pendingEntry = null;
      // Reload once so the builder closure picks up brand/description/number.
      try {
        sessionStorage.setItem(SS_INTENT, p.intent || "builder");
        if (p.slug) sessionStorage.setItem(SS_SLUG, p.slug);
      } catch (e) {}
      window.location.reload();
    });
  }

  var claim = $("#claim");
  if (claim) claim.addEventListener("submit", function (e) {
    var inp = $("#claimInput");
    var slug = inp ? inp.value.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) : "";
    guardEntry(e, "builder", slug || undefined);
  }, true);

  /* ------------------------------------------------- state <-> database */
  function dataUrlToBlob(u) {
    var parts = u.split(","), mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
    var bin = atob(parts[1] || ""), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  function uploadImage(value, name) {
    if (!value) return Promise.resolve(null);
    if (/^https?:\/\//i.test(value)) return Promise.resolve(value);
    if (!/^data:image\//.test(value)) return Promise.resolve(null);
    var path = user.id + "/" + name + ".jpg";
    return sb.storage.from("shop-images")
      .upload(path, dataUrlToBlob(value), { upsert: true, contentType: "image/jpeg" })
      .then(function (r) {
        if (r.error) throw r.error;
        return sb.storage.from("shop-images").getPublicUrl(path).data.publicUrl;
      });
  }

  var RESERVED_SLUGS = ["okshop","blog","services","assets","scripts","api","privacy","terms","refund","shop","index","admin","login","www","okcool"];
  function saveShopToDb() {
    var st = localShop();
    if (!user || !st) return Promise.resolve(null);
    if (storedOwner() !== user.id) return Promise.resolve(null); // not this user's state
    if (!slugOk(st.slug) || RESERVED_SLUGS.indexOf(st.slug) >= 0) {
      toast("pick a shop link with at least 3 letters/numbers ↑");
      return Promise.reject(new Error("Pick a shop link with at least 3 letters/numbers"));
    }
    if (st.slug === "mirasbakes") return Promise.resolve(null); // Mira demo: never claim it
    // Wait for an in-flight save instead of returning a null shopId —
    // payment submit raced autosave and sent shopId:null.
    if (saving && savePromise) {
      return savePromise.then(function () { return saveShopToDb(); });
    }
    saving = true;
    var gallery = Array.isArray(st.gallery) ? st.gallery : [];
    var products = Array.isArray(st.products) ? st.products : [];
    var jobs = [
      uploadImage(st.logo, st.slug + "-logo"),
      uploadImage(st.cover, st.slug + "-cover")
    ].concat(gallery.map(function (g, i) { return uploadImage(g, st.slug + "-gallery-" + i); }))
     .concat(products.map(function (p, i) { return uploadImage(p.img, st.slug + "-product-" + i); }));

    savePromise = Promise.all(jobs).then(function (urls) {
      var logoUrl = urls[0], coverUrl = urls[1];
      var galleryUrls = urls.slice(2, 2 + gallery.length).filter(Boolean);
      var productUrls = urls.slice(2 + gallery.length);
      var sections = {};
      Object.keys(st.sections || {}).forEach(function (k) { sections[k] = st.sections[k]; });
      sections._extra = {
        reviewCount: st.reviewCount || 0,
        categories: st.categories || [],
        gallery: galleryUrls,
        custom: st.custom || ""
        // owner name/number NOT stored here: live shops are publicly
        // readable, so _extra must hold display data only. Admin reads
        // owner from profiles.display_name + shops.whatsapp instead.
      };
      var row = {
        owner_id: user.id,
        slug: st.slug,
        name: st.name || st.slug,
        tagline: st.tagline || null,
        about: st.about || null,
        whatsapp: (st.whatsapp || "").replace(/\D/g, "") || null,
        template: ["doodle", "boutique", "clean", "bold"].indexOf(st.template) >= 0 ? st.template : "doodle",
        accent_color: st.accent || "green",
        font: st.font || "doodle",
        logo_url: logoUrl,
        cover_url: coverUrl,
        offer_banner: st.announce || null,
        timings: st.timings || null,
        location: st.location || null,
        instagram: st.instagram || null,
        delivery_info: st.delivery || null,
        rating: st.rating ? Number(st.rating) : null,
        sections: sections
      };
      var q = shopId
        ? sb.from("shops").update(row).eq("id", shopId).eq("owner_id", user.id).select().single()
        : sb.from("shops").insert(row).select().single();
      return q.then(function (r) {
        if (r.error) throw r.error;
        shopId = r.data.id;
        return sb.from("products").delete().eq("shop_id", shopId).then(function (d) {
          if (d.error) throw d.error;
          if (!products.length) return shopId;
          var rows = products.map(function (p, i) {
            var badge = String(p.badge || "").toLowerCase();
            var price = Math.max(0, parseInt(p.price, 10) || 0);
            var mrp = parseInt(p.mrp, 10) || 0;
            return {
              shop_id: shopId,
              name: p.name || "Product",
              description: p.desc || null,
              price_inr: price,
              mrp_inr: mrp > price ? mrp : null,
              category: p.cat || null,
              image_url: productUrls[i] || null,
              badge: (badge === "bestseller" || badge === "new") ? badge : null,
              in_stock: p.stock !== false,
              sort_order: i
            };
          });
          return sb.from("products").insert(rows).then(function (ins) {
            if (ins.error) throw ins.error;
            return shopId;
          });
        });
      });
    }).then(function (id) {
      saving = false; savePromise = null;
      lastSavedRaw = localStorage.getItem(LS_SHOP);
      if (saveQueued) { saveQueued = false; return saveShopToDb(); }
      return id;
    }).catch(function (err) {
      saving = false; saveQueued = false; savePromise = null;
      var now = Date.now();
      if (now - lastErrAt > 8000) {
        lastErrAt = now;
        toast(err && err.code === "23505"
          ? "that link is already taken — pick another ↑"
          : "save failed — " + ((err && err.message) || "try again"));
      }
      throw err;
    });
    return savePromise;
  }

  /* Autosave: the builder already writes every edit to localStorage;
     watch it and push to Supabase once typing settles. */
  setInterval(function () {
    if (!ready || !user || saving) return;
    var raw = null;
    try { raw = localStorage.getItem(LS_SHOP); } catch (e) {}
    if (raw !== lastRaw) { lastRaw = raw; lastChangeAt = Date.now(); return; }
    if (raw && raw !== lastSavedRaw && Date.now() - lastChangeAt > 1200) {
      saveShopToDb().catch(function () {});
    }
  }, 700);

  /* Load the logged-in owner's shop + subscription into the builder's
     local state (once per change), so the exact doodle UI shows real data. */
  function hydrate() {
    if (!user) return Promise.resolve(false);
    return sb.from("shops").select("*").eq("owner_id", user.id)
      .order("created_at").limit(1).maybeSingle()
      .then(function (r) {
        if (r.error) return false;
        if (!r.data) {
          // New user: empty template, never Mira demo or a previous
          // user's shop. Reload once so builder shows the blank shop.
          var local0 = localShop();
          if (local0 && local0.slug === "yourbrand" && !(local0.products || []).length && !local0.name) return false;
          if (local0 && local0.slug !== "mirasbakes" && storedOwner() === user.id && local0.name) {
            return false; // own unsaved shop (details just filled), keep it
          }
          lsSet(LS_SHOP, emptyShop());
          lsSet(LS_SUBS, {}); lsSet(LS_PAYS, []);
          try { localStorage.removeItem(LS_SYNC); } catch (e) {}
          lastSavedRaw = localStorage.getItem(LS_SHOP); lastRaw = lastSavedRaw;
          return true;
        }
        var shop = r.data;
        shopId = shop.id;
        var marker = shop.id + ":" + shop.updated_at;
        var local = localShop();
        var localIsDemo = !local || local.slug === "mirasbakes";
        if (!localIsDemo && local.slug !== shop.slug && storedOwner() === user.id) return false; // own local edits; autosave renames
        if (lsGet(LS_SYNC, "") === marker && !localIsDemo) {
          // Shop unchanged, but admin may have approved/paused/extended.
          return sb.from("subscriptions").select("status,valid_until,starts_at")
            .eq("shop_id", shop.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
            .then(function (sr) {
              var sub = sr.data, subs = lsGet(LS_SUBS, {}), prev = subs[shop.slug];
              if (!sub) {
                if (!prev) return false;
                delete subs[shop.slug]; lsSet(LS_SUBS, subs); return true;
              }
              var paidUntil = new Date(sub.valid_until).getTime();
              var next = {
                slug: shop.slug, shopName: shop.name,
                verification: sub.status === "active" ? "approved"
                  : sub.status === "rejected" ? "rejected" : "pending",
                manualPaused: sub.status === "paused",
                rejected: sub.status === "rejected",
                startedAt: new Date(sub.starts_at).getTime(),
                paidUntil: paidUntil, graceUntil: paidUntil + 2 * DAY,
                lastUtr: (prev && prev.lastUtr) || ""
              };
              if (prev && prev.paidUntil === next.paidUntil &&
                  prev.manualPaused === next.manualPaused &&
                  prev.rejected === next.rejected &&
                  prev.verification === next.verification) return false;
              subs[shop.slug] = next; lsSet(LS_SUBS, subs);
              return true;
            }).catch(function () { return false; });
        }
        return Promise.all([
          sb.from("products").select("*").eq("shop_id", shop.id).order("sort_order"),
          sb.from("subscriptions").select("status,valid_until,starts_at")
            .eq("shop_id", shop.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
        ]).then(function (res) {
          var extra = (shop.sections && shop.sections._extra) || {};
          var sections = {};
          Object.keys(shop.sections || {}).forEach(function (k) {
            if (k !== "_extra") sections[k] = shop.sections[k];
          });
          lsSet(LS_SHOP, {
            name: shop.name, slug: shop.slug,
            tagline: shop.tagline || "", about: shop.about || "",
            whatsapp: shop.whatsapp || "", template: shop.template || "doodle",
            accent: shop.accent_color || "green", custom: extra.custom || "#2f5d46",
            font: shop.font || "doodle",
            announce: shop.offer_banner || "",
            logo: shop.logo_url || "", cover: shop.cover_url || "",
            gallery: extra.gallery || [],
            timings: shop.timings || "", location: shop.location || "",
            instagram: shop.instagram || "", delivery: shop.delivery_info || "",
            rating: shop.rating ? Number(shop.rating) : 0,
            reviewCount: extra.reviewCount || 0,
            sections: sections,
            categories: extra.categories || [],
            products: (res[0].data || []).map(function (p) {
              return {
                name: p.name, price: p.price_inr, mrp: p.mrp_inr || 0,
                cat: p.category || "",
                badge: p.badge === "bestseller" ? "Bestseller" : p.badge === "new" ? "New" : "",
                stock: p.in_stock !== false, img: p.image_url || "",
                desc: p.description || ""
              };
            })
          });
          var sub = res[1].data;
          if (!sub) { var subs0 = lsGet(LS_SUBS, {}); delete subs0[shop.slug]; lsSet(LS_SUBS, subs0); }
          if (sub) {
            var subs = lsGet(LS_SUBS, {});
            var paidUntil = new Date(sub.valid_until).getTime();
            subs[shop.slug] = {
              slug: shop.slug, shopName: shop.name,
              verification: sub.status === "active" ? "approved"
                : sub.status === "rejected" ? "rejected" : "pending",
              manualPaused: sub.status === "paused",
              rejected: sub.status === "rejected",
              startedAt: new Date(sub.starts_at).getTime(),
              paidUntil: paidUntil, graceUntil: paidUntil + 2 * DAY, lastUtr: ""
            };
            lsSet(LS_SUBS, subs);
          }
          lsSet(LS_SYNC, marker);
          lastSavedRaw = localStorage.getItem(LS_SHOP);
          lastRaw = lastSavedRaw;
          return true;
        });
      }).catch(function () { return false; });
  }

  /* ---------------------------------------------------------- payment */
  function authHeaders() {
    return sb.auth.getSession().then(function (r) {
      var token = r.data && r.data.session && r.data.session.access_token;
      return { "Content-Type": "application/json", "Authorization": "Bearer " + token };
    });
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("#paySubmit") : null;
    if (!btn || btn.dataset.busy) return;
    // Always intercept: without login/config the page's demo handler
    // would fake success locally and admin would never see the UTR.
    e.preventDefault(); e.stopPropagation();
    if (!ready) { toast("payment setup is still loading — try again in a second"); return; }
    if (!user) { toast("login first — then submit the UTR ↑"); signIn("publish"); return; }
    var utrInp = $("#payUtr");
    var utr = utrInp ? utrInp.value.replace(/[\s-]/g, "") : "";
    var st = localShop() || {};
    if (!/^\d{12}$/.test(utr)) { toast("enter the 12-digit UTR"); return; }
    if (!slugOk(st.slug) || st.slug === "mirasbakes") {
      toast("pick your own shop link first ↑"); return;
    }
    btn.disabled = true; btn.dataset.busy = "1";
    btn.textContent = "Submitting…";
    var shotImg = $("#payShotPrev img");
    var shotJob = Promise.resolve(null);
    if (shotImg && /^data:image\//.test(shotImg.src)) {
      var path = user.id + "/" + Date.now() + "-payment.jpg";
      shotJob = sb.storage.from("payment-screenshots")
        .upload(path, dataUrlToBlob(shotImg.src), { contentType: "image/jpeg" })
        .then(function (r) {
          if (r.error) { toast("screenshot upload failed — submitting UTR only"); return null; }
          return path;
        });
    }
    saveShopToDb()
      .then(function (savedId) {
        if (!savedId && !shopId) throw new Error("shop save failed — check your shop link and try again");
        return shotJob;
      })
      .then(function (screenshotPath) {
        return authHeaders().then(function (headers) {
          return fetch("/api/submit-payment", {
            method: "POST", headers: headers,
            body: JSON.stringify({ shopId: shopId, utr: utr, screenshotPath: screenshotPath })
          });
        });
      })
      .then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(body.error || "Payment submit failed");
          return body;
        });
      })
      .then(function (body) {
        var paidUntil = new Date(body.validUntil).getTime();
        var subs = lsGet(LS_SUBS, {}), payments = lsGet(LS_PAYS, []);
        subs[st.slug] = {
          slug: st.slug, shopName: st.name, verification: "pending",
          manualPaused: false, rejected: false, startedAt: Date.now(),
          paidUntil: paidUntil, graceUntil: paidUntil + 2 * DAY, lastUtr: utr
        };
        payments.unshift({
          id: "pay" + Date.now().toString(36), utr: utr, slug: st.slug,
          shopName: st.name, amount: (cfg && cfg.price) || 399,
          screenshot: "", submittedAt: Date.now(), status: "pending"
        });
        lsSet(LS_SUBS, subs); lsSet(LS_PAYS, payments);
        var waText = "Hi ok cool. I have paid for okshop.\nShop: " + st.name +
          "\nLink: okcool.in/" + st.slug + "\nAmount: ₹399\nUTR: " + utr;
        $("#payCard").innerHTML =
          '<button class="pay-x" type="button" id="payClose2" aria-label="Close">×</button>' +
          '<div class="pay-success"><div class="big">your shop is live ✓</div>' +
          '<p><b>okcool.in/' + esc(st.slug) + '</b> is now live — provisional access, <b>admin verification pending</b>.</p>' +
          '<p>UTR <b>' + esc(utr) + '</b> · valid till <b>' + fmtDate(paidUntil) + '</b>. ' +
          'If the payment has not arrived, the admin can pause the link. Your data stays safe.</p>' +
          '<div class="pay-row"><a class="b-btn" target="_blank" rel="noopener" href="https://wa.me/?text=' +
          encodeURIComponent(waText) + '">Send the UTR on WhatsApp →</a></div>' +
          '<div class="pay-row"><button class="b-btn yellow" type="button" id="payDoneReal">Done — view shop →</button></div>' +
          '<p class="pay-small">By paying, you agree to our ' +
          '<button class="small-link" type="button" data-policy="terms">Terms</button> · ' +
          '<button class="small-link" type="button" data-policy="privacy">Privacy Policy</button> · ' +
          '<button class="small-link" type="button" data-policy="refund">Refund Policy</button> · ' +
          '<button class="small-link" type="button" data-policy="learn">Learn more</button></p></div>';
        $("#payClose2").addEventListener("click", function () {
          try { sessionStorage.setItem(SS_INTENT, "builder"); localStorage.removeItem(LS_SYNC); } catch (e) {}
          window.location.reload();
        });
        $("#payDoneReal").addEventListener("click", function () {
          try { sessionStorage.setItem(SS_INTENT, "builder"); } catch (e) {}
          window.location.reload(); // refresh builder state from saved shop/subscription
        });
        toast("live ✓ admin verification pending");
      })
      .catch(function (err) {
        btn.disabled = false; delete btn.dataset.busy;
        btn.textContent = "Submit UTR + start access →";
        toast((err && err.message) || "payment submit failed — try again");
      });
  }, true);

  /* ------------------------------------------------------------ admin */
  function adminShell(inner) {
    var card = $("#adminCard");
    card.innerHTML =
      '<button class="pay-x" type="button" id="adminCloseReal" aria-label="Close admin panel">×</button>' +
      '<span class="admin-tag">admin panel</span>' +
      '<h3>UTR verification</h3>' + inner;
    $("#adminCloseReal").addEventListener("click", function () { $("#adminPop").hidden = true; });
  }

  function openRealAdmin() {
    if (window.__openBuilder) window.__openBuilder();
    $("#adminPop").hidden = false;
    adminShell('<div class="admin-empty">loading payments…</div>');
    authHeaders().then(function (headers) {
      return fetch("/api/admin-review", { headers: headers });
    }).then(function (res) {
      return res.json().then(function (body) { return { ok: res.ok, body: body }; });
    }).then(function (r) {
      if (!r.ok) {
        adminShell('<div class="admin-empty">admin only ↑<br>' +
          esc(r.body.error || "Login with the admin Google account.") + '</div>');
        return;
      }
      var payments = (r.body.payments || []).slice().sort(function (a, b) {
        var rank = function (x) { return x.status === "pending" ? 0 : 1; };
        return rank(a) - rank(b) || new Date(b.submitted_at) - new Date(a.submitted_at);
      }), subs = r.body.subscriptions || [];
      var latestSub = {};
      subs.forEach(function (s) { if (!latestSub[s.shop_id]) latestSub[s.shop_id] = s; });
      var items = payments.map(function (pay) {
        var shop = pay.shops || {}, sub = latestSub[pay.shop_id];
        var extra = (shop.sections && shop.sections._extra) || {};
        var ownerName = extra.ownerName || (pay.profiles && pay.profiles.display_name) || "";
        var ownerNumber = extra.ownerNumber ||
          String(shop.whatsapp || "").replace(/^91(?=\d{10}$)/, "");
        var brand = extra.brand || shop.name || "";
        var description = extra.description || shop.about || "";
        var searchText = [brand, shop.slug, pay.utr, ownerName, ownerNumber,
          pay.profiles && pay.profiles.email].join(" ").toLowerCase();
        var badgeCls = pay.status === "approved" ? "approved"
          : pay.status === "rejected" ? "rejected" : "pending";
        var subLine = !sub ? "no subscription"
          : sub.status + " · valid till " + fmtDate(sub.valid_until);
        var paused = sub && sub.status === "paused";
        var daysLeft = sub ? Math.ceil((new Date(sub.valid_until) - Date.now()) / DAY) : null;
        var renewDue = sub && ["provisional", "active"].includes(sub.status) && daysLeft <= 7;
        var renewLine = !sub ? ""
          : renewDue && daysLeft > 0 ? '<br><b>Renewal reminder: ' + daysLeft + ' day' + (daysLeft === 1 ? "" : "s") + ' left</b>'
          : renewDue ? '<br><b>Renewal due now — link will pause soon</b>' : "";
        return '<div class="admin-item" data-search="' + esc(searchText) + '">' +
          '<h4>' + esc(brand || shop.slug || "shop") +
          '<span class="badge ' + badgeCls + '">' + esc(pay.status) + '</span></h4>' +
          '<p class="admin-meta">Link: <b>okcool.in/' + esc(shop.slug || "") + '</b> · ₹' + esc(pay.amount_inr) +
          (description ? '<br>Brand: ' + esc(description) : '') +
          (ownerName ? '<br>Owner / team: <b>' + esc(ownerName) + '</b>' : '') +
          (ownerNumber
            ? '<br>Number: <a href="tel:+91' + esc(ownerNumber) + '"><b>' + esc(ownerNumber) + '</b></a> ' +
              '<a target="_blank" rel="noopener" href="https://wa.me/91' + esc(ownerNumber) +
              '?text=' + encodeURIComponent("Hi " + (ownerName || brand) + ", checking your okshop payment — UTR " + pay.utr) +
              '">WhatsApp →</a> ' +
              '<button class="b-mini" type="button" data-real-admin="copy" data-utr="' + esc(ownerNumber) + '">copy number</button>'
            : '') +
          (pay.profiles && pay.profiles.email ? '<br>Email: ' + esc(pay.profiles.email) : '') +
          '<br>UTR: <code>' + esc(pay.utr) + '</code> ' +
          '<button class="b-mini" type="button" data-real-admin="copy" data-utr="' + esc(pay.utr) + '">copy UTR</button>' +
          '<br>PhonePe check: <b>₹' + esc(pay.amount_inr) + '</b> · UTR <b>' + esc(pay.utr) + '</b>' +
          (ownerNumber ? ' · number <b>' + esc(ownerNumber) + '</b>' : '') +
          '<br>Submitted: ' + new Date(pay.submitted_at).toLocaleString("en-IN") +
          '<br>Subscription: ' + esc(subLine) + renewLine + '</p>' +
          (renewDue && ownerNumber
            ? '<p class="admin-meta"><a target="_blank" rel="noopener" href="https://wa.me/91' + esc(ownerNumber) +
              '?text=' + encodeURIComponent("Hi " + (ownerName || brand) + ", your okshop link okcool.in/" + shop.slug +
                " renews soon (₹399/month). Renew here: https://okcool.in/okshop/ — same link, no rebuild.") +
              '">Send renewal reminder on WhatsApp →</a></p>'
            : '') +
          (pay.screenshot_url
            ? '<img class="shot" src="' + esc(pay.screenshot_url) + '" alt="Payment screenshot">'
            : '<p class="admin-meta">No screenshot — check the UTR in PhonePe history.</p>') +
          '<div class="admin-actions">' +
          '<button class="b-mini go" type="button" data-real-admin="approve" data-id="' + pay.id + '">✓ Approve</button>' +
          '<button class="b-mini stop" type="button" data-real-admin="reject" data-id="' + pay.id + '">× Reject + pause</button>' +
          '<button class="b-mini" type="button" data-real-admin="' + (paused ? "resume" : "pause") +
            '" data-shop="' + pay.shop_id + '">' + (paused ? "Resume link" : "Pause link") + '</button>' +
          '<button class="b-mini" type="button" data-real-admin="extend" data-shop="' + pay.shop_id + '">extend +30 days</button>' +
          '</div></div>';
      }).join("");
      adminShell(
        '<p class="pay-sub">Pending first. Match ₹399 + UTR + number in PhonePe — then approve, otherwise reject + pause.</p>' +
        '<div class="b-field"><input class="b-input" id="adminSearch" type="search" ' +
        'placeholder="search UTR / brand / owner / number" aria-label="Search payments"></div>' +
        (items || '<div class="admin-empty">no payments yet ↑</div>'));
      var search = $("#adminSearch");
      if (search) search.addEventListener("input", function () {
        var q = search.value.trim().toLowerCase();
        Array.prototype.forEach.call(document.querySelectorAll(".admin-item[data-search]"), function (el) {
          el.style.display = !q || el.getAttribute("data-search").indexOf(q) >= 0 ? "" : "none";
        });
      });
      Array.prototype.forEach.call(document.querySelectorAll("[data-real-admin]"), function (b) {
        b.addEventListener("click", function () { realAdminAction(b); });
      });
    }).catch(function () {
      adminShell('<div class="admin-empty">could not load payments — try again ↑</div>');
    });
  }

  function realAdminAction(btn) {
    var act = btn.getAttribute("data-real-admin");
    if (act === "copy") {
      var utr = btn.getAttribute("data-utr");
      if (navigator.clipboard) navigator.clipboard.writeText(utr);
      toast("UTR copied — " + utr);
      return;
    }
    if ((act === "reject" || act === "pause") &&
        !window.confirm(act === "reject"
          ? "Reject this payment? The shop link will pause (data stays safe)."
          : "Pause this shop link?")) return;
    var item = btn.closest(".admin-item");
    if (item) Array.prototype.forEach.call(item.querySelectorAll("button"), function (b) { b.disabled = true; });
    btn.disabled = true;
    authHeaders().then(function (headers) {
      return fetch("/api/admin-review", {
        method: "POST", headers: headers,
        body: JSON.stringify({
          action: act,
          paymentId: btn.getAttribute("data-id") || undefined,
          shopId: btn.getAttribute("data-shop") || undefined
        })
      });
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.error || "Admin action failed");
        toast(act + " done ✓");
        try { localStorage.removeItem(LS_SYNC); } catch (e) {}
        openRealAdmin();
      });
    }).catch(function (err) {
      if (item) Array.prototype.forEach.call(item.querySelectorAll("button"), function (b) { b.disabled = false; });
      btn.disabled = false;
      toast((err && err.message) || "admin action failed");
    });
  }

  /* -------------------------------------------------------------- init */
  function paintAdminVisibility() {
    // Admin buttons only for allowlisted admins (server decides).
    var show = false;
    function apply() {
      [adminBtn, $("#menuAdmin")].forEach(function (el) {
        if (el) el.style.display = show ? "" : "none";
      });
    }
    apply();
    if (!user) return;
    authHeaders().then(function (headers) {
      return fetch("/api/admin-review?check=1", { headers: headers });
    }).then(function (res) { show = res.ok; apply(); }).catch(function () {});
  }

  function afterLogin() {
    if (bindUser(user)) return; // user switched: state wiped, reloading
    paintLogin();
    paintAdminVisibility();
    return hydrate().then(function (changed) {
      var intent = null, slug = null;
      try {
        intent = sessionStorage.getItem(SS_INTENT);
        slug = sessionStorage.getItem(SS_SLUG);
        sessionStorage.removeItem(SS_INTENT);
        sessionStorage.removeItem(SS_SLUG);
      } catch (e) {}
      var wantBuilder = intent || /[?&]builder=1/.test(window.location.search);
      if (changed && wantBuilder && !window.__okshopHydratedReload) {
        // Builder closure still holds old state; one reload shows real data.
        try {
          sessionStorage.setItem(SS_INTENT, intent || "builder");
          if (slug) sessionStorage.setItem(SS_SLUG, slug);
        } catch (e) {}
        window.__okshopHydratedReload = true;
        window.location.reload();
        return;
      }
      if (!wantBuilder || !window.__openBuilder) { checkDetails(); return; }
      return checkDetails().then(function (done) {
        if (done) proceedEntry(intent || "builder", slug || undefined);
        else {
          pendingEntry = { intent: intent || "builder", slug: slug || undefined };
          showDetailsForm();
        }
      });
    });
  }

  fetch("/api/config", { headers: { "Accept": "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (c) {
      cfg = c;
      if (!cfg || !cfg.supabaseUrl || !cfg.supabaseAnonKey || !window.supabase) {
        configFailed = true;
        paintLogin();
        return; // config pending: page keeps original demo behaviour
      }
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
      ready = true;
      return sb.auth.getSession().then(function (r) {
        user = (r.data && r.data.session && r.data.session.user) || null;
        paintLogin();
        if (user) return afterLogin();
      }).then(function () {
        sb.auth.onAuthStateChange(function (_event, session) {
          var next = (session && session.user) || null;
          if ((next && next.id) !== (user && user.id)) {
            var hadUser = !!user;
            user = next;
            paintLogin();
            if (user) afterLogin(); // bindUser wipes + reloads on switch
            else if (hadUser) { clearUserState(); window.location.reload(); }
          }
        });
      });
    })
    .catch(function () { configFailed = true; paintLogin(); });
})();
