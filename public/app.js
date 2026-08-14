/* =========================================
   基本
========================================= */
const $ = (id) => document.getElementById(id);

/* =========================================
   HTML要素
========================================= */
// セットアップ画面
const setupScreen      = $("setupScreen");
const nameInput        = $("nameInput");
const saveNameButton   = $("saveNameButton");

// メイン画面
const mainScreen       = $("mainScreen");
const myNameBadge      = $("myNameBadge");
const connectionStatus = $("connectionStatus");
const changNameButton  = $("changNameButton");
const usersContainer   = $("usersContainer");

// 用件エリア
const callSection      = $("callSection");
const targetNameLabel  = $("targetNameLabel");
const reasonList       = $("reasonList");
const customReasonArea = $("customReasonArea");
const customReasonInput= $("customReasonInput");
const callButton       = $("callButton");
const cancelCallButton = $("cancelCallButton");

// ベル音テスト
const testSoundButton  = $("testSoundButton");

// 受信画面
const incomingOverlay  = $("incomingOverlay");
const incomingCaller   = $("incomingCaller");
const incomingReason   = $("incomingReason");
const stopBellButton   = $("stopBellButton");

// トースト
const toastContainer   = $("toastContainer");

/* =========================================
   設定
========================================= */
const REASONS = [
  "ご飯",
  "風呂入って",
  "風呂洗って",
  "洗濯手伝って",
  "その他"
];

/* =========================================
   自分のID・名前
========================================= */
const clientId =
  localStorage.getItem("familyBellId") ||
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2));

localStorage.setItem("familyBellId", clientId);

let myName = localStorage.getItem("familyBellName") || "";

/* =========================================
   呼び出し状態
========================================= */
let selectedTarget = null; // { id, name }
let selectedReason = null; // string
let currentCallerId = null; // 呼び出してきた相手のID（受信時に記録）

/* =========================================
   WebSocket
========================================= */
let ws = null;
let reconnectTimer = null;

/* =========================================
   音声
========================================= */
let audioContext = null;
let bellTimer = null;
let isRinging = false;
let activeOscillators = [];

/* =========================================
   画面制御：名前登録済みかどうかで切り替え
========================================= */
function showSetupScreen() {
  setupScreen.classList.remove("hidden");
  mainScreen.classList.add("hidden");
}

function showMainScreen() {
  setupScreen.classList.add("hidden");
  mainScreen.classList.remove("hidden");
  myNameBadge.textContent = `👤 ${myName}`;
}

/* =========================================
   初期画面の判定
========================================= */
function initScreen() {
  if (myName) {
    showMainScreen();
  } else {
    showSetupScreen();
  }
}

/* =========================================
   サーバーへ名前を送信（内部共通処理）
========================================= */
function sendRegister(name) {
  ws.send(JSON.stringify({
    type: "register",
    id: clientId,
    name: name
  }));
}

/* =========================================
   名前登録（ボタン押下時）
========================================= */
function registerName() {
  unlockAudio();
  const name = nameInput.value.trim();

  if (!name) {
    showToast("名前を入力してください。", "error");
    nameInput.focus();
    return;
  }

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showToast("サーバーに接続されていません。", "error");
    return;
  }

  myName = name;
  localStorage.setItem("familyBellName", myName);

  sendRegister(myName);
}

saveNameButton.addEventListener("click", registerName);
nameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") registerName();
});

/* =========================================
   名前変更ボタン
========================================= */
changNameButton.addEventListener("click", () => {
  myName = "";
  localStorage.removeItem("familyBellName");
  nameInput.value = "";
  hideCallSection();
  showSetupScreen();
});

/* =========================================
   トースト通知
========================================= */
function showToast(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toastContainer.appendChild(toast);

  setTimeout(() => toast.classList.add("show"), 10);

  setTimeout(() => {
    toast.classList.remove("show");
    toast.classList.add("hide");
    toast.addEventListener("transitionend", () => toast.remove());
  }, 4000);
}

/* =========================================
   接続状態
========================================= */
function setConnectionStatus(text, online) {
  const statusText = connectionStatus.querySelector(".status-text");
  if (statusText) statusText.textContent = text;
  connectionStatus.classList.toggle("online", online);
  connectionStatus.classList.toggle("offline", !online);
}

