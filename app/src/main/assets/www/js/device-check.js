/**
 * device-check.js  v1.1.2
 * Primeiro passo do fluxo — chamado imediatamente ao abrir o app.
 * Verifica / registra o device pelo hardware_id e redireciona conforme o status.
 */

(function () {
  'use strict';

  var MAX_WAIT_MS   = 5000;   // Tempo máximo esperando AndroidPOS ser injetado
  var WAIT_STEP_MS  = 200;    // Intervalo entre tentativas
  var waited        = 0;
  var retryCount    = 0;      // Contador de tentativas de retry
  var MAX_RETRIES   = 999;    // Sem limite prático de tentativas

  /* ── Entry point ─────────────────────────────────────────── */
  function boot() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', waitForAndroid);
    } else {
      waitForAndroid();
    }
  }

  /* ── Aguarda AndroidPOS ser injetado pelo Kotlin ─────────── */
  function waitForAndroid() {
    if (typeof AndroidPOS !== 'undefined' && AndroidPOS.getHardwareId) {
      startCheck();
      return;
    }
    waited += WAIT_STEP_MS;
    if (waited >= MAX_WAIT_MS) {
      showError('Interface Android não disponível. Reinicie o aplicativo.');
      return;
    }
    setTimeout(waitForAndroid, WAIT_STEP_MS);
  }

  /* ── Check principal ─────────────────────────────────────── */
  window.startCheck = function startCheck() {
    retryCount++;
    hideError();
    hideSettingsButton();
    setMsg('Verificando dispositivo…' + (retryCount > 1 ? ' (tentativa ' + retryCount + ')' : ''));
    showSpinner(true);
    showRetry(false);

    var hardwareId, baseUrl, deviceInfo;

    try {
      hardwareId = AndroidPOS.getHardwareId();
      var cfg    = JSON.parse(AndroidPOS.getConfig());
      baseUrl    = (cfg.baseUrl || '').replace(/\/$/, '');
      deviceInfo = JSON.parse(AndroidPOS.getDeviceInfo());
    } catch (e) {
      showError('Erro ao ler configuração do dispositivo: ' + e.message);
      showRetryButton();
      showSettingsButton();
      return;
    }

    if (!hardwareId) {
      showError('Hardware ID não disponível. Reinicie o aplicativo.');
      showRetryButton();
      return;
    }

    if (!baseUrl) {
      showError('URL base não configurada. Acesse as Configurações para definir o endereço do servidor antes de continuar.');
      showSettingsButton();
      return;
    }

    var url = baseUrl + '/pos/apis/register_pos_device.php';

    var fetchTimeout = setTimeout(function() {
      showError('Timeout: servidor não respondeu em tempo. Verificando sua conexão de rede...');
      showRetryButton();
    }, 8000);

    fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hardware_id:        hardwareId,
        device_name:        deviceInfo.device_name        || 'Android POS',
        device_type:        deviceInfo.device_type        || 'android_pos',
        device_os:          deviceInfo.device_os          || 'Android',
        device_os_version:  deviceInfo.device_os_version  || ''
      })
    })
    .then(function (resp) {
      var status = resp.status;
      return resp.text().then(function (text) { return { status: status, raw: text }; });
    })
    .then(function (result) {
      clearTimeout(fetchTimeout);
      var httpStatus = result.status;
      var raw = result.raw;
      console.log('📡 register_pos_device RAW:', raw);

      if (httpStatus === 404 || (raw && raw.trim().charAt(0) === '<')) {
        var detail = httpStatus ? ' (HTTP ' + httpStatus + ')' : ' (resposta HTML inesperada)';
        showError('Endpoint não encontrado no servidor' + detail + '.\nA URL base pode estar incorreta. Verifique nas Configurações e tente novamente.');
        showRetryButton();
        showSettingsButton();
        return;
      }

      var data;
      try { data = JSON.parse(raw); }
      catch (e) {
        showError('Resposta inválida do servidor.\nVerifique a URL base nas Configurações.');
        showRetryButton();
        showSettingsButton();
        return;
      }

      if (!data.success) {
        showError(data.message || 'Erro ao verificar dispositivo.');
        showRetryButton();
        showSettingsButton();
        return;
      }

      var status   = data.status;
      var deviceId = String(data.device_id || '');

      if (status === 'authorized' || status === 'active') {
        // ── Device autorizado → verificar configurações antes de prosseguir ──────────────
        setMsg('Dispositivo autorizado. Verificando configurações…');
        try {
          AndroidPOS.setDeviceId(deviceId);
          // Notifica Kotlin para iniciar WisePad e demais periféricos
          AndroidPOS.onDeviceAuthorized(deviceId);
        } catch (e) {
          console.warn('onDeviceAuthorized error:', e);
        }
        
        // Verificar group_id, WisePad e impressora antes de continuar
        checkDeviceConfigBeforeLogin(deviceId, baseUrl);
        return;
      }

      // ── Device pending_authorization → ir para tela de espera ──────────
      setMsg('Aguardando autorização…');

      // Salvar para device-waiting.js
      localStorage.setItem('pending_device_id',   deviceId);
      localStorage.setItem('pending_hardware_id', hardwareId);
      localStorage.setItem('pending_auth_code',   data.code || '');
      localStorage.setItem('pos_base_url',        baseUrl);

      setTimeout(function () {
        window.location.href = 'device-waiting.html';
      }, 300);
    })
    .catch(function (err) {
      clearTimeout(fetchTimeout);
      console.error('❌ device-check fetch error:', err);
      var msg = 'Sem conexão com o servidor. Toque em "Tentar novamente".';
      if (retryCount > 1) {
        msg = 'Ainda sem conexão (tentativa ' + retryCount + '). Toque em "Tentar novamente" ou verifique sua rede.';
      }
      showError(msg);
      showRetryButton();
      showSettingsButton();
    });
  };

  /* ── Helpers DOM ──────────────────────────────────────────── */
  function setMsg(txt)     { var el = document.getElementById('status-msg');  if (el) el.textContent = txt; }
  function showSpinner(v)  { var el = document.getElementById('spinner');      if (el) el.style.display = v ? '' : 'none'; }
  function showRetry(v)    { 
    var el = document.getElementById('btn-retry');
    if (el) {
      el.style.display = v ? 'inline-block' : 'none';
      if (v) {
        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
      }
    }
  }

  function showRetryButton() {
    showRetry(true);
  }

  function showSettingsButton() {
    var el = document.getElementById('btn-settings');
    if (el) el.style.display = 'inline-block';
  }

  function hideSettingsButton() {
    var el = document.getElementById('btn-settings');
    if (el) el.style.display = 'none';
  }

  function showError(msg) {
    setMsg('');
    showSpinner(false);
    var box = document.getElementById('error-box');
    if (box) { 
      box.textContent = msg; 
      box.style.display = 'block'; 
    }
  }

  function hideError() {
    var box = document.getElementById('error-box');
    if (box) { box.style.display = 'none'; box.textContent = ''; }
  }

  /**
   * Verifica se o dispositivo tem configuração completa antes de permitir login
   * Valida: group_id, WisePad conectado, impressora configurada
   */
  async function checkDeviceConfigBeforeLogin(deviceId, baseUrl) {
    try {
      setMsg('Verificando configuração do dispositivo...');
      showSpinner(true);

      // 1. Buscar informações do servidor (group_id, seller_email, etc)
      const url = baseUrl + '/pos/apis/get_pos_info.php?posId=' + encodeURIComponent(deviceId);
      console.log('🔍 Chamando API:', url);
      console.log('🔍 deviceId:', deviceId, 'baseUrl:', baseUrl);
      
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' }
      });

      console.log('📡 Response status:', response.status, response.statusText);

      if (!response.ok) {
        throw new Error('Erro ao buscar informações do dispositivo (HTTP ' + response.status + ')');
      }

      const responseText = await response.text();
      console.log('📥 Response body:', responseText);
      
      const data = JSON.parse(responseText);
      console.log('📊 Parsed data:', JSON.stringify(data, null, 2));
      
      if (!data.success) {
        throw new Error(data.message || 'Erro ao validar dispositivo');
      }

      // 2. Verificar se tem group_id (considera 0, '0', null, undefined ou '' como sem grupo)
      if (!data.group_id || data.group_id === '0' || data.group_id === 0 || data.group_id === '') {
        // Dispositivo não associado a grupo - mostrar erro com email do vendedor
        const sellerEmail = data.seller_email || 'administrador';
        console.log('❌ Dispositivo sem grupo associado. group_id:', data.group_id, 'email:', sellerEmail);
        window.location.href = 'device-no-group.html?email=' + encodeURIComponent(sellerEmail);
        return;
      }
      
      console.log('✅ Dispositivo tem grupo:', data.group_id);

      // 3. Check rápido único — sem polling.
      //    A reconexão real do WisePad só acontece em connection.html (tryAutoReconnectWisePad).
      //    Aqui apenas verificamos se ele JÁ está conectado desta sessão.
      setMsg('Checking peripherals…');
      const alreadyConnected = typeof AndroidPOS !== 'undefined' &&
                               typeof AndroidPOS.isWisePadConnected === 'function' &&
                               AndroidPOS.isWisePadConnected();

      // 4. Verificar se impressora já está salva
      let hasPrinter = false;
      if (typeof AndroidPOS !== 'undefined' && typeof AndroidPOS.getSelectedPrinter === 'function') {
        const printerJson = AndroidPOS.getSelectedPrinter();
        hasPrinter = !!(printerJson && printerJson !== '' && printerJson !== 'null');
      }

      // 5. Se já tudo pronto → login direto.
      //    Caso contrário → connection.html (que tem loader + auto-reconnect + redirect).
      if (alreadyConnected && hasPrinter) {
        setMsg('All set! Redirecting to login…');
        setTimeout(() => { window.location.href = 'login.html'; }, 400);
      } else {
        setMsg('Setting up peripherals…');
        setTimeout(() => { window.location.href = 'connection.html?v=1.0.2'; }, 400);
      }

    } catch (error) {
      console.error('Erro ao verificar configuração:', error);
      showError('Erro ao verificar configuração do dispositivo: ' + error.message);
      showRetryButton();
      showSettingsButton();
    }
  }

  boot();
})();
