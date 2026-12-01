const audio = document.querySelector('#audio');
const playlistItems = [...document.querySelectorAll('.playlist-item')];
const playButton = document.querySelector('#play-button');
const progress = document.querySelector('#progress');
const volume = document.querySelector('#volume');
const currentTime = document.querySelector('#current-time');
const duration = document.querySelector('#duration');
const nowTitle = document.querySelector('#now-title');
const trackCount = document.querySelector('#track-count');
const visualizer = document.querySelector('#visualizer-canvas');
const visualizerContext = visualizer.getContext('2d');
const discordStatus = document.querySelector('#discord-status');
const activityName = document.querySelector('#activity-name');
const activityDetails = document.querySelector('#activity-details');
const activityCover = document.querySelector('#activity-cover');
const discordUsername = document.querySelector('#discord-username');
const parisTime = document.querySelector('#paris-time');
const avatarImages = [...document.querySelectorAll('.profile-photo, .discord-avatar')];
const pages = [...document.querySelectorAll('.player-page, .discord-page, .paris-page')];

const discordUserId = '659094544939352064';
const FALLBACK_AVATAR = 'archiste.png';
const AVATAR_KEY = 'archiste:discord-avatar';
const VOLUME_KEY = 'archiste:volume';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let discordSocket;
let discordHeartbeat;
let reconnectDelay = 2000;
let audioContext;
let analyser;
let frequencyData;
let animationFrame = 0;
let currentIndex = 0;

const formatTime = (seconds) => {
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;
};

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
  }
}

function setFill(input, ratio) {
  input.style.setProperty('--fill', `${Math.max(0, Math.min(1, ratio)) * 100}%`);
}

function discordAvatarUrl(user) {
  if (!user || !user.id || !user.avatar) return '';
  if (!/^\d+$/.test(user.id) || !/^[a-z_0-9]+$/i.test(user.avatar)) return '';
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=256`;
}

function setAvatar(url) {
  if (!url) return;
  avatarImages.forEach((image) => {
    if (image.dataset.avatarUrl === url) return;
    image.dataset.avatarUrl = url;
    image.src = url;
  });
  updateMediaSessionArtwork();
}

avatarImages.forEach((image) => {
  image.addEventListener('error', () => {
    if (image.dataset.avatarUrl) {
      delete image.dataset.avatarUrl;
      image.src = FALLBACK_AVATAR;
    }
  });
});

const cachedAvatar = storageGet(AVATAR_KEY);
if (cachedAvatar && cachedAvatar.startsWith('https://cdn.discordapp.com/avatars/')) {
  setAvatar(cachedAvatar);
}

function setActivityCover(url) {
  activityCover.replaceChildren();
  if (!url) return;
  try {
    const imageUrl = new URL(url);
    if (imageUrl.protocol !== 'https:') return;
    const image = document.createElement('img');
    image.src = imageUrl.href;
    image.alt = '';
    image.loading = 'lazy';
    activityCover.append(image);
  } catch {
  }
}

function updateMediaSessionArtwork() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.metadata) return;
  const artwork = avatarImages[0]?.src;
  if (artwork) navigator.mediaSession.metadata.artwork = [{ src: artwork, sizes: '256x256' }];
}

function updateMediaSession(title) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  navigator.mediaSession.metadata = new MediaMetadata({ title, artist: 'Archiste', album: 'Mes likes' });
  updateMediaSessionArtwork();
}

function loadTrack(index, play = false) {
  const item = playlistItems[index];
  if (!item) return;
  currentIndex = index;
  audio.src = item.dataset.src;
  const title = item.querySelector('.track-name').textContent.trim();
  nowTitle.textContent = title;
  document.title = `${title} · Archiste`;
  playlistItems.forEach((entry, entryIndex) => {
    const isActive = entryIndex === index;
    entry.classList.toggle('active', isActive);
    if (isActive) entry.setAttribute('aria-current', 'true');
    else entry.removeAttribute('aria-current');
  });
  item.scrollIntoView({ block: 'nearest' });
  updateMediaSession(title);
  if (play) audio.play().catch(() => {});
}

const previousTrack = () => loadTrack((currentIndex - 1 + playlistItems.length) % playlistItems.length, true);
const nextTrack = () => loadTrack((currentIndex + 1) % playlistItems.length, true);
const togglePlayback = () => {
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
};

function setPlayState(isPlaying) {
  playButton.dataset.state = isPlaying ? 'playing' : 'paused';
  playButton.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
}

function startVisualizer() {
  try {
    if (!audioContext) {
      audioContext = new AudioContext();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      audioContext.createMediaElementSource(audio).connect(analyser);
      analyser.connect(audioContext.destination);
      frequencyData = new Uint8Array(analyser.frequencyBinCount);
    }
    if (audioContext.state === 'suspended') audioContext.resume();
  } catch {
    return;
  }
  cancelAnimationFrame(animationFrame);
  drawVisualizer();
}

function stopVisualizer() {
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  visualizerContext.clearRect(0, 0, visualizer.width, visualizer.height);
}

function drawVisualizer() {
  const width = visualizer.clientWidth;
  const height = visualizer.clientHeight;
  const pixelRatio = window.devicePixelRatio || 1;
  if (visualizer.width !== Math.round(width * pixelRatio) || visualizer.height !== Math.round(height * pixelRatio)) {
    visualizer.width = Math.round(width * pixelRatio);
    visualizer.height = Math.round(height * pixelRatio);
  }
  visualizerContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  analyser.getByteFrequencyData(frequencyData);
  visualizerContext.clearRect(0, 0, width, height);
  const barCount = 42;
  const gap = 3;
  const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

  for (let index = 0; index < barCount; index += 1) {
    const sampleIndex = Math.floor((index / barCount) * frequencyData.length);
    const energy = frequencyData[sampleIndex] / 255;
    const barHeight = 4 + energy * (height - 8);
    const x = index * (barWidth + gap);
    const gradient = visualizerContext.createLinearGradient(0, height, 0, height - barHeight);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(1, '#777777');
    visualizerContext.fillStyle = gradient;
    visualizerContext.fillRect(x, height - barHeight, barWidth, barHeight);
  }

  animationFrame = requestAnimationFrame(drawVisualizer);
}

function setDiscordStatus(statusClass, label) {
  discordStatus.className = `discord-status ${statusClass}`;
  discordStatus.replaceChildren();
  const statusIndicator = document.createElement('i');
  statusIndicator.setAttribute('aria-hidden', 'true');
  discordStatus.append(statusIndicator, document.createTextNode(` ${label}`));
}

function updateDiscordActivity(presence) {
  const allowedStatuses = new Set(['online', 'idle', 'dnd', 'offline']);
  const status = allowedStatuses.has(presence.discord_status) ? presence.discord_status : 'offline';

  const avatarUrl = discordAvatarUrl(presence.discord_user);
  if (avatarUrl) {
    setAvatar(avatarUrl);
    storageSet(AVATAR_KEY, avatarUrl);
  }

  discordUsername.textContent = 'archiste.';
  discordUsername.dataset.text = 'archiste.';
  setDiscordStatus(status, status.toUpperCase());

  if (presence.spotify) {
    activityName.textContent = presence.spotify.song;
    activityDetails.textContent = `Spotify · ${presence.spotify.artist}`;
    setActivityCover(presence.spotify.album_art_url);
    return;
  }

  const activity = presence.activities?.find((entry) => entry.type !== 4);
  if (activity) {
    activityName.textContent = activity.name;
    activityDetails.textContent = activity.details || activity.state || 'Activité en cours';
    setActivityCover('');
    return;
  }

  activityName.textContent = status === 'offline' ? 'Hors ligne' : 'Aucune activité';
  activityDetails.textContent = status === 'offline' ? 'Discord non connecté' : 'En ligne sur Discord';
  setActivityCover('');
}

function connectDiscord() {
  const socket = new WebSocket('wss://api.lanyard.rest/socket');
  discordSocket = socket;

  socket.addEventListener('open', () => {
    reconnectDelay = 2000;
    socket.send(JSON.stringify({ op: 2, d: { subscribe_to_id: discordUserId } }));
  });

  socket.addEventListener('message', ({ data }) => {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.op === 1) {
      clearInterval(discordHeartbeat);
      discordHeartbeat = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ op: 3 }));
      }, message.d.heartbeat_interval);
    }
    if (message.op === 0 && message.d) updateDiscordActivity(message.d);
  });

  socket.addEventListener('close', () => {
    clearInterval(discordHeartbeat);
    setDiscordStatus('offline', 'DÉCONNECTÉ');
    setTimeout(connectDiscord, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  });

  socket.addEventListener('error', () => socket.close());
}

const parisFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function updateParisTime() {
  const now = new Date();
  const timeValues = Object.fromEntries(parisFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
  const text = `${timeValues.hour}:${timeValues.minute}:${timeValues.second}`;
  parisTime.textContent = text;
  parisTime.dataset.glitch = text;
  parisTime.dateTime = now.toISOString();

  parisTime.classList.remove('clock-glitch', 'clock-minute-glitch');
  if (reducedMotion.matches) return;
  void parisTime.offsetWidth;
  parisTime.classList.add('clock-glitch');
  if (timeValues.second === '00') parisTime.classList.add('clock-minute-glitch');
}

function tickClock() {
  updateParisTime();
  setTimeout(tickClock, 1000 - (Date.now() % 1000) + 5);
}

function navigateToPage(direction) {
  const currentPage = pages.reduce((closestIndex, page, index) => {
    const distance = Math.abs(page.getBoundingClientRect().top);
    const closestDistance = Math.abs(pages[closestIndex].getBoundingClientRect().top);
    return distance < closestDistance ? index : closestIndex;
  }, 0);
  const nextIndex = Math.max(0, Math.min(pages.length - 1, currentPage + direction));
  if (nextIndex === currentPage) return;

  if (!reducedMotion.matches) {
    document.body.classList.remove('glitching');
    void document.body.offsetWidth;
    document.body.classList.add('glitching');
    setTimeout(() => document.body.classList.remove('glitching'), 500);
  }
  pages[nextIndex].scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  const isFormField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;

  if (event.key === 'ArrowRight' && !isFormField) {
    event.preventDefault();
    navigateToPage(1);
  } else if (event.key === 'ArrowLeft' && !isFormField) {
    event.preventDefault();
    navigateToPage(-1);
  } else if (event.code === 'Space' && !isFormField && target.tagName !== 'BUTTON' && target.tagName !== 'A') {
    event.preventDefault();
    togglePlayback();
  }
});

playlistItems.forEach((item, index) => {
  item.tabIndex = 0;
  item.addEventListener('click', () => loadTrack(index, true));
  item.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      loadTrack(index, true);
    }
  });
});

document.querySelector('#previous-button').addEventListener('click', previousTrack);
document.querySelector('#next-button').addEventListener('click', nextTrack);
playButton.addEventListener('click', togglePlayback);

volume.addEventListener('input', () => {
  audio.volume = Number(volume.value);
  setFill(volume, audio.volume);
  storageSet(VOLUME_KEY, String(audio.volume));
});

progress.addEventListener('input', () => {
  if (audio.duration) audio.currentTime = (progress.value / 100) * audio.duration;
  setFill(progress, progress.value / 100);
});

audio.addEventListener('loadedmetadata', () => { duration.textContent = formatTime(audio.duration); });
audio.addEventListener('error', () => { nowTitle.textContent = 'Fichier audio introuvable'; });
audio.addEventListener('timeupdate', () => {
  currentTime.textContent = formatTime(audio.currentTime);
  const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
  progress.value = ratio * 100;
  setFill(progress, ratio);
});
audio.addEventListener('play', () => {
  startVisualizer();
  setPlayState(true);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
});
audio.addEventListener('pause', () => {
  stopVisualizer();
  setPlayState(false);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
});
audio.addEventListener('ended', nextTrack);

if ('mediaSession' in navigator) {
  const actions = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    previoustrack: previousTrack,
    nexttrack: nextTrack,
    seekto: ({ seekTime }) => { if (Number.isFinite(seekTime)) audio.currentTime = seekTime; },
  };
  Object.entries(actions).forEach(([action, handler]) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
    }
  });
}

const savedVolume = Number(storageGet(VOLUME_KEY));
if (storageGet(VOLUME_KEY) !== null && savedVolume >= 0 && savedVolume <= 1) volume.value = String(savedVolume);
audio.volume = Number(volume.value);
setFill(volume, audio.volume);
setFill(progress, 0);
setPlayState(false);
trackCount.textContent = `${String(playlistItems.length).padStart(2, '0')} titres`;
loadTrack(0);
connectDiscord();
tickClock();