/* =========================================
   WebSocket接続
========================================= */
function connect() {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${protocol}://${location.host}`);

  ws.addEventListener("open", () => {
    setConnectionStatus("接続済み", true);
    // myName が既にある場合は直接送信（nameInputを読まない）
    if (myName) sendRegister(myName);
  });

  ws.addEventListener("message", (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    // 登録完了 → メイン画面へ
    if (msg.type === "registered") {
      showMainScreen();
      unlockAudio();
    }

    // ユーザー一覧の更新
    if (msg.type === "users") {
      renderUsers(msg.users);
    }

    // 呼び出しベル受信
    if (msg.type === "bell") {
      currentCallerId = msg.callerId || null;
      receiveBell(msg.callerName, msg.reason);
    }

    // 呼び出し結果
    if (msg.type === "callResult") {
      if (!msg.ok) {
        showToast("対象の端末がオフラインです。", "error");
      }
    }

    // 「○○がベルを止めました」通知を受信
    if (msg.type === "notifyStopped") {
      showToast(`${msg.stopperName} がベルを止めました`, "warn");
    }
  });

  ws.addEventListener("close", () => {
    setConnectionStatus("再接続中...", false);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 1500);
  });

  ws.addEventListener("error", () => {
    setConnectionStatus("接続エラー", false);
  });
}

/* =========================================
   家族リスト描画
========================================= */
function renderUsers(users) {
  usersContainer.innerHTML = "";
  const others = users.filter(u => u.id !== clientId);

  if (others.length === 0) {
    usersContainer.innerHTML = `
      <div class="empty-state">
        <p>他の端末が接続されると、ここに表示されます。</p>
      </div>
    `;
    return;
  }

  others.forEach(user => {
    const btn = document.createElement("button");
    btn.className = "user-btn";
    btn.dataset.userId = user.id;
    btn.innerHTML = `
      <div class="user-btn-icon">
        <svg viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
        </svg>
      </div>
      ${escapeHtml(user.name)}
    `;

    btn.addEventListener("click", () => selectTarget(user, btn));
    usersContainer.appendChild(btn);
  });
}

/* =========================================
   家族選択 → 用件エリアを展開
========================================= */
function selectTarget(user, btnEl) {
  // 選択解除の場合（同じ人を再クリック）
  if (selectedTarget && selectedTarget.id === user.id) {
    deselectTarget();
    return;
  }

  // 既存の選択を解除
  deselectTarget();

  selectedTarget = user;
  selectedReason = null;

  // ボタンにselectedクラスを付与
  btnEl.classList.add("selected");

  // 用件エリアを展開
  showCallSection(user);
}

function deselectTarget() {
  selectedTarget = null;
  selectedReason = null;

  // 全ボタンのselectedクラスを除去
  usersContainer.querySelectorAll(".user-btn").forEach(b => b.classList.remove("selected"));

  hideCallSection();
}

/* =========================================
   用件エリアの表示・非表示
========================================= */
function showCallSection(user) {
  targetNameLabel.textContent = user.name;
  reasonList.innerHTML = "";
  selectedReason = null;
  customReasonArea.classList.add("hidden");
  customReasonInput.value = "";

  REASONS.forEach(reason => {
    const btn = document.createElement("button");
    btn.className = "reason-btn";
    btn.textContent = reason;

    btn.addEventListener("click", () => {
      // 全ボタンのselectedを除去
      reasonList.querySelectorAll(".reason-btn").forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      selectedReason = reason;

      // 「その他」の場合はテキスト入力欄を表示
      if (reason === "その他") {
        customReasonArea.classList.remove("hidden");
        customReasonInput.focus();
      } else {
        customReasonArea.classList.add("hidden");
        customReasonInput.value = "";
      }
    });

    reasonList.appendChild(btn);
  });

  callSection.classList.remove("hidden");
}

function hideCallSection() {
  callSection.classList.add("hidden");
  reasonList.innerHTML = "";
  customReasonArea.classList.add("hidden");
  customReasonInput.value = "";
  selectedReason = null;
}

/* キャンセルボタン */
cancelCallButton.addEventListener("click", () => {
  deselectTarget();
});

