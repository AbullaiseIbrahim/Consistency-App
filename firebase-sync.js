// Consistency — optional cloud sync. This module only talks to Firebase; it
// never touches the DOM. app.js listens for the "consistency-auth-changed"
// window event and calls window.ConsistencySync.* to react to sign-in state.
//
// Until firebase-config.js has real (non-REPLACE_ME) values, this file never
// fetches anything from the network — the Firebase SDK is only pulled in
// once you've actually configured a project, so a fresh, unconfigured copy
// of this app stays exactly as local-only as before.

var cfg = window.FIREBASE_CONFIG || {};
var enabled = !!cfg.apiKey && cfg.apiKey.indexOf('REPLACE_ME') === -1;

function dispatchAuth(user) {
  window.dispatchEvent(new CustomEvent('consistency-auth-changed', { detail: { user: user } }));
}

function dispatchError(message) {
  window.dispatchEvent(new CustomEvent('consistency-sync-error', { detail: { message: message } }));
}

function toUserInfo(u) {
  if (!u) return null;
  return { uid: u.uid, name: u.displayName || u.email, email: u.email, photo: u.photoURL };
}

// Firebase Auth error codes are technical; translate the common ones so
// app.js can show something a person can actually act on.
function friendlyAuthError(e) {
  var code = e && e.code;
  if (code === 'auth/unauthorized-domain') {
    return 'This site (' + window.location.hostname + ') isn’t on Firebase’s authorized domains list yet — add it in Authentication → Settings → Authorized domains.';
  }
  if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
    return 'Sign-in was blocked by the browser. Try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Couldn’t reach Google — check your connection and try again.';
  }
  return 'Sign-in failed (' + (code || 'unknown error') + ').';
}

if (!enabled) {
  window.ConsistencySync = {
    enabled: false,
    signIn: function () { console.warn('[Consistency] Add your project config to firebase-config.js first.'); },
    signOutUser: function () {},
    pullRemote: function () { return Promise.resolve(null); },
    pushRemote: function () { return Promise.resolve(); }
  };
  // Fire once so app.js's listener (registered on load) settles into the
  // "signed out / local only" state instead of waiting forever.
  dispatchAuth(null);
} else {
  Promise.all([
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js")
  ]).then(function (mods) {
    var appMod = mods[0], authMod = mods[1], fsMod = mods[2];

    var app = appMod.initializeApp(cfg);
    var auth = authMod.getAuth(app);
    var db = fsMod.getFirestore(app);
    var provider = new authMod.GoogleAuthProvider();

    try { fsMod.enableIndexedDbPersistence(db); } catch (e) { /* multiple tabs open, safe to ignore */ }

    var PENDING_KEY = 'consistency.pendingSignIn';
    function wasPending() {
      try {
        var v = sessionStorage.getItem(PENDING_KEY) === '1';
        sessionStorage.removeItem(PENDING_KEY);
        return v;
      } catch (e) { return false; }
    }

    authMod.onAuthStateChanged(auth, function (u) { dispatchAuth(toUserInfo(u)); });

    // getRedirectResult resolving to "no user" is normal on every ordinary
    // page load (there's usually no pending redirect to resolve). It only
    // means something went wrong if we know *this* load is the return trip
    // from an actual sign-in attempt — tracked via the sessionStorage flag
    // set in signIn() below, since sessionStorage survives the round trip
    // through Google even though our JS state doesn't.
    authMod.getRedirectResult(auth).then(function (result) {
      if (wasPending() && !result) {
        dispatchError('Sign-in with Google didn’t complete — the browser returned from Google without a result. This usually means Safari blocked the storage Firebase needs to carry the sign-in across the redirect. Try again once; if it keeps happening, this needs a hosting-level fix (see chat).');
      }
    }).catch(function (e) {
      wasPending();
      console.warn('[Consistency] sign-in redirect error', e);
      dispatchError(friendlyAuthError(e));
    });

    window.ConsistencySync = {
      enabled: true,
      signIn: function () {
        try { sessionStorage.setItem(PENDING_KEY, '1'); } catch (e) {}
        authMod.signInWithRedirect(auth, provider).catch(function (e) {
          wasPending();
          console.warn('[Consistency] sign-in failed', e);
          dispatchError(friendlyAuthError(e));
        });
      },
      signOutUser: function () { return authMod.signOut(auth); },
      pullRemote: function (uid) {
        return fsMod.getDoc(fsMod.doc(db, 'consistencyApp', uid)).then(function (snap) {
          return snap.exists() ? snap.data() : null;
        });
      },
      pushRemote: function (uid, data) {
        return fsMod.setDoc(fsMod.doc(db, 'consistencyApp', uid), data);
      }
    };
  }).catch(function (e) {
    console.warn('[Consistency] could not load Firebase SDK', e);
    window.ConsistencySync = {
      enabled: false,
      signIn: function () {}, signOutUser: function () {},
      pullRemote: function () { return Promise.resolve(null); },
      pushRemote: function () { return Promise.resolve(); }
    };
    dispatchAuth(null);
  });
}
