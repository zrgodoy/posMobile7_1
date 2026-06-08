/**
 * device-waiting.js  v1.1.1
 * Exibe o codigo de 6 digitos gerado pelo servidor e faz polling.
 * Quando o admin autoriza na plataforma → redireciona para login.html.
 */
(function () {
  'use strict';

  var FAST_MS   = 15000;
  var SLOW_MS   = 60000;
  var MAX_FAST  = 20;

  var deviceId   = localStorage.getItem('pending_device_id')   || '';
  var hardwareId = localStorage.getItem('pending_hardware_id') || '';
  var authCode   = localStorage.getItem('pending_auth_code')   || '';
  var baseUrl    = localStorage.getItem('pos_base_url')        || '';
  var checkUrl   = baseUrl + '/pos/apis/check_device_auth.php';

  var attempts       = 0;
  var failures       = 0;
  var pollTimer      = null;
  var countdownTimer = null;
  var isOfflineUi    = false;

  /* ── Init ─────────────────────────────────────────────────── */
  function init() {
    renderCode(authCode);
    populateDeviceInfo();
    updateStatusBadge('pending');

    if (!deviceId || !hardwareId || !baseUrl) {
      // Dados ausentes → volta para o check
      window.location.href = 'device-check.html';
      return;
    }

    window.addEventListener('offline', function () {
      setOfflineState('Sem conexão com internet.');
    });

    window.addEventListener('online', function () {
      setOnlineState();
      setText('poll-txt', 'Conexão restabelecida. Verificando…');
      setTimeout(function () { poll(); }, 400);
    });

    bindRetry();
    poll();
  }

  /* ── Renderiza o código char a char ──────────────────────── */
  function renderCode(code) {
    var box = document.getElementById('code-box');
    if (!box) return;
    box.innerHTML = '';
    var display = code ? code.toUpperCase() : '------';
    for (var i = 0; i < 6; i++) {
      var span = document.createElement('span');
      span.className = 'code-char';
      span.textContent = display[i] || '-';
      box.appendChild(span);
    }
  }

  /* ── Info do dispositivo ─────────────────────────────────── */
  function populateDeviceInfo() {
    var hw = hardwareId
      ? (hardwareId.length > 14 ? hardwareId.substring(0, 14) + '…' : hardwareId)
      : '—';
    setText('info-hwid', hw);

    try {
      if (typeof AndroidPOS !== 'undefined' && AndroidPOS.getDeviceInfo) {
        var info = JSON.parse(AndroidPOS.getDeviceInfo());
        setText('info-name', info.device_name || '—');
        setText('info-os', (info.device_os || '') + ' ' + (info.device_os_version || ''));
      }
    } catch (e) { /* silencioso */ }
  }

  /* ── Polling ─────────────────────────────────────────────── */
  function poll() {
    attempts++;
    stopTimers();

    if (navigator && navigator.onLine === false) {
      failures++;
      setOfflineState('Sem conexão com internet. Reconecte o Wi‑Fi ou dados móveis.');
      scheduleNext();
      return;
    }

    fetch(checkUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: Number(deviceId), hardware_id: hardwareId })
    })
    .then(function (r) { return r.text(); })
    .then(function (raw) {
      var data;
      try { data = JSON.parse(raw); }
      catch (e) {
        failures++;
        if (failures >= 2) {
          setOfflineState('Sem resposta do servidor. Tentando novamente…');
        }
        scheduleNext();
        return;
      }

      console.log('\uD83D\uDCE1 poll #' + attempts, data);

      failures = 0;
      setOnlineState();

      if (!data.success) {
        setText('poll-txt', (data.message || 'Aguardando aprovação') + ' · nova tentativa em ' + currentDelaySeconds() + 's');
        scheduleNext();
        return;
      }

      // Atualiza o código na tela sempre que o servidor o retornar
      if (data.code) {
        renderCode(data.code);
        localStorage.setItem('pending_auth_code', data.code);
        authCode = data.code;
      }

      if (data.status === 'authorized' || data.status === 'active') {
        onAuthorized();
        return;
      }

      // Ainda pending
      setText('poll-txt', 'Aguardando aprovação · nova verificação em ' + currentDelaySeconds() + 's');
      scheduleNext();
    })
    .catch(function () {
      failures++;
      if (failures >= 2) {
        setOfflineState('Sem conexão com o servidor. Tentando novamente…');
      }
      scheduleNext();
    });
  }

  function scheduleNext() {
    var delay = attempts < MAX_FAST ? FAST_MS : SLOW_MS;
    startCountdown(Math.floor(delay / 1000));
    pollTimer = setTimeout(poll, delay);
  }

  function currentDelaySeconds() {
    return Math.floor((attempts < MAX_FAST ? FAST_MS : SLOW_MS) / 1000);
  }

  /* ── Quando autorizado ───────────────────────────────────── */
  function onAuthorized() {
    stopTimers();
    updateStatusBadge('ok');
    setText('poll-txt', 'Autorizado! Iniciando…');

    try {
      AndroidPOS.setDeviceId(deviceId);
      AndroidPOS.onDeviceAuthorized(deviceId);
    } catch (e) { console.warn('onDeviceAuthorized:', e); }

    localStorage.removeItem('pending_device_id');
    localStorage.removeItem('pending_hardware_id');
    localStorage.removeItem('pending_auth_code');

    setTimeout(function () {
      window.location.href = 'login.html';
    }, 800);
  }

  function setOfflineState(message) {
    isOfflineUi = true;
    updateStatusBadge('offline');
    setText('poll-txt', message || 'Sem conexão. Tentando novamente…');
    toggleRetry(true);
    try {
      if (typeof AndroidPOS !== 'undefined' && AndroidPOS.showServerDebugToast) {
        AndroidPOS.showServerDebugToast('POS sem internet. Aguardando reconexão.');
      }
    } catch (e) { /* silencioso */ }
  }

  function setOnlineState() {
    if (!isOfflineUi) return;
    isOfflineUi = false;
    updateStatusBadge('pending');
    toggleRetry(false);
  }

  function bindRetry() {
    var btn = document.getElementById('btn-retry');
    if (!btn) return;
    btn.addEventListener('click', function () {
      failures = 0;
      stopTimers();
      setText('poll-txt', 'Verificando conexão…');
      poll();
    });
  }

  function toggleRetry(show) {
    var row = document.getElementById('retry-row');
    if (!row) return;
    row.style.display = show ? 'flex' : 'none';
  }

  /* ── Status badge ────────────────────────────────────────── */
  function updateStatusBadge(state) {
    var badge = document.getElementById('status-badge');
    var icon  = document.getElementById('status-icon');
    var txt   = document.getElementById('status-text');
    if (!badge || !txt) return;
    if (state === 'ok') {
      badge.className = 'badge ok';
      if (icon) icon.className = 'fas fa-check-circle';
      txt.textContent = 'Dispositivo autorizado!';
    } else if (state === 'offline') {
      badge.className = 'badge';
      if (icon) icon.className = 'fas fa-wifi';
      txt.textContent = 'Sem conexão';
    } else {
      badge.className = 'badge';
      if (icon) icon.className = 'fas fa-clock';
      txt.textContent = 'Aguardando aprovação';
    }
  }

  /* ── Countdown ───────────────────────────────────────────── */
  function startCountdown(seconds) {
    var el = document.getElementById('countdown');
    if (!el) return;
    el.textContent = seconds;
    countdownTimer = setInterval(function () {
      seconds = Math.max(0, seconds - 1);
      el.textContent = seconds;
      if (seconds <= 0) clearInterval(countdownTimer);
    }, 1000);
  }

  function stopTimers() {
    if (pollTimer)      { clearTimeout(pollTimer);       pollTimer      = null; }
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  }

  /* ── Utils ───────────────────────────────────────────────── */
  function setText(id, val) {
    var el = document.getElementById(id);
    if (el) el.textContent = (val || '').trim() || '—';
  }

  /* ── Boot ────────────────────────────────────────────────── */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