/* =========================================
   呼び出しを送信
========================================= */
callButton.addEventListener("click", () => {
  if (!selectedTarget) {
    showToast("呼び出す相手を選んでください。", "error");
    return;
  }

  // 用件の確定（その他はフリーテキスト）
  let reason = selectedReason;

  if (!reason) {
    showToast("用件を選んでください。", "error");
    return;
  }

  if (reason === "その他") {
    reason = customReasonInput.value.trim();
    if (!reason) {
      showToast("用件を入力してください。", "error");
      customReasonInput.focus();
      return;
    }
  }

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showToast("サーバーに接続されていません。", "error");
    return;
  }

  ws.send(JSON.stringify({
    type: "call",
    targetId: selectedTarget.id,
    callerName: myName || "家族",
    reason
  }));

  showToast(`${selectedTarget.name} を呼び出しました（${reason}）`, "info");
  deselectTarget();
});

/* =========================================
   HTMLエスケープ
========================================= */
function escapeHtml(text) {
  const d = document.createElement("div");
  d.textContent = text;
  return d.innerHTML;
}

/* =========================================
   スクロールロック
========================================= */
function toggleScrollLock(lock) {
  document.body.classList.toggle("no-scroll", lock);
}

/* =========================================
   AudioContext
========================================= */
function unlockAudio() {
  try {
    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioContext.state === "suspended") {
      audioContext.resume();
    }
  } catch (e) {
    console.error("Audio error:", e);
  }
}

/* =========================================
   ベル音生成
========================================= */
function playBellOnce() {
  if (!audioContext) unlockAudio();
  if (!audioContext) return;

  const now = audioContext.currentTime;

  const createTone = (freq, startTime, duration) => {
    const osc  = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const filt = audioContext.createBiquadFilter();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, startTime);

    filt.type = "lowpass";
    filt.frequency.setValueAtTime(2500, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.4, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filt);
    filt.connect(gain);
    gain.connect(audioContext.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.1);

    activeOscillators.push(osc);
    osc.onended = () => {
      const i = activeOscillators.indexOf(osc);
      if (i !== -1) activeOscillators.splice(i, 1);
    };
  };

  createTone(987.77,  now,          1.2);
  createTone(1318.51, now + 0.02,   1.2);
  createTone(783.99,  now + 0.5,    1.6);
  createTone(1046.50, now + 0.52,   1.6);
}

/* =========================================
   ベルを鳴らし続ける
========================================= */
function startBell() {
  unlockAudio();
  if (isRinging) return;
  isRinging = true;
  playBellOnce();
  bellTimer = setInterval(() => {
    if (isRinging) playBellOnce();
  }, 2500);
}

/* =========================================
   ベルを止める（停止通知を送信）
========================================= */
function stopBell() {
  isRinging = false;

  if (bellTimer) {
    clearInterval(bellTimer);
    bellTimer = null;
  }

  activeOscillators.forEach(osc => {
    try { osc.stop(); } catch (e) {}
  });
  activeOscillators = [];

  incomingOverlay.classList.add("hidden");
  toggleScrollLock(false);

  // 呼び出し元に「ベルを止めた」通知を送信
  if (currentCallerId && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: "bellStopped",
      callerId: currentCallerId,
      stopperName: myName || "家族"
    }));
  }

  currentCallerId = null;
}

stopBellButton.addEventListener("click", stopBell);

/* =========================================
   呼び出しを受信
========================================= */
function receiveBell(caller, reason) {
  incomingCaller.textContent = caller;
  incomingReason.textContent = reason;

  incomingOverlay.classList.remove("hidden");
  toggleScrollLock(true);
  startBell();

  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification("家族ベル", {
        body: `${caller}：${reason}`,
        tag: "family-bell-call",
        requireInteraction: true
      });
    } catch (e) {}
  }
}

/* =========================================
   ベル音テスト
========================================= */
testSoundButton.addEventListener("click", () => {
  unlockAudio();
  playBellOnce();
  showToast("テスト音を再生しました。", "info");
});

/* =========================================
   ブラウザ通知の許可
========================================= */
document.addEventListener("click", async () => {
  unlockAudio();
  if ("Notification" in window && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch (e) {}
  }
}, { once: true });

/* =========================================
   起動
========================================= */
initScreen();
connect();