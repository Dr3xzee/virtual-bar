// ======= CONFIG =======
const firebaseConfig = { apiKey: "AIzaSyDQ4DBDEsIA_1pexrK_2EJeOFW0WF31wHI", authDomain: "virtual-bar-92aa4.firebaseapp.com", projectId: "virtual-bar-92aa4", storageBucket: "virtual-bar-92aa4.firebasestorage.app", messagingSenderId: "403620841849", appId: "1:403620841849:web:e33c13dc010f7b0cd407a8", measurementId: "G-Z7QPPNFDBE" };

// ======= MVP STATE =======
const state = {
  me: null, // { id, name, avatar, x, y, coins, drink }
  users: {}, // id -> user
  moving: { x: 0, y: 0 },
  speed: 8,
  tickMs: 60,
  myTask: null // { text, type, value, reward, target? }
};

// DJ Booth state
let currentTrackUrl = null;
let isLoadingTrack = false; // Flag to prevent race conditions

const app = firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const usersRef = db.ref('bar/users');
const chatRef = db.ref('bar/chat');
const tasksRef = db.ref('bar/tasks');
const musicRef = db.ref('bar/music');

// Random helpers
const EMOJIS = ["😎","🕶️","😈","🦹🏾‍♂️","🧊","🥃","🍹","🧢","🦍","👑","🤑","🦅","🔥","💫","🤠","🦊","🐍","🦈"];
const randEmoji = () => EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
const id = () => Math.random().toString(36).slice(2, 10);

// DOM
const el = (sel) => document.querySelector(sel);
const joinSec = el('#join');
const barSec = el('#bar');
const nameInput = el('#nameInput');
const avatarInput = el('#avatarInput');
const youBadge = el('#youBadge');
const coinBadge = el('#coinBadge');
const onlineCount = el('#onlineCount');
const leaveBtn = el('#leaveBtn');
const playArea = el('#playArea');
const avatars = el('#avatars');
const chatList = el('#chatList');
const chatInput = el('#chatInput');
const chatForm = el('#chatForm');
const shopMsg = el('#shopMsg');
const taskText = el('#taskText');
const taskReward = el('#taskReward');
const loading = el('#loading');
const joystick = el('#joystick');
const joystickKnob = el('#joystick-knob');
const chatSection = el('#chatSection');
const chatToggle = el('#chatToggle');
const barMusic = el('#barMusic');
const djUpload = el('#djUpload');
const djPlay = el('#djPlay');
const djOff = el('#djOff');

// Store current track
let currentTrack = null;

document.getElementById('joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return;
  const avatar = (avatarInput.value.trim() || randEmoji()).slice(0,3);
  const myId = id();
  const areaRect = playArea.getBoundingClientRect();
  const start = {
    id: myId,
    name,
    avatar,
    x: Math.floor(areaRect.width * 0.5 + (Math.random() * 60 - 30)),
    y: Math.floor(areaRect.height * 0.5 + (Math.random() * 60 - 30)),
    coins: 0,
    drink: null,
    ts: Date.now()
  };
  state.me = start;

  loading.classList.add('active');

  const myRef = usersRef.child(myId);
  await myRef.set(start);
  myRef.onDisconnect().remove();

  assignRandomTask(myId);

  youBadge.textContent = `You: ${name} ${avatar}`;
  coinBadge.textContent = `🪙 ${start.coins}`;
  joinSec.classList.add('hidden');
  setTimeout(() => {
    barSec.classList.remove('hidden');
    loading.classList.remove('active');
    barMusic.volume = 0.2;
    syncMusicState();
  }, 500);

  attachRealtimeListeners();
  startMovementLoop();
  setupInputHandlers();
  appendSysMsg(`🥂 ${name} entered the bar.`);
});

function attachRealtimeListeners(){
  usersRef.on('child_added', (snap) => {
    const u = snap.val();
    state.users[u.id] = u; renderAvatar(u.id);
    updateOnlineCount();
    if(state.me && u.id === state.me.id) updateMyBadges(u);
  });
  usersRef.on('child_changed', (snap) => {
    const u = snap.val();
    state.users[u.id] = u; renderAvatar(u.id);
    if(state.me && u.id === state.me.id) updateMyBadges(u);
  });
  usersRef.on('child_removed', (snap) => {
    const u = snap.val();
    delete state.users[u.id]; removeAvatar(u.id);
    updateOnlineCount();
  });

  tasksRef.on('child_added', (snap)=>{ if(state.me && snap.key === state.me.id) renderTask(snap.val()); });
  tasksRef.on('child_changed', (snap)=>{ if(state.me && snap.key === state.me.id) renderTask(snap.val()); });
  tasksRef.on('child_removed', (snap)=>{ if(state.me && snap.key === state.me.id) { taskText.textContent='—'; taskReward.textContent=''; state.myTask=null; } });

  chatRef.limitToLast(50).on('child_added', (snap) => {
    const m = snap.val();
    appendChatMsg(m);
    if(state.me && m.uid === state.me.id) maybeCompleteChatTask(m.text);
  });

  musicRef.on('value', (snap) => {
    const data = snap.val();
    if (data && data.url && !isLoadingTrack) {
      isLoadingTrack = true;
      currentTrackUrl = data.url;
      barMusic.src = `http://localhost:9000${data.url}`; // Ensure server is running
      if (data.playing) {
        barMusic.play().then(() => {
          isLoadingTrack = false;
        }).catch((err) => {
          console.error('Playback error:', err);
          appendSysMsg('🎵 Failed to play track - check server.');
          isLoadingTrack = false;
        });
      } else {
        barMusic.pause();
        isLoadingTrack = false;
      }
    } else if (!data) {
      barMusic.src = '';
      barMusic.pause();
      isLoadingTrack = false;
    }
  });

  document.getElementById('rerollBtn').addEventListener('click', ()=>{ if(state.me) assignRandomTask(state.me.id, true); });

  document.querySelectorAll('.shopBtn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      if(!state.me) return;
      const cost = parseInt(btn.dataset.cost,10);
      const item = btn.dataset.item;
      const emoji = btn.dataset.emoji;
      const me = state.users[state.me.id];
      if(!me || (me.coins||0) < cost) { shopMsg.textContent = 'Not enough coins.'; return; }
      usersRef.child(me.id).update({ coins: (me.coins||0) - cost, drink: item, drinkEmoji: emoji });
      shopMsg.textContent = `Purchased ${item}!`;
      setTimeout(() => shopMsg.textContent = '', 1500);
    });
  });

  djUpload.addEventListener('change', (e) => {
    console.log('File input triggered');
    if (!state.me || state.me.name !== 'Dr3xzee') {
      console.log('Not Dr3xzee, ignoring upload');
      return;
    }
    const file = e.target.files[0];
    if (file && file.type === 'audio/mpeg') {
      console.log('Processing file:', file.name);
      const formData = new FormData();
      formData.append('djFile', file);

      loading.classList.add('active');
      fetch('/upload', {
        method: 'POST',
        body: formData
      })
      .then(response => {
        if (!response.ok) throw new Error('Server error');
        return response.json();
      })
      .then(data => {
        console.log('Upload response:', data.path);
        musicRef.child('lastUpload').set({ url: data.path, timestamp: Date.now() });
        appendSysMsg(`🎵 Dr3xzee uploaded a new track!`);
        loading.classList.remove('active');
        // Clear the file input to allow another upload
        djUpload.value = '';
      })
      .catch(error => {
        console.error('Upload error:', error);
        appendSysMsg(`🎵 Upload failed: ${error.message}`);
        loading.classList.remove('active');
        // Clear on error too
        djUpload.value = '';
      });
    } else {
      console.log('Invalid file type or no file selected');
      djUpload.value = ''; // Clear if invalid file
    }
  });

  djPlay.addEventListener('click', () => {
    if (!state.me || state.me.name !== 'Dr3xzee') return;
    musicRef.child('lastUpload').once('value', (snap) => {
      const data = snap.val();
      if (data && data.url) {
        musicRef.set({ url: data.url, playing: true });
        appendSysMsg(`🎵 Dr3xzee played the last uploaded track!`);
      } else {
        appendSysMsg(`🎵 No track uploaded yet.`);
      }
    });
  });

  djOff.addEventListener('click', () => {
    if (!state.me || state.me.name !== 'Dr3xzee') return;
    musicRef.set(null);
    appendSysMsg(`🎵 Dr3xzee turned off the music.`);
  });

  // Ensure upload button triggers file input
  document.querySelector('[data-track="upload"]').addEventListener('click', () => {
    console.log('Upload button clicked');
    if (state.me && state.me.name === 'Dr3xzee') {
      djUpload.value = ''; // Reset input before triggering
      djUpload.click();
    } else {
      console.log('Only Dr3xzee can upload');
    }
  });
}

function updateOnlineCount(){
  const n = Object.keys(state.users).length;
  onlineCount.textContent = n + ' online';
}

function updateMyBadges(me){
  coinBadge.textContent = `🪙 ${me.coins || 0}`;
}

function syncMusicState() {
  musicRef.on('value', (snap) => {
    const data = snap.val();
    if (data && data.url && !isLoadingTrack) {
      isLoadingTrack = true;
      barMusic.src = `http://localhost:9000${data.url}`;
      if (data.playing) barMusic.play().catch(() => appendSysMsg('🎵 Music muted (play manually if needed)'));
      else barMusic.pause();
      isLoadingTrack = false;
    } else if (!data) {
      barMusic.src = '';
      barMusic.pause();
    }
  });
}

