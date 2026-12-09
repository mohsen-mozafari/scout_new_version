import { memo, useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';

export type VideoFitMode = 'contain' | 'cover';

export type PlayerCommand =
  | { type: 'togglePlay'; key: number }
  | { type: 'seekBy'; seconds: number; key: number }
  | { type: 'toggleCaptions'; key: number }
  | { type: 'setSpeed'; rate: number; key: number }
  | { type: 'setQuality'; quality: string; key: number }
  | { type: 'setFitMode'; fit: VideoFitMode; key: number }
  | { type: 'openSettings'; key: number };

export type YouTubeEmbedProps = {
  videoId: string;
  initialTime?: number;
  initialAutoplay?: boolean;
  seekRequest?: { seconds: number; key: number } | null;
  command?: PlayerCommand | null;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  onReady?: () => void;
  onError?: () => void;
  onSignInRequired?: () => void;
  onTimeUpdate?: (seconds: number) => void;
  onDurationChange?: (seconds: number) => void;
  onPlaybackChange?: (playing: boolean) => void;
  onEnded?: () => void;
  onCaptionsChange?: (enabled: boolean) => void;
  onCaptionsUnavailable?: () => void;
  onSpeedChange?: (rate: number) => void;
  onQualitiesChange?: (available: string[], current: string) => void;
  onVideoDimensions?: (width: number, height: number) => void;
  onRequestFullscreenToggle?: () => void;
  onUserActivity?: () => void;
};

/**
 * Dedicated Cinema-mode YouTube engine for m.youtube.com/watch.
 *
 * Key stability guarantees:
 * - Relies on pure CSS (!important) for container & video sizing instead of a MutationObserver
 *   style-fighting loop, preventing Android WebView relayout stalls when exiting fullscreen.
 * - Uses #movie_player's own playVideo()/pauseVideo() API so internal player state never
 *   fights the underlying <video> element (which previously caused choppy play-pause loops).
 * - Handles explicit syncLayout commands after orientation/fullscreen transitions settle.
 * - Reliable captions control combining #movie_player captions/cc module API + mobile CC button
 *   + HTML5 textTracks fallback, reporting real state and unavailability back to React Native.
 */
const CINEMA_ISOLATION_JS = `
(function() {
  if (window.__scoutCinemaInit) return;
  window.__scoutCinemaInit = true;

  var STYLE_ID = 'scout-cinema-isolation';
  var FIT_STYLE_ID = 'scout-cinema-fit';
  window.__scoutFitMode = 'contain';
  window.__scoutUserPaused = window.__scoutInitialAutoplay === false;
  window.__scoutTargetRate = 1;
  window.__scoutPreferredQuality = 'auto';

  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; -webkit-tap-highlight-color: transparent !important; }',
    'ytm-mobile-topbar-renderer, .mobile-topbar-header, ytm-pivot-bar-renderer, ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-item-section-renderer, ytm-engagement-panel-section-list-renderer, ytm-comments-entry-point-header-renderer, ytm-related-chip-cloud-renderer, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer, #header-bar { display: none !important; }',
    '#player-container-id { position: fixed !important; inset: 0 !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: 0 !important; padding: 0 !important; background: #000 !important; z-index: 10 !important; }',
    '#player, #movie_player, .html5-video-player, .player-size, .html5-video-container { position: relative !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; top: 0 !important; left: 0 !important; margin: 0 !important; padding: 0 !important; background: #000 !important; }',
    'video.html5-main-video { position: absolute !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: auto !important; transform: none !important; background: #000 !important; }',
    'ytm-bottom-sheet-renderer, .bottom-sheet-container, bottom-sheet-container, yt-bottom-sheet-view-model, yt-sheet-view-model, ytm-dialog, .dialog-container, tp-yt-paper-dialog, tp-yt-iron-dropdown, tp-yt-iron-overlay-backdrop, .ytp-popup, .ytp-settings-menu, .ytm-menu-popup, ytm-menu-renderer, div[role="dialog"], div[role="menu"], .yt-spec-bottom-sheet-layout, .yt-spec-bottom-sheet-layout__bottom-sheet-content { z-index: 99999 !important; max-height: 100vh !important; overflow-y: auto !important; -webkit-overflow-scrolling: touch !important; pointer-events: auto !important; }'
  ].join('\\n');

  function post(payload) {
    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    } catch (e) {}
  }

  function ensureStyle() {
    var root = document.head || document.documentElement;
    if (!root) return;
    if (!document.getElementById(STYLE_ID)) {
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = css;
      root.appendChild(style);
    }
    ensureFitStyle();
  }

  function ensureFitStyle() {
    var root = document.head || document.documentElement;
    if (!root) return;
    var el = document.getElementById(FIT_STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = FIT_STYLE_ID;
      root.appendChild(el);
    }
    var fit = window.__scoutFitMode === 'cover' ? 'cover' : 'contain';
    var nextRule = 'video.html5-main-video { object-fit: ' + fit + ' !important; }';
    if (el.textContent !== nextRule) {
      el.textContent = nextRule;
    }
  }

  function getPlayer() {
    return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  }

  function getVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function playViaPlayer() {
    var player = getPlayer();
    var video = getVideo();
    if (player && typeof player.playVideo === 'function') {
      try {
        player.playVideo();
        return;
      } catch (e) {}
    }
    if (video && video.paused && !video.ended && video.play) {
      video.play().catch(function() {});
    }
  }

  function pauseViaPlayer() {
    var player = getPlayer();
    var video = getVideo();
    if (player && typeof player.pauseVideo === 'function') {
      try {
        player.pauseVideo();
        return;
      } catch (e) {}
    }
    if (video && !video.paused && video.pause) {
      video.pause();
    }
  }

  function findCCButton() {
    return document.querySelector(
      'ytm-closed-captioning-button button, .ytp-subtitles-button, button.captions-icon, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="CC" i], button[aria-label*="زیرنویس"]'
    );
  }

  function findSettingsButton() {
    return document.querySelector(
      '.ytp-settings-button, ytm-settings-button button, button.icon-button.player-settings-icon, button.player-settings-icon, .player-settings-icon, button[aria-label*="Playback settings" i], button[aria-label*="Settings" i], button[aria-label*="Quality" i], button[aria-label*="More options" i]'
    );
  }

  ensureStyle();
  document.addEventListener('DOMContentLoaded', ensureStyle);
  window.addEventListener('load', ensureStyle);

  var lastActivityAt = 0;
  function notifyActivity() {
    var now = Date.now();
    if (now - lastActivityAt > 250) {
      lastActivityAt = now;
      post({ type: 'user_activity' });
    }
  }
  document.addEventListener('touchstart', notifyActivity, { passive: true, capture: true });
  document.addEventListener('pointerdown', notifyActivity, { passive: true, capture: true });

  document.addEventListener('click', function(ev) {
    notifyActivity();
    var target = ev.target;
    if (!target || !target.closest) return;

    var fsBtn = target.closest(
      '.fullscreen-icon, .ytp-fullscreen-button, button[aria-label*="Full screen" i], button[aria-label*="fullscreen" i], button[aria-label*="Exit full screen" i]'
    );
    if (fsBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      post({ type: 'toggle_fullscreen' });
      return;
    }

    var playPauseBtn = target.closest(
      '.player-controls-middle button, .ytp-play-button, button[aria-label*="Pause" i], button[aria-label*="Play" i]'
    );
    if (playPauseBtn) {
      var label = (playPauseBtn.getAttribute('aria-label') || '').toLowerCase();
      if (label.indexOf('pause') !== -1) {
        window.__scoutUserPaused = true;
      } else if (label.indexOf('play') !== -1) {
        window.__scoutUserPaused = false;
      }
    }
  }, true);

  function disableAutonav() {
    var player = getPlayer();
    if (!player) return;
    try {
      if (typeof player.setAutonav === 'function') player.setAutonav(false);
    } catch (e) {}
    try {
      if (typeof player.setAutonavState === 'function') player.setAutonavState(1);
    } catch (e) {}
  }

  var resizeTimer = null;
  function handleViewportResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      try { window.scrollTo(0, 0); } catch (e) {}
      ensureStyle();
    }, 180);
  }

  window.addEventListener('resize', handleViewportResize);

  var readySent = false;
  var endedSent = false;
  var lastTime = -1;
  var lastDuration = -1;
  var lastPlaying = null;
  var lastCaptions = null;
  var lastDims = '';
  var lastQualitySig = '';
  var signInNotified = false;
  var autoplayTried = false;

  function reportQualities() {
    var player = getPlayer();
    if (!player) return;
    var levels = [];
    var current = 'auto';
    try {
      if (typeof player.getAvailableQualityLevels === 'function') {
        var raw = player.getAvailableQualityLevels();
        if (Array.isArray(raw)) {
          for (var i = 0; i < raw.length; i++) {
            var q = raw[i];
            if (typeof q === 'string' && q && q !== 'auto' && q !== 'default' && levels.indexOf(q) === -1) {
              levels.push(q);
            }
          }
        }
      }
      if (typeof player.getPlaybackQuality === 'function') {
        var cur = player.getPlaybackQuality();
        if (typeof cur === 'string' && cur && cur !== 'unknown') {
          current = cur;
        }
      }
    } catch (e) {}
    if (!levels.length && current === 'auto') return;
    var sig = levels.join(',') + '|' + current;
    if (sig !== lastQualitySig) {
      lastQualitySig = sig;
      post({ type: 'qualities', available: levels, current: current });
    }
  }

  function markReady() {
    if (!readySent) {
      readySent = true;
      post({ type: 'ready' });
    }
  }

  function reportDimensions(video) {
    if (!video || !video.videoWidth || !video.videoHeight) return;
    var key = video.videoWidth + 'x' + video.videoHeight;
    if (key !== lastDims) {
      lastDims = key;
      post({ type: 'dimensions', width: video.videoWidth, height: video.videoHeight });
    }
  }

  function detectCaptions(video) {
    var player = getPlayer();
    if (player && typeof player.getOption === 'function') {
      try {
        var modNames = ['captions', 'cc'];
        for (var m = 0; m < modNames.length; m++) {
          var track = player.getOption(modNames[m], 'track');
          if (track && (track.languageCode || track.vss_id || track.displayName)) {
            return true;
          }
        }
      } catch (e) {}
    }
    var ccBtn = findCCButton();
    if (ccBtn) {
      var pressed = ccBtn.getAttribute('aria-pressed');
      if (pressed === 'true') return true;
      if (pressed === 'false') return false;
      if (ccBtn.classList && (ccBtn.classList.contains('ytm-closed-captioning-button-enabled') || ccBtn.classList.contains('active'))) {
        return true;
      }
    }
    if (video && video.textTracks) {
      for (var i = 0; i < video.textTracks.length; i++) {
        if (video.textTracks[i].mode === 'showing') return true;
      }
    }
    return false;
  }

  function reportTime(video, force) {
    if (!video || !Number.isFinite(video.currentTime)) return;
    var sec = Math.floor(video.currentTime);
    if (force || sec !== lastTime) {
      lastTime = sec;
      post({ type: 'time', seconds: sec });
    }
    if (Number.isFinite(video.duration) && video.duration > 0) {
      var dur = Math.floor(video.duration);
      if (force || dur !== lastDuration) {
        lastDuration = dur;
        post({ type: 'duration', seconds: dur });
      }
    }
  }

  function bindVideo(video) {
    if (!video || video.__scoutBound) return;
    video.__scoutBound = true;
    ensureStyle();

    ['loadedmetadata', 'loadeddata', 'canplay', 'playing'].forEach(function(evt) {
      video.addEventListener(evt, function() {
        markReady();
        reportDimensions(video);
        reportTime(video, false);
        if (window.__scoutTargetRate && window.__scoutTargetRate !== 1 && Math.abs(video.playbackRate - window.__scoutTargetRate) > 0.01) {
          video.playbackRate = window.__scoutTargetRate;
        }
      });
    });

    video.addEventListener('timeupdate', function() {
      reportTime(video, false);
    });

    video.addEventListener('play', function() {
      markReady();
      disableAutonav();
      endedSent = false;
      window.__scoutUserPaused = false;
      if (lastPlaying !== true) {
        lastPlaying = true;
        post({ type: 'playback', playing: true });
      }
    });

    video.addEventListener('pause', function() {
      if (lastPlaying !== false) {
        lastPlaying = false;
        post({ type: 'playback', playing: false });
      }
    });

    video.addEventListener('ended', function() {
      disableAutonav();
      pauseViaPlayer();
      if (lastPlaying !== false) {
        lastPlaying = false;
        post({ type: 'playback', playing: false });
      }
      if (!endedSent) {
        endedSent = true;
        post({ type: 'ended' });
      }
    });

    disableAutonav();
    if (!autoplayTried) {
      autoplayTried = true;
      if (window.__scoutInitialAutoplay === false) {
        if (!video.paused) {
          pauseViaPlayer();
        }
      } else if (video.paused) {
        playViaPlayer();
      }
    }
  }

  function wakeMobileControls() {
    var overlay = document.querySelector('#player-control-overlay, .player-controls-background, #movie_player');
    if (overlay && typeof overlay.click === 'function') {
      overlay.click();
    }
  }

  function pickCaptionTrack(list) {
    if (!Array.isArray(list) || list.length === 0) return null;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (t && typeof t.languageCode === 'string' && t.languageCode.toLowerCase().indexOf('en') === 0) {
        return t;
      }
    }
    return list[0];
  }

  function trySetCaptionsViaApi(player, enable) {
    if (!player || typeof player.setOption !== 'function') return false;
    var mods = ['captions', 'cc'];
    try {
      if (!enable) {
        for (var i = 0; i < mods.length; i++) {
          try { player.setOption(mods[i], 'track', {}); } catch (e) {}
        }
        return true;
      }
      if (typeof player.loadModule === 'function') {
        for (var j = 0; j < mods.length; j++) {
          try { player.loadModule(mods[j]); } catch (e) {}
        }
      }
      for (var k = 0; k < mods.length; k++) {
        var list = typeof player.getOption === 'function' ? player.getOption(mods[k], 'tracklist') : null;
        var chosen = pickCaptionTrack(list);
        if (chosen) {
          player.setOption(mods[k], 'track', chosen);
          return true;
        }
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  function toggleCaptionsReliable(player, video) {
    var currentlyOn = detectCaptions(video);
    var wantOn = !currentlyOn;

    if (!wantOn) {
      trySetCaptionsViaApi(player, false);
      var ccBtnOff = findCCButton();
      if (ccBtnOff && ccBtnOff.getAttribute('aria-pressed') === 'true') {
        ccBtnOff.click();
      }
      if (video && video.textTracks) {
        for (var i = 0; i < video.textTracks.length; i++) {
          video.textTracks[i].mode = 'disabled';
        }
      }
      lastCaptions = false;
      post({ type: 'captions', enabled: false });
      return;
    }

    // Turning ON: try API first, then CC button, then delayed API/button/textTracks
    var enabledNow = trySetCaptionsViaApi(player, true);
    if (enabledNow) {
      lastCaptions = true;
      post({ type: 'captions', enabled: true });
      return;
    }

    var ccBtn = findCCButton();
    if (ccBtn) {
      ccBtn.click();
      setTimeout(function() {
        var active = detectCaptions(getVideo());
        lastCaptions = active;
        post({ type: 'captions', enabled: active });
        if (!active) post({ type: 'captions_unavailable' });
      }, 280);
      return;
    }

    // Load module was just called; wake controls and retry both API & CC button
    wakeMobileControls();
    setTimeout(function() {
      var p = getPlayer();
      var v = getVideo();
      if (trySetCaptionsViaApi(p, true)) {
        lastCaptions = true;
        post({ type: 'captions', enabled: true });
        return;
      }
      var delayedBtn = findCCButton();
      if (delayedBtn) {
        delayedBtn.click();
        setTimeout(function() {
          var active = detectCaptions(getVideo());
          lastCaptions = active;
          post({ type: 'captions', enabled: active });
          if (!active) post({ type: 'captions_unavailable' });
        }, 240);
        return;
      }
      if (v && v.textTracks && v.textTracks.length > 0) {
        for (var j = 0; j < v.textTracks.length; j++) {
          v.textTracks[j].mode = j === 0 ? 'showing' : 'disabled';
        }
        lastCaptions = true;
        post({ type: 'captions', enabled: true });
        return;
      }
      lastCaptions = false;
      post({ type: 'captions', enabled: false });
      post({ type: 'captions_unavailable' });
    }, 260);
  }

  window.__scoutCmd = function(cmd) {
    var player = getPlayer();
    var video = getVideo();

    if (cmd.type === 'seekTo') {
      var targetSec = Math.max(0, Math.floor(cmd.seconds || 0));
      window.__scoutUserPaused = false;
      if (player && typeof player.seekTo === 'function') {
        try { player.seekTo(targetSec, true); } catch (e) {}
        playViaPlayer();
      } else if (video) {
        video.currentTime = targetSec;
        playViaPlayer();
      }
      lastTime = targetSec;
      post({ type: 'time', seconds: targetSec });
      return;
    }

    if (cmd.type === 'togglePlay') {
      var isCurrentlyPaused = video ? (video.paused || video.ended) : true;
      if (isCurrentlyPaused) {
        window.__scoutUserPaused = false;
        playViaPlayer();
      } else {
        window.__scoutUserPaused = true;
        pauseViaPlayer();
      }
      return;
    }

    if (cmd.type === 'seekBy') {
      var delta = Number(cmd.seconds) || 0;
      var cur = (player && typeof player.getCurrentTime === 'function')
        ? player.getCurrentTime()
        : (video ? video.currentTime : 0);
      var dur = (player && typeof player.getDuration === 'function')
        ? player.getDuration()
        : (video ? video.duration : 0);
      if (!Number.isFinite(cur)) return;
      var next = Math.max(0, cur + delta);
      if (Number.isFinite(dur) && dur > 0) next = Math.min(dur, next);
      if (player && typeof player.seekTo === 'function') {
        try { player.seekTo(next, true); } catch (e) {}
      } else if (video) {
        video.currentTime = next;
      }
      lastTime = Math.floor(next);
      post({ type: 'time', seconds: lastTime });
      return;
    }

    if (cmd.type === 'setSpeed') {
      var rate = Number(cmd.rate) || 1;
      window.__scoutTargetRate = rate;
      if (player && typeof player.setPlaybackRate === 'function') {
        try { player.setPlaybackRate(rate); } catch (e) {}
      }
      if (video) {
        video.playbackRate = rate;
      }
      post({ type: 'speed', rate: rate });
      return;
    }

    if (cmd.type === 'setQuality') {
      var targetQ = typeof cmd.quality === 'string' && cmd.quality ? cmd.quality : 'auto';
      window.__scoutPreferredQuality = targetQ;
      if (player) {
        try {
          if (targetQ === 'auto' || targetQ === 'default') {
            if (typeof player.setPlaybackQualityRange === 'function') {
              player.setPlaybackQualityRange('tiny', 'highres');
            }
            if (typeof player.setPlaybackQuality === 'function') {
              player.setPlaybackQuality('default');
            }
          } else {
            if (typeof player.setPlaybackQualityRange === 'function') {
              player.setPlaybackQualityRange(targetQ, targetQ);
            }
            if (typeof player.setPlaybackQuality === 'function') {
              player.setPlaybackQuality(targetQ);
            }
          }
        } catch (e) {}
      }
      lastQualitySig = '';
      setTimeout(reportQualities, 350);
      setTimeout(reportQualities, 1100);
      return;
    }

    if (cmd.type === 'setFitMode') {
      window.__scoutFitMode = cmd.fit === 'cover' ? 'cover' : 'contain';
      ensureFitStyle();
      return;
    }

    if (cmd.type === 'toggleCaptions') {
      toggleCaptionsReliable(player, video);
      return;
    }

    if (cmd.type === 'openSettings') {
      var existing = findSettingsButton();
      if (existing) {
        existing.click();
        return;
      }
      wakeMobileControls();
      setTimeout(function() {
        var btn = findSettingsButton();
        if (btn) btn.click();
      }, 180);
    }
  };

  var ticks = 0;
  setInterval(function() {
    ticks++;
    ensureStyle();
    var video = getVideo();
    if (video) {
      bindVideo(video);
      reportDimensions(video);
      if (video.readyState >= 2 || video.currentTime > 0 || !video.paused) {
        markReady();
        reportQualities();
      }
      var captionsOn = detectCaptions(video);
      if (captionsOn !== lastCaptions) {
        lastCaptions = captionsOn;
        post({ type: 'captions', enabled: captionsOn });
      }
    }
    if (!signInNotified && ticks % 3 === 0 && (!video || video.readyState < 2)) {
      var text = (document.body && document.body.textContent) || '';
      if (/sign in to confirm you.?re not a bot/i.test(text) || /confirm your age/i.test(text)) {
        signInNotified = true;
        markReady();
        post({ type: 'signin_required' });
      }
    }
  }, 1000);
})();
true;
`;

export const YOUTUBE_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function isAllowedCinemaNavigation(req: WebViewNavigation, expectedVideoId: string): boolean {
  const url = req.url || '';
  if (!url) return false;
  if ('isTopFrame' in req && req.isTopFrame === false) return true;
  if (url === 'about:blank') return true;
  if (!/^https?:\/\//i.test(url)) return false;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'accounts.google.com' ||
      host === 'consent.youtube.com' ||
      host === 'consent.google.com'
    ) {
      return true;
    }

    const isYouTube =
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube.com';
    if (!isYouTube) return false;

    if (parsed.pathname.startsWith('/watch')) {
      const targetId = parsed.searchParams.get('v');
      return targetId === expectedVideoId;
    }
    if (parsed.pathname.startsWith('/shorts/')) {
      const shortsId = parsed.pathname.slice('/shorts/'.length).split('/')[0];
      return shortsId === expectedVideoId;
    }
    return false;
  } catch {
    return false;
  }
}

const TEARDOWN_MEDIA_JS = `
(function() {
  try {
    var p = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    if (p && typeof p.pauseVideo === 'function') p.pauseVideo();
    if (p && typeof p.stopVideo === 'function') p.stopVideo();
    var vids = document.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      vids[i].pause();
      vids[i].muted = true;
      vids[i].removeAttribute('src');
      vids[i].load();
    }
    window.location.replace('about:blank');
  } catch (e) {}
})();
true;
`;

export const YouTubeEmbed = memo(function YouTubeEmbed({
  videoId,
  initialTime = 0,
  initialAutoplay = true,
  seekRequest,
  command,
  onLoadStart,
  onLoadEnd,
  onReady,
  onError,
  onSignInRequired,
  onTimeUpdate,
  onDurationChange,
  onPlaybackChange,
  onEnded,
  onCaptionsChange,
  onCaptionsUnavailable,
  onSpeedChange,
  onQualitiesChange,
  onVideoDimensions,
  onRequestFullscreenToggle,
  onUserActivity,
}: YouTubeEmbedProps) {
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const loadedKeyRef = useRef<string | null>(null);

  const callbacksRef = useRef({
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onEnded,
    onCaptionsChange,
    onCaptionsUnavailable,
    onSpeedChange,
    onQualitiesChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
    onUserActivity,
  });
  callbacksRef.current = {
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onEnded,
    onCaptionsChange,
    onCaptionsUnavailable,
    onSpeedChange,
    onQualitiesChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
    onUserActivity,
  };

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, Math.floor(seekRequest.seconds));
    webRef.current?.injectJavaScript(
      `window.__scoutCmd && window.__scoutCmd({ type: 'seekTo', seconds: ${sec} }); true;`,
    );
  }, [seekRequest]);

  useEffect(() => {
    if (!command) return;
    const payload = JSON.stringify(command);
    webRef.current?.injectJavaScript(
      `window.__scoutCmd && window.__scoutCmd(${payload}); true;`,
    );
  }, [command]);

  useEffect(() => {
    const currentWeb = webRef.current;
    return () => {
      try {
        currentWeb?.injectJavaScript(TEARDOWN_MEDIA_JS);
      } catch {
        // WebView already torn down
      }
      try {
        currentWeb?.stopLoading();
      } catch {
        // WebView already torn down
      }
    };
  }, []);

  const startSec = Math.max(0, Math.floor(initialTime));
  const source = useMemo(
    () => ({
      uri:
        startSec > 0
          ? `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1&t=${startSec}s`
          : `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1`,
    }),
    [videoId, startSec],
  );

  const injectedBeforeLoad = useMemo(
    () => `window.__scoutInitialAutoplay = ${initialAutoplay ? 'true' : 'false'}; true;`,
    [initialAutoplay],
  );

  return (
    <WebView
      ref={webRef}
      key={videoId}
      source={source}
      style={styles.webview}
      userAgent={YOUTUBE_MOBILE_UA}
      androidLayerType="hardware"
      cacheEnabled
      allowsProtectedMedia
      allowsFullscreenVideo={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      scrollEnabled={false}
      nestedScrollEnabled={false}
      overScrollMode="never"
      bounces={false}
      setSupportMultipleWindows={false}
      injectedJavaScriptBeforeContentLoaded={injectedBeforeLoad}
      injectedJavaScript={CINEMA_ISOLATION_JS}
      onShouldStartLoadWithRequest={(req) => isAllowedCinemaNavigation(req, videoId)}
      onRenderProcessGone={() => callbacksRef.current.onError?.()}
      onLoadStart={() => {
        if (loadedKeyRef.current !== videoId) {
          callbacksRef.current.onLoadStart?.();
        }
      }}
      onLoadProgress={(event) => {
        if (event.nativeEvent.progress >= 0.85) {
          loadedKeyRef.current = videoId;
          callbacksRef.current.onReady?.();
        }
      }}
      onLoad={() => {
        loadedKeyRef.current = videoId;
        callbacksRef.current.onLoadEnd?.();
      }}
      onLoadEnd={() => {
        loadedKeyRef.current = videoId;
        callbacksRef.current.onLoadEnd?.();
      }}
      onError={() => callbacksRef.current.onError?.()}
      onHttpError={(event) => {
        if (event.nativeEvent.statusCode >= 400) {
          callbacksRef.current.onError?.();
        }
      }}
      onMessage={(event: WebViewMessageEvent) => {
        try {
          const parsed: unknown = JSON.parse(event.nativeEvent.data);
          if (!parsed || typeof parsed !== 'object') return;
          const type = 'type' in parsed ? parsed.type : undefined;
          const seconds = 'seconds' in parsed ? parsed.seconds : undefined;
          const playing = 'playing' in parsed ? parsed.playing : undefined;
          const enabled = 'enabled' in parsed ? parsed.enabled : undefined;
          const rate = 'rate' in parsed ? parsed.rate : undefined;
          const width = 'width' in parsed ? parsed.width : undefined;
          const height = 'height' in parsed ? parsed.height : undefined;
          const cb = callbacksRef.current;

          if (type === 'ready') {
            loadedKeyRef.current = videoId;
            cb.onReady?.();
          }
          if (type === 'signin_required') cb.onSignInRequired?.();
          if (type === 'time' && typeof seconds === 'number') {
            loadedKeyRef.current = videoId;
            cb.onTimeUpdate?.(seconds);
          }
          if (type === 'duration' && typeof seconds === 'number') {
            cb.onDurationChange?.(seconds);
          }
          if (type === 'playback' && typeof playing === 'boolean') {
            loadedKeyRef.current = videoId;
            cb.onPlaybackChange?.(playing);
          }
          if (type === 'ended') {
            cb.onEnded?.();
          }
          if (type === 'captions' && typeof enabled === 'boolean') {
            cb.onCaptionsChange?.(enabled);
          }
          if (type === 'captions_unavailable') {
            cb.onCaptionsUnavailable?.();
          }
          if (type === 'speed' && typeof rate === 'number') {
            cb.onSpeedChange?.(rate);
          }
          if (type === 'qualities') {
            const available =
              'available' in parsed && Array.isArray(parsed.available)
                ? parsed.available.filter((q): q is string => typeof q === 'string')
                : [];
            const current =
              'current' in parsed && typeof parsed.current === 'string'
                ? parsed.current
                : 'auto';
            cb.onQualitiesChange?.(available, current);
          }
          if (type === 'dimensions' && typeof width === 'number' && typeof height === 'number') {
            cb.onVideoDimensions?.(width, height);
          }
          if (type === 'toggle_fullscreen') {
            cb.onRequestFullscreenToggle?.();
          }
          if (type === 'user_activity') {
            cb.onUserActivity?.();
          }
        } catch {
          // Ignore malformed bridge messages
        }
      }}
    />
  );
});

const styles = StyleSheet.create({
  webview: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
  },
});
