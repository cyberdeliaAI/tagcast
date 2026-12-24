"use strict";

// One answer to "does this still belong to what is on screen?"
//
// A reply can arrive after a reload, a disconnect, a switch to the demo or a newer request of the
// same feature. Capture the owner before an await and ask it afterwards:
//
//   view.request += 1;
//   const current = stillCurrent(view);
//   const data = await api("/api/...");
//   if (!current()) return;
//
// The library copy, the account session and live or demo mode always count. Options:
//   idle: true      a running library load ends the work as well
//   when: () => …   what else this feature needs, such as an open dialog or the same album
//
// A draft that spans several requests stores libraryOwner() and asks ownerCurrent(draft).
function libraryOwner() {
  return {details: state.details, session: state.connection.playback_session, mode: state.mode};
}

function ownerCurrent(owner) {
  return Boolean(owner) && owner.details === state.details && owner.session === state.connection.playback_session
    && (owner.mode === undefined || owner.mode === state.mode);
}

function stillCurrent(view = null, {idle = false, when = null} = {}) {
  const owner = libraryOwner(), request = view?.request;
  return () => ownerCurrent(owner) && (!view || view.request === request)
    && !(idle && state.loading) && (!when || Boolean(when()));
}