// ======= TASKS =======
const CHAT_TASKS = [
  { text: "Say 'cheers' in chat", type: 'chat_contains', value: 'cheers', reward: 10 },
  { text: "Say 'hello' in chat", type: 'chat_contains', value: 'hello', reward: 8 },
  { text: "Say your nickname in chat", type: 'chat_contains_self', reward: 10 }
];
const AREA_TASKS = [
  () => areaTask('Go to the top-left table', '#tbl-tl', 20),
  () => areaTask('Go to the top-right table', '#tbl-tr', 20),
  () => areaTask('Go to the bottom-left table', '#tbl-bl', 20)
];

function areaTask(text, sel, reward){
  const r = rectOf(sel);
  return { text, type: 'goto', target: { x: r.x + r.w/2, y: r.y + r.h/2, r: Math.max(r.w,r.h)/2 + 16 }, reward };
}

function rectOf(sel){
  const n = document.querySelector(sel);
  const pr = playArea.getBoundingClientRect();
  const r = n.getBoundingClientRect();
  return { x: r.left - pr.left, y: r.top - pr.top, w: r.width, h: r.height };
}

function assignRandomTask(uid, reroll=false){
  const pools = [CHAT_TASKS[Math.floor(Math.random()*CHAT_TASKS.length)], AREA_TASKS[Math.floor(Math.random()*AREA_TASKS.length)]()];
  const task = Math.random() < 0.5 ? pools[0] : pools[1];
  tasksRef.child(uid).set(task);
  if(reroll) appendSysMsg('🔄 New task assigned.');
}

function renderTask(task){
  state.myTask = task;
  taskText.textContent = task.text;
  taskReward.textContent = `Reward: ${task.reward} 🪙`;
}

function maybeCompleteChatTask(text){
  const t = state.myTask; if(!t) return;
  const lower = text.toLowerCase();
  if(t.type === 'chat_contains' && lower.includes(String(t.value).toLowerCase())) completeTask();
  if(t.type === 'chat_contains_self' && state.me && lower.includes(state.me.name.toLowerCase())) completeTask();
}

function maybeCompleteAreaTask(){
  const t = state.myTask; if(!t || t.type !== 'goto') return;
  const me = state.users[state.me.id]; if(!me) return;
  const dx = me.x - t.target.x; const dy = me.y - t.target.y;
  if(Math.hypot(dx,dy) <= t.target.r) completeTask();
}

async function completeTask(){
  const t = state.myTask; if(!t || !state.me) return;
  const meRef = usersRef.child(state.me.id);
  const snap = await meRef.get();
  const me = snap.val(); if(!me) return;
  const newCoins = (me.coins||0) + (t.reward||0);
  await meRef.update({ coins: newCoins });
  await tasksRef.child(state.me.id).remove();
  appendSysMsg(`✅ Task complete! +${t.reward} 🪙`);
  assignRandomTask(state.me.id);
}

// ======= RENDER AVATARS =======
function renderAvatar(uid) {
  const u = state.users[uid];
  if (!u) return;
  let node = document.getElementById('u-' + uid);
  if (!node) {
    node = document.createElement('div');
    node.id = 'u-' + uid;
    node.className = 'absolute avatar text-2xl select-none';
    node.innerHTML = `
      <div class="flex flex-col items-center -translate-y-4">
        <div class="px-2 py-0.5 rounded-full text-[10px] bg-zinc-900/80 border border-zinc-800">${escapeHtml(u.name)}</div>
        <div class="text-3xl">${escapeHtml(u.avatar)} <span class="ml-1">${u.drinkEmoji ? escapeHtml(u.drinkEmoji) : ''}</span></div>
      </div>`;
    avatars.appendChild(node);
  }
  const rect = playArea.getBoundingClientRect();
  const x = Math.max(8, Math.min(rect.width - 32, u.x));
  const y = Math.max(32, Math.min(rect.height - 32, u.y));
  node.style.transform = `translate(${x}px, ${y}px)`;
}

function removeAvatar(uid) {
  const node = document.getElementById('u-' + uid);
  if (node) node.remove();
}

// ======= MOVEMENT =======
function setupInputHandlers() {
  window.addEventListener('keydown', (e) => {
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d'].includes(e.key)) e.preventDefault();
    if(['ArrowUp','w'].includes(e.key)) state.moving.y = -1;
    if(['ArrowDown','s'].includes(e.key)) state.moving.y = 1;
    if(['ArrowLeft','a'].includes(e.key)) state.moving.x = -1;
    if(['ArrowRight','d'].includes(e.key)) state.moving.x = 1;
  });
  window.addEventListener('keyup', (e) => {
    if(['ArrowUp','w','ArrowDown','s'].includes(e.key)) state.moving.y = 0;
    if(['ArrowLeft','a','ArrowRight','d'].includes(e.key)) state.moving.x = 0;
  });

  let isDragging = false;
  let startX, startY;

  joystick.addEventListener('touchstart', (e) => {
    e.preventDefault();
    isDragging = true;
    const touch = e.touches[0];
    if (touch) {
      startX = touch.clientX - joystickKnob.offsetLeft;
      startY = touch.clientY - joystickKnob.offsetTop;
    }
  });

  joystick.addEventListener('touchmove', (e) => {
    if (!isDragging || !e.touches[0]) return;
    e.preventDefault();
    const touch = e.touches[0];
    const rect = joystick.getBoundingClientRect();
    const deltaX = touch.clientX - rect.left - (startX || 0);
    const deltaY = touch.clientY - rect.top - (startY || 0);
    const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
    const maxDistance = joystick.offsetWidth / 2 - joystickKnob.offsetWidth / 2;

    if (distance > maxDistance) {
      const angle = Math.atan2(deltaY, deltaX);
      const scaledX = Math.cos(angle) * maxDistance;
      const scaledY = Math.sin(angle) * maxDistance;
      joystickKnob.style.transform = `translate(${scaledX}px, ${scaledY}px)`;
      state.moving.x = scaledX / maxDistance;
      state.moving.y = scaledY / maxDistance;
    } else {
      joystickKnob.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
      state.moving.x = deltaX / (maxDistance / 2);
      state.moving.y = deltaY / (maxDistance / 2);
    }
    state.moving.x = Math.sign(state.moving.x) || 0;
    state.moving.y = Math.sign(state.moving.y) || 0;
  });

  joystick.addEventListener('touchend', (e) => {
    e.preventDefault();
    isDragging = false;
    joystickKnob.style.transform = `translate(0, 0)`;
    state.moving.x = 0;
    state.moving.y = 0;
  });

  leaveBtn.addEventListener('click', async ()=>{ if(state.me) { await usersRef.child(state.me.id).remove(); await tasksRef.child(state.me.id).remove(); location.reload(); } });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || !state.me) return;
    chatRef.push({ id: id(), uid: state.me.id, name: state.me.name, avatar: state.me.avatar, text, ts: Date.now() });
    chatInput.value = '';
    chatInput.focus();
  });

  chatToggle.addEventListener('click', () => {
    chatSection.classList.toggle('collapsed');
    if (!chatSection.classList.contains('collapsed')) {
      setTimeout(() => { chatInput.style.display = 'block'; chatInput.focus(); }, 0);
    } else {
      chatInput.style.display = 'none';
    }
  });
}

function startMovementLoop() {
  setInterval(() => {
    if (!state.me) return;
    if (state.moving.x !== 0 || state.moving.y !== 0) moveMe(state.moving.x, state.moving.y);
    maybeCompleteAreaTask();
  }, state.tickMs);
}

function moveMe(dx, dy) {
  const rect = playArea.getBoundingClientRect();
  const me = state.me; if (!me) return;
  me.x = Math.max(8, Math.min(rect.width - 32, me.x + dx * state.speed));
  me.y = Math.max(32, Math.min(rect.height - 32, me.y + dy * state.speed));
  usersRef.child(me.id).update({ x: me.x, y: me.y, ts: Date.now() });
  renderAvatar(me.id);
}

// ======= CHAT UI =======
function appendChatMsg(m) {
  const item = document.createElement('div');
  const mine = state.me && m.uid === state.me.id;
  item.className = `text-sm ${mine ? 'text-indigo-300' : 'text-zinc-200'}`;
  item.innerHTML = `<span class="mr-1">${escapeHtml(m.avatar)}</span><span class="font-medium">${escapeHtml(m.name)}:</span> ${linkify(escapeHtml(m.text))}`;
  chatList.appendChild(item);
  chatList.scrollTop = chatList.scrollHeight;
}

function appendSysMsg(text) {
  const item = document.createElement('div');
  item.className = 'text-xs text-zinc-400';
  item.textContent = text;
  chatList.appendChild(item);
  chatList.scrollTop = chatList.scrollHeight;
}

// ======= UTIL =======
function escapeHtml(str) {
  return str.replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
function linkify(str) {
  return str.replace(/(https?:\/\/[^\s]+)/g, '<a class="underline" target="_blank" rel="noreferrer">$1</a>');
}

window.addEventListener('resize', () => {
  Object.keys(state.users).forEach(renderAvatar);
  if (state.myTask && state.myTask.type === 'goto' && state.me) assignRandomTask(state.me.id, true);
});