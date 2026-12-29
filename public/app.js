// Estado global da aplicação
let currentUser = null;
let currentView = 'inicio';
let rebanhoData = [];
let rebanhoResumo = null;
let allUnits = [];
let allEmbarques = [];
let allEstoques = [];
let allTransferenciasInsumos = [];
let chartTipoInstance = null;
let chartEvolucaoInstance = null;
let chartGadoTiposInstance = null;
let chartGadoSexoInstance = null;
let pendingImportLots = [];
let supabaseConfig = null;
let supabaseClient = null;

// Inicialização
document.addEventListener('DOMContentLoaded', async () => {
  initPWAAndroid();
  await initSupabaseClient();
  checkAuthCallback();
  checkSession();
  lucide.createIcons();
});

async function initSupabaseClient() {
  try {
    const res = await fetch('/api/config');
    supabaseConfig = await res.json();
    if (supabaseConfig.supabaseConfigured && supabaseConfig.supabaseUrl && supabaseConfig.supabaseAnonKey && window.supabase) {
      supabaseClient = window.supabase.createClient(supabaseConfig.supabaseUrl, supabaseConfig.supabaseAnonKey);
    }
  } catch (err) {
    console.warn('Configuração do Supabase indisponível:', err);
  }
}

async function checkAuthCallback() {
  const hash = window.location.hash;
  if (!hash) return;
  if (hash.includes('access_token=') || hash.includes('type=recovery') || hash.includes('type=invite') || hash.includes('type=signup')) {
    setAuthMode('newPassword');
    navigateTo('login');
    const alertBox = document.getElementById('authStatusAlert');
    alertBox.className = 'mt-3 p-3 bg-emerald-950/60 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 block';
    alertBox.innerHTML = `
      <div class="font-bold mb-1">E-mail verificado com sucesso!</div>
      Digite sua nova senha abaixo para ativar seu acesso definitivo.
    `;
  }
}

// -------------------------------------------------------------
// SESSÃO, PERMISSÕES E VISIBILIDADE DE MÓDULOS
// -------------------------------------------------------------
async function checkSession() {
  const savedUser = localStorage.getItem('conf_user');
  if (savedUser) {
    currentUser = JSON.parse(savedUser);
    applyUserPermissions();
  } else {
    try {
      const res = await fetch('/api/users/stats');
      const stats = await res.json();
      if (!stats.hasAdmin) {
        setAuthMode('register');
        document.getElementById('firstUserAlert').classList.remove('hidden');
      } else {
        setAuthMode('login');
      }
    } catch (e) {
      setAuthMode('login');
    }
    navigateTo('login');
  }
}

function applyUserPermissions() {
  if (!currentUser) {
    navigateTo('login');
    return;
  }

  renderUserArea();

  // Usuário pendente (sem permissão aprovada pelo admin):
  // Visualiza apenas tela inicial sem módulos liberados
  if (currentUser.role === 'pendente') {
    navigateTo('pendente');
    return;
  }

  // Admin tem acesso a todos os módulos
  const isSuperAdmin = currentUser.role === 'admin';
  const userMods = currentUser.modulos || [];

  const modButtons = {
    'rebanho': document.getElementById('nav-rebanho'),
    'embarque': document.getElementById('nav-embarque'),
    'transferencia-insumos': document.getElementById('nav-transferencia-insumos'),
    'estoque': document.getElementById('nav-estoque'),
    'escala': document.getElementById('nav-escala'),
    'dashboard': document.getElementById('nav-dashboard'),
    'admin': document.getElementById('nav-admin')
  };

  const cardAccess = {
    'rebanho': document.getElementById('card-acc-rebanho'),
    'embarque': document.getElementById('card-acc-embarque'),
    'transferencia-insumos': document.getElementById('card-acc-insumos'),
    'estoque': document.getElementById('card-acc-estoque'),
    'escala': document.getElementById('card-acc-escala'),
    'dashboard': document.getElementById('card-acc-dashboard')
  };

  Object.keys(modButtons).forEach(m => {
    const btn = modButtons[m];
    const hasAccess = isSuperAdmin || userMods.includes(m);
    if (btn) {
      if (hasAccess) btn.classList.remove('hidden');
      else btn.classList.add('hidden');
    }
  });

  Object.keys(cardAccess).forEach(m => {
    const card = cardAccess[m];
    const hasAccess = isSuperAdmin || userMods.includes(m);
    if (card) {
      if (hasAccess) card.classList.remove('hidden');
      else card.classList.add('hidden');
    }
  });

  const cardMovGado = document.getElementById('card-acc-movimentacao-gado');
  if (cardMovGado) {
    const hasAccess = isSuperAdmin || userMods.includes('rebanho') || userMods.includes('estoque');
    if (hasAccess) cardMovGado.classList.remove('hidden');
    else cardMovGado.classList.add('hidden');
  }

  // Sincronizar navegação mobile Android (barra inferior e gaveta de menu)
  const mobNavMap = {
    'rebanho': document.getElementById('mob-nav-rebanho'),
    'estoque': document.getElementById('mob-nav-estoque'),
    'escala': document.getElementById('mob-nav-escala')
  };
  Object.keys(mobNavMap).forEach(m => {
    const el = mobNavMap[m];
    if (el) {
      if (isSuperAdmin || userMods.includes(m)) el.classList.remove('hidden');
      else el.classList.add('hidden');
    }
  });

  const mobDrawerMap = {
    'rebanho': document.getElementById('mob-drawer-rebanho'),
    'embarque': document.getElementById('mob-drawer-embarque'),
    'transferencia-insumos': document.getElementById('mob-drawer-transferencia-insumos'),
    'estoque': document.getElementById('mob-drawer-estoque'),
    'escala': document.getElementById('mob-drawer-escala'),
    'dashboard': document.getElementById('mob-drawer-dashboard'),
    'admin': document.getElementById('mob-drawer-admin')
  };
  Object.keys(mobDrawerMap).forEach(m => {
    const el = mobDrawerMap[m];
    if (el) {
      if (isSuperAdmin || userMods.includes(m)) el.classList.remove('hidden');
      else el.classList.add('hidden');
    }
  });

  const mobDrawerMov = document.getElementById('mob-drawer-movgado');
  if (mobDrawerMov) {
    if (isSuperAdmin || userMods.includes('rebanho') || userMods.includes('estoque')) mobDrawerMov.classList.remove('hidden');
    else mobDrawerMov.classList.add('hidden');
  }

  const mobUserLbl = document.getElementById('mobDrawerUserLabel');
  if (mobUserLbl && currentUser) {
    mobUserLbl.textContent = `${currentUser.name} • ${(currentUser.role || '').toUpperCase()}`;
  }

  // Suporte a atalhos do ícone PWA Android (?view=rebanho, ?view=escala, ?view=estoque)
  const urlParams = new URLSearchParams(window.location.search);
  const shortcutView = urlParams.get('view');
  const allowedShortcut = ['rebanho', 'estoque', 'escala', 'embarque', 'dashboard', 'transferencia-insumos'];
  if (shortcutView && allowedShortcut.includes(shortcutView) && (isSuperAdmin || userMods.includes(shortcutView))) {
    navigateTo(shortcutView);
  } else {
    navigateTo('inicio');
  }
}

let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  const nameGroup = document.getElementById('fieldNameGroup');
  const authTitle = document.getElementById('authTitle');
  const authSubtitle = document.getElementById('authSubtitle');
  const authSubmitBtn = document.getElementById('authSubmitBtn');
  const toggleAuthBtn = document.getElementById('toggleAuthBtn');
  const passHint = document.getElementById('passwordHint');
  const labelPassword = document.getElementById('labelPassword');

  if (mode === 'register') {
    nameGroup.classList.remove('hidden');
    document.getElementById('authName').required = true;
    passHint.classList.remove('hidden');
    authTitle.textContent = 'Cadastrar Novo Usuário';
    authSubtitle.textContent = 'Insira seus dados para receber o link de confirmação por e-mail';
    authSubmitBtn.querySelector('span').textContent = 'Cadastrar e Enviar Link';
    toggleAuthBtn.textContent = 'Já possui conta confirmada? Fazer login.';
    labelPassword.textContent = 'Senha Desejada';
  } else if (mode === 'newPassword') {
    nameGroup.classList.add('hidden');
    passHint.classList.add('hidden');
    authTitle.textContent = 'Definir Senha de Acesso';
    authSubtitle.textContent = 'Crie sua senha definitiva para acessar a plataforma';
    authSubmitBtn.querySelector('span').textContent = 'Salvar Senha e Entrar';
    toggleAuthBtn.textContent = 'Voltar para Login';
    labelPassword.textContent = 'Nova Senha';
  } else {
    nameGroup.classList.add('hidden');
    passHint.classList.add('hidden');
    document.getElementById('authName').required = false;
    authTitle.textContent = 'Acesse sua Conta';
    authSubtitle.textContent = 'Gestão de Dados de Confinamento';
    authSubmitBtn.querySelector('span').textContent = 'Entrar';
    toggleAuthBtn.textContent = 'Primeiro acesso? Crie a conta do Administrador aqui.';
    labelPassword.textContent = 'Senha';
  }
}

function toggleAuthMode() {
  if (authMode === 'register' || authMode === 'newPassword') {
    setAuthMode('login');
  } else {
    setAuthMode('register');
  }
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('authEmail').value;
  const password = document.getElementById('authPassword').value;
  const name = document.getElementById('authName').value;
  const alertBox = document.getElementById('authStatusAlert');

  if (authMode === 'newPassword') {
    if (supabaseClient) {
      const { error } = await supabaseClient.auth.updateUser({ password });
      if (error) {
        alert('Erro ao atualizar senha: ' + error.message);
        return;
      }
      alert('Senha definida com sucesso!');
      window.location.hash = '';
      checkSession();
      return;
    }
  }

  try {
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const payload = authMode === 'register' ? { name, email, password } : { email, password };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao processar autenticação.');
      return;
    }

    if (authMode === 'register' && data.isSupabase) {
      alertBox.className = 'mt-3 p-3 bg-emerald-950/60 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 block';
      alertBox.innerHTML = `
        <div class="font-bold flex items-center gap-1.5 mb-1 text-emerald-400">
          <i data-lucide="mail-check" class="w-4 h-4"></i> Link de confirmação enviado!
        </div>
        Enviamos um e-mail para <strong>${email}</strong> com o link para confirmar sua conta.
      `;
      lucide.createIcons();
      return;
    }

    currentUser = data.user;
    localStorage.setItem('conf_user', JSON.stringify(currentUser));
    applyUserPermissions();
  } catch (err) {
    alert('Erro de conexão com o servidor.');
  }
}

async function logout() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  localStorage.removeItem('conf_user');
  currentUser = null;
  renderUserArea();
  navigateTo('login');
}

function renderUserArea() {
  const userArea = document.getElementById('userArea');
  const navMenu = document.getElementById('navMenu');

  if (!currentUser) {
    userArea.innerHTML = '';
    navMenu.classList.add('hidden');
    return;
  }

  navMenu.classList.remove('hidden');

  const initials = (currentUser.name || 'US')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0].toUpperCase())
    .join('');

  const roleLabels = {
    'admin': 'Administrador',
    'gestor': 'Gestor',
    'supervisor': 'Supervisor (Titular)',
    'observador': 'Observador',
    'pendente': 'Aguardando Aprovação'
  };

  userArea.innerHTML = `
    <div class="hidden sm:flex items-center gap-1.5 px-3 py-1.5 bg-[#121915] border border-[#1e2a22] rounded-xl text-xs text-gray-300">
      <i data-lucide="layers" class="w-3.5 h-3.5 text-emerald-400"></i>
      <span id="topBarLotCount" class="font-semibold text-gray-200">41 lotes na base</span>
    </div>

    <div class="flex items-center gap-3 pl-2 border-l border-[#1d2722]">
      <div class="text-right hidden sm:block">
        <div class="text-xs font-bold text-white uppercase tracking-wider">${currentUser.name}</div>
        <div class="text-[10px] text-emerald-400 font-semibold uppercase tracking-wider">${roleLabels[currentUser.role] || currentUser.role}</div>
      </div>
      <div class="w-9 h-9 rounded-full bg-[#16211b] border border-[#233229] flex items-center justify-center text-xs font-bold text-emerald-400 shadow-sm">
        ${initials || 'US'}
      </div>
      <button onclick="logout()" title="Sair do sistema" class="p-2 text-gray-400 hover:text-red-400 transition">
        <i data-lucide="log-out" class="w-4 h-4"></i>
      </button>
    </div>
  `;

  lucide.createIcons();
}

// -------------------------------------------------------------
// NAVEGAÇÃO SPA
// -------------------------------------------------------------
function navigateTo(viewId) {
  if (!currentUser && viewId !== 'login') viewId = 'login';
  currentView = viewId;

  ['login', 'pendente', 'inicio', 'rebanho', 'embarque', 'transferencia-insumos', 'estoque', 'escala', 'importar', 'dashboard', 'admin'].forEach(v => {
    const el = document.getElementById('view-' + v);
    if (el) el.classList.add('hidden');
  });

  const target = document.getElementById('view-' + viewId);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.className = 'nav-btn flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-white hover:bg-[#18221c] transition-colors';
  });
  const activeBtn = document.getElementById('nav-' + viewId);
  if (activeBtn) {
    activeBtn.className = 'nav-btn flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-black shadow-sm';
  }

  // Barra inferior mobile Android
  const mobNav = document.getElementById('mobileBottomNav');
  if (mobNav) {
    if (!currentUser || viewId === 'login' || viewId === 'pendente') {
      mobNav.classList.add('hidden');
    } else {
      mobNav.classList.remove('hidden');
    }
  }
  document.querySelectorAll('.mob-nav-btn').forEach(btn => {
    btn.classList.remove('text-emerald-400', 'font-bold', 'bg-emerald-500/10');
    btn.classList.add('text-gray-400', 'font-medium');
  });
  const activeMobBtn = document.getElementById('mob-nav-' + viewId);
  if (activeMobBtn) {
    activeMobBtn.classList.remove('text-gray-400', 'font-medium');
    activeMobBtn.classList.add('text-emerald-400', 'font-bold', 'bg-emerald-500/10');
  }

  window.scrollTo({ top: 0, behavior: 'instant' });

  if (viewId === 'inicio') loadInicioData();
  else if (viewId === 'rebanho') loadRebanhoData();
  else if (viewId === 'embarque') loadEmbarquesData();
  else if (viewId === 'transferencia-insumos') loadTransferenciasInsumosData();
  else if (viewId === 'estoque') switchEstoqueTab('gado');
  else if (viewId === 'escala') loadEscalaData();
  else if (viewId === 'dashboard') loadDashboardData();
  else if (viewId === 'admin') loadAdminData();

  lucide.createIcons();
}

// -------------------------------------------------------------
// VIEW 1: INÍCIO (COM NOTIFICAÇÕES & CONTAGEM REGRESSIVA)
// -------------------------------------------------------------
async function loadInicioData() {
  try {
    const [resRebanho, resUnits, resEmbarques, resInsumos] = await Promise.all([
      fetch('/api/rebanho'),
      fetch('/api/units'),
      fetch('/api/embarques'),
      fetch('/api/transferencias-insumos')
    ]);

    const data = await resRebanho.json();
    allUnits = await resUnits.json();
    allEmbarques = await resEmbarques.json();
    allTransferenciasInsumos = await resInsumos.json();

    rebanhoData = data.baias || [];
    rebanhoResumo = data.resumo;

    // Atualizar Unidade do Usuário
    const userUnit = allUnits.find(u => u.id === currentUser?.unitId);
    document.getElementById('userUnitName').textContent = userUnit ? userUnit.name : 'Geral / Todas Unidades';

    // Saudação
    const firstName = currentUser ? currentUser.name.split(' ')[0].toUpperCase() : 'USUÁRIO';
    document.getElementById('userNameGreeting').textContent = firstName;
    
    const totalAnimaisFmt = Number(rebanhoResumo.totalAnimais || 0).toLocaleString('pt-BR');
    document.getElementById('userSubtitleGreeting').textContent = 
      `${totalAnimaisFmt} animais em ${rebanhoResumo.curraisOcupados} currais. ${rebanhoResumo.prontosEmbarque} lotes prontos para embarque.`;

    document.getElementById('kpiAnimaisAtivos').textContent = totalAnimaisFmt;
    document.getElementById('kpiCurraisOcupados').textContent = rebanhoResumo.curraisOcupados;
    document.getElementById('kpiProntosEmbarque').textContent = rebanhoResumo.prontosEmbarque;

    if (rebanhoResumo.lastUpdate) {
      const dt = new Date(rebanhoResumo.lastUpdate);
      document.getElementById('kpiUltimaAtualizacao').textContent = dt.toLocaleDateString('pt-BR');
      document.getElementById('posicaoDataLabel').textContent = 'POSIÇÃO DE ' + dt.toLocaleDateString('pt-BR');
    }

    const topLotCount = document.getElementById('topBarLotCount');
    if (topLotCount) topLotCount.textContent = `${rebanhoResumo.totalLotes} lotes na base`;

    document.getElementById('cardRebanhoSummary').textContent = `${rebanhoResumo.curraisOcupados} LOTES • ${totalAnimaisFmt} ANIMAIS`;
    document.getElementById('cardEmbarqueSummary').textContent = `${allEmbarques.filter(e => e.status === 'PROGRAMADO').length} EMBARQUES AGENDADOS`;
    
    const cardInsumosSum = document.getElementById('cardInsumosSummary');
    if (cardInsumosSum) {
      const ativas = allTransferenciasInsumos.filter(t => t.status === 'PENDENTE' || t.status === 'CONFIRMADA' || t.status === 'APROVADA' || t.status === 'ENVIADA').length;
      cardInsumosSum.textContent = `${ativas} TRANSFERÊNCIAS ATIVAS`;
    }

    // Atualizar resumo do card de Movimentação de Gado
    try {
      const resGado = await fetch('/api/gado/saldo');
      if (resGado.ok) {
        const gado = await resGado.json();
        const elCardGado = document.getElementById('cardMovGadoSummary');
        if (elCardGado) {
          const tot = Number(gado.totalVivos || 0).toLocaleString('pt-BR');
          const m = Number(gado.totalMachos || gado.machos || 0).toLocaleString('pt-BR');
          const f = Number(gado.totalFemeas || gado.femeas || 0).toLocaleString('pt-BR');
          elCardGado.textContent = `${tot} ANIMAIS • ♂ ${m} • ♀ ${f}`;
        }
      }
    } catch (e) {
      console.warn('Erro ao atualizar card gado início:', e);
    }

    // Atualizar resumo do card de Escala de Trabalho
    try {
      const resEscala = await fetch('/api/escala/dados');
      if (resEscala.ok) {
        const esc = await resEscala.json();
        const elCardEsc = document.getElementById('cardEscalaSummary');
        if (elCardEsc) {
          const nCol = (esc.colaboradores || []).filter(c => c.nome && c.nome.trim()).length;
          const nEsc = (esc.escalasSalvas || []).length;
          elCardEsc.textContent = `${nCol} COLABORADORES • ${nEsc} ESCALAS SALVAS`;
        }
      }
    } catch (e) {
      console.warn('Erro ao atualizar card escala início:', e);
    }

    // Renderizar Notificações de Embarque e de Solicitações/Respostas de Insumos
    renderAlertasEmbarqueInicio();
    renderAlertasInsumosInicio();
  } catch (err) {
    console.error('Erro ao carregar início:', err);
  }
}

function renderAlertasInsumosInicio() {
  const alertArea = document.getElementById('alertInsumosArea');
  if (!alertArea) return;

  const isGestorOuAdmin = currentUser.role === 'admin' || currentUser.role === 'gestor';
  const myUnitId = currentUser.unitId;

  // 1. Notificação para Unidade Remetente ou Gestor: Novas solicitações pendentes de resposta
  const solicitacoesParaRemetente = allTransferenciasInsumos.filter(t => {
    if (t.status !== 'PENDENTE') return false;
    return isGestorOuAdmin || t.remetenteUnitId === myUnitId;
  });

  // 2. Notificação para Unidade Solicitante: Respostas, Envio e Pendências de Recebimento
  const respostasParaSolicitante = allTransferenciasInsumos.filter(t => {
    if (t.status !== 'CONFIRMADA' && t.status !== 'APROVADA' && t.status !== 'REJEITADA' && t.status !== 'ENVIADA') return false;
    return isGestorOuAdmin || t.solicitanteUnitId === myUnitId;
  });

  // 3. Notificação para Unidade Remetente: Confirmadas aguardando envio
  const confirmadasAguardandoEnvio = allTransferenciasInsumos.filter(t => {
    if (t.status !== 'CONFIRMADA' && t.status !== 'APROVADA') return false;
    return isGestorOuAdmin || t.remetenteUnitId === myUnitId;
  });

  if (solicitacoesParaRemetente.length === 0 && respostasParaSolicitante.length === 0 && confirmadasAguardandoEnvio.length === 0) {
    alertArea.classList.add('hidden');
    return;
  }

  alertArea.classList.remove('hidden');
  let html = '';

  // Cards de solicitação recebida (para o remetente confirmar resposta)
  solicitacoesParaRemetente.forEach(sol => {
    html += `
      <div class="bg-[#121915] border border-blue-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400 flex-shrink-0">
            <i data-lucide="bell-ring" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-white uppercase tracking-wide">Solicitação de Insumo Recebida</span>
              <span class="px-2 py-0.5 bg-blue-500/20 text-blue-300 font-mono font-bold rounded text-[11px]">${sol.numero}</span>
            </div>
            <div class="text-xs text-gray-300 mt-1">
              <strong>${sol.solicitanteUnitNome}</strong> solicita <strong>${sol.volumeSolicitado} ${sol.unidadeMedida}</strong> de <span class="text-emerald-400 font-bold">${sol.material}</span>.
              <span class="text-gray-400 block sm:inline sm:ml-2">Data da Necessidade: <strong>${sol.dataNecessidade}</strong></span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button onclick="abrirModalRespostaSol('${sol.id}')" class="px-3.5 py-1.5 bg-blue-500 hover:bg-blue-400 text-black font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md">
            <i data-lucide="check-square" class="w-3.5 h-3.5"></i> Confirmar Resposta
          </button>
        </div>
      </div>
    `;
  });

  // Cards para o Remetente: Transferência Confirmada -> Pronto para Enviar
  confirmadasAguardandoEnvio.forEach(sol => {
    html += `
      <div class="bg-[#121915] border border-emerald-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 flex-shrink-0">
            <i data-lucide="truck" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-white uppercase tracking-wide">${sol.numero} • Transferência Confirmada</span>
              <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">PRONTO P/ ENVIO</span>
            </div>
            <div class="text-xs text-gray-300 mt-1">
              Transferência de <strong>${sol.volumeAprovado} ${sol.unidadeMedida}</strong> de <strong class="text-emerald-400">${sol.material}</strong> para <strong>${sol.solicitanteUnitNome}</strong>.
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button onclick="abrirModalEnvioInsumo('${sol.id}')" class="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md">
            <i data-lucide="truck" class="w-3.5 h-3.5"></i> Confirmar Envio
          </button>
        </div>
      </div>
    `;
  });

  // Cards de resposta recebida pelo solicitante (Confirmada, Pendente de Recebimento ou Rejeitada)
  respostasParaSolicitante.slice(0, 3).forEach(sol => {
    let statusBadge = '';
    let statusText = '';
    let acaoHtml = '';

    if (sol.status === 'CONFIRMADA' || sol.status === 'APROVADA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">TRANSFERÊNCIA CONFIRMADA</span>`;
      statusText = `O remetente <strong>${sol.remetenteUnitNome}</strong> confirmou a transferência de <strong>${sol.volumeAprovado} ${sol.unidadeMedida}</strong> para envio em <strong>${sol.dataPrevisaoEnvio}</strong>.`;
      acaoHtml = `
        <button onclick="navigateTo('transferencia-insumos')" class="px-3 py-1.5 bg-[#17221c] hover:bg-[#202e26] text-gray-200 font-medium rounded-xl text-xs flex items-center gap-1.5 border border-[#25362c]">
          <i data-lucide="eye" class="w-3.5 h-3.5 text-blue-400"></i> Ver Detalhes
        </button>
      `;
    } else if (sol.status === 'ENVIADA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">PENDENTE DE RECEBIMENTO</span>`;
      statusText = `Material enviado com motorista <strong>${sol.dadosEnvio?.motorista || 'Designado'}</strong> ${sol.dadosEnvio?.numeroNF ? `(NF: ${sol.dadosEnvio.numeroNF})` : ''}. Confirme o recebimento assim que for entregue.`;
      acaoHtml = `
        <button onclick="confirmarRecebimentoInsumo('${sol.id}')" class="px-3.5 py-1.5 bg-purple-500 hover:bg-purple-400 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md">
          <i data-lucide="package-check" class="w-3.5 h-3.5"></i> Confirmar Recebimento
        </button>
      `;
    } else if (sol.status === 'REJEITADA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-300 border border-red-500/30">REJEITADA</span>`;
      statusText = `Solicitação rejeitada por <strong>${sol.remetenteUnitNome}</strong>. Motivo: "${sol.justificativaRejeicao || 'Sem justificativa'}".`;
      acaoHtml = `
        <button onclick="navigateTo('transferencia-insumos')" class="px-3 py-1.5 bg-[#17221c] hover:bg-[#202e26] text-gray-200 font-medium rounded-xl text-xs flex items-center gap-1.5 border border-[#25362c]">
          <i data-lucide="eye" class="w-3.5 h-3.5 text-blue-400"></i> Ver Detalhes
        </button>
      `;
    }

    html += `
      <div class="bg-[#121915] border border-[#202c25] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-gray-500/10 border border-gray-500/20 flex items-center justify-center text-gray-300 flex-shrink-0">
            <i data-lucide="arrow-left-right" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-white">${sol.numero} • Status de Insumos</span>
              ${statusBadge}
            </div>
            <div class="text-xs text-gray-300 mt-1">${statusText}</div>
          </div>
        </div>

        ${acaoHtml}
      </div>
    `;
  });

  alertArea.innerHTML = html;
  lucide.createIcons();
}

function renderAlertasEmbarqueInicio() {
  const alertArea = document.getElementById('alertEmbarquesArea');
  if (!alertArea) return;

  // Filtrar embarques onde o usuário está envolvido (Titular da Origem, Titular do Destino, Gestor ou Admin)
  const isGestorOuAdmin = currentUser.role === 'admin' || currentUser.role === 'gestor';
  const myUnitId = currentUser.unitId;

  const embarquesEnvolvidos = allEmbarques.filter(e => {
    if (e.status !== 'PROGRAMADO') return false;
    if (isGestorOuAdmin) return true;
    return e.origemUnidadeId === myUnitId || e.destinoUnidadeId === myUnitId;
  });

  if (embarquesEnvolvidos.length === 0) {
    alertArea.classList.add('hidden');
    return;
  }

  alertArea.classList.remove('hidden');
  alertArea.innerHTML = embarquesEnvolvidos.map(emb => {
    // Cálculo da contagem regressiva
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const dataEmb = new Date(emb.dataEmbarque + 'T00:00:00');
    const diffTime = dataEmb.getTime() - hoje.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    let countdownBadge = '';
    if (diffDays > 1) {
      countdownBadge = `<span class="px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold rounded-lg text-xs animate-pulse">Embarque em ${diffDays} dias</span>`;
    } else if (diffDays === 1) {
      countdownBadge = `<span class="px-2.5 py-1 bg-amber-500 text-black font-extrabold rounded-lg text-xs animate-bounce">Embarque Amanhã!</span>`;
    } else if (diffDays === 0) {
      countdownBadge = `<span class="px-2.5 py-1 bg-red-500 text-white font-extrabold rounded-lg text-xs animate-pulse">EMBARQUE HOJE!</span>`;
    } else {
      countdownBadge = `<span class="px-2.5 py-1 bg-red-950/60 text-red-400 border border-red-500/30 font-bold rounded-lg text-xs">Atrasado há ${Math.abs(diffDays)} dias</span>`;
    }

    return `
      <div class="bg-[#121915] border border-amber-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 flex-shrink-0">
            <i data-lucide="truck" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-white uppercase tracking-wide">Programação de Embarque</span>
              ${countdownBadge}
            </div>
            <div class="text-xs text-gray-300 mt-1">
              <strong>${emb.qtdCabecas} cabeças</strong> (${emb.categoria || 'Gado'}) • 
              De: <span class="text-emerald-400 font-semibold">${emb.origemUnidadeNome}</span> 
              ➔ Para: <span class="text-emerald-400 font-semibold">${emb.destinoUnidadeNome}</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button onclick="navigateTo('embarque')" class="px-3 py-1.5 bg-[#17221c] hover:bg-[#202e26] text-gray-200 font-medium rounded-xl text-xs flex items-center gap-1.5 border border-[#25362c]">
            <i data-lucide="eye" class="w-3.5 h-3.5 text-amber-400"></i> Ver Detalhes & Documentos
          </button>
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
}

// -------------------------------------------------------------
// VIEW 2: REBANHO (Tabela Modelo Relatório _reb_)
// -------------------------------------------------------------
let rebanhoSortCol = 'baia';
let rebanhoSortAsc = true;
let rebanhoQuickFilter = 'TODOS'; // 'TODOS' | 'PRONTOS' | 'ENTRADA' | 'SAIDA'

function isBaiaPronta(b) {
  if (!b || !b.qtdAnimais || Number(b.qtdAnimais) <= 0) return false;
  const pesoHoje = Number(b.pesoEstimadoHoje) || 0;
  const pesoPrev = Number(b.pesoAbatePrev) || 0;
  const dias = Number(b.diasConfin) || 0;
  return (pesoPrev > 0 && pesoHoje >= pesoPrev) || dias >= 90;
}

function isBaiaEntrada(b) {
  if (!b || !b.qtdAnimais || Number(b.qtdAnimais) <= 0) return false;
  const dieta = String(b.dieta || '').toUpperCase();
  const dias = Number(b.diasConfin) || 0;
  const obs = String(b.obs || '').toLowerCase();
  return dieta.includes('ADAP') || dieta.includes('TRANS') || dias <= 30 || obs.includes('recepção') || obs.includes('entrada');
}

function isBaiaSaida(b) {
  if (!b || !b.qtdAnimais || Number(b.qtdAnimais) <= 0) return false;
  const obs = String(b.obs || '').toLowerCase();
  const dtEmb = b.dataEstimadaEmbarque;
  return isBaiaPronta(b) || Boolean(dtEmb) || obs.includes('abate') || obs.includes('embarq') || obs.includes('refugo');
}

function sortRebanhoBy(col) {
  if (rebanhoSortCol === col) {
    rebanhoSortAsc = !rebanhoSortAsc;
  } else {
    rebanhoSortCol = col;
    rebanhoSortAsc = true;
  }
  applyRebanhoFilters();
}

function setRebanhoQuickFilter(filter) {
  rebanhoQuickFilter = filter;
  applyRebanhoFilters();
}

function clearRebanhoFilters() {
  const searchInput = document.getElementById('rebanhoSearch');
  if (searchInput) searchInput.value = '';
  const selBaia = document.getElementById('rebanhoBaiaSelect');
  if (selBaia) selBaia.value = 'TODAS';
  rebanhoQuickFilter = 'TODOS';
  rebanhoSortCol = 'baia';
  rebanhoSortAsc = true;
  applyRebanhoFilters();
}

function populateRebanhoBaiaSelect() {
  const sel = document.getElementById('rebanhoBaiaSelect');
  if (!sel) return;
  const currentVal = sel.value;
  const baiasUnicas = [...new Set(rebanhoData.map(b => b.baia).filter(Boolean))].sort((a, b) => {
    const numA = parseInt(a, 10);
    const numB = parseInt(b, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    if (!isNaN(numA)) return -1;
    if (!isNaN(numB)) return 1;
    return String(a).localeCompare(String(b), undefined, { numeric: true });
  });

  sel.innerHTML = '<option value="TODAS" class="bg-[#111814] text-white">Todas as Baias (' + baiasUnicas.length + ')</option>' +
    baiasUnicas.map(b => {
      const item = rebanhoData.find(x => x.baia === b);
      const qtd = item ? (item.qtdAnimais || 0) : 0;
      return `<option value="${b}" class="bg-[#111814] text-white">Baia ${b} (${qtd} cab)</option>`;
    }).join('');

  if (currentVal && (currentVal === 'TODAS' || baiasUnicas.includes(currentVal))) {
    sel.value = currentVal;
  }
}

function applyRebanhoFilters() {
  const searchInput = document.getElementById('rebanhoSearch');
  const q = searchInput ? (searchInput.value || '').trim().toLowerCase() : '';
  const selBaia = document.getElementById('rebanhoBaiaSelect');
  const baiaFiltro = selBaia ? selBaia.value : 'TODAS';

  // 1. Atualizar estilos dos botões de filtro rápido
  const quickBtns = [
    { id: 'btnFiltroRebanhoTodos', key: 'TODOS' },
    { id: 'btnFiltroRebanhoProntos', key: 'PRONTOS' },
    { id: 'btnFiltroRebanhoEntrada', key: 'ENTRADA' },
    { id: 'btnFiltroRebanhoSaida', key: 'SAIDA' }
  ];

  quickBtns.forEach(btnInfo => {
    const btn = document.getElementById(btnInfo.id);
    if (!btn) return;
    if (rebanhoQuickFilter === btnInfo.key) {
      btn.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500 text-black shadow-md transition flex items-center gap-1.5';
    } else {
      btn.className = 'px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#16211a] border border-[#233128] text-gray-300 hover:text-white hover:bg-[#1d2c22] transition flex items-center gap-1.5';
    }
  });

  // Atualizar contadores
  const countTodos = rebanhoData.length;
  const countProntos = rebanhoData.filter(isBaiaPronta).length;
  const countEntrada = rebanhoData.filter(isBaiaEntrada).length;
  const countSaida = rebanhoData.filter(isBaiaSaida).length;

  const elTodos = document.getElementById('countRebanhoTodos');
  if (elTodos) elTodos.textContent = countTodos;
  const elProntos = document.getElementById('countRebanhoProntos');
  if (elProntos) elProntos.textContent = countProntos;
  const elEntrada = document.getElementById('countRebanhoEntrada');
  if (elEntrada) elEntrada.textContent = countEntrada;
  const elSaida = document.getElementById('countRebanhoSaida');
  if (elSaida) elSaida.textContent = countSaida;

  // 2. Filtrar
  let filtered = rebanhoData.filter(b => {
    // Filtro rápido
    if (rebanhoQuickFilter === 'PRONTOS' && !isBaiaPronta(b)) return false;
    if (rebanhoQuickFilter === 'ENTRADA' && !isBaiaEntrada(b)) return false;
    if (rebanhoQuickFilter === 'SAIDA' && !isBaiaSaida(b)) return false;

    // Filtro por baia específica
    if (baiaFiltro && baiaFiltro !== 'TODAS' && b.baia !== baiaFiltro) return false;

    // Busca textual por Lote, Raça, Baia, Categoria, Dieta
    if (q) {
      const matchLote = String(b.lote || '').toLowerCase().includes(q);
      const matchRaca = String(b.raca || '').toLowerCase().includes(q);
      const matchBaia = String(b.baia || '').toLowerCase().includes(q);
      const matchCat = String(b.categoria || '').toLowerCase().includes(q);
      const matchDieta = String(b.dieta || '').toLowerCase().includes(q);
      const matchObs = String(b.obs || '').toLowerCase().includes(q);
      if (!matchLote && !matchRaca && !matchBaia && !matchCat && !matchDieta && !matchObs) {
        return false;
      }
    }

    return true;
  });

  // 3. Ordenar
  filtered.sort((a, b) => {
    let valA = a[rebanhoSortCol];
    let valB = b[rebanhoSortCol];

    if (rebanhoSortCol === 'baia') {
      const numA = parseInt(valA, 10);
      const numB = parseInt(valB, 10);
      if (!isNaN(numA) && !isNaN(numB)) {
        return rebanhoSortAsc ? (numA - numB) : (numB - numA);
      }
      if (!isNaN(numA)) return rebanhoSortAsc ? -1 : 1;
      if (!isNaN(numB)) return rebanhoSortAsc ? 1 : -1;
      return rebanhoSortAsc ? String(valA || '').localeCompare(String(valB || ''), undefined, { numeric: true }) : String(valB || '').localeCompare(String(valA || ''), undefined, { numeric: true });
    }

    const numericCols = ['qtdAnimais', 'pesoEntrada', 'diasConfin', 'gpd', 'pesoAbatePrev', 'pesoEstimadoHoje'];
    if (numericCols.includes(rebanhoSortCol)) {
      const nA = Number(valA) || 0;
      const nB = Number(valB) || 0;
      return rebanhoSortAsc ? (nA - nB) : (nB - nA);
    }

    const strA = String(valA || '').toLowerCase();
    const strB = String(valB || '').toLowerCase();
    return rebanhoSortAsc ? strA.localeCompare(strB) : strB.localeCompare(strA);
  });

  // 4. Atualizar ícones de ordenação nas colunas
  const sortColumns = [
    'baia', 'lote', 'raca', 'categoria', 'qtdAnimais',
    'dataEntrada', 'pesoEntrada', 'dieta', 'diasConfin',
    'gpd', 'pesoAbatePrev', 'pesoEstimadoHoje', 'dataEstimadaEmbarque'
  ];

  sortColumns.forEach(col => {
    const icon = document.getElementById('sortIcon-' + col);
    if (!icon) return;
    if (col === rebanhoSortCol) {
      icon.textContent = rebanhoSortAsc ? '▲' : '▼';
      icon.className = 'text-emerald-400 font-bold';
    } else {
      icon.textContent = '↕';
      icon.className = 'text-gray-500 font-normal';
    }
  });

  // 5. Atualizar resumo
  const totalAnimaisFiltrados = filtered.reduce((acc, b) => acc + (Number(b.qtdAnimais) || 0), 0);
  const elTotalAnimais = document.getElementById('rebanhoTotalFiltradoAnimais');
  if (elTotalAnimais) elTotalAnimais.textContent = totalAnimaisFiltrados.toLocaleString('pt-BR');
  const elTotalBaias = document.getElementById('rebanhoTotalFiltradoBaias');
  if (elTotalBaias) elTotalBaias.textContent = filtered.length;

  renderRebanhoTable(filtered);
  if (window.lucide) window.lucide.createIcons();
}

function filterRebanhoTable() {
  applyRebanhoFilters();
}

async function loadRebanhoData() {
  try {
    const res = await fetch('/api/rebanho');
    const data = await res.json();
    rebanhoData = data.baias || [];
    populateRebanhoBaiaSelect();
    applyRebanhoFilters();
  } catch (err) {
    console.error(err);
  }
}

function renderRebanhoTable(list) {
  const tbody = document.getElementById('rebanhoTableBody');
  if (!tbody) return;

  // Atualizar banner de resumo Nutron
  const totalAnimais = list.reduce((acc, b) => acc + (Number(b.qtdAnimais) || 0), 0);
  const curraisOcupados = list.filter(b => (Number(b.qtdAnimais) || 0) > 0).length;
  
  let somaPesoEnt = 0, countPesoEnt = 0;
  let somaPesoHoje = 0, countPesoHoje = 0;
  let somaConsMO = 0, countConsMO = 0;
  let somaConsMS = 0, countConsMS = 0;

  list.forEach(b => {
    const qtd = Number(b.qtdAnimais) || 0;
    if (b.pesoEntrada && qtd > 0) {
      somaPesoEnt += Number(b.pesoEntrada) * qtd;
      countPesoEnt += qtd;
    }
    if (b.pesoEstimadoHoje && qtd > 0) {
      somaPesoHoje += Number(b.pesoEstimadoHoje) * qtd;
      countPesoHoje += qtd;
    }
    if (b.consumoMO && qtd > 0) {
      somaConsMO += Number(b.consumoMO) * qtd;
      countConsMO += qtd;
    }
    if (b.consumoMS && qtd > 0) {
      somaConsMS += Number(b.consumoMS) * qtd;
      countConsMS += qtd;
    }
  });

  const elNutronAnimais = document.getElementById('nutronKpiAnimais');
  if (elNutronAnimais) elNutronAnimais.textContent = totalAnimais.toLocaleString('pt-BR');
  const elNutronCurrais = document.getElementById('nutronKpiCurrais');
  if (elNutronCurrais) elNutronCurrais.textContent = curraisOcupados;
  const elNutronConsMO = document.getElementById('nutronKpiConsMO');
  if (elNutronConsMO) elNutronConsMO.textContent = countConsMO > 0 ? (somaConsMO / countConsMO).toFixed(2).replace('.', ',') + ' kg' : '18,64 kg';
  const elNutronConsMS = document.getElementById('nutronKpiConsMS');
  if (elNutronConsMS) elNutronConsMS.textContent = countConsMS > 0 ? (somaConsMS / countConsMS).toFixed(2).replace('.', ',') + ' kg' : '10,06 kg';
  const elNutronPesoEnt = document.getElementById('nutronKpiPesoEnt');
  if (elNutronPesoEnt) elNutronPesoEnt.textContent = countPesoEnt > 0 ? (somaPesoEnt / countPesoEnt).toFixed(1).replace('.', ',') + ' kg' : '-';
  const elNutronPesoHoje = document.getElementById('nutronKpiPesoHoje');
  if (elNutronPesoHoje) elNutronPesoHoje.textContent = countPesoHoje > 0 ? (somaPesoHoje / countPesoHoje).toFixed(1).replace('.', ',') + ' kg' : '-';

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="19" class="py-8 text-center text-gray-500 text-xs">Nenhum lote localizado no relatório.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(b => {
    const isPronto = b.pesoAbatePrev && b.pesoEstimadoHoje && Number(b.pesoEstimadoHoje) >= Number(b.pesoAbatePrev);
    const badgeStatus = isPronto 
      ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/40 animate-pulse">PRONTO</span>` 
      : `<span class="text-gray-400 text-[11px]">${b.dataEstimadaEmbarque || '-'}</span>`;

    const diasConf = b.diasConf || b.diasConfin || 0;
    const diasTrato = b.diasTrato || (diasConf ? Math.max(0, diasConf - 2) : 0);
    const consumoStr = (b.consumoMO ? Number(b.consumoMO).toFixed(1) : '-') + ' / ' + (b.consumoMS ? Number(b.consumoMS).toFixed(1) : '-');
    const diasDietaStr = (b.diasAdap || b.diasTerm) ? `Adap: ${b.diasAdap || 0} | Term: ${b.diasTerm || 0}` : (b.dieta ? 'Em trato' : '-');

    return `
      <tr class="hover:bg-[#101b24] transition-colors border-b border-[#142330]">
        <td class="py-2.5 px-3 text-sky-400 font-bold whitespace-nowrap">${b.lote || '-'}</td>
        <td class="py-2.5 px-3 font-extrabold text-white whitespace-nowrap">${b.baia || '-'}</td>
        <td class="py-2.5 px-3 text-gray-300">${b.raca || 'NE'}</td>
        <td class="py-2.5 px-3 text-gray-300">${b.categoria || 'Macho'}</td>
        <td class="py-2.5 px-3 text-gray-400 text-xs">${b.tipoEntrada || 'Compra'}</td>
        <td class="py-2.5 px-3 text-right font-black text-white">${Number(b.qtdAnimais || 0).toLocaleString('pt-BR')}</td>
        <td class="py-2.5 px-3 text-right text-red-400 font-semibold">${Number(b.mortes || 0)}</td>
        <td class="py-2.5 px-3 text-gray-400">${b.dataEntrada || '-'}</td>
        <td class="py-2.5 px-3 text-right font-semibold text-gray-200">${diasConf}</td>
        <td class="py-2.5 px-3 text-right font-semibold text-gray-200">${diasTrato}</td>
        <td class="py-2.5 px-3 text-right text-gray-300">${b.pesoEntrada ? Number(b.pesoEntrada).toFixed(1) : '-'}</td>
        <td class="py-2.5 px-3 text-right text-emerald-400 font-medium">${consumoStr}</td>
        <td class="py-2.5 px-3 text-xs text-sky-300 font-medium whitespace-nowrap">${b.dieta || '-'}</td>
        <td class="py-2.5 px-3 text-xs text-gray-400 whitespace-nowrap">${diasDietaStr}</td>
        <td class="py-2.5 px-3 text-right text-gray-400">${b.pesoAbatePrev ? Number(b.pesoAbatePrev).toFixed(1) : '-'}</td>
        <td class="py-2.5 px-3 text-right font-bold text-amber-400">${b.pesoEstimadoHoje ? Number(b.pesoEstimadoHoje).toFixed(1) : '-'}</td>
        <td class="py-2.5 px-3 text-right text-sky-400 font-semibold">${b.gpd ? Number(b.gpd).toFixed(2) : '1.40'}</td>
        <td class="py-2.5 px-3 text-gray-300 whitespace-nowrap">${b.dataEstimadaEmbarque || '-'}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">${badgeStatus}</td>
      </tr>
    `;
  }).join('');
}

function exportRebanhoPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF('landscape');

  doc.setFontSize(14);
  doc.setTextColor(34, 197, 94);
  doc.text("Gestão de Dados de Confinamento - Relatório de Rebanho Atual", 14, 15);
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')} • Total de Lotes: ${rebanhoData.length}`, 14, 21);

  const head = [['Baia', 'Lote', 'Raça', 'Cat.', 'Nº Anm', 'Dt Entr', 'Peso Entr', 'Dieta', 'Dias Conf', 'GPD', 'Peso Prev', 'Peso Hoje', 'Previsão Emb.']];
  const body = rebanhoData.map(b => [
    b.baia || '',
    b.lote || '',
    b.raca || 'NE',
    b.categoria || 'Macho',
    b.qtdAnimais || 0,
    b.dataEntrada || '',
    b.pesoEntrada ? Number(b.pesoEntrada).toFixed(1) : '',
    b.dieta || '',
    b.diasConfin || 0,
    b.gpd ? Number(b.gpd).toFixed(2) : '1.40',
    b.pesoAbatePrev ? Number(b.pesoAbatePrev).toFixed(1) : '',
    b.pesoEstimadoHoje ? Number(b.pesoEstimadoHoje).toFixed(1) : '',
    b.dataEstimadaEmbarque || ''
  ]);

  doc.autoTable({
    head: head,
    body: body,
    startY: 25,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [18, 26, 21], textColor: [34, 197, 94] }
  });

  doc.save(`relatorio_rebanho_${Date.now()}.pdf`);
}

// -------------------------------------------------------------
// VIEW: TRANSFERÊNCIA DE INSUMOS & SOLICITAÇÕES
// -------------------------------------------------------------
let currentInsumosTab = 'TODAS'; // 'TODAS' | 'ANDAMENTO' | 'ARQUIVADAS'

function setInsumosTab(tab) {
  currentInsumosTab = tab;
  ['Todas', 'Andamento', 'Arquivadas'].forEach(t => {
    const btn = document.getElementById('tabInsumos' + t);
    if (!btn) return;
    if (t.toUpperCase() === tab) {
      btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-500/20 text-blue-300 border border-blue-500/30';
    } else {
      btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-400 hover:text-white transition';
    }
  });
  renderTransferenciasInsumosCards();
}

async function loadTransferenciasInsumosData() {
  try {
    const [resTransf, resUnits, resEst] = await Promise.all([
      fetch('/api/transferencias-insumos'),
      fetch('/api/units'),
      fetch('/api/estoques')
    ]);
    allTransferenciasInsumos = await resTransf.json();
    allUnits = await resUnits.json();
    allEstoques = await resEst.json();

    // Atualizar contadores das abas
    const cTodas = document.getElementById('countInsumosTodas');
    const cAndamento = document.getElementById('countInsumosAndamento');
    const cArquivadas = document.getElementById('countInsumosArquivadas');

    if (cTodas) cTodas.textContent = allTransferenciasInsumos.length;
    if (cAndamento) {
      const andamento = allTransferenciasInsumos.filter(t => 
        t.status === 'PENDENTE' || t.status === 'CONFIRMADA' || t.status === 'APROVADA' || t.status === 'ENVIADA'
      ).length;
      cAndamento.textContent = andamento;
    }
    if (cArquivadas) {
      const arq = allTransferenciasInsumos.filter(t => t.status === 'ARQUIVADA' || t.status === 'RECEBIDA').length;
      cArquivadas.textContent = arq;
    }

    // Controle do botão solicitar: Apenas supervisor ou gestor/admin
    const canRequest = currentUser.role === 'admin' || currentUser.role === 'gestor' || currentUser.role === 'supervisor';
    const btnNova = document.getElementById('btnNovaSolInsumo');
    if (btnNova) {
      if (canRequest) btnNova.classList.remove('hidden');
      else btnNova.classList.add('hidden');
    }

    renderTransferenciasInsumosCards();
  } catch (err) {
    console.error(err);
  }
}

function renderTransferenciasInsumosCards() {
  const container = document.getElementById('insumosCardsList');
  if (!container) return;

  if (allTransferenciasInsumos.length === 0) {
    container.innerHTML = `<div class="col-span-2 py-12 text-center text-gray-500 text-xs">Nenhuma transferência de insumos registrada.</div>`;
    return;
  }

  const isGestorOuAdmin = currentUser.role === 'admin' || currentUser.role === 'gestor';
  const myUnitId = currentUser.unitId;
  const busca = (document.getElementById('insumosSearchInput')?.value || '').toLowerCase().trim();

  // Filtragem por aba
  let list = allTransferenciasInsumos.slice();
  if (currentInsumosTab === 'ANDAMENTO') {
    list = list.filter(t => t.status === 'PENDENTE' || t.status === 'CONFIRMADA' || t.status === 'APROVADA' || t.status === 'ENVIADA');
  } else if (currentInsumosTab === 'ARQUIVADAS') {
    list = list.filter(t => t.status === 'ARQUIVADA' || t.status === 'RECEBIDA');
  }

  // Filtragem por busca
  if (busca) {
    list = list.filter(t => 
      (t.numero && t.numero.toLowerCase().includes(busca)) ||
      (t.material && t.material.toLowerCase().includes(busca)) ||
      (t.remetenteUnitNome && t.remetenteUnitNome.toLowerCase().includes(busca)) ||
      (t.solicitanteUnitNome && t.solicitanteUnitNome.toLowerCase().includes(busca)) ||
      (t.dadosEnvio?.motorista && t.dadosEnvio.motorista.toLowerCase().includes(busca))
    );
  }

  if (list.length === 0) {
    container.innerHTML = `<div class="col-span-2 py-12 text-center text-gray-500 text-xs">Nenhuma transferência encontrada com os filtros selecionados.</div>`;
    return;
  }

  container.innerHTML = list.map(t => {
    // Cálculo da contagem regressiva para envio (se confirmada)
    let countdownBadge = '';
    if ((t.status === 'CONFIRMADA' || t.status === 'APROVADA') && t.dataPrevisaoEnvio) {
      const hoje = new Date();
      hoje.setHours(0, 0, 0, 0);
      const dataPrev = new Date(t.dataPrevisaoEnvio + 'T00:00:00');
      const diffDays = Math.ceil((dataPrev.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
      
      if (diffDays > 1) {
        countdownBadge = `<span class="px-2.5 py-1 bg-amber-500/10 text-amber-300 border border-amber-500/20 font-bold rounded-lg text-xs">Envio em ${diffDays} dias</span>`;
      } else if (diffDays === 1) {
        countdownBadge = `<span class="px-2.5 py-1 bg-amber-500 text-black font-extrabold rounded-lg text-xs animate-bounce">Envio Amanhã!</span>`;
      } else if (diffDays === 0) {
        countdownBadge = `<span class="px-2.5 py-1 bg-red-500 text-white font-extrabold rounded-lg text-xs animate-pulse">ENVIO HOJE!</span>`;
      } else {
        countdownBadge = `<span class="px-2 py-0.5 bg-red-950/60 text-red-400 border border-red-500/30 rounded text-xs font-bold">Envio Atrasado</span>`;
      }
    }

    // Permissões e papéis
    const isRemetente = myUnitId === t.remetenteUnitId;
    const isSolicitante = myUnitId === t.solicitanteUnitId;

    let statusPill = '';
    let statusDescricaoBox = '';

    if (t.status === 'PENDENTE') {
      statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">PENDENTE DE RESPOSTA</span>`;
    } else if (t.status === 'CONFIRMADA' || t.status === 'APROVADA') {
      statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">TRANSFERÊNCIA CONFIRMADA</span>`;
    } else if (t.status === 'ENVIADA') {
      if (isRemetente && !isSolicitante) {
        statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-slate-600/30 text-slate-300 border border-slate-500/30">FINALIZADA (ENVIADA)</span>`;
        statusDescricaoBox = `
          <div class="p-2.5 bg-[#121915] border border-gray-500/30 rounded-xl text-xs text-gray-300 flex items-center gap-2">
            <i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-400 flex-shrink-0"></i>
            <span>Solicitação finalizada pelo remetente e saldo baixado do estoque. Aguardando confirmação de recebimento no destino (<strong>${t.solicitanteUnitNome}</strong>).</span>
          </div>`;
      } else if (isSolicitante && !isRemetente) {
        statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">PENDENTE DE RECEBIMENTO</span>`;
        statusDescricaoBox = `
          <div class="p-2.5 bg-amber-950/30 border border-amber-500/30 rounded-xl text-xs text-amber-300 flex items-center gap-2">
            <i data-lucide="truck" class="w-4 h-4 text-amber-400 flex-shrink-0 animate-bounce"></i>
            <span>Material em trânsito com o motorista <strong>${t.dadosEnvio?.motorista || 'Designado'}</strong>. Confirme o recebimento assim que for descarregado na sua unidade.</span>
          </div>`;
      } else {
        statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 animate-pulse">PENDENTE DE RECEBIMENTO (EM TRÂNSITO)</span>`;
      }
    } else if (t.status === 'ARQUIVADA' || t.status === 'RECEBIDA') {
      statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">TRANSFERÊNCIA ARQUIVADA</span>`;
      statusDescricaoBox = `
        <div class="p-2.5 bg-purple-950/20 border border-purple-500/30 rounded-xl text-xs text-purple-300 flex items-center gap-2">
          <i data-lucide="archive" class="w-4 h-4 text-purple-400 flex-shrink-0"></i>
          <span>Transferência arquivada e concluída. Saldo somado ao estoque de <strong>${t.solicitanteUnitNome}</strong> em ${t.dadosRecebimento?.dataRecebimento || '-'}.</span>
        </div>`;
    } else if (t.status === 'REJEITADA') {
      statusPill = `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-300 border border-red-500/30">REJEITADA</span>`;
    }

    // Regras de botões de ação:
    // 1. Responder: enquanto PENDENTE
    const canResponder = (isRemetente || isGestorOuAdmin) && t.status === 'PENDENTE';
    // 2. Enviar: após confirmada a resposta, o botão muda para Confirmar Envio!
    const canEnviar = (isRemetente || isGestorOuAdmin) && (t.status === 'CONFIRMADA' || t.status === 'APROVADA');
    // 3. Receber: quando ENVIADA, o destinatário (ou gestor/admin) pode confirmar recebimento
    const canReceber = (isSolicitante || isGestorOuAdmin) && t.status === 'ENVIADA';

    const docsHtml = (t.documentos || []).map(d => `
      <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#16211b] border border-[#233229] text-[11px] text-gray-300">
        <i data-lucide="file-check" class="w-3.5 h-3.5 text-blue-400"></i>
        <strong>${d.tipo}:</strong> ${d.nome}
      </span>
    `).join('') || '<span class="text-xs text-gray-500">Nenhum documento anexado.</span>';

    return `
      <div class="bg-[#0e1411] border border-[#1b2520] rounded-2xl p-5 space-y-4 shadow-xl">
        <div class="flex items-start justify-between">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-mono font-bold text-white text-sm">${t.numero}</span>
              ${statusPill}
              ${countdownBadge}
            </div>
            <div class="text-xs text-gray-300 mt-1">
              De: <span class="text-white font-semibold">${t.remetenteUnitNome}</span> 
              ➔ Para: <span class="text-white font-semibold">${t.solicitanteUnitNome}</span>
            </div>
          </div>
          <div class="text-[11px] text-gray-400">Criado em: ${t.dataCriacao}</div>
        </div>

        <div class="grid grid-cols-3 gap-2 p-3 bg-[#121915] rounded-xl border border-[#1a251f] text-xs">
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Material</div>
            <div class="font-bold text-emerald-400">${t.material}</div>
          </div>
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Volume Solicitado</div>
            <div class="font-bold text-white">${t.volumeSolicitado} ${t.unidadeMedida}</div>
          </div>
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Data Necessidade</div>
            <div class="text-gray-300">${t.dataNecessidade}</div>
          </div>
        </div>

        ${t.status === 'CONFIRMADA' || t.status === 'APROVADA' || t.status === 'ENVIADA' || t.status === 'ARQUIVADA' || t.status === 'RECEBIDA' ? `
          <div class="p-3 bg-[#131d18] border border-emerald-500/20 rounded-xl text-xs space-y-1 text-gray-300">
            <div>Volume Aprovado: <strong class="text-emerald-400">${t.volumeAprovado} ${t.unidadeMedida}</strong></div>
            <div>Previsão de Envio: <strong class="text-white">${t.dataPrevisaoEnvio}</strong></div>
            ${t.dadosEnvio ? `
              <div class="pt-1 mt-1 border-t border-[#1e2e25] text-gray-400">
                Transporte: Motorista <strong class="text-gray-200">${t.dadosEnvio.motorista}</strong> ${t.dadosEnvio.numeroNF ? `• NF: <strong class="text-gray-200">${t.dadosEnvio.numeroNF}</strong>` : ''} em ${t.dadosEnvio.dataEnvio}
              </div>
            ` : ''}
            ${t.dadosRecebimento ? `
              <div class="text-emerald-400 font-semibold pt-1 border-t border-[#1e2e25]">
                ✓ Recebido por ${t.dadosRecebimento.recebidoPor} em ${t.dadosRecebimento.dataRecebimento}
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${statusDescricaoBox}

        ${t.status === 'REJEITADA' ? `
          <div class="p-3 bg-red-950/20 border border-red-500/30 rounded-xl text-xs text-red-300">
            <strong>Justificativa da Rejeição:</strong> ${t.justificativaRejeicao}
          </div>
        ` : ''}

        <!-- Botões de Ação do Fluxo -->
        <div class="pt-2 border-t border-[#17201b] flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            ${canResponder ? `
              <button onclick="abrirModalRespostaSol('${t.id}')" class="px-3.5 py-1.5 bg-blue-500 hover:bg-blue-400 text-black font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md">
                <i data-lucide="check-square" class="w-3.5 h-3.5"></i> Confirmar Resposta
              </button>
            ` : ''}

            ${canEnviar ? `
              <button onclick="abrirModalEnvioInsumo('${t.id}')" class="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md">
                <i data-lucide="truck" class="w-3.5 h-3.5"></i> Confirmar Envio
              </button>
            ` : ''}

            ${canReceber ? `
              <button onclick="confirmarRecebimentoInsumo('${t.id}')" class="px-4 py-2 bg-purple-500 hover:bg-purple-400 text-white font-extrabold rounded-xl text-xs flex items-center gap-2 shadow-lg animate-pulse">
                <i data-lucide="package-check" class="w-4 h-4"></i> Confirmar Recebimento
              </button>
            ` : ''}
          </div>

          <button onclick="openDocInsumoModal('${t.id}')" class="text-xs text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1">
            <i data-lucide="paperclip" class="w-3.5 h-3.5"></i> Anexar NF / Doc
          </button>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">${docsHtml}</div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
}

// -------------------------------------------------------------
// FLUXO DE SOLICITAÇÃO & MODAIS DE INSUMOS
// -------------------------------------------------------------
function openNovaSolicitacaoInsumoModal() {
  const optRemetentes = allUnits.map(u => `<option value="${u.id}">${u.name} (${u.type || 'Geral'})</option>`).join('');
  document.getElementById('solRemetente').innerHTML = optRemetentes;

  const optDestinos = allUnits.map(u => `<option value="${u.id}" ${u.id === currentUser.unitId ? 'selected' : ''}>${u.name}</option>`).join('');
  document.getElementById('solDestino').innerHTML = optDestinos;

  document.getElementById('solVolume').value = '';
  document.getElementById('solDataNecessidade').value = '';

  if (allUnits.length > 0) {
    handleRemetenteChanged(allUnits[0].id);
  }

  document.getElementById('solInsumoModal').classList.remove('hidden');
}

function closeNovaSolicitacaoInsumoModal() {
  document.getElementById('solInsumoModal').classList.add('hidden');
}

function handleRemetenteChanged(remetenteUnitId) {
  // Filtrar estoques disponíveis na unidade remetente selecionada
  const estoquesRemetente = allEstoques.filter(e => e.unitId === remetenteUnitId);
  const selectMaterial = document.getElementById('solMaterialSelect');

  if (estoquesRemetente.length === 0) {
    selectMaterial.innerHTML = `<option value="">Nenhum estoque cadastrado no remetente</option>`;
    document.getElementById('saldoRemetenteInfo').textContent = '0 disponível';
    document.getElementById('solMedida').value = '';
    return;
  }

  selectMaterial.innerHTML = estoquesRemetente.map(e => 
    `<option value="${e.item}" data-qtd="${e.quantidade}" data-medida="${e.unidadeMedida}">${e.item} (${e.quantidade} ${e.unidadeMedida})</option>`
  ).join('');

  handleMaterialSelected(selectMaterial.value);
}

function handleMaterialSelected(materialName) {
  const select = document.getElementById('solMaterialSelect');
  const opt = select.selectedOptions[0];
  if (!opt) return;

  const qtd = opt.getAttribute('data-qtd') || '0';
  const medida = opt.getAttribute('data-medida') || 'Un';

  document.getElementById('saldoRemetenteInfo').textContent = `${Number(qtd).toLocaleString('pt-BR')} ${medida}`;
  document.getElementById('solMedida').value = medida;
}

async function handleSalvarSolInsumo(e) {
  e.preventDefault();
  const remetenteUnitId = document.getElementById('solRemetente').value;
  const solicitanteUnitId = document.getElementById('solDestino').value;
  const material = document.getElementById('solMaterialSelect').value;
  const volumeSolicitado = document.getElementById('solVolume').value;
  const unidadeMedida = document.getElementById('solMedida').value;
  const dataNecessidade = document.getElementById('solDataNecessidade').value;

  if (remetenteUnitId === solicitanteUnitId) {
    alert('A unidade solicitante deve ser diferente da unidade remetente.');
    return;
  }

  try {
    const res = await fetch('/api/transferencias-insumos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        solicitanteUnitId,
        remetenteUnitId,
        material,
        volumeSolicitado,
        unidadeMedida,
        dataNecessidade,
        usuarioId: currentUser.id,
        usuarioNome: currentUser.name,
        usuarioRole: currentUser.role,
        usuarioUnitId: currentUser.unitId
      })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao enviar solicitação.');
      return;
    }

    closeNovaSolicitacaoInsumoModal();
    loadTransferenciasInsumosData();
    alert(`Solicitação ${data.numero} enviada com sucesso! A unidade remetente foi notificada.`);
  } catch (err) {
    alert('Erro de conexão ao enviar solicitação.');
  }
}

// Abrir modal de resposta (Aceitar / Rejeitar)
function abrirModalRespostaSol(id) {
  const sol = allTransferenciasInsumos.find(t => t.id === id);
  if (!sol) return;

  document.getElementById('respSolId').value = sol.id;
  document.getElementById('respDecisao').value = 'ACEITAR';
  handleDecisaoChanged('ACEITAR');

  document.getElementById('responderSolDetalhes').innerHTML = `
    <div><strong>${sol.numero}</strong> • Solicitado por: <strong>${sol.solicitanteUnitNome}</strong></div>
    <div>Material: <strong class="text-emerald-400">${sol.material}</strong></div>
    <div>Volume Solicitado: <strong>${sol.volumeSolicitado} ${sol.unidadeMedida}</strong></div>
    <div>Data da Necessidade: <strong>${sol.dataNecessidade}</strong></div>
  `;

  document.getElementById('respVolumeAprovado').value = sol.volumeSolicitado;
  document.getElementById('respDataEnvio').value = sol.dataNecessidade;
  document.getElementById('respJustificativa').value = '';

  document.getElementById('responderSolModal').classList.remove('hidden');
}

function closeResponderSolModal() {
  document.getElementById('responderSolModal').classList.add('hidden');
}

function handleDecisaoChanged(decisao) {
  const camposAceite = document.getElementById('camposAceite');
  const camposRejeicao = document.getElementById('camposRejeicao');

  if (decisao === 'ACEITAR') {
    camposAceite.classList.remove('hidden');
    camposRejeicao.classList.add('hidden');
  } else {
    camposAceite.classList.add('hidden');
    camposRejeicao.classList.remove('hidden');
  }
}

async function handleSalvarRespostaSol(e) {
  e.preventDefault();
  const id = document.getElementById('respSolId').value;
  const decisao = document.getElementById('respDecisao').value;
  const volumeAprovado = document.getElementById('respVolumeAprovado').value;
  const dataPrevisaoEnvio = document.getElementById('respDataEnvio').value;
  const justificativaRejeicao = document.getElementById('respJustificativa').value;

  const sol = allTransferenciasInsumos.find(t => t.id === id);
  const decisaoTexto = decisao === 'ACEITAR' ? 'CONFIRMAR A TRANSFERÊNCIA' : 'REJEITAR A SOLICITAÇÃO';
  if (!confirm(`CONFIRMAÇÃO DE RESPOSTA:\n\nDeseja realmente ${decisaoTexto} do insumo "${sol ? sol.material : ''}" para ${sol ? sol.solicitanteUnitNome : 'o destinatário'}?`)) {
    return;
  }

  try {
    const res = await fetch(`/api/transferencias-insumos/${id}/responder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decisao,
        volumeAprovado,
        dataPrevisaoEnvio,
        justificativaRejeicao,
        usuarioId: currentUser.id,
        usuarioNome: currentUser.name,
        usuarioRole: currentUser.role,
        usuarioUnitId: currentUser.unitId
      })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao responder solicitação.');
      return;
    }

    closeResponderSolModal();
    loadTransferenciasInsumosData();
    if (decisao === 'ACEITAR') {
      alert(`Transferência confirmada com sucesso! O status foi alterado para 'TRANSFERÊNCIA CONFIRMADA' e o botão agora permite 'Confirmar Envio'.`);
    } else {
      alert(`Solicitação rejeitada com sucesso.`);
    }
  } catch (err) {
    alert('Erro de conexão ao salvar resposta.');
  }
}

// Abrir modal de envio de insumo (Remetente)
function abrirModalEnvioInsumo(id) {
  document.getElementById('envioSolId').value = id;
  document.getElementById('envioMotorista').value = '';
  document.getElementById('envioNumeroNF').value = '';
  document.getElementById('enviarInsumoModal').classList.remove('hidden');
}

function closeEnviarInsumoModal() {
  document.getElementById('enviarInsumoModal').classList.add('hidden');
}

async function handleSalvarEnvioInsumo(e) {
  e.preventDefault();
  const id = document.getElementById('envioSolId').value;
  const motorista = document.getElementById('envioMotorista').value;
  const numeroNF = document.getElementById('envioNumeroNF').value;

  const sol = allTransferenciasInsumos.find(t => t.id === id);
  const volume = sol ? (sol.volumeAprovado || sol.volumeSolicitado) : '';
  const mat = sol ? sol.material : '';
  const unMed = sol ? sol.unidadeMedida : '';
  const remNome = sol ? sol.remetenteUnitNome : '';
  const destNome = sol ? sol.solicitanteUnitNome : '';

  const confirmar = confirm(
    `CONFIRMAÇÃO DE ENVIO E BAIXA NO ESTOQUE:\n\n` +
    `Deseja confirmar o envio de ${volume} ${unMed} de "${mat}"?\n\n` +
    `• De: ${remNome} ➔ Para: ${destNome}\n` +
    `• Motorista: ${motorista}\n` +
    `• NF: ${numeroNF || 'Não informada'}\n\n` +
    `ATENÇÃO: O saldo de ${volume} ${unMed} será BAIXADO IMEDIATAMENTE do estoque da sua unidade. A solicitação ficará como FINALIZADA para você e PENDENTE DE RECEBIMENTO para o destinatário.\n\n` +
    `Clique em 'OK' para confirmar o envio.`
  );
  if (!confirmar) return;

  try {
    const res = await fetch(`/api/transferencias-insumos/${id}/enviar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        motorista,
        numeroNF,
        usuarioUnitId: currentUser.unitId,
        usuarioRole: currentUser.role,
        usuarioNome: currentUser.name
      })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao confirmar envio.');
      return;
    }

    closeEnviarInsumoModal();
    loadTransferenciasInsumosData();
    alert(`Envio confirmado com sucesso! O saldo foi baixado do seu estoque. Para você, a solicitação aparece como finalizada e, para o destinatário (${destNome}), como pendente de recebimento.`);
  } catch (err) {
    alert('Erro ao enviar material.');
  }
}

// Confirmar recebimento de insumo (Solicitante)
async function confirmarRecebimentoInsumo(id) {
  const sol = allTransferenciasInsumos.find(t => t.id === id);
  const volume = sol ? (sol.volumeAprovado || sol.volumeSolicitado) : '';
  const mat = sol ? sol.material : '';
  const unMed = sol ? sol.unidadeMedida : '';
  const destNome = sol ? sol.solicitanteUnitNome : 'sua unidade';

  const confirmar = confirm(
    `CONFIRMAÇÃO DE RECEBIMENTO E ENTRADA NO ESTOQUE:\n\n` +
    `Confirma o recebimento e conferência de ${volume} ${unMed} de "${mat}" na unidade "${destNome}"?\n\n` +
    `• O saldo será AUTOMATICAMENTE SOMADO ao estoque da sua unidade.\n` +
    `• A transferência será ARQUIVADA e ficará disponível no histórico e no Dashboard.\n\n` +
    `Clique em 'OK' para confirmar o recebimento.`
  );
  if (!confirmar) return;

  try {
    const res = await fetch(`/api/transferencias-insumos/${id}/receber`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        usuarioUnitId: currentUser.unitId,
        usuarioRole: currentUser.role,
        usuarioNome: currentUser.name
      })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao confirmar recebimento.');
      return;
    }

    loadTransferenciasInsumosData();
    alert(data.message || `Recebimento confirmado! Saldo incorporado ao estoque e transferência arquivada com sucesso.`);
  } catch (err) {
    alert('Erro ao confirmar recebimento.');
  }
}

// Anexo de Documentos (NF / Comprovantes) na Transferência de Insumos
function openDocInsumoModal(id) {
  document.getElementById('modalDocInsumoId').value = id;
  document.getElementById('docInsumoFile').value = '';
  document.getElementById('docInsumoModal').classList.remove('hidden');
}

function closeDocInsumoModal() {
  document.getElementById('docInsumoModal').classList.add('hidden');
}

async function handleSalvarDocInsumo(e) {
  e.preventDefault();
  const id = document.getElementById('modalDocInsumoId').value;
  const tipoDoc = document.getElementById('docInsumoTipo').value;
  const file = document.getElementById('docInsumoFile').files[0];

  if (!file) return;

  const formData = new FormData();
  formData.append('documento', file);
  formData.append('tipoDoc', tipoDoc);
  formData.append('usuarioNome', currentUser.name);

  try {
    const res = await fetch(`/api/transferencias-insumos/${id}/documentos`, {
      method: 'POST',
      body: formData
    });
    if (res.ok) {
      closeDocInsumoModal();
      loadTransferenciasInsumosData();
      alert('Documento anexado com sucesso à transferência!');
    }
  } catch (err) {
    alert('Erro ao anexar documento.');
  }
}
async function loadEmbarquesData() {
  try {
    const [resEmb, resUnits] = await Promise.all([
      fetch('/api/embarques'),
      fetch('/api/units')
    ]);
    allEmbarques = await resEmb.json();
    allUnits = await resUnits.json();

    // Controle de exibição do botão novo embarque:
    // Apenas supervisor da unidade, gestor ou admin podem programar
    const canCreate = currentUser.role === 'admin' || currentUser.role === 'gestor' || currentUser.role === 'supervisor';
    const btnNovo = document.getElementById('btnNovoEmbarque');
    if (btnNovo) {
      if (canCreate) btnNovo.classList.remove('hidden');
      else btnNovo.classList.add('hidden');
    }

    renderEmbarquesList();
  } catch (err) {
    console.error(err);
  }
}

function renderEmbarquesList() {
  const container = document.getElementById('embarquesCardsList');
  if (!container) return;

  if (allEmbarques.length === 0) {
    container.innerHTML = `<div class="col-span-2 py-12 text-center text-gray-500 text-xs">Nenhum embarque programado no momento.</div>`;
    return;
  }

  container.innerHTML = allEmbarques.map(emb => {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const dataEmb = new Date(emb.dataEmbarque + 'T00:00:00');
    const diffDays = Math.ceil((dataEmb.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));

    let countdownHtml = '';
    if (emb.status === 'CANCELADO') {
      countdownHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/10 text-red-400 border border-red-500/20">CANCELADO</span>`;
    } else if (emb.status === 'CONCLUIDO') {
      countdownHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">CONCLUÍDO</span>`;
    } else if (diffDays > 0) {
      countdownHtml = `<span class="px-2.5 py-1 bg-amber-500/10 text-amber-300 border border-amber-500/20 font-bold rounded-lg text-xs">Faltam ${diffDays} dias</span>`;
    } else if (diffDays === 0) {
      countdownHtml = `<span class="px-2.5 py-1 bg-red-500 text-white font-extrabold rounded-lg text-xs animate-pulse">HOJE!</span>`;
    } else {
      countdownHtml = `<span class="px-2 py-0.5 bg-red-950/60 text-red-400 border border-red-500/30 rounded text-xs font-bold">Atrasado</span>`;
    }

    // Apenas quem programou ou Gestor/Admin pode editar
    const canEdit = currentUser.role === 'admin' || currentUser.role === 'gestor' || emb.criadoPorUserId === currentUser.id;

    // Documentos anexados
    const docsHtml = (emb.documentos || []).map(d => `
      <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#16211b] border border-[#233229] text-[11px] text-gray-300">
        <i data-lucide="file-check" class="w-3.5 h-3.5 text-emerald-400"></i>
        <strong>${d.tipo}:</strong> ${d.nome}
      </span>
    `).join('') || '<span class="text-xs text-gray-500">Nenhum documento anexado ainda.</span>';

    return `
      <div class="bg-[#0e1411] border border-[#1b2520] rounded-2xl p-5 space-y-4 shadow-xl">
        <div class="flex items-start justify-between">
          <div>
            <div class="flex items-center gap-2">
              <span class="text-sm font-bold text-white">${emb.origemUnidadeNome} ➔ ${emb.destinoUnidadeNome}</span>
              ${countdownHtml}
            </div>
            <div class="text-xs text-gray-400 mt-1">Data Agendada: <strong class="text-white">${emb.dataEmbarque}</strong></div>
          </div>
          
          ${canEdit ? `
            <div class="flex items-center gap-1">
              <button onclick="editarEmbarque('${emb.id}')" class="p-1.5 text-gray-400 hover:text-emerald-400" title="Editar Programação">
                <i data-lucide="edit-3" class="w-4 h-4"></i>
              </button>
              <button onclick="alterarStatusEmbarque('${emb.id}', 'CANCELADO')" class="p-1.5 text-gray-400 hover:text-red-400" title="Cancelar Embarque">
                <i data-lucide="x-circle" class="w-4 h-4"></i>
              </button>
            </div>
          ` : ''}
        </div>

        <div class="grid grid-cols-3 gap-2 p-3 bg-[#121915] rounded-xl border border-[#1a251f] text-xs">
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Carga</div>
            <div class="font-bold text-emerald-400">${emb.qtdCabecas} cab (${emb.tipoCarga || 'Gado'})</div>
          </div>
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Categoria</div>
            <div class="text-gray-200">${emb.categoria || '-'}</div>
          </div>
          <div>
            <div class="text-[10px] text-gray-500 uppercase font-bold">Programado Por</div>
            <div class="text-gray-300 truncate">${emb.criadoPorNome || 'Sistema'}</div>
          </div>
        </div>

        ${emb.observacoes ? `<div class="text-xs text-gray-400 italic bg-[#101613] p-2.5 rounded-lg border border-[#19221c]">${emb.observacoes}</div>` : ''}

        <!-- Seção de Documentos (Todos os envolvidos podem anexar) -->
        <div class="pt-2 border-t border-[#17201b]">
          <div class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Documentos (NF / GTA)</span>
            <button onclick="openDocModal('${emb.id}')" class="text-xs text-emerald-400 hover:text-emerald-300 font-semibold flex items-center gap-1">
              <i data-lucide="upload" class="w-3.5 h-3.5"></i> Anexar NF / GTA
            </button>
          </div>
          <div class="flex flex-wrap gap-2">${docsHtml}</div>
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
}

function openNovoEmbarqueModal() {
  document.getElementById('modalEmbarqueId').value = '';
  document.getElementById('embData').value = '';
  document.getElementById('embQtd').value = '';
  document.getElementById('embCategoria').value = 'Boi Inteiro';
  document.getElementById('embObs').value = '';

  // Preencher selects com unidades
  const optHtml = allUnits.map(u => `<option value="${u.id}">${u.name} (${u.type || 'Unidade'})</option>`).join('');
  document.getElementById('embOrigem').innerHTML = optHtml;
  document.getElementById('embDestino').innerHTML = optHtml;

  // Se for supervisor, pré-seleciona a unidade dele como origem
  if (currentUser.unitId) {
    document.getElementById('embOrigem').value = currentUser.unitId;
  }

  document.getElementById('embarqueModal').classList.remove('hidden');
}

function closeNovoEmbarqueModal() {
  document.getElementById('embarqueModal').classList.add('hidden');
}

async function handleSalvarEmbarque(e) {
  e.preventDefault();
  const id = document.getElementById('modalEmbarqueId').value;
  const dataEmbarque = document.getElementById('embData').value;
  const tipoCarga = document.getElementById('embTipoCarga').value;
  const origemUnidadeId = document.getElementById('embOrigem').value;
  const destinoUnidadeId = document.getElementById('embDestino').value;
  const qtdCabecas = document.getElementById('embQtd').value;
  const categoria = document.getElementById('embCategoria').value;
  const observacoes = document.getElementById('embObs').value;

  if (origemUnidadeId === destinoUnidadeId) {
    alert('A unidade de origem e de destino devem ser diferentes.');
    return;
  }

  if (id) {
    const conf = confirm(`CONFIRMAÇÃO DE EDIÇÃO DE EMBARQUE:\n\nDeseja realmente salvar as alterações nesta programação de embarque de ${qtdCabecas} cabeças?`);
    if (!conf) return;
  }

  const payload = {
    dataEmbarque,
    tipoCarga,
    origemUnidadeId,
    destinoUnidadeId,
    qtdCabecas,
    categoria,
    observacoes,
    usuarioId: currentUser.id,
    usuarioNome: currentUser.name,
    usuarioRole: currentUser.role,
    usuarioUnitId: currentUser.unitId
  };

  try {
    const endpoint = id ? `/api/embarques/${id}` : '/api/embarques';
    const method = id ? 'PUT' : 'POST';

    const res = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao programar embarque.');
      return;
    }

    closeNovoEmbarqueModal();
    loadEmbarquesData();
    alert(id ? 'Programação de embarque atualizada com sucesso!' : 'Programação de embarque criada com sucesso!');
  } catch (err) {
    alert('Erro de conexão com o servidor.');
  }
}

async function alterarStatusEmbarque(id, status) {
  if (!confirm(`Deseja alterar o status deste embarque para ${status}?`)) return;
  try {
    const res = await fetch(`/api/embarques/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status,
        usuarioId: currentUser.id,
        usuarioRole: currentUser.role
      })
    });
    if (res.ok) loadEmbarquesData();
  } catch (e) {
    alert('Erro ao atualizar status.');
  }
}

function openDocModal(embId) {
  document.getElementById('modalDocEmbarqueId').value = embId;
  document.getElementById('docFileInput').value = '';
  document.getElementById('docModal').classList.remove('hidden');
}

function closeDocModal() {
  document.getElementById('docModal').classList.add('hidden');
}

async function handleSalvarDoc(e) {
  e.preventDefault();
  const embId = document.getElementById('modalDocEmbarqueId').value;
  const tipoDoc = document.getElementById('docTipo').value;
  const file = document.getElementById('docFileInput').files[0];

  if (!file) return;

  const formData = new FormData();
  formData.append('documento', file);
  formData.append('tipoDoc', tipoDoc);
  formData.append('usuarioNome', currentUser.name);

  try {
    const res = await fetch(`/api/embarques/${embId}/documentos`, {
      method: 'POST',
      body: formData
    });
    if (res.ok) {
      closeDocModal();
      loadEmbarquesData();
      alert('Documento anexado com sucesso ao embarque!');
    }
  } catch (err) {
    alert('Erro ao anexar documento.');
  }
}

// -------------------------------------------------------------
// VIEW 4: GESTÃO DE ESTOQUES & MOVIMENTAÇÃO DE GADO
// -------------------------------------------------------------
function switchEstoqueTab(tab) {
  const btnGado = document.getElementById('tabEstoqueGado');
  const btnInsumos = document.getElementById('tabEstoqueInsumos');
  const subGado = document.getElementById('subview-estoque-gado');
  const subInsumos = document.getElementById('subview-estoque-insumos');

  if (tab === 'gado') {
    if (btnGado) btnGado.className = 'px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 text-black shadow-md transition flex items-center gap-2';
    if (btnInsumos) btnInsumos.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-[#141d18] border border-[#233128] text-gray-300 hover:text-white transition flex items-center gap-2';
    if (subGado) subGado.classList.remove('hidden');
    if (subInsumos) subInsumos.classList.add('hidden');
    carregarGadoModulo();
  } else {
    if (btnInsumos) btnInsumos.className = 'px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 text-black shadow-md transition flex items-center gap-2';
    if (btnGado) btnGado.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-[#141d18] border border-[#233128] text-gray-300 hover:text-white transition flex items-center gap-2';
    if (subInsumos) subInsumos.classList.remove('hidden');
    if (subGado) subGado.classList.add('hidden');
    loadEstoquesData();
  }
  if (window.lucide) window.lucide.createIcons();
}

async function carregarGadoModulo() {
  try {
    const res = await fetch('/api/gado/saldo');
    if (!res.ok) throw new Error('Erro ao obter saldo de gado');
    const saldo = await res.json();

    const elTotal = document.getElementById('kpiGadoTotalVivos');
    if (elTotal) elTotal.textContent = Number(saldo.totalVivos || 0).toLocaleString('pt-BR');

    const machos = Number(saldo.totalMachos !== undefined ? saldo.totalMachos : (saldo.machos || 0));
    const femeas = Number(saldo.totalFemeas !== undefined ? saldo.totalFemeas : (saldo.femeas || 0));

    const elMachos = document.getElementById('kpiGadoMachos');
    if (elMachos) elMachos.textContent = machos.toLocaleString('pt-BR');

    const elPctMachos = document.getElementById('kpiGadoPctMachos');
    if (elPctMachos) elPctMachos.textContent = (saldo.pctMachos || '0') + '% do rebanho';

    const elFemeas = document.getElementById('kpiGadoFemeas');
    if (elFemeas) elFemeas.textContent = femeas.toLocaleString('pt-BR');

    const elPctFemeas = document.getElementById('kpiGadoPctFemeas');
    if (elPctFemeas) elPctFemeas.textContent = (saldo.pctFemeas || '0') + '% do rebanho';

    // Atualizar Confronto de Auditoria (Nutron vs Livro Manual)
    const elNutron = document.getElementById('confrontoSaldoNutron');
    if (elNutron) {
      const sNutron = Number(saldo.saldoRelatorioImportado || 0);
      elNutron.textContent = sNutron.toLocaleString('pt-BR') + ' cab';
    }

    const elAudit = document.getElementById('confrontoSaldoAuditado');
    if (elAudit) {
      elAudit.textContent = Number(saldo.totalVivos || 0).toLocaleString('pt-BR') + ' cab';
    }

    const elBadge = document.getElementById('confrontoStatusBadge');
    if (elBadge) {
      const diff = Number(saldo.diferencaConfronto || 0);
      if (diff === 0) {
        elBadge.className = 'text-sm font-bold text-emerald-400 flex items-center gap-1';
        elBadge.innerHTML = `<i data-lucide="check-circle" class="w-3.5 h-3.5"></i> Conciliado (0)`;
      } else if (diff > 0) {
        elBadge.className = 'text-sm font-bold text-amber-400 flex items-center gap-1';
        elBadge.innerHTML = `<i data-lucide="alert-triangle" class="w-3.5 h-3.5"></i> +${diff.toLocaleString('pt-BR')} cab (Sobra no Manual)`;
      } else {
        elBadge.className = 'text-sm font-bold text-red-400 flex items-center gap-1';
        elBadge.innerHTML = `<i data-lucide="alert-circle" class="w-3.5 h-3.5"></i> ${diff.toLocaleString('pt-BR')} cab (Falta no Manual)`;
      }
    }

    await carregarMovimentacoesGado();
  } catch (err) {
    console.error('Erro ao carregar módulo de gado:', err);
  }
}

async function carregarMovimentacoesGado() {
  try {
    const dataIni = document.getElementById('filtroGadoDataIni')?.value || '';
    const dataFim = document.getElementById('filtroGadoDataFim')?.value || '';
    const tipo = document.getElementById('filtroGadoTipo')?.value || 'TODOS';
    const sexo = document.getElementById('filtroGadoSexo')?.value || 'TODOS';

    const params = new URLSearchParams();
    if (dataIni) params.append('dataInicio', dataIni);
    if (dataFim) params.append('dataFim', dataFim);
    if (tipo && tipo !== 'TODOS') params.append('tipo', tipo);
    if (sexo && sexo !== 'TODOS') params.append('sexo', sexo);

    const res = await fetch('/api/gado/movimentacoes?' + params.toString());
    if (!res.ok) throw new Error('Erro ao consultar movimentações');
    const data = await res.json();

    const movimentacoes = data.movimentacoes || [];
    const kpis = data.kpis || {
      totalEntradas: 0,
      totalEntradasM: 0,
      totalEntradasF: 0,
      totalSaidas: 0,
      totalSaidasM: 0,
      totalSaidasF: 0,
      totalMortes: 0,
      saldoPeriodo: 0
    };

    // Atualizar Contadores & KPIs do Período
    const elCountInfo = document.getElementById('gadoDashCountInfo');
    if (elCountInfo) elCountInfo.textContent = `${movimentacoes.length} movimentações filtradas`;

    const elDashEnt = document.getElementById('dashGadoTotalEntradas');
    if (elDashEnt) elDashEnt.textContent = Number(kpis.totalEntradas || 0).toLocaleString('pt-BR') + ' cab';

    const elDashEntMF = document.getElementById('dashGadoEntradasMF');
    if (elDashEntMF) elDashEntMF.textContent = `♂ ${Number(kpis.totalEntradasM || 0).toLocaleString('pt-BR')} • ♀ ${Number(kpis.totalEntradasF || 0).toLocaleString('pt-BR')}`;

    const elDashSai = document.getElementById('dashGadoTotalSaidas');
    if (elDashSai) elDashSai.textContent = Number(kpis.totalSaidas || 0).toLocaleString('pt-BR') + ' cab';

    const elDashSaiMF = document.getElementById('dashGadoSaidasMF');
    if (elDashSaiMF) elDashSaiMF.textContent = `♂ ${Number(kpis.totalSaidasM || 0).toLocaleString('pt-BR')} • ♀ ${Number(kpis.totalSaidasF || 0).toLocaleString('pt-BR')}`;

    const elDashMortes = document.getElementById('dashGadoTotalMortes');
    if (elDashMortes) elDashMortes.textContent = Number(kpis.totalMortes || 0).toLocaleString('pt-BR') + ' cab';

    const elDashSaldo = document.getElementById('dashGadoSaldoPeriodo');
    if (elDashSaldo) {
      const s = Number(kpis.saldoPeriodo || 0);
      elDashSaldo.textContent = (s >= 0 ? '+' : '') + s.toLocaleString('pt-BR') + ' cab';
      elDashSaldo.className = `text-base font-bold ${s >= 0 ? 'text-emerald-400' : 'text-red-400'}`;
    }

    const elKpiBalanco = document.getElementById('kpiGadoBalanco');
    if (elKpiBalanco) {
      const s = Number(kpis.saldoPeriodo || 0);
      elKpiBalanco.textContent = (s >= 0 ? '+' : '') + s.toLocaleString('pt-BR');
    }

    const elKpiDetalheBalanco = document.getElementById('kpiGadoDetalheBalanco');
    if (elKpiDetalheBalanco) {
      elKpiDetalheBalanco.textContent = `${kpis.totalEntradas || 0} entradas • ${kpis.totalSaidas || 0} saídas`;
    }

    // Renderizar Gráficos se Chart.js estiver disponível
    renderGadoCharts(movimentacoes, kpis);

    // Renderizar Tabela
    renderTabelaGado(movimentacoes);

  } catch (err) {
    console.error('Erro ao carregar movimentações:', err);
  }
}

function renderGadoCharts(movimentacoes, kpis) {
  if (typeof Chart === 'undefined') return;

  // Gráfico 1: Distribuição por Tipo (Doughnut)
  const canvasTipos = document.getElementById('chartGadoTipos');
  if (canvasTipos) {
    if (chartGadoTiposInstance) {
      chartGadoTiposInstance.destroy();
      chartGadoTiposInstance = null;
    }

    const counts = {
      'Compra': 0,
      'Transf. Entrada': 0,
      'Venda / Abate': 0,
      'Cantina': 0,
      'Transf. Saída': 0,
      'Morte': 0
    };

    movimentacoes.forEach(m => {
      const t = m.tipo;
      const qtd = Number(m.quantidade) || 0;
      if (t === 'ENTRADA_COMPRA') counts['Compra'] += qtd;
      else if (t === 'ENTRADA_TRANSFERENCIA') counts['Transf. Entrada'] += qtd;
      else if (t === 'SAIDA_VENDA' || t === 'ABATE') counts['Venda / Abate'] += qtd;
      else if (t === 'SAIDA_CANTINA') counts['Cantina'] += qtd;
      else if (t === 'SAIDA_TRANSFERENCIA' || t === 'TRANSFERENCIA') counts['Transf. Saída'] += qtd;
      else if (t === 'SAIDA_MORTE' || t === 'MORTE') counts['Morte'] += qtd;
    });

    const hasData = Object.values(counts).some(v => v > 0);

    chartGadoTiposInstance = new Chart(canvasTipos, {
      type: 'doughnut',
      data: {
        labels: hasData ? Object.keys(counts) : ['Sem dados'],
        datasets: [{
          data: hasData ? Object.values(counts) : [1],
          backgroundColor: hasData ? [
            '#10b981', // emerald
            '#06b6d4', // cyan
            '#f59e0b', // amber
            '#8b5cf6', // purple
            '#ec4899', // pink
            '#ef4444'  // red
          ] : ['#233129'],
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'right',
            labels: {
              color: '#9ca3af',
              font: { size: 10 },
              boxWidth: 12
            }
          }
        }
      }
    });
  }

  // Gráfico 2: Comparativo por Sexo (Bar)
  const canvasSexo = document.getElementById('chartGadoSexo');
  if (canvasSexo) {
    if (chartGadoSexoInstance) {
      chartGadoSexoInstance.destroy();
      chartGadoSexoInstance = null;
    }

    chartGadoSexoInstance = new Chart(canvasSexo, {
      type: 'bar',
      data: {
        labels: ['Entradas', 'Saídas'],
        datasets: [
          {
            label: 'Machos (M)',
            data: [kpis.totalEntradasM || 0, kpis.totalSaidasM || 0],
            backgroundColor: '#3b82f6',
            borderRadius: 6
          },
          {
            label: 'Fêmeas (F)',
            data: [kpis.totalEntradasF || 0, kpis.totalSaidasF || 0],
            backgroundColor: '#ec4899',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            ticks: { color: '#9ca3af', font: { size: 10 } },
            grid: { display: false }
          },
          y: {
            ticks: { color: '#9ca3af', font: { size: 10 } },
            grid: { color: '#1f2b23' }
          }
        },
        plugins: {
          legend: {
            labels: {
              color: '#9ca3af',
              font: { size: 10 },
              boxWidth: 12
            }
          }
        }
      }
    });
  }
}

function renderTabelaGado(movimentacoes) {
  const tbody = document.getElementById('tabelaGadoMovimentacoesBody');
  if (!tbody) return;

  if (movimentacoes.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="py-6 text-center text-gray-500 text-xs">Nenhuma movimentação registrada no período.</td></tr>';
    return;
  }

  const tipoMap = {
    'ENTRADA_COMPRA': { label: 'Entrada Compra', class: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' },
    'ENTRADA_TRANSFERENCIA': { label: 'Entrada Transf.', class: 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30' },
    'SAIDA_VENDA': { label: 'Saída Venda (Abate)', class: 'bg-amber-500/10 text-amber-400 border border-amber-500/30' },
    'SAIDA_CANTINA': { label: 'Saída Cantina', class: 'bg-purple-500/10 text-purple-400 border border-purple-500/30' },
    'SAIDA_TRANSFERENCIA': { label: 'Saída Transf.', class: 'bg-pink-500/10 text-pink-400 border border-pink-500/30' },
    'SAIDA_MORTE': { label: 'Saída Morte', class: 'bg-red-500/10 text-red-400 border border-red-500/30' },
    'TRANSFERENCIA': { label: 'Transferência', class: 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30' },
    'ABATE': { label: 'Abate', class: 'bg-amber-500/10 text-amber-400 border border-amber-500/30' },
    'MORTE': { label: 'Morte', class: 'bg-red-500/10 text-red-400 border border-red-500/30' }
  };

  tbody.innerHTML = movimentacoes.map(m => {
    const tipoConf = tipoMap[m.tipo] || { label: m.tipo, class: 'bg-gray-500/10 text-gray-400 border border-gray-500/30' };
    const isM = (m.sexo === 'M' || (!m.sexo && ((m.categoria || '').toLowerCase().includes('macho') || (m.categoria || '').toLowerCase().includes('boi'))));
    const badgeSexo = isM 
      ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30">♂ M</span>' 
      : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-pink-500/10 text-pink-400 border border-pink-500/30">♀ F</span>';

    const origemDest = m.unidadeOrigem ? `Origem: ${m.unidadeOrigem}` : (m.unidadeDestino ? `Destino: ${m.unidadeDestino}` : (m.origem || m.destino || '-'));
    const obsOuMotivo = m.motivoMorte ? `<span class="text-red-400 font-semibold">${m.motivoMorte}</span>` : (m.obs || m.motivo || '-');
    const dataFmt = m.data ? m.data.split('T')[0] : '-';

    return `
      <tr class="hover:bg-[#121c16] transition-colors border-b border-[#142330]">
        <td class="py-2.5 px-3 text-gray-300 font-mono text-[11px] whitespace-nowrap">${dataFmt}</td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${tipoConf.class}">${tipoConf.label}</span>
        </td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">${badgeSexo}</td>
        <td class="py-2.5 px-3 text-right font-black text-white whitespace-nowrap">${Number(m.quantidade || 0).toLocaleString('pt-BR')}</td>
        <td class="py-2.5 px-3 text-right text-gray-300 whitespace-nowrap">${m.pesoMedio ? Number(m.pesoMedio).toFixed(1) + ' kg' : (m.peso ? Number(m.peso).toFixed(1) + ' kg' : '-')}</td>
        <td class="py-2.5 px-3 text-gray-300 text-[11px]">${origemDest}</td>
        <td class="py-2.5 px-3 text-gray-400 text-[11px] truncate max-w-[200px]" title="${m.obs || m.motivoMorte || ''}">${obsOuMotivo}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          <button onclick="excluirMovimentacaoGado('${m.id}', '${tipoConf.label} - ${m.quantidade} cab')" class="p-1 text-gray-500 hover:text-red-400 transition" title="Excluir movimentação">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  if (window.lucide) window.lucide.createIcons();
}

function limparFiltrosGado() {
  const dIni = document.getElementById('filtroGadoDataIni');
  const dFim = document.getElementById('filtroGadoDataFim');
  const t = document.getElementById('filtroGadoTipo');
  const s = document.getElementById('filtroGadoSexo');

  if (dIni) dIni.value = '';
  if (dFim) dFim.value = '';
  if (t) t.value = 'TODOS';
  if (s) s.value = 'TODOS';

  carregarMovimentacoesGado();
}

function openModalMovimentacaoGado() {
  const modal = document.getElementById('modalMovimentacaoGado');
  if (!modal) return;

  const form = document.getElementById('formMovimentacaoGado');
  if (form) form.reset();

  const dataInput = document.getElementById('movGadoData');
  if (dataInput) dataInput.value = new Date().toISOString().split('T')[0];

  const radioM = document.querySelector('input[name="movGadoSexo"][value="M"]');
  if (radioM) radioM.checked = true;

  atualizarEstiloSexoGado();
  onTipoMovGadoChange();

  modal.classList.remove('hidden');
  if (window.lucide) window.lucide.createIcons();
}

function closeModalMovimentacaoGado() {
  const modal = document.getElementById('modalMovimentacaoGado');
  if (modal) modal.classList.add('hidden');
}

function onTipoMovGadoChange() {
  const tipo = document.getElementById('movGadoTipo')?.value;
  const blocoOrigem = document.getElementById('blocoUnidadeOrigem');
  const blocoDestino = document.getElementById('blocoUnidadeDestino');
  const blocoMorte = document.getElementById('blocoMotivoMorte');

  const inputOrigem = document.getElementById('movGadoUnidadeOrigem');
  const inputDestino = document.getElementById('movGadoUnidadeDestino');
  const inputMorte = document.getElementById('movGadoMotivoMorte');

  if (blocoOrigem) {
    if (tipo === 'ENTRADA_TRANSFERENCIA') {
      blocoOrigem.classList.remove('hidden');
      if (inputOrigem) inputOrigem.required = true;
    } else {
      blocoOrigem.classList.add('hidden');
      if (inputOrigem) inputOrigem.required = false;
    }
  }

  if (blocoDestino) {
    if (tipo === 'SAIDA_TRANSFERENCIA') {
      blocoDestino.classList.remove('hidden');
      if (inputDestino) inputDestino.required = true;
    } else {
      blocoDestino.classList.add('hidden');
      if (inputDestino) inputDestino.required = false;
    }
  }

  if (blocoMorte) {
    if (tipo === 'SAIDA_MORTE') {
      blocoMorte.classList.remove('hidden');
      if (inputMorte) inputMorte.required = true;
    } else {
      blocoMorte.classList.add('hidden');
      if (inputMorte) inputMorte.required = false;
    }
  }
}

function atualizarEstiloSexoGado() {
  const radioM = document.querySelector('input[name="movGadoSexo"][value="M"]');
  const labelM = document.getElementById('labelSexoM');
  const labelF = document.getElementById('labelSexoF');

  if (!labelM || !labelF) return;

  if (radioM && radioM.checked) {
    labelM.className = 'cursor-pointer border border-blue-500/50 bg-blue-500/15 rounded-xl p-3 flex items-center justify-between transition shadow-sm';
    labelF.className = 'cursor-pointer border border-[#1f2b24] bg-[#121915] hover:bg-[#18231c] rounded-xl p-3 flex items-center justify-between transition';
  } else {
    labelF.className = 'cursor-pointer border border-pink-500/50 bg-pink-500/15 rounded-xl p-3 flex items-center justify-between transition shadow-sm';
    labelM.className = 'cursor-pointer border border-[#1f2b24] bg-[#121915] hover:bg-[#18231c] rounded-xl p-3 flex items-center justify-between transition';
  }
}

async function salvarMovimentacaoGado(e) {
  e.preventDefault();

  const tipo = document.getElementById('movGadoTipo')?.value;
  const sexoRadio = document.querySelector('input[name="movGadoSexo"]:checked');
  const sexo = sexoRadio ? sexoRadio.value : '';
  const quantidade = Number(document.getElementById('movGadoQtd')?.value || 0);
  const data = document.getElementById('movGadoData')?.value;
  const unidadeOrigem = document.getElementById('movGadoUnidadeOrigem')?.value?.trim();
  const unidadeDestino = document.getElementById('movGadoUnidadeDestino')?.value?.trim();
  const motivoMorte = document.getElementById('movGadoMotivoMorte')?.value?.trim();
  const pesoMedio = document.getElementById('movGadoPeso')?.value ? Number(document.getElementById('movGadoPeso').value) : null;
  const baia = document.getElementById('movGadoBaia')?.value?.trim();
  const obs = document.getElementById('movGadoObs')?.value?.trim();

  // Validações
  if (!tipo) {
    alert('Selecione o tipo de movimentação.');
    return;
  }
  if (!sexo) {
    alert('Selecione o sexo/categoria do animal (Macho ou Fêmea).');
    return;
  }
  if (!quantidade || quantidade <= 0) {
    alert('Informe uma quantidade de cabeças válida (maior que 0).');
    return;
  }
  if (!data) {
    alert('Informe a data da movimentação.');
    return;
  }

  if (tipo === 'ENTRADA_TRANSFERENCIA' && !unidadeOrigem) {
    alert('Para entrada por transferência, é obrigatório informar a Unidade de Origem.');
    return;
  }

  if (tipo === 'SAIDA_TRANSFERENCIA' && !unidadeDestino) {
    alert('Para saída por transferência, é obrigatório informar a Unidade de Destino.');
    return;
  }

  if (tipo === 'SAIDA_MORTE' && !motivoMorte) {
    alert('Para registro de morte, é obrigatório informar a causa/motivo.');
    return;
  }

  // Trava de segurança com diálogo de confirmação explícito
  const tipoLabels = {
    'ENTRADA_COMPRA': 'Entrada por Compra',
    'ENTRADA_TRANSFERENCIA': 'Entrada por Transferência',
    'SAIDA_VENDA': 'Saída Venda (Abate)',
    'SAIDA_CANTINA': 'Saída Abate para Cantina',
    'SAIDA_TRANSFERENCIA': 'Saída por Transferência',
    'SAIDA_MORTE': 'Saída por Morte'
  };
  const tipoDesc = tipoLabels[tipo] || tipo;
  const sexoDesc = sexo === 'M' ? 'Machos (M)' : 'Fêmeas (F)';

  let detalhesConfirm = `• Tipo: ${tipoDesc}\n• Quantidade: ${quantidade} cabeças\n• Categoria: ${sexoDesc}\n• Data: ${data}`;
  if (unidadeOrigem) detalhesConfirm += `\n• Origem: ${unidadeOrigem}`;
  if (unidadeDestino) detalhesConfirm += `\n• Destino: ${unidadeDestino}`;
  if (motivoMorte) detalhesConfirm += `\n• Causa Morte: ${motivoMorte}`;

  const confirmou = confirm(`CONFIRMAR MOVIMENTAÇÃO DE GADO?\n\n${detalhesConfirm}\n\nTem certeza de que deseja registrar esta movimentação?`);
  if (!confirmou) return;

  const btnSalvar = document.getElementById('btnSalvarMovGado');
  if (btnSalvar) {
    btnSalvar.disabled = true;
    btnSalvar.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Registrando...`;
  }

  try {
    const payload = {
      tipo,
      sexo,
      quantidade,
      data,
      unidadeOrigem: tipo === 'ENTRADA_TRANSFERENCIA' ? unidadeOrigem : undefined,
      unidadeDestino: tipo === 'SAIDA_TRANSFERENCIA' ? unidadeDestino : undefined,
      motivoMorte: tipo === 'SAIDA_MORTE' ? motivoMorte : undefined,
      pesoMedio,
      baia,
      obs
    };

    const res = await fetch('/api/gado/movimentacoes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const result = await res.json();
    if (!res.ok) {
      alert(result.error || 'Erro ao registrar movimentação.');
      return;
    }

    alert('Movimentação de gado registrada com sucesso!');
    closeModalMovimentacaoGado();
    await carregarGadoModulo();

  } catch (err) {
    console.error(err);
    alert('Erro de conexão ao salvar movimentação.');
  } finally {
    if (btnSalvar) {
      btnSalvar.disabled = false;
      btnSalvar.innerHTML = `<i data-lucide="check" class="w-4 h-4"></i> Salvar Movimentação`;
      if (window.lucide) window.lucide.createIcons();
    }
  }
}

async function excluirMovimentacaoGado(id, resumo) {
  const confirmou = confirm(`Deseja realmente EXCLUIR a seguinte movimentação?\n\n"${resumo}"\n\nEsta ação excluirá o registro definitivamente.`);
  if (!confirmou) return;

  try {
    const res = await fetch('/api/gado/movimentacoes/' + id, {
      method: 'DELETE'
    });

    const result = await res.json();
    if (!res.ok) {
      alert(result.error || 'Erro ao excluir movimentação.');
      return;
    }

    alert('Movimentação excluída com sucesso!');
    await carregarGadoModulo();
  } catch (err) {
    console.error(err);
    alert('Erro de conexão ao excluir movimentação.');
  }
}

// -------------------------------------------------------------
// VIEW 4: GESTÃO DE ESTOQUES (Insumos e Suplementos)
// -------------------------------------------------------------
async function loadEstoquesData() {
  try {
    const [resEst, resUnits] = await Promise.all([
      fetch('/api/estoques'),
      fetch('/api/units')
    ]);
    allEstoques = await resEst.json();
    allUnits = await resUnits.json();

    // Apenas Admin pode criar estoque
    const btnCriarEst = document.getElementById('btnCriarEstoqueAdmin');
    if (btnCriarEst) {
      if (currentUser.role === 'admin') btnCriarEst.classList.remove('hidden');
      else btnCriarEst.classList.add('hidden');
    }

    renderEstoquesList();
  } catch (err) {
    console.error(err);
  }
}

function renderEstoquesList() {
  const container = document.getElementById('estoquesList');
  if (!container) return;

  if (allEstoques.length === 0) {
    container.innerHTML = `<div class="col-span-3 py-12 text-center text-gray-500 text-xs">Nenhum estoque cadastrado.</div>`;
    return;
  }

  const isAdmin = currentUser.role === 'admin';

  container.innerHTML = allEstoques.map(est => {
    const unit = allUnits.find(u => u.id === est.unitId);
    const unitName = unit ? unit.name : 'Unidade';

    // Regra: Somente o titular da unidade (supervisor) ou gestor/admin pode movimentar
    const canMove = (currentUser.role === 'supervisor' && currentUser.unitId === est.unitId) ||
                    (currentUser.role === 'admin' || currentUser.role === 'gestor');

    return `
      <div class="bg-[#0e1411] border border-[#1b2520] rounded-2xl p-5 flex flex-col justify-between shadow-xl relative group">
        <div>
          <div class="flex items-center justify-between mb-1">
            <span class="text-sm font-bold text-white">${est.item}</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-bold">${est.tipo}</span>
              ${isAdmin ? `
                <button onclick="editarEstoque('${est.id}')" class="p-1 text-gray-400 hover:text-emerald-400 transition" title="Editar Informações do Estoque (Admin)">
                  <i data-lucide="edit-2" class="w-3.5 h-3.5"></i>
                </button>
                <button onclick="excluirEstoque('${est.id}')" class="p-1 text-gray-400 hover:text-red-400 transition" title="Excluir Estoque (Admin)">
                  <i data-lucide="trash" class="w-3.5 h-3.5"></i>
                </button>
              ` : ''}
            </div>
          </div>
          <div class="text-[11px] text-gray-400">Unidade: <strong class="text-emerald-400">${unitName}</strong></div>

          <div class="mt-4 p-3.5 bg-[#121915] rounded-xl border border-[#1c2721] flex items-center justify-between">
            <div>
              <div class="text-[10px] text-gray-500 font-bold uppercase">Saldo Atual</div>
              <div class="text-xl font-black text-white">${Number(est.quantidade).toLocaleString('pt-BR')} <span class="text-xs font-normal text-gray-400">${est.unidadeMedida}</span></div>
            </div>
            <div class="text-right text-[11px] text-gray-400 space-y-0.5">
              <div>Mín: <strong class="text-amber-400">${est.minimo || 0}</strong> ${est.unidadeMedida}</div>
              <div>Máx: <strong class="text-blue-400">${est.maximo || '-'}</strong> ${est.unidadeMedida}</div>
            </div>
          </div>
        </div>

        <div class="mt-4 pt-3 border-t border-[#17201b] flex items-center justify-between">
          ${canMove ? `
            <div class="flex items-center gap-2 w-full">
              <button onclick="movimentarEstoque('${est.id}', 'ENTRADA')" class="flex-1 py-1.5 px-3 bg-[#16211b] hover:bg-[#1d2a23] text-emerald-400 font-bold rounded-xl text-xs flex items-center justify-center gap-1 border border-emerald-500/20">
                <i data-lucide="plus" class="w-3.5 h-3.5"></i> Entrada
              </button>
              <button onclick="movimentarEstoque('${est.id}', 'SAIDA')" class="flex-1 py-1.5 px-3 bg-[#211616] hover:bg-[#2b1d1d] text-red-400 font-bold rounded-xl text-xs flex items-center justify-center gap-1 border border-red-500/20">
                <i data-lucide="minus" class="w-3.5 h-3.5"></i> Saída
              </button>
            </div>
          ` : `
            <span class="text-[11px] text-gray-500 italic">Movimentação restrita ao Titular da Unidade.</span>
          `}
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
}

function openCriarEstoqueModal() {
  document.getElementById('estModalId').value = '';
  document.getElementById('estoqueModalTitle').textContent = 'Criar Estoque na Unidade (Admin)';
  document.getElementById('estModalItem').value = '';
  document.getElementById('estModalTipo').value = 'Suprimento';
  document.getElementById('estModalQtd').value = '';
  document.getElementById('estModalMedida').value = '';
  document.getElementById('estModalMinimo').value = '';
  document.getElementById('estModalMaximo').value = '';
  document.getElementById('estModalUnit').innerHTML = allUnits.map(u => `<option value="${u.id}">${u.name}</option>`).join('');
  document.getElementById('criarEstoqueModal').classList.remove('hidden');
}

function editarEstoque(id) {
  const est = allEstoques.find(e => e.id === id);
  if (!est) return;

  document.getElementById('estModalId').value = est.id;
  document.getElementById('estoqueModalTitle').textContent = 'Editar Informações do Estoque (Admin)';
  document.getElementById('estModalItem').value = est.item || '';
  document.getElementById('estModalTipo').value = est.tipo || 'Suprimento';
  document.getElementById('estModalQtd').value = est.quantidade !== undefined ? est.quantidade : 0;
  document.getElementById('estModalMedida').value = est.unidadeMedida || '';
  document.getElementById('estModalMinimo').value = est.minimo !== undefined ? est.minimo : 0;
  document.getElementById('estModalMaximo').value = est.maximo !== undefined ? est.maximo : 0;
  
  document.getElementById('estModalUnit').innerHTML = allUnits.map(u => 
    `<option value="${u.id}" ${u.id === est.unitId ? 'selected' : ''}>${u.name}</option>`
  ).join('');

  document.getElementById('criarEstoqueModal').classList.remove('hidden');
}

function closeCriarEstoqueModal() {
  document.getElementById('criarEstoqueModal').classList.add('hidden');
}

async function handleSalvarEstoque(e) {
  e.preventDefault();
  const id = document.getElementById('estModalId').value;
  const unitId = document.getElementById('estModalUnit').value;
  const item = document.getElementById('estModalItem').value;
  const tipo = document.getElementById('estModalTipo').value;
  const quantidade = document.getElementById('estModalQtd').value;
  const unidadeMedida = document.getElementById('estModalMedida').value;
  const minimo = document.getElementById('estModalMinimo').value;
  const maximo = document.getElementById('estModalMaximo').value;

  if (id) {
    const estAtual = allEstoques.find(e => e.id === id);
    const un = allUnits.find(u => u.id === unitId);
    const conf = confirm(
      `CONFIRMAÇÃO DE EDIÇÃO DE ESTOQUE:\n\n` +
      `Deseja realmente salvar as alterações no estoque de "${estAtual ? estAtual.item : item}"?\n\n` +
      `• Item: ${item}\n` +
      `• Unidade: ${un ? un.name : '-'}\n` +
      `• Quantidade: ${quantidade} ${unidadeMedida}\n` +
      `• Mínimo: ${minimo} | Máximo: ${maximo}\n\n` +
      `Clique em 'OK' para confirmar a alteração ou 'Cancelar' para desistir.`
    );
    if (!conf) return;
  }

  const endpoint = id ? `/api/estoques/${id}` : '/api/estoques';
  const method = id ? 'PUT' : 'POST';

  try {
    const res = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        unitId,
        item,
        tipo,
        quantidade,
        unidadeMedida,
        minimo,
        maximo,
        usuarioRole: currentUser.role
      })
    });
    if (res.ok) {
      closeCriarEstoqueModal();
      loadEstoquesData();
      alert(id ? 'Informações do estoque atualizadas com sucesso!' : 'Novo estoque cadastrado com sucesso!');
    } else {
      const err = await res.json();
      alert(err.error || 'Erro ao salvar estoque.');
    }
  } catch (err) {
    alert('Erro ao salvar estoque.');
  }
}

async function excluirEstoque(id) {
  const est = allEstoques.find(e => e.id === id);
  const un = allUnits.find(u => u.id === (est ? est.unitId : ''));
  const conf = confirm(
    `ATENÇÃO - CONFIRMAÇÃO DE EXCLUSÃO DE ESTOQUE:\n\n` +
    `Tem certeza de que deseja EXCLUIR permanentemente o cadastro de estoque de "${est ? est.item : 'este item'}"${un ? ' da unidade ' + un.name : ''}?\n\n` +
    `Esta ação removerá o controle deste insumo e não poderá ser desfeita.\n\n` +
    `Clique em 'OK' para excluir ou 'Cancelar' para manter o estoque.`
  );
  if (!conf) return;

  try {
    const res = await fetch(`/api/estoques/${id}?usuarioRole=${currentUser.role}`, {
      method: 'DELETE'
    });
    if (res.ok) {
      loadEstoquesData();
      alert('Estoque removido com sucesso!');
    }
  } catch (e) {
    alert('Erro ao excluir estoque.');
  }
}

async function movimentarEstoque(id, tipoMovimento) {
  const est = allEstoques.find(e => e.id === id);
  if (!est) return;

  const qtdStr = prompt(`Informe a quantidade para ${tipoMovimento === 'ENTRADA' ? 'dar ENTRADA no' : 'dar SAÍDA do'} estoque de "${est.item}":`);
  if (!qtdStr || isNaN(qtdStr) || Number(qtdStr) <= 0) return;

  const qtd = Number(qtdStr);
  const conf = confirm(
    `CONFIRMAÇÃO DE MOVIMENTAÇÃO DE ESTOQUE:\n\n` +
    `Confirma a ${tipoMovimento === 'ENTRADA' ? 'ENTRADA' : 'SAÍDA'} de ${qtd} ${est.unidadeMedida} no estoque de "${est.item}"?\n\n` +
    `• Saldo Atual: ${est.quantidade} ${est.unidadeMedida}\n` +
    `• Novo Saldo Previsto: ${tipoMovimento === 'ENTRADA' ? (est.quantidade + qtd) : (est.quantidade - qtd)} ${est.unidadeMedida}\n\n` +
    `Clique em 'OK' para confirmar.`
  );
  if (!conf) return;

  try {
    const res = await fetch(`/api/estoques/${id}/movimentar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tipoMovimento,
        quantidade: qtd,
        usuarioUnitId: currentUser.unitId,
        usuarioRole: currentUser.role,
        usuarioNome: currentUser.name
      })
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao movimentar estoque.');
      return;
    }
    loadEstoquesData();
    alert(`Movimentação de ${tipoMovimento} registrada com sucesso no estoque de "${est.item}"!`);
  } catch (err) {
    alert('Erro ao movimentar estoque.');
  }
}

// -------------------------------------------------------------
// MODAL: ATUALIZAR RELATÓRIO DENTRO DO REBANHO
// -------------------------------------------------------------
function openAtualizarRelatorioModal() {
  document.getElementById('modalFileRelatorioInput').value = '';
  document.getElementById('modalPreviewArea').classList.add('hidden');
  document.getElementById('modalUploadArea').classList.remove('hidden');
  document.getElementById('modalConfirmImportBtn').disabled = true;
  pendingImportLots = [];
  document.getElementById('atualizarRelatorioModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeAtualizarRelatorioModal() {
  document.getElementById('atualizarRelatorioModal').classList.add('hidden');
  pendingImportLots = [];
}

async function handleModalFileSelected(e) {
  const file = e.target.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch('/api/import/preview', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao processar relatório.');
      return;
    }

    pendingImportLots = data.itens.map(item => item.novo);

    document.getElementById('modalPreviewArea').classList.remove('hidden');
    document.getElementById('modalUploadArea').classList.add('hidden');
    document.getElementById('modalPreviewFileName').textContent = data.filename;
    document.getElementById('modalPreviewFileStats').textContent = 
      `${data.totalLotes} lotes identificados • ${Number(data.totalAnimais).toLocaleString('pt-BR')} cabeças no total`;

    const tbody = document.getElementById('modalPreviewTableBody');
    tbody.innerHTML = data.itens.map(item => {
      let statusBadge = item.status === 'NOVO_LOTE'
        ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400">NOVO</span>`
        : (item.status === 'ALTERADO_QTD'
          ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-400">ALTERADO</span>`
          : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400">ATUALIZADO</span>`);

      return `
        <tr class="hover:bg-[#121915] transition-colors">
          <td class="py-1.5 px-2.5">${statusBadge}</td>
          <td class="py-1.5 px-2.5 font-bold text-white">${item.novo.baia}</td>
          <td class="py-1.5 px-2.5 text-emerald-400 font-semibold">${item.novo.lote}</td>
          <td class="py-1.5 px-2.5 text-right font-bold text-white">${Number(item.novo.qtdAnimais).toLocaleString('pt-BR')}</td>
          <td class="py-1.5 px-2.5 text-right text-gray-400">${item.atual ? Number(item.atual.qtdAnimais).toLocaleString('pt-BR') : '-'}</td>
          <td class="py-1.5 px-2.5 text-right font-semibold text-white">${item.novo.pesoEstimadoHoje ? Number(item.novo.pesoEstimadoHoje).toFixed(1) : '-'}</td>
          <td class="py-1.5 px-2.5 text-gray-300 text-xs">${item.novo.dieta || '-'}</td>
        </tr>
      `;
    }).join('');

    document.getElementById('modalConfirmImportBtn').disabled = false;
    lucide.createIcons();
  } catch (err) {
    alert('Falha ao processar arquivo para pré-visualização.');
  }
}

async function confirmModalImport() {
  if (!pendingImportLots || pendingImportLots.length === 0) return;
  const btn = document.getElementById('modalConfirmImportBtn');
  btn.disabled = true;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Atualizando rebanho...`;

  try {
    const res = await fetch('/api/import/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lotes: pendingImportLots })
    });

    if (res.ok) {
      alert('Relatório de rebanho atualizado com sucesso!');
      closeAtualizarRelatorioModal();
      loadRebanhoData();
    } else {
      const err = await res.json();
      alert(err.error || 'Erro ao sincronizar.');
    }
  } catch (err) {
    alert('Erro de conexão ao atualizar relatório.');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="check-circle" class="w-4 h-4"></i> Confirmar Atualização`;
    lucide.createIcons();
  }
}
async function handleFileSelected(e) {
  const file = e.target.files[0];
  if (!file) return;

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch('/api/import/preview', {
      method: 'POST',
      body: formData
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao processar relatório.');
      return;
    }

    pendingImportLots = data.itens.map(item => item.novo);
    document.getElementById('importPreviewArea').classList.remove('hidden');
    document.getElementById('previewFileName').textContent = `Arquivo: ${data.filename}`;
    document.getElementById('previewFileStats').textContent = 
      `${data.totalLotes} lotes identificados • ${Number(data.totalAnimais).toLocaleString('pt-BR')} cabeças`;

    const tbody = document.getElementById('importPreviewTableBody');
    tbody.innerHTML = data.itens.map(item => {
      let statusBadge = item.status === 'NOVO_LOTE'
        ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400">NOVO</span>`
        : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400">ATUALIZADO</span>`;

      return `
        <tr class="hover:bg-[#121915] transition-colors">
          <td class="py-2 px-3">${statusBadge}</td>
          <td class="py-2 px-3 font-bold text-white">${item.novo.baia}</td>
          <td class="py-2 px-3 text-emerald-400">${item.novo.lote}</td>
          <td class="py-2 px-3 text-right font-bold text-white">${item.novo.qtdAnimais}</td>
          <td class="py-2 px-3 text-right text-gray-400">${item.atual ? item.atual.qtdAnimais : '-'}</td>
          <td class="py-2 px-3 text-right">${item.novo.pesoEntrada ? Number(item.novo.pesoEntrada).toFixed(1) : '-'}</td>
          <td class="py-2 px-3 text-right font-semibold text-white">${item.novo.pesoEstimadoHoje ? Number(item.novo.pesoEstimadoHoje).toFixed(1) : '-'}</td>
          <td class="py-2 px-3 text-gray-300 text-xs">${item.novo.dieta || '-'}</td>
          <td class="py-2 px-3 text-gray-400">${item.novo.dataEstimadaEmbarque || '-'}</td>
        </tr>
      `;
    }).join('');

    lucide.createIcons();
  } catch (err) {
    alert('Falha ao enviar arquivo.');
  }
}

function cancelImport() {
  document.getElementById('importPreviewArea').classList.add('hidden');
  document.getElementById('fileImportInput').value = '';
  pendingImportLots = [];
}

async function confirmImport() {
  if (!pendingImportLots || pendingImportLots.length === 0) return;
  const btn = document.getElementById('confirmImportBtn');
  btn.disabled = true;

  try {
    const res = await fetch('/api/import/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lotes: pendingImportLots })
    });

    if (res.ok) {
      alert('Relatório importado com sucesso!');
      cancelImport();
      navigateTo('rebanho');
    }
  } catch (err) {
    alert('Erro de conexão ao salvar.');
    btn.disabled = false;
  }
}

// -------------------------------------------------------------
// VIEW 6: DASHBOARD
// -------------------------------------------------------------
async function loadDashboardData() {
  const dtIni = document.getElementById('filterDataInicio').value;
  const dtFim = document.getElementById('filterDataFim').value;
  const tipo = document.getElementById('filterTipo').value;
  const baia = document.getElementById('filterBaia').value;

  const params = new URLSearchParams();
  if (dtIni) params.append('dataInicio', dtIni);
  if (dtFim) params.append('dataFim', dtFim);
  if (tipo) params.append('tipo', tipo);
  if (baia) params.append('baia', baia);

  document.getElementById('exportDashExcelBtn').href = `/api/export/excel?tipo=movimentacoes&${params.toString()}`;

  try {
    const res = await fetch(`/api/dashboard/movimentacoes?${params.toString()}`);
    const data = await res.json();

    document.getElementById('dashKpiCabecas').textContent = Number(data.totalCabecas || 0).toLocaleString('pt-BR');
    document.getElementById('dashKpiRegistros').textContent = Number(data.totalRegistros || 0).toLocaleString('pt-BR');

    let totalEntr = 0;
    let totalSaid = 0;
    Object.keys(data.porTipo || {}).forEach(k => {
      if (k.includes('ENTRADA')) totalEntr += data.porTipo[k];
      else if (k.includes('VENDA') || k.includes('ABATE') || k.includes('SAÍDA')) totalSaid += data.porTipo[k];
    });
    document.getElementById('dashKpiEntradas').textContent = Number(totalEntr).toLocaleString('pt-BR');
    document.getElementById('dashKpiSaidas').textContent = Number(totalSaid).toLocaleString('pt-BR');
    document.getElementById('dashTableInfo').textContent = `${data.totalRegistros} movimentações localizadas`;

    const tbody = document.getElementById('dashTableBody');
    if (data.movimentacoes.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10" class="py-8 text-center text-gray-500 text-xs">Nenhum registro encontrado.</td></tr>`;
    } else {
      tbody.innerHTML = data.movimentacoes.slice(0, 100).map(m => `
        <tr class="hover:bg-[#121915] transition-colors border-b border-[#141d18]">
          <td class="py-2.5 px-3 font-semibold text-white">${m.data || '-'}</td>
          <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-500/10 text-emerald-400">${m.tipo}</span></td>
          <td class="py-2.5 px-3 text-gray-300">${m.baia || ''} ${m.lote ? '('+m.lote+')' : ''}</td>
          <td class="py-2.5 px-3 text-right font-bold text-white">${Number(m.quantidade || 0).toLocaleString('pt-BR')}</td>
          <td class="py-2.5 px-3 text-gray-400">${m.categoria || '-'}</td>
          <td class="py-2.5 px-3 text-right">${m.peso ? Number(m.peso).toFixed(1) : '-'}</td>
          <td class="py-2.5 px-3 text-right text-emerald-400">${m.precoArroba ? 'R$ ' + Number(m.precoArroba).toFixed(2) : '-'}</td>
          <td class="py-2.5 px-3 text-right text-gray-200">${m.valorTotal ? 'R$ ' + Number(m.valorTotal).toLocaleString('pt-BR', {minimumFractionDigits: 2}) : '-'}</td>
          <td class="py-2.5 px-3 text-gray-400">${m.origemDestino || '-'}</td>
          <td class="py-2.5 px-3 text-[11px] text-gray-500 max-w-xs truncate">${m.obs || '-'}</td>
        </tr>
      `).join('');
    }

    renderCharts(data.porTipo, data.evolucaoMensal);

    // Carregar e atualizar Card Específico de Transferência de Insumos no Dashboard
    try {
      const resInsumos = await fetch('/api/transferencias-insumos');
      allTransferenciasInsumos = await resInsumos.json();
      renderDashboardInsumosCard();
    } catch (eInsumo) {
      console.warn('Erro ao atualizar insumos no dash:', eInsumo);
    }
  } catch (err) {
    console.error(err);
  }
}

function renderDashboardInsumosCard() {
  const tbody = document.getElementById('dashInsumosTableBody');
  if (!tbody) return;

  const busca = (document.getElementById('dashInsumosBusca')?.value || '').toLowerCase().trim();
  const filtroStatus = document.getElementById('dashInsumosFiltroStatus')?.value || 'ARQUIVADA';

  // KPIs
  const arquivadasList = allTransferenciasInsumos.filter(t => t.status === 'ARQUIVADA' || t.status === 'RECEBIDA');
  const enviadasList = allTransferenciasInsumos.filter(t => t.status === 'ENVIADA');
  const confirmadasList = allTransferenciasInsumos.filter(t => t.status === 'CONFIRMADA' || t.status === 'APROVADA');

  const totalVolumeArquivado = arquivadasList.reduce((acc, t) => acc + (Number(t.volumeAprovado || t.volumeSolicitado) || 0), 0);

  const kpiArq = document.getElementById('dashKpiTransfArquivadas');
  const kpiVol = document.getElementById('dashKpiVolumeArquivado');
  const kpiPend = document.getElementById('dashKpiTransfPendentes');
  const kpiConf = document.getElementById('dashKpiTransfConfirmadas');

  if (kpiArq) kpiArq.textContent = arquivadasList.length;
  if (kpiVol) kpiVol.textContent = Number(totalVolumeArquivado).toLocaleString('pt-BR');
  if (kpiPend) kpiPend.textContent = enviadasList.length;
  if (kpiConf) kpiConf.textContent = confirmadasList.length;

  let filtradas = allTransferenciasInsumos.slice();

  if (filtroStatus === 'ARQUIVADA') {
    filtradas = filtradas.filter(t => t.status === 'ARQUIVADA' || t.status === 'RECEBIDA');
  } else if (filtroStatus === 'ENVIADA') {
    filtradas = filtradas.filter(t => t.status === 'ENVIADA');
  }

  if (busca) {
    filtradas = filtradas.filter(t => 
      (t.numero && t.numero.toLowerCase().includes(busca)) ||
      (t.material && t.material.toLowerCase().includes(busca)) ||
      (t.remetenteUnitNome && t.remetenteUnitNome.toLowerCase().includes(busca)) ||
      (t.solicitanteUnitNome && t.solicitanteUnitNome.toLowerCase().includes(busca)) ||
      (t.dadosEnvio?.motorista && t.dadosEnvio.motorista.toLowerCase().includes(busca)) ||
      (t.dadosEnvio?.numeroNF && t.dadosEnvio.numeroNF.toLowerCase().includes(busca))
    );
  }

  if (filtradas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center text-gray-500 text-xs">Nenhuma transferência de insumo localizada para este filtro.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtradas.map(t => {
    let statusBadge = '';
    if (t.status === 'ARQUIVADA' || t.status === 'RECEBIDA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">ARQUIVADA</span>`;
    } else if (t.status === 'ENVIADA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">EM TRÂNSITO</span>`;
    } else if (t.status === 'CONFIRMADA' || t.status === 'APROVADA') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">CONFIRMADA</span>`;
    } else if (t.status === 'PENDENTE') {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300">PENDENTE</span>`;
    } else {
      statusBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-500/20 text-gray-300">${t.status}</span>`;
    }

    const docs = (t.documentos || []).map(d => `<span class="inline-block text-[10px] text-blue-400 font-semibold underline mr-1" title="${d.nome}">[${d.tipo}]</span>`).join('') || '<span class="text-gray-500 text-[11px]">-</span>';

    return `
      <tr class="hover:bg-[#121915] transition-colors border-b border-[#141d18]">
        <td class="py-2.5 px-3 font-mono font-bold text-white">${t.numero}</td>
        <td class="py-2.5 px-3 text-white font-medium">${t.remetenteUnitNome}</td>
        <td class="py-2.5 px-3 text-white font-medium">${t.solicitanteUnitNome}</td>
        <td class="py-2.5 px-3 font-bold text-emerald-400">${t.material}</td>
        <td class="py-2.5 px-3 text-right font-bold text-white">${t.volumeAprovado || t.volumeSolicitado} ${t.unidadeMedida}</td>
        <td class="py-2.5 px-3 text-gray-300 text-[11px]">${t.dadosEnvio ? `${t.dadosEnvio.motorista || '-'} ${t.dadosEnvio.numeroNF ? '(NF: '+t.dadosEnvio.numeroNF+')' : ''}` : '-'}</td>
        <td class="py-2.5 px-3 text-gray-400 text-[11px]">
          <div>Env: ${t.dadosEnvio?.dataEnvio || t.dataPrevisaoEnvio || '-'}</div>
          <div>Rec: ${t.dadosRecebimento?.dataRecebimento || '-'}</div>
        </td>
        <td class="py-2.5 px-3">${statusBadge}</td>
        <td class="py-2.5 px-3">${docs}</td>
      </tr>
    `;
  }).join('');
}

function clearDashboardFilters() {
  document.getElementById('filterDataInicio').value = '';
  document.getElementById('filterDataFim').value = '';
  document.getElementById('filterTipo').value = '';
  document.getElementById('filterBaia').value = '';
  loadDashboardData();
}

function renderCharts(porTipo, evolucao) {
  const ctxTipo = document.getElementById('chartTipo').getContext('2d');
  if (chartTipoInstance) chartTipoInstance.destroy();

  chartTipoInstance = new Chart(ctxTipo, {
    type: 'doughnut',
    data: {
      labels: Object.keys(porTipo || {}),
      datasets: [{
        data: Object.values(porTipo || {}),
        backgroundColor: ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'right', labels: { color: '#9ca3af', font: { size: 10 } } } }
    }
  });

  const ctxEvolucao = document.getElementById('chartEvolucao').getContext('2d');
  if (chartEvolucaoInstance) chartEvolucaoInstance.destroy();

  chartEvolucaoInstance = new Chart(ctxEvolucao, {
    type: 'bar',
    data: {
      labels: (evolucao || []).map(e => e.mes),
      datasets: [
        { label: 'Entradas', data: (evolucao || []).map(e => e.entradas), backgroundColor: '#3b82f6' },
        { label: 'Saídas / Abates', data: (evolucao || []).map(e => e.saidas), backgroundColor: '#10b981' }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { color: '#9ca3af', font: { size: 10 } }, grid: { display: false } },
        y: { ticks: { color: '#9ca3af', font: { size: 10 } }, grid: { color: '#17201b' } }
      },
      plugins: { legend: { position: 'top', labels: { color: '#9ca3af', font: { size: 10 } } } }
    }
  });
}

function exportDashboardPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF('landscape');

  doc.setFontSize(14);
  doc.setTextColor(34, 197, 94);
  doc.text("Gestão de Dados de Confinamento - Relatório de Movimentações", 14, 15);

  const rows = [];
  document.querySelectorAll('#dashTableBody tr').forEach(tr => {
    const tds = tr.querySelectorAll('td');
    if (tds.length >= 8) {
      rows.push([
        tds[0].innerText.trim(),
        tds[1].innerText.trim(),
        tds[2].innerText.trim(),
        tds[3].innerText.trim(),
        tds[4].innerText.trim(),
        tds[5].innerText.trim(),
        tds[6].innerText.trim(),
        tds[8].innerText.trim()
      ]);
    }
  });

  doc.autoTable({
    head: [['Data', 'Tipo', 'Baia/Lote', 'Qtd (Cab)', 'Categoria', 'Peso', 'R$/@', 'Origem/Destino']],
    body: rows,
    startY: 25,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [18, 26, 21], textColor: [34, 197, 94] }
  });

  doc.save(`dashboard_movimentacoes_${Date.now()}.pdf`);
}

// -------------------------------------------------------------
// VIEW 7: ADMINISTRAÇÃO (Usuários, Papéis & Gestão de Unidades)
// -------------------------------------------------------------
async function loadAdminData() {
  try {
    const [resUsers, resUnits] = await Promise.all([
      fetch('/api/users'),
      fetch('/api/units')
    ]);
    const users = await resUsers.json();
    allUnits = await resUnits.json();

    const tbodyUsers = document.getElementById('adminUsersTableBody');
    tbodyUsers.innerHTML = users.map(u => {
      let roleBadge = '';
      if (u.role === 'admin') roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">ADMIN</span>`;
      else if (u.role === 'gestor') roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/10 text-blue-400 border border-blue-500/20">GESTOR</span>`;
      else if (u.role === 'supervisor') roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20">SUPERVISOR</span>`;
      else if (u.role === 'observador') roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/10 text-purple-400 border border-purple-500/20">OBSERVADOR</span>`;
      else roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-500/10 text-gray-400">PENDENTE</span>`;

      const unit = allUnits.find(un => un.id === u.unitId);
      const modCount = (u.modulos || []).length;

      return `
        <tr class="hover:bg-[#121915] transition-colors border-b border-[#141d18]">
          <td class="py-2.5 px-3 font-semibold text-white">${u.name}</td>
          <td class="py-2.5 px-3 text-gray-400">${u.email}</td>
          <td class="py-2.5 px-3">${roleBadge}</td>
          <td class="py-2.5 px-3 text-gray-300 font-medium">${unit ? unit.name : '<span class="text-gray-500 italic">Não vinculado</span>'}</td>
          <td class="py-2.5 px-3 text-xs text-emerald-400 font-semibold">${u.role === 'admin' ? 'Todos Liberados' : `${modCount} módulo(s)`}</td>
          <td class="py-2.5 px-3 text-right">
            <button onclick="editarConfigUser('${u.id}')" class="text-xs px-2.5 py-1 rounded bg-[#17211b] hover:bg-[#202d25] text-emerald-400 font-medium mr-2">
              Configurar Acesso
            </button>
            <button onclick="deleteUser('${u.id}')" class="text-xs text-red-400 hover:text-red-300">
              <i data-lucide="trash-2" class="w-4 h-4 inline-block"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    // Renderizar lista de Gestão de Unidades com botão de edição para Admin
    const isAdmin = currentUser.role === 'admin';
    const unitsList = document.getElementById('adminUnitsList');
    unitsList.innerHTML = allUnits.map(un => `
      <div class="bg-[#121915] border border-[#1e2a22] rounded-xl p-4 flex flex-col justify-between shadow-lg">
        <div>
          <div class="flex items-center justify-between mb-1">
            <span class="text-sm font-bold text-white">${un.name}</span>
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-bold">${un.type || 'Unidade'}</span>
              ${isAdmin ? `
                <button onclick="editarUnidade('${un.id}')" class="p-1 text-gray-400 hover:text-emerald-400 transition" title="Editar Informações da Unidade">
                  <i data-lucide="edit-2" class="w-3.5 h-3.5"></i>
                </button>
                <button onclick="excluirUnidade('${un.id}')" class="p-1 text-gray-400 hover:text-red-400 transition" title="Excluir Unidade">
                  <i data-lucide="trash" class="w-3.5 h-3.5"></i>
                </button>
              ` : ''}
            </div>
          </div>
          <div class="text-[11px] text-gray-400">Cód: <span class="font-mono text-gray-300">${un.code}</span></div>
          <div class="text-xs text-gray-300 mt-2">Capacidade: <strong class="text-white">${Number(un.capacity || 0).toLocaleString('pt-BR')}</strong></div>
        </div>
      </div>
    `).join('');

    lucide.createIcons();
  } catch (err) {
    console.error(err);
  }
}

// Configurar Usuário (Status, Unidade e Módulos)
async function editarConfigUser(userId) {
  const res = await fetch('/api/users');
  const users = await res.json();
  const u = users.find(user => user.id === userId);
  if (!u) return;

  document.getElementById('editUserId').value = u.id;
  document.getElementById('editUserName').value = u.name;
  document.getElementById('editUserEmail').value = u.email;
  document.getElementById('editUserRole').value = u.role || 'observador';

  // Opções de unidade
  document.getElementById('editUserUnit').innerHTML = 
    `<option value="">-- Nenhuma / Acesso Geral --</option>` +
    allUnits.map(un => `<option value="${un.id}" ${u.unitId === un.id ? 'selected' : ''}>${un.name} (${un.type || 'Geral'})</option>`).join('');

  // Preencher checkboxes de módulos
  const mods = u.modulos || [];
  ['rebanho', 'embarque', 'estoque', 'escala', 'importar', 'dashboard', 'admin'].forEach(m => {
    const cb = document.getElementById('mod_' + m);
    if (cb) cb.checked = u.role === 'admin' || mods.includes(m);
  });

  document.getElementById('userModal').classList.remove('hidden');
}

function closeUserModal() {
  document.getElementById('userModal').classList.add('hidden');
}

function handleRoleChange(role) {
  // Ajuste de módulos padrão pelo cargo
  const mods = {
    'admin': ['rebanho', 'embarque', 'estoque', 'escala', 'importar', 'dashboard', 'admin'],
    'gestor': ['rebanho', 'embarque', 'estoque', 'escala', 'dashboard'],
    'supervisor': ['rebanho', 'embarque', 'estoque', 'escala'],
    'observador': ['rebanho', 'embarque'],
    'pendente': []
  }[role] || [];

  ['rebanho', 'embarque', 'estoque', 'escala', 'importar', 'dashboard', 'admin'].forEach(m => {
    const cb = document.getElementById('mod_' + m);
    if (cb) cb.checked = mods.includes(m);
  });
}

async function handleSalvarConfigUser(e) {
  e.preventDefault();
  const id = document.getElementById('editUserId').value;
  const name = document.getElementById('editUserName').value;
  const role = document.getElementById('editUserRole').value;
  const unitId = document.getElementById('editUserUnit').value || null;

  const modulos = [];
  ['rebanho', 'embarque', 'estoque', 'escala', 'importar', 'dashboard', 'admin'].forEach(m => {
    const cb = document.getElementById('mod_' + m);
    if (cb && cb.checked) modulos.push(m);
  });

  const un = allUnits.find(u => u.id === unitId);
  const unNome = un ? un.name : 'Nenhuma (Acesso Geral)';
  const conf = confirm(
    `CONFIRMAÇÃO DE ALTERAÇÃO DE PERMISSÕES DO USUÁRIO:\n\n` +
    `Deseja realmente atualizar o perfil e permissões de "${name}"?\n\n` +
    `• Novo Cargo: ${role.toUpperCase()}\n` +
    `• Unidade Vinculada: ${unNome}\n` +
    `• Módulos Liberados: ${modulos.length > 0 ? modulos.join(', ') : 'Nenhum'}\n\n` +
    `Clique em 'OK' para confirmar ou 'Cancelar' para desistir.`
  );
  if (!conf) return;

  try {
    const res = await fetch(`/api/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, role, unitId, modulos })
    });
    if (res.ok) {
      closeUserModal();
      loadAdminData();
      alert('Permissões e módulos do usuário atualizados com sucesso!');
    }
  } catch (err) {
    alert('Erro ao salvar permissões.');
  }
}

async function deleteUser(id) {
  const conf = confirm(
    `ATENÇÃO - CONFIRMAÇÃO DE EXCLUSÃO DE USUÁRIO:\n\n` +
    `Tem certeza absoluta de que deseja EXCLUIR permanentemente este usuário do sistema?\n\n` +
    `O usuário perderá imediatamente todo o acesso à plataforma.\n\n` +
    `Clique em 'OK' para excluir ou 'Cancelar' para manter o usuário.`
  );
  if (!conf) return;

  try {
    await fetch(`/api/users/${id}`, { method: 'DELETE' });
    loadAdminData();
    alert('Usuário removido com sucesso!');
  } catch (err) {
    alert('Erro ao excluir usuário.');
  }
}

// -------------------------------------------------------------
// GESTÃO DE UNIDADES (Criar e Editar Informações)
// -------------------------------------------------------------
function openNewUnitModal() {
  document.getElementById('modalUnitId').value = '';
  document.getElementById('unitModalTitle').textContent = 'Cadastrar Nova Unidade';
  document.getElementById('modalUnitName').value = '';
  document.getElementById('modalUnitCode').value = '';
  document.getElementById('modalUnitCapacity').value = '';
  document.getElementById('modalUnitType').value = 'Pasto / Recria';
  document.getElementById('unitModal').classList.remove('hidden');
}

function editarUnidade(id) {
  const un = allUnits.find(u => u.id === id);
  if (!un) return;

  document.getElementById('modalUnitId').value = un.id;
  document.getElementById('unitModalTitle').textContent = 'Editar Informações da Unidade';
  document.getElementById('modalUnitName').value = un.name || '';
  document.getElementById('modalUnitCode').value = un.code || '';
  document.getElementById('modalUnitCapacity').value = un.capacity !== undefined ? un.capacity : '';
  document.getElementById('modalUnitType').value = un.type || 'Pasto / Recria';

  document.getElementById('unitModal').classList.remove('hidden');
}

function closeUnitModal() {
  document.getElementById('unitModal').classList.add('hidden');
}

async function handleSaveUnit(e) {
  e.preventDefault();
  const id = document.getElementById('modalUnitId').value;
  const name = document.getElementById('modalUnitName').value;
  const type = document.getElementById('modalUnitType').value;
  const code = document.getElementById('modalUnitCode').value;
  const capacity = document.getElementById('modalUnitCapacity').value;

  if (id) {
    const unAtual = allUnits.find(u => u.id === id);
    const nomeAntigo = unAtual ? unAtual.name : name;
    const conf = confirm(
      `CONFIRMAÇÃO DE EDIÇÃO DE UNIDADE:\n\n` +
      `Deseja realmente salvar as alterações na unidade "${nomeAntigo}"?\n\n` +
      `• Nome: ${name}\n` +
      `• Tipo: ${type}\n` +
      `• Código: ${code || 'N/A'}\n` +
      `• Capacidade: ${capacity || 0} cabeças\n\n` +
      `Clique em 'OK' para salvar ou 'Cancelar' para desistir.`
    );
    if (!conf) return;
  }

  const endpoint = id ? `/api/units/${id}` : '/api/units';
  const method = id ? 'PUT' : 'POST';

  try {
    const res = await fetch(endpoint, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, type, code, capacity })
    });
    if (res.ok) {
      closeUnitModal();
      loadAdminData();
      alert(id ? 'Informações da unidade atualizadas com sucesso!' : 'Unidade cadastrada com sucesso!');
    }
  } catch (err) {
    alert('Erro ao salvar unidade.');
  }
}

async function excluirUnidade(id) {
  const un = allUnits.find(u => u.id === id);
  const conf = confirm(
    `ATENÇÃO CRÍTICA - CONFIRMAÇÃO DE EXCLUSÃO DE UNIDADE:\n\n` +
    `Tem certeza absoluta de que deseja EXCLUIR a unidade "${un ? un.name : 'esta unidade'}"?\n\n` +
    `AVISO: A exclusão de uma unidade impacta estoques, lotes e usuários vinculados a ela.\n\n` +
    `Clique em 'OK' para confirmar a exclusão ou 'Cancelar' para manter a unidade.`
  );
  if (!conf) return;

  try {
    const res = await fetch(`/api/units/${id}`, { method: 'DELETE' });
    if (res.ok) {
      loadAdminData();
      alert('Unidade removida com sucesso!');
    }
  } catch (err) {
    alert('Erro ao excluir unidade.');
  }
}

function copyPublicRegisterLink() {
  const url = `${window.location.origin}/#register`;
  navigator.clipboard.writeText(url).then(() => {
    alert(`Link de cadastro copiado!\n\nEnvie este link para quem você deseja cadastrar:\n${url}`);
  }).catch(() => {
    prompt('Copie o link abaixo para enviar:', url);
  });
}

function openInviteModal() {
  document.getElementById('inviteName').value = '';
  document.getElementById('inviteEmail').value = '';
  document.getElementById('inviteRole').value = 'supervisor';
  document.getElementById('inviteModal').classList.remove('hidden');
}

function closeInviteModal() {
  document.getElementById('inviteModal').classList.add('hidden');
}

async function handleSendInvite(e) {
  e.preventDefault();
  const name = document.getElementById('inviteName').value;
  const email = document.getElementById('inviteEmail').value;
  const role = document.getElementById('inviteRole').value;
  const btn = document.getElementById('btnSubmitInvite');

  btn.disabled = true;
  btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Enviando...`;

  try {
    const res = await fetch('/api/users/invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, role })
    });

    const data = await res.json();
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="mail" class="w-4 h-4"></i> Enviar Convite`;

    if (!res.ok) {
      alert(data.error || 'Erro ao enviar convite.');
      return;
    }

    alert(data.message || 'Convite enviado com sucesso!');
    closeInviteModal();
    loadAdminData();
  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="mail" class="w-4 h-4"></i> Enviar Convite`;
    alert('Erro de conexão ao enviar convite.');
  }
}

// =============================================================
// MÓDULO: ESCALA DE TRABALHO 5x2 (LEGISLAÇÃO CLT / DSR)
// =============================================================
let escalaColaboradores = [];
let escalaSalvas = [];
let escalaAtualGerada = null;
let escalaVisTabAtual = 'grade';
let escalaDomingosPorMesPadrao = 2;
let escalaFuncaoAlvoColId = null;
let escalaFuncoes = [
  'Tratorista / Vagão',
  'Operador de Pá Carregadeira',
  'Vaqueiro / Ronda',
  'Leiturista de Cocho',
  'Auxiliar de Manejo',
  'Fábrica de Ração',
  'Manutenção / Mecânico',
  'Cozinheira / Cantina',
  'Serviços Gerais',
  'Folguista / Coringa',
  'Encarregado / Supervisor',
  'Portaria / Vigia'
];

function selecionarDomingosEscala(qtd) {
  escalaDomingosPorMesPadrao = qtd === 1 ? 1 : 2;
  const cb2 = document.getElementById('escalaCheck2Dom');
  const cb1 = document.getElementById('escalaCheck1Dom');
  const lbl2 = document.getElementById('labelCheck2Dom');
  const lbl1 = document.getElementById('labelCheck1Dom');

  if (cb2) cb2.checked = escalaDomingosPorMesPadrao === 2;
  if (cb1) cb1.checked = escalaDomingosPorMesPadrao === 1;

  if (lbl2 && lbl1) {
    if (escalaDomingosPorMesPadrao === 2) {
      lbl2.className = 'cursor-pointer flex items-start gap-3 p-3 rounded-xl border border-sky-500/50 bg-sky-500/15 transition';
      lbl1.className = 'cursor-pointer flex items-start gap-3 p-3 rounded-xl border border-[#1f2b24] bg-[#111814] hover:bg-[#151f1a] transition';
    } else {
      lbl1.className = 'cursor-pointer flex items-start gap-3 p-3 rounded-xl border border-emerald-500/50 bg-emerald-500/15 transition';
      lbl2.className = 'cursor-pointer flex items-start gap-3 p-3 rounded-xl border border-[#1f2b24] bg-[#111814] hover:bg-[#151f1a] transition';
    }
  }

  const txtRegra = document.getElementById('escalaRegraResumoTexto');
  if (txtRegra) {
    const domTxt = escalaDomingosPorMesPadrao === 2
      ? '<strong>2 domingos de folga por mês</strong>'
      : '<strong>no mínimo 1 domingo de folga por mês</strong>';
    txtRegra.innerHTML = `<strong class="text-emerald-400">Legislação Escala 5x2 / CLT:</strong> Cada colaborador recebe <strong>1 folga fixa semanal</strong> (Seg–Sáb) e ${domTxt}, respeitando o descanso semanal remunerado da <strong>escala 5x2</strong> (CF Art. 7º XIII/XV, Art. 67 CLT e Lei 10.101/2000), sem exceder o limite legal de dias consecutivos e sem conflito entre titular e substituto.`;
  }

  renderEscalaCoberturas();
}

const DIAS_SEMANA_COMPLETO = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const DIAS_SEMANA_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function parseLocalISODate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatLocalISODate(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatBRDate(iso) {
  if (!iso) return '-';
  const [y, m, d] = String(iso).split('-');
  return `${d}/${m}/${y}`;
}

function addDaysLocal(dt, days) {
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + days);
}

function addMonthsLocal(dt, months) {
  const targetMonth = dt.getMonth() + months;
  const target = new Date(dt.getFullYear(), targetMonth, dt.getDate());
  // Ajuste para fim de mês (ex: 31/01 + 1 mês -> 28/02)
  if (target.getDate() !== dt.getDate()) {
    target.setDate(0);
  }
  return target;
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function switchEscalaSubtab(tab) {
  const btnMontar = document.getElementById('tabEscalaMontar');
  const btnSalvas = document.getElementById('tabEscalaSalvas');
  const subMontar = document.getElementById('subview-escala-montar');
  const subSalvas = document.getElementById('subview-escala-salvas');

  if (tab === 'montar') {
    if (btnMontar) btnMontar.className = 'px-4 py-2 rounded-xl text-xs font-bold bg-cyan-500 text-black shadow-md transition flex items-center gap-1.5';
    if (btnSalvas) btnSalvas.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-[#141d18] border border-[#233128] text-gray-300 hover:text-white transition flex items-center gap-1.5';
    if (subMontar) subMontar.classList.remove('hidden');
    if (subSalvas) subSalvas.classList.add('hidden');
  } else {
    if (btnSalvas) btnSalvas.className = 'px-4 py-2 rounded-xl text-xs font-bold bg-cyan-500 text-black shadow-md transition flex items-center gap-1.5';
    if (btnMontar) btnMontar.className = 'px-4 py-2 rounded-xl text-xs font-semibold bg-[#141d18] border border-[#233128] text-gray-300 hover:text-white transition flex items-center gap-1.5';
    if (subSalvas) subSalvas.classList.remove('hidden');
    if (subMontar) subMontar.classList.add('hidden');
    renderEscalasSalvasList();
  }
  if (window.lucide) window.lucide.createIcons();
}

function switchEscalaVisTab(tab) {
  escalaVisTabAtual = tab;
  const tabs = [
    { id: 'grade', btn: 'btnEscalaVisGrade', el: 'escalaVisGrade' },
    { id: 'resumo', btn: 'btnEscalaVisResumo', el: 'escalaVisResumo' },
    { id: 'coberturas', btn: 'btnEscalaVisCoberturas', el: 'escalaVisCoberturas' }
  ];
  tabs.forEach(t => {
    const btn = document.getElementById(t.btn);
    const el = document.getElementById(t.el);
    if (t.id === tab) {
      if (btn) btn.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30';
      if (el) el.classList.remove('hidden');
    } else {
      if (btn) btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-400 hover:text-white transition';
      if (el) el.classList.add('hidden');
    }
  });

  const filtrosEl = document.getElementById('escalaGradeFiltros');
  if (filtrosEl) {
    if (tab === 'grade' || tab === 'coberturas') filtrosEl.classList.remove('hidden');
    else filtrosEl.classList.add('hidden');
  }

  if (tab === 'grade') renderEscalaGrade();
  else if (tab === 'resumo') renderEscalaResumoEquipe();
  else if (tab === 'coberturas') renderEscalaCoberturasDiarias();
}

async function loadEscalaData() {
  try {
    const res = await fetch('/api/escala/dados');
    if (res.ok) {
      const data = await res.json();
      escalaColaboradores = Array.isArray(data.colaboradores) ? data.colaboradores : [];
      escalaSalvas = Array.isArray(data.escalasSalvas) ? data.escalasSalvas : [];
      if (Array.isArray(data.funcoes) && data.funcoes.length > 0) {
        escalaFuncoes = [...new Set(data.funcoes.map(f => String(f || '').trim()).filter(Boolean))];
      }
      // Garantir que funções já usadas nos colaboradores estejam sempre na lista
      escalaColaboradores.forEach(c => {
        const f = String(c.funcao || '').trim();
        if (f && !escalaFuncoes.some(x => x.toLowerCase() === f.toLowerCase())) {
          escalaFuncoes.push(f);
        }
      });
    }
  } catch (err) {
    console.error('Erro ao carregar módulo de escala:', err);
  }

  // Se ainda não há colaboradores, cria 2 linhas iniciais para facilitar o preenchimento
  if (escalaColaboradores.length === 0) {
    escalaColaboradores = [
      criarObjetoColaborador('', ''),
      criarObjetoColaborador('', '')
    ];
  }

  // Inicializar data inicial padrão (próxima segunda-feira ou hoje)
  const dtInput = document.getElementById('escalaDataInicio');
  if (dtInput && !dtInput.value) {
    const hoje = new Date();
    const diffSegunda = (8 - hoje.getDay()) % 7;
    const proxSegunda = addDaysLocal(hoje, diffSegunda === 0 ? 0 : diffSegunda);
    dtInput.value = formatLocalISODate(proxSegunda);
  }

  const countEl = document.getElementById('escalaSalvasCount');
  if (countEl) countEl.textContent = escalaSalvas.length;

  popularSeletorEscalaBaseContinuidade(true);
  renderEscalaColaboradores();
  renderEscalaCoberturas();
  atualizarPreviewPeriodoEscala();
  renderEscalasSalvasList();
  if (window.lucide) window.lucide.createIcons();
}

function popularSeletorEscalaBaseContinuidade(sugerirDataInicial = false) {
  const sel = document.getElementById('escalaBaseContinuidadeSelect');
  if (!sel) return;

  const valorAnterior = sel.value;
  const ordenadas = [...(escalaSalvas || [])]
    .filter(e => e && e.dataFim && Array.isArray(e.dias) && e.dias.length > 0)
    .sort((a, b) => String(b.dataFim || '').localeCompare(String(a.dataFim || '')));

  sel.innerHTML = `<option value="">Sem escala base (iniciar do zero)</option>` +
    ordenadas.map(e => `<option value="${e.id}">${escapeHtmlAttr(e.titulo)} [até ${formatBRDate(e.dataFim)}]</option>`).join('');

  if (valorAnterior && ordenadas.some(e => e.id === valorAnterior)) {
    sel.value = valorAnterior;
  } else if (ordenadas.length > 0) {
    sel.value = ordenadas[0].id;
  }

  onEscalaBaseContinuidadeChange(sugerirDataInicial);
}

function onEscalaBaseContinuidadeChange(sugerirDataInicial = true) {
  const sel = document.getElementById('escalaBaseContinuidadeSelect');
  const infoEl = document.getElementById('escalaBaseContinuidadeInfo');
  const btnVer = document.getElementById('btnVerEditarEscalaBase');
  const dtInput = document.getElementById('escalaDataInicio');

  const baseId = sel ? sel.value : '';
  const escalaBase = (escalaSalvas || []).find(e => e.id === baseId);

  if (!escalaBase) {
    if (btnVer) btnVer.classList.add('hidden');
    if (infoEl) {
      infoEl.innerHTML = 'Nenhuma escala base selecionada — a escala será gerada iniciando um novo ciclo do zero.';
    }
    if (sugerirDataInicial && dtInput && !dtInput.value) {
      const hoje = new Date();
      const diffSegunda = (8 - hoje.getDay()) % 7;
      const proxSegunda = addDaysLocal(hoje, diffSegunda === 0 ? 0 : diffSegunda);
      dtInput.value = formatLocalISODate(proxSegunda);
      atualizarPreviewPeriodoEscala();
    }
    return;
  }

  if (btnVer) btnVer.classList.remove('hidden');

  const diaSeguinte = formatLocalISODate(addDaysLocal(parseLocalISODate(escalaBase.dataFim), 1));
  if (sugerirDataInicial && dtInput) {
    dtInput.value = diaSeguinte;
    atualizarPreviewPeriodoEscala();
  }

  // Resumo dos domingos da escala base
  const ultDom = [...(escalaBase.dias || [])].reverse().find(d => d.diaSemana === 0);
  const qtdFolgouUltDom = ultDom
    ? Object.values(ultDom.statusPorColaborador || {}).filter(c => c && (c.tipo === 'FOLGA_DOMINGO' || c.tipo === 'FOLGA_FIXA')).length
    : 0;

  if (infoEl) {
    infoEl.innerHTML = `Usando <strong>${escapeHtmlAttr(escalaBase.titulo)}</strong> (${formatBRDate(escalaBase.dataInicio)} a ${formatBRDate(escalaBase.dataFim)}). Continuidade sugerida a partir de <strong class="text-cyan-300">${formatBRDate(diaSeguinte)}</strong> — quem trabalhou em <strong>${ultDom ? formatBRDate(ultDom.data) : 'último domingo'}</strong> terá folga prevista no próximo domingo, e os ${qtdFolgouUltDom} que folgaram intercalam para o seguinte.`;
  }
}

function visualizarEscalaBaseSelecionada() {
  const sel = document.getElementById('escalaBaseContinuidadeSelect');
  if (!sel || !sel.value) return;
  carregarEscalaSalva(sel.value);
}

function normNomeEscala(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function extrairContextoHistoricoBase(escalaBase, dataInicioNova, colaboradores) {
  if (!escalaBase || !Array.isArray(escalaBase.dias) || escalaBase.dias.length === 0) return null;

  const diasOrdenados = [...escalaBase.dias]
    .filter(d => d.data < dataInicioNova)
    .sort((a, b) => a.data.localeCompare(b.data));

  if (diasOrdenados.length === 0) return null;

  const baseResumo = Array.isArray(escalaBase.resumoColaboradores) ? escalaBase.resumoColaboradores : [];
  const porColId = {};

  const ultimoDiaBase = diasOrdenados[diasOrdenados.length - 1];
  const gapDias = Math.round((parseLocalISODate(dataInicioNova) - parseLocalISODate(ultimoDiaBase.data)) / (1000 * 60 * 60 * 24)) - 1;

  // Último domingo registrado na escala base
  const ultimoDomingoBase = [...diasOrdenados].reverse().find(d => d.diaSemana === 0);

  colaboradores.forEach(col => {
    // Localizar o colaborador correspondente na escala base (por id, chapa ou nome normalizado)
    const match = baseResumo.find(b =>
      b.id === col.id ||
      (col.chapa && b.chapa && String(col.chapa).trim() === String(b.chapa).trim()) ||
      (normNomeEscala(b.nome) && normNomeEscala(b.nome) === normNomeEscala(col.nome))
    );
    if (!match) return;

    // 1. Dias consecutivos trabalhados terminando na véspera da nova escala (apenas se contígua, gapDias === 0)
    let streakInicial = 0;
    if (gapDias === 0) {
      for (let i = diasOrdenados.length - 1; i >= 0; i--) {
        const cell = diasOrdenados[i].statusPorColaborador && diasOrdenados[i].statusPorColaborador[match.id];
        const ehFolga = cell && (cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA');
        if (ehFolga) break;
        streakInicial++;
      }
    }

    // 2. Último domingo em que folgou na escala base
    let ultimoDomingoFolgaISO = null;
    for (let i = diasOrdenados.length - 1; i >= 0; i--) {
      const d = diasOrdenados[i];
      if (d.diaSemana !== 0) continue;
      const cell = d.statusPorColaborador && d.statusPorColaborador[match.id];
      if (cell && (cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA')) {
        ultimoDomingoFolgaISO = d.data;
        break;
      }
    }

    // 3. Verificar se folgou exatamente no último domingo da escala base
    let folgouUltimoDomingoBase = false;
    if (ultimoDomingoBase) {
      const cellDom = ultimoDomingoBase.statusPorColaborador && ultimoDomingoBase.statusPorColaborador[match.id];
      folgouUltimoDomingoBase = Boolean(cellDom && (cellDom.tipo === 'FOLGA_DOMINGO' || cellDom.tipo === 'FOLGA_FIXA'));
    }

    porColId[col.id] = {
      baseColId: match.id,
      streakInicial,
      ultimoDomingoFolgaISO,
      folgouUltimoDomingoBase,
      ultimoDomingoBaseISO: ultimoDomingoBase ? ultimoDomingoBase.data : null
    };
  });

  return {
    escalaBaseId: escalaBase.id,
    escalaBaseTitulo: escalaBase.titulo,
    dataFimBase: ultimoDiaBase.data,
    gapDias,
    porColId
  };
}

function criarObjetoColaborador(nome = '', funcao = '', chapa = '') {
  return {
    id: 'col_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    chapa,
    nome,
    funcao,
    folgaFixaPreferencial: 'auto', // 'auto' ou 1..6 (Seg..Sáb)
    regraDomingo: 'padrao', // 'padrao' (segue checkbox da escala: 2 ou 1 dom/mês), '2' ou '1'
    cobertoPorId: ''
  };
}

function adicionarColaboradorEscala() {
  escalaColaboradores.push(criarObjetoColaborador('', ''));
  renderEscalaColaboradores();
  renderEscalaCoberturas();
  // Focar no campo nome do novo colaborador adicionado
  const last = escalaColaboradores[escalaColaboradores.length - 1];
  const input = document.getElementById('escala_nome_' + last.id);
  if (input) input.focus();
}

function removerColaboradorEscala(id) {
  const col = escalaColaboradores.find(c => c.id === id);
  if (!col) return;

  if ((col.nome && col.nome.trim()) || (col.funcao && col.funcao.trim())) {
    const ok = confirm(`Deseja realmente remover o colaborador "${col.nome || 'Sem nome'}" (${col.funcao || 'Sem função'}) da lista da escala?`);
    if (!ok) return;
  }

  escalaColaboradores = escalaColaboradores.filter(c => c.id !== id);
  // Limpar referências de cobertura apontando para o colaborador removido
  escalaColaboradores.forEach(c => {
    if (c.cobertoPorId === id) c.cobertoPorId = '';
  });

  if (escalaColaboradores.length === 0) {
    escalaColaboradores.push(criarObjetoColaborador('', ''));
  }

  renderEscalaColaboradores();
  renderEscalaCoberturas();
}

function atualizarColaboradorEscala(id, campo, valor) {
  const col = escalaColaboradores.find(c => c.id === id);
  if (!col) return;
  col[campo] = valor;

  // Atualiza a Etapa 2 (coberturas) sem recriar os inputs da Etapa 1 (evita perder foco ao digitar)
  if (campo === 'nome' || campo === 'funcao') {
    const validos = escalaColaboradores.filter(c => c.nome && c.nome.trim()).length;
    const lbl = document.getElementById('escalaTotalColabsLabel');
    if (lbl) lbl.textContent = `${validos} colaborador(es) preenchido(s) de ${escalaColaboradores.length} linha(s)`;
    renderEscalaCoberturas();
  } else if (campo === 'cobertoPorId' || campo === 'folgaFixaPreferencial' || campo === 'regraDomingo') {
    renderEscalaCoberturas();
  }
}

function onFuncaoColabChange(colId, valor) {
  if (valor === '__NOVA_FUNCAO__') {
    openModalFuncoesEscala(colId);
    return;
  }
  atualizarColaboradorEscala(colId, 'funcao', valor);
}

function openModalFuncoesEscala(colIdOpcional = null) {
  escalaFuncaoAlvoColId = colIdOpcional;
  const modal = document.getElementById('modalGerenciarFuncoesEscala');
  if (!modal) return;
  const input = document.getElementById('inputNovaFuncaoEscala');
  if (input) input.value = '';
  renderModalFuncoesEscala();
  modal.classList.remove('hidden');
  if (input) setTimeout(() => input.focus(), 50);
  if (window.lucide) window.lucide.createIcons();
}

function closeModalFuncoesEscala() {
  escalaFuncaoAlvoColId = null;
  const modal = document.getElementById('modalGerenciarFuncoesEscala');
  if (modal) modal.classList.add('hidden');
  renderEscalaColaboradores();
}

function renderModalFuncoesEscala() {
  const listaEl = document.getElementById('escalaFuncoesLista');
  const countEl = document.getElementById('escalaFuncoesCountBadge');
  if (!listaEl) return;

  const ordenadas = [...escalaFuncoes].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (countEl) countEl.textContent = `${ordenadas.length} função(ões)`;

  if (ordenadas.length === 0) {
    listaEl.innerHTML = `<span class="text-xs text-gray-500">Nenhuma função cadastrada.</span>`;
    return;
  }

  listaEl.innerHTML = ordenadas.map(f => `
    <span class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#131d17] border border-[#223228] text-xs text-gray-200 font-medium">
      <span>${escapeHtmlAttr(f)}</span>
      <button type="button" onclick="removerFuncaoEscala('${escapeHtmlAttr(f).replace(/'/g, "\\'")}')" title="Remover função" class="text-gray-500 hover:text-red-400 transition">
        <i data-lucide="x" class="w-3.5 h-3.5"></i>
      </button>
    </span>
  `).join('');

  if (window.lucide) window.lucide.createIcons();
}

async function salvarFuncoesEscalaNoServidor() {
  try {
    await fetch('/api/escala/funcoes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ funcoes: escalaFuncoes })
    });
  } catch (err) {
    console.warn('Erro ao salvar funções no servidor:', err);
  }
}

async function adicionarNovaFuncaoEscala(e) {
  if (e) e.preventDefault();
  const input = document.getElementById('inputNovaFuncaoEscala');
  const nova = (input?.value || '').trim();
  if (!nova) return;

  const jaExiste = escalaFuncoes.find(f => f.toLowerCase() === nova.toLowerCase());
  const nomeFinal = jaExiste || nova;

  if (!jaExiste) {
    escalaFuncoes.push(nova);
    await salvarFuncoesEscalaNoServidor();
  }

  // Se o modal foi aberto a partir da linha de um colaborador, já seleciona a nova função para ele e fecha
  if (escalaFuncaoAlvoColId) {
    atualizarColaboradorEscala(escalaFuncaoAlvoColId, 'funcao', nomeFinal);
    closeModalFuncoesEscala();
    return;
  }

  if (input) {
    input.value = '';
    input.focus();
  }
  renderModalFuncoesEscala();
  renderEscalaColaboradores();
}

async function removerFuncaoEscala(nomeFuncao) {
  const emUso = escalaColaboradores.filter(c => String(c.funcao || '').toLowerCase() === String(nomeFuncao || '').toLowerCase()).length;
  const avisoUso = emUso > 0 ? `\n\nAtenção: ${emUso} colaborador(es) usam esta função atualmente.` : '';
  const ok = confirm(`Deseja remover a função/cargo "${nomeFuncao}" da lista?${avisoUso}`);
  if (!ok) return;

  escalaFuncoes = escalaFuncoes.filter(f => f.toLowerCase() !== String(nomeFuncao || '').toLowerCase());
  await salvarFuncoesEscalaNoServidor();
  renderModalFuncoesEscala();
  renderEscalaColaboradores();
}

function renderEscalaColaboradores() {
  const tbody = document.getElementById('escalaColaboradoresBody');
  if (!tbody) return;

  const validos = escalaColaboradores.filter(c => c.nome && c.nome.trim()).length;
  const lbl = document.getElementById('escalaTotalColabsLabel');
  if (lbl) lbl.textContent = `${validos} colaborador(es) preenchido(s) de ${escalaColaboradores.length} linha(s)`;

  const funcoesOrdenadas = [...escalaFuncoes].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  tbody.innerHTML = escalaColaboradores.map((c, idx) => {
    const fAtual = String(c.funcao || '').trim();
    const listaParaCol = (fAtual && !funcoesOrdenadas.some(x => x.toLowerCase() === fAtual.toLowerCase()))
      ? [fAtual, ...funcoesOrdenadas]
      : funcoesOrdenadas;

    const opcoesFuncoes = listaParaCol.map(f =>
      `<option value="${escapeHtmlAttr(f)}" ${f.toLowerCase() === fAtual.toLowerCase() ? 'selected' : ''}>${escapeHtmlAttr(f)}</option>`
    ).join('');

    return `
    <tr class="hover:bg-[#111915] transition-colors">
      <td class="py-2 px-3 text-center text-gray-500 font-bold">${idx + 1}</td>
      <td class="py-2 px-3">
        <input type="text" id="escala_chapa_${c.id}" value="${escapeHtmlAttr(c.chapa || '')}"
          oninput="atualizarColaboradorEscala('${c.id}', 'chapa', this.value)"
          placeholder="Ex: 02448"
          class="w-full bg-[#121915] border border-[#1f2b24] rounded-lg px-2 py-1.5 text-xs text-gray-300 font-mono placeholder-gray-600 focus:outline-none focus:border-cyan-500">
      </td>
      <td class="py-2 px-3">
        <input type="text" id="escala_nome_${c.id}" value="${escapeHtmlAttr(c.nome)}"
          oninput="atualizarColaboradorEscala('${c.id}', 'nome', this.value)"
          placeholder="Nome completo do colaborador"
          class="w-full bg-[#121915] border border-[#1f2b24] rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500">
      </td>
      <td class="py-2 px-3">
        <select id="escala_funcao_${c.id}" onchange="onFuncaoColabChange('${c.id}', this.value)"
          class="w-full bg-[#121915] border border-[#1f2b24] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500 cursor-pointer">
          <option value="">-- Selecione a função --</option>
          ${opcoesFuncoes}
          <option value="__NOVA_FUNCAO__" class="text-cyan-400 font-bold">➕ Acrescentar nova função/cargo...</option>
        </select>
      </td>
      <td class="py-2 px-3">
        <select onchange="atualizarColaboradorEscala('${c.id}', 'folgaFixaPreferencial', this.value)"
          class="w-full bg-[#121915] border border-[#1f2b24] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500 cursor-pointer">
          <option value="auto" ${c.folgaFixaPreferencial === 'auto' || !c.folgaFixaPreferencial ? 'selected' : ''}>Automático (Recomendado)</option>
          <option value="1" ${String(c.folgaFixaPreferencial) === '1' ? 'selected' : ''}>Segunda-feira</option>
          <option value="2" ${String(c.folgaFixaPreferencial) === '2' ? 'selected' : ''}>Terça-feira</option>
          <option value="3" ${String(c.folgaFixaPreferencial) === '3' ? 'selected' : ''}>Quarta-feira</option>
          <option value="4" ${String(c.folgaFixaPreferencial) === '4' ? 'selected' : ''}>Quinta-feira</option>
          <option value="5" ${String(c.folgaFixaPreferencial) === '5' ? 'selected' : ''}>Sexta-feira</option>
          <option value="6" ${String(c.folgaFixaPreferencial) === '6' ? 'selected' : ''}>Sábado</option>
        </select>
      </td>
      <td class="py-2 px-3">
        <select onchange="atualizarColaboradorEscala('${c.id}', 'regraDomingo', this.value)"
          class="w-full bg-[#121915] border border-[#1f2b24] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500 cursor-pointer">
          <option value="padrao" ${!c.regraDomingo || c.regraDomingo === 'padrao' || c.regraDomingo === 'mensal' ? 'selected' : ''}>Seguir regra da escala (Padrão)</option>
          <option value="2" ${c.regraDomingo === '2' || c.regraDomingo === 'quinzenal' ? 'selected' : ''}>Fixar 2 Domingos/mês (Quinzenal)</option>
          <option value="1" ${c.regraDomingo === '1' ? 'selected' : ''}>Fixar 1 Domingo/mês (Mínimo CLT)</option>
        </select>
      </td>
      <td class="py-2 px-3 text-center">
        <button type="button" onclick="removerColaboradorEscala('${c.id}')" title="Remover colaborador"
          class="p-1.5 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition">
          <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
      </td>
    </tr>
  `;
  }).join('');

  if (window.lucide) window.lucide.createIcons();
}

function renderEscalaCoberturas() {
  const grid = document.getElementById('escalaCoberturaGrid');
  const resumoEl = document.getElementById('escalaCoberturaStatusResumo');
  const avisosEl = document.getElementById('escalaCoberturaAvisos');
  if (!grid) return;

  const validos = escalaColaboradores.filter(c => c.nome && c.nome.trim());
  if (validos.length === 0) {
    grid.innerHTML = `<div class="col-span-full py-6 text-center text-xs text-gray-500 bg-[#0b100d] border border-dashed border-[#1e2a22] rounded-xl">Preencha os nomes dos colaboradores na Etapa 1 para configurar quem cobre a folga de quem.</div>`;
    if (resumoEl) resumoEl.textContent = 'Aguardando colaboradores';
    if (avisosEl) avisosEl.classList.add('hidden');
    return;
  }

  // Contar quantos colegas cada colaborador está cobrindo
  const cargaCobridor = {};
  let totalConfigurados = 0;
  validos.forEach(c => {
    if (c.cobertoPorId && validos.some(v => v.id === c.cobertoPorId && v.id !== c.id)) {
      cargaCobridor[c.cobertoPorId] = (cargaCobridor[c.cobertoPorId] || 0) + 1;
      totalConfigurados++;
    }
  });

  if (resumoEl) {
    resumoEl.textContent = `${totalConfigurados} de ${validos.length} colaboradores com cobertura definida`;
  }

  grid.innerHTML = validos.map(c => {
    const opcoes = validos
      .filter(outro => outro.id !== c.id)
      .map(outro => {
        const qtdCobre = cargaCobridor[outro.id] || 0;
        const badgeCarga = qtdCobre > 0 ? ` [cobre ${qtdCobre}]` : '';
        return `<option value="${outro.id}" ${c.cobertoPorId === outro.id ? 'selected' : ''}>${escapeHtmlAttr(outro.nome)} (${escapeHtmlAttr(outro.funcao || 'Sem função')})${badgeCarga}</option>`;
      })
      .join('');

    const minhaCarga = cargaCobridor[c.id] || 0;

    return `
      <div class="bg-[#111814] border border-[#1d2a23] rounded-xl p-3.5 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-bold text-white truncate">${escapeHtmlAttr(c.nome)}</div>
            <div class="text-[10px] text-cyan-400 font-semibold truncate">${escapeHtmlAttr(c.funcao || 'Função não informada')}</div>
          </div>
          ${minhaCarga > 0 ? `<span class="shrink-0 text-[10px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">Cobre ${minhaCarga}</span>` : ''}
        </div>

        <div>
          <label class="block text-[10px] text-gray-400 font-semibold uppercase mb-1">Quem cobre a folga de ${escapeHtmlAttr(c.nome.split(' ')[0])}?</label>
          <select onchange="atualizarColaboradorEscala('${c.id}', 'cobertoPorId', this.value)"
            class="w-full bg-[#0b100d] border border-[#223027] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500 cursor-pointer">
            <option value="">-- Sem substituto fixo / Equipe absorve --</option>
            ${opcoes}
          </select>
        </div>
      </div>
    `;
  }).join('');

  // Avisos proativos e sugestões de correção considerando a Escala 5x2
  const avisos = [];
  const domAlvoGlobal = escalaDomingosPorMesPadrao === 1 ? 1 : 2;
  const maxCoberturasDomingo = domAlvoGlobal === 2 ? 1 : 3;

  Object.keys(cargaCobridor).forEach(subId => {
    const qtd = cargaCobridor[subId];
    const sub = validos.find(v => v.id === subId);
    if (!sub) return;
    if (qtd > 5) {
      avisos.push(`⚠️ <strong>Sugestão (Escala 5x2):</strong> <strong>${escapeHtmlAttr(sub.nome)}</strong> está cobrindo <strong>${qtd} colaboradores</strong>. Na semana (Seg–Sáb) há apenas 6 dias e ${escapeHtmlAttr(sub.nome)} também possui 1 folga fixa semanal. Redistribua parte dessas coberturas para outro colega (máximo de <strong>5 coberturas</strong> na semana).`);
    } else if (qtd > maxCoberturasDomingo) {
      avisos.push(`ℹ️ <strong>Sugestão (Escala 5x2):</strong> <strong>${escapeHtmlAttr(sub.nome)}</strong> está cobrindo <strong>${qtd} colaboradores</strong>. Na escala 5x2 com <strong>${domAlvoGlobal} domingo(s) de folga/mês</strong> (ciclo de 4 domingos), cada folguista consegue cobrir sem sobreposição até <strong>${maxCoberturasDomingo} colega(s)</strong> nos domingos. Sugestão: divida a cobertura com outro colaborador ou selecione "1 Domingo de folga por mês" na Etapa 3.`);
    }
  });

  if (avisosEl) {
    if (avisos.length > 0) {
      avisosEl.innerHTML = avisos.map(a => `<div>${a}</div>`).join('');
      avisosEl.classList.remove('hidden');
    } else {
      avisosEl.classList.add('hidden');
    }
  }
}

function onPeriodoEscalaPresetChange() {
  const preset = document.getElementById('escalaPeriodoPreset')?.value;
  const blocoCustom = document.getElementById('blocoEscalaSemanasCustom');
  if (blocoCustom) {
    if (preset === 'custom') blocoCustom.classList.remove('hidden');
    else blocoCustom.classList.add('hidden');
  }
  atualizarPreviewPeriodoEscala();
}

function calcularIntervaloPeriodoEscala() {
  const dtStr = document.getElementById('escalaDataInicio')?.value;
  const preset = document.getElementById('escalaPeriodoPreset')?.value || '1m';
  const customWeeks = Math.max(1, Math.min(26, parseInt(document.getElementById('escalaSemanasCustom')?.value || '4', 10)));

  const start = dtStr ? parseLocalISODate(dtStr) : new Date();
  let end;
  let labelPeriodo = '';

  if (preset === '1w') {
    end = addDaysLocal(start, 6);
    labelPeriodo = '1 Semana';
  } else if (preset === '2w') {
    end = addDaysLocal(start, 13);
    labelPeriodo = '2 Semanas';
  } else if (preset === '3w') {
    end = addDaysLocal(start, 20);
    labelPeriodo = '3 Semanas';
  } else if (preset.endsWith('m')) {
    const meses = parseInt(preset.replace('m', ''), 10) || 1;
    end = addDaysLocal(addMonthsLocal(start, meses), -1);
    labelPeriodo = meses === 1 ? '1 Mês' : `${meses} Meses`;
  } else {
    end = addDaysLocal(start, customWeeks * 7 - 1);
    labelPeriodo = `${customWeeks} Semana${customWeeks > 1 ? 's' : ''}`;
  }

  const totalDias = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
  return {
    dataInicio: formatLocalISODate(start),
    dataFim: formatLocalISODate(end),
    totalDias,
    labelPeriodo
  };
}

function atualizarPreviewPeriodoEscala() {
  const info = calcularIntervaloPeriodoEscala();
  const el = document.getElementById('escalaPeriodoPreviewText');
  if (el) {
    el.textContent = `${formatBRDate(info.dataInicio)} até ${formatBRDate(info.dataFim)} (${info.totalDias} dias)`;
  }
}

async function salvarColaboradoresEscala(mostrarAlerta = true) {
  const validos = escalaColaboradores.filter(c => (c.nome && c.nome.trim()) || (c.funcao && c.funcao.trim()));
  try {
    const res = await fetch('/api/escala/colaboradores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colaboradores: validos, funcoes: escalaFuncoes })
    });
    if (!res.ok) throw new Error('Falha ao salvar equipe');
    if (mostrarAlerta) alert(`Equipe salva com sucesso (${validos.length} colaboradores)!`);
  } catch (err) {
    console.error(err);
    if (mostrarAlerta) alert('Erro ao salvar equipe no servidor.');
  }
}

// =============================================================
// MOTOR INTELIGENTE DE GERAÇÃO DE ESCALA 5x2 (CLT)
// - Continuidade a partir de escalas pré-existentes (dias trabalhados + último domingo)
// - 2 folgas obrigatórias por semana (Segunda a Domingo — Escala 5x2)
// - Intercalação automática de domingos (quem folgou num domingo trabalha no seguinte e folga no próximo)
// - Máximo 6 dias consecutivos trabalhados (Art. 67 CLT / OJ 410 TST), inclusive na virada
// - Alocação sem conflitos de cobertura ("quem cobre quem")
// =============================================================
function construirEscalaCLTAlgoritmo(colaboradores, dataInicio, dataFim, titulo, labelPeriodo, domingosPorMesPadrao = 2, contextoBase = null) {
  const domPadrao = domingosPorMesPadrao === 1 ? 1 : 2;
  const histPorCol = (contextoBase && contextoBase.porColId) ? contextoBase.porColId : {};
  function getDomingosMetaCol(col) {
    if (col.regraDomingo === '2' || col.regraDomingo === 'quinzenal') return 2;
    if (col.regraDomingo === '1') return 1;
    return domPadrao;
  }
  // 1. Construir grafo de conflitos a partir de "quem cobre quem"
  const adj = {};
  const cobreLista = {};
  colaboradores.forEach(c => {
    adj[c.id] = new Set();
    cobreLista[c.id] = [];
  });

  const idsValidos = new Set(colaboradores.map(c => c.id));
  colaboradores.forEach(c => {
    if (c.cobertoPorId && idsValidos.has(c.cobertoPorId) && c.cobertoPorId !== c.id) {
      adj[c.id].add(c.cobertoPorId);
      adj[c.cobertoPorId].add(c.id);
      cobreLista[c.cobertoPorId].push(c.id);
    }
  });

  // Dois titulares cobertos pelo MESMO folguista não podem folgar no mesmo dia
  Object.keys(cobreLista).forEach(subId => {
    const titulares = cobreLista[subId];
    for (let i = 0; i < titulares.length; i++) {
      for (let j = i + 1; j < titulares.length; j++) {
        adj[titulares[i]].add(titulares[j]);
        adj[titulares[j]].add(titulares[i]);
      }
    }
  });

  // 2. Alocar Folga Fixa Semanal (Seg=1 .. Sáb=6) com Backtracking + Balanceamento por Função
  const folgaFixaMap = {};
  const manuais = [];
  const automaticos = [];

  colaboradores.forEach(c => {
    const pref = Number(c.folgaFixaPreferencial);
    if (pref >= 1 && pref <= 6) {
      folgaFixaMap[c.id] = pref;
      manuais.push(c);
    } else {
      automaticos.push(c);
    }
  });

  // Ordenar automáticos por maior grau de conflito (DSATUR)
  automaticos.sort((a, b) => adj[b.id].size - adj[a.id].size);

  const diasUteis = [1, 2, 3, 4, 5, 6]; // Segunda a Sábado
  const colById = {};
  colaboradores.forEach(c => { colById[c.id] = c; });

  function contarUsoDia(dia, funcao) {
    let total = 0;
    let mesmaFuncao = 0;
    const fNorm = String(funcao || '').trim().toLowerCase();
    Object.keys(folgaFixaMap).forEach(cid => {
      if (folgaFixaMap[cid] === dia) {
        total++;
        if (fNorm && String(colById[cid]?.funcao || '').trim().toLowerCase() === fNorm) {
          mesmaFuncao++;
        }
      }
    });
    return { total, mesmaFuncao };
  }

  function contarConflitosDia(colId, dia) {
    let conflitos = 0;
    adj[colId].forEach(vizId => {
      if (folgaFixaMap[vizId] === dia) conflitos++;
    });
    return conflitos;
  }

  // Tentativa exata via Backtracking (com limite de passos para rapidez)
  let steps = 0;
  const MAX_STEPS = 12000;
  function solveFixaBacktrack(idx) {
    if (idx === automaticos.length) return true;
    if (++steps > MAX_STEPS) return false;

    const col = automaticos[idx];
    const candidatos = diasUteis
      .filter(d => contarConflitosDia(col.id, d) === 0)
      .sort((a, b) => {
        const ua = contarUsoDia(a, col.funcao);
        const ub = contarUsoDia(b, col.funcao);
        if (ua.mesmaFuncao !== ub.mesmaFuncao) return ua.mesmaFuncao - ub.mesmaFuncao;
        return ua.total - ub.total;
      });

    for (const d of candidatos) {
      folgaFixaMap[col.id] = d;
      if (solveFixaBacktrack(idx + 1)) return true;
      delete folgaFixaMap[col.id];
    }
    return false;
  }

  const achouExato = solveFixaBacktrack(0);
  if (!achouExato) {
    // Fallback guloso minimizando conflitos quando a restrição for matematicamente impossível (> 6 pessoas num mesmo grupo)
    automaticos.forEach(c => { delete folgaFixaMap[c.id]; });
    automaticos.forEach(col => {
      const ordenados = [...diasUteis].sort((a, b) => {
        const ca = contarConflitosDia(col.id, a);
        const cb = contarConflitosDia(col.id, b);
        if (ca !== cb) return ca - cb;
        const ua = contarUsoDia(a, col.funcao);
        const ub = contarUsoDia(b, col.funcao);
        if (ua.mesmaFuncao !== ub.mesmaFuncao) return ua.mesmaFuncao - ub.mesmaFuncao;
        return ua.total - ub.total;
      });
      folgaFixaMap[col.id] = ordenados[0];
    });
  }

  // 3. Gerar lista de todos os dias do período
  const startDt = parseLocalISODate(dataInicio);
  const endDt = parseLocalISODate(dataFim);
  const todosDias = [];
  for (let dt = new Date(startDt); dt <= endDt; dt = addDaysLocal(dt, 1)) {
    const iso = formatLocalISODate(dt);
    todosDias.push({
      data: iso,
      diaSemana: dt.getDay(),
      mesAno: iso.slice(0, 7)
    });
  }

  // 4. Alocar Domingos de Folga (Intercalando automaticamente a partir do último domingo da escala base!)
  const domingosTodos = todosDias
    .map((d, idxDia) => ({ ...d, idxDia }))
    .filter(d => d.diaSemana === 0)
    .map((d, idxDom) => ({ ...d, idxDom }));

  const domingosPorMes = {};
  domingosTodos.forEach(d => {
    if (!domingosPorMes[d.mesAno]) domingosPorMes[d.mesAno] = [];
    domingosPorMes[d.mesAno].push(d);
  });

  // Mapa: dataISO -> Set(colId) folgando nesse domingo
  const folgasDomingoPorData = {};
  domingosTodos.forEach(d => { folgasDomingoPorData[d.data] = new Set(); });

  // Inicializar ultimoDomingoAlocadoIdx com base no histórico real da escala pré-existente!
  const ultimoDomingoAlocadoIdx = {};
  const paridadeIntercaladaBase = {}; // 0 = folga nos domingos pares (0,2,4...), 1 = folga nos ímpares (1,3,5...)
  const primeiroDomPeriodoDt = domingosTodos.length > 0 ? parseLocalISODate(domingosTodos[0].data) : null;

  colaboradores.forEach(c => {
    const hist = histPorCol[c.id];
    if (hist && hist.ultimoDomingoFolgaISO && primeiroDomPeriodoDt) {
      const diffDias = Math.round((primeiroDomPeriodoDt - parseLocalISODate(hist.ultimoDomingoFolgaISO)) / (1000 * 60 * 60 * 24));
      const diffSemanas = Math.round(diffDias / 7);
      // Ex: folgou 03/01 e próximo dom é 10/01 -> diffSemanas = 1 -> ultimoDomingoAlocadoIdx = -1 -> próximo previsto = idxDom 1 (17/01)
      // Ex: folgou 27/12 e próximo dom é 10/01 -> diffSemanas = 2 -> ultimoDomingoAlocadoIdx = -2 -> próximo previsto = idxDom 0 (10/01)
      ultimoDomingoAlocadoIdx[c.id] = -Math.max(1, diffSemanas);
      paridadeIntercaladaBase[c.id] = ((diffSemanas % 2) === 0) ? 0 : 1;
    } else if (hist && hist.ultimoDomingoBaseISO && primeiroDomPeriodoDt) {
      // Estava na escala base mas não folgou em nenhum domingo dela -> prioridade máxima no 1º domingo (paridade 0)
      ultimoDomingoAlocadoIdx[c.id] = -4;
      paridadeIntercaladaBase[c.id] = 0;
    } else {
      ultimoDomingoAlocadoIdx[c.id] = -10;
      paridadeIntercaladaBase[c.id] = null;
    }
  });

  const mesesOrdenados = Object.keys(domingosPorMes).sort();
  const totalDomingosPeriodo = domingosTodos.length;

  // 4A. Alocação contínua intercalada (domingo sim / domingo não) para colaboradores com regra de 2 domingos/mês
  const cols2Dom = [...colaboradores]
    .filter(c => getDomingosMetaCol(c) >= 2)
    .sort((a, b) => {
      // Quem tem histórico de domingo na escala base primeiro, depois maior grau de conflito
      const ha = paridadeIntercaladaBase[a.id] !== null ? 1 : 0;
      const hb = paridadeIntercaladaBase[b.id] !== null ? 1 : 0;
      if (ha !== hb) return hb - ha;
      return adj[b.id].size - adj[a.id].size;
    });

  cols2Dom.forEach(col => {
    if (domingosTodos.length === 0) return;

    // Testar paridade 0 (domingos 0, 2, 4...) vs paridade 1 (domingos 1, 3, 5...)
    const opcoesParidade = [0, 1].map(par => {
      const domsPar = domingosTodos.filter(d => (d.idxDom % 2) === par);
      let conflitos = 0;
      let mesmaFuncao = 0;
      let cargaTotal = 0;
      const fNorm = String(col.funcao || '').trim().toLowerCase();

      domsPar.forEach(d => {
        adj[col.id].forEach(vizId => {
          if (folgasDomingoPorData[d.data].has(vizId)) conflitos++;
        });
        folgasDomingoPorData[d.data].forEach(cid => {
          if (fNorm && String(colById[cid]?.funcao || '').trim().toLowerCase() === fNorm) {
            mesmaFuncao++;
          }
        });
        cargaTotal += folgasDomingoPorData[d.data].size;
      });

      // Respeitar a intercalação histórica da escala base!
      const quebraHistorico = (paridadeIntercaladaBase[col.id] !== null && paridadeIntercaladaBase[col.id] !== par) ? 1 : 0;
      // Também evitar colar no último domingo da escala base (se folgou em 03/01, idxDom 0 seria seguido!)
      const coladoNaBase = (domsPar.length > 0 && (domsPar[0].idxDom - ultimoDomingoAlocadoIdx[col.id]) <= 1) ? 1 : 0;

      return { par, domsPar, conflitos, coladoNaBase, quebraHistorico, mesmaFuncao, cargaTotal };
    });

    opcoesParidade.sort((a, b) => {
      if (a.conflitos !== b.conflitos) return a.conflitos - b.conflitos;
      if (a.coladoNaBase !== b.coladoNaBase) return a.coladoNaBase - b.coladoNaBase;
      if (a.quebraHistorico !== b.quebraHistorico) return a.quebraHistorico - b.quebraHistorico;
      if (a.mesmaFuncao !== b.mesmaFuncao) return a.mesmaFuncao - b.mesmaFuncao;
      return a.cargaTotal - b.cargaTotal;
    });

    const melhorOp = opcoesParidade[0];
    melhorOp.domsPar.forEach(d => {
      folgasDomingoPorData[d.data].add(col.id);
      if (d.idxDom > ultimoDomingoAlocadoIdx[col.id]) {
        ultimoDomingoAlocadoIdx[col.id] = d.idxDom;
      }
    });
  });

  // 4B. Alocação mensal (mínimo 1 domingo/mês) para colaboradores com regra de 1 domingo/mês
  const cols1Dom = [...colaboradores].filter(c => getDomingosMetaCol(c) < 2);
  if (cols1Dom.length > 0) {
    mesesOrdenados.forEach((ym) => {
      const domsMes = domingosPorMes[ym];
      const colsOrdenados = [...cols1Dom].sort((a, b) => {
        const ga = adj[a.id].size;
        const gb = adj[b.id].size;
        if (ga !== gb) return gb - ga;
        return ultimoDomingoAlocadoIdx[a.id] - ultimoDomingoAlocadoIdx[b.id];
      });

      colsOrdenados.forEach(col => {
        let alvoDomingos = 0;
        if (domsMes.length >= 3) {
          alvoDomingos = 1;
        } else if (mesesOrdenados.length === 1) {
          // Período curto (1-2 semanas): só folga se não folgou no último domingo da escala base
          if (domsMes[0].idxDom - ultimoDomingoAlocadoIdx[col.id] >= 2) alvoDomingos = 1;
        } else {
          const primeiroDomIdx = domsMes[0].idxDom;
          if (primeiroDomIdx - ultimoDomingoAlocadoIdx[col.id] >= 3) {
            alvoDomingos = 1;
          }
        }

        const escolhidosNoMes = new Set();
        for (let k = 0; k < alvoDomingos; k++) {
          const candidatos = domsMes.filter(d => !escolhidosNoMes.has(d.data));
          if (candidatos.length === 0) break;

          const scored = candidatos.map(d => {
            let conflitosCobertura = 0;
            adj[col.id].forEach(vizId => {
              if (folgasDomingoPorData[d.data].has(vizId)) conflitosCobertura++;
            });

            const fNorm = String(col.funcao || '').trim().toLowerCase();
            let mesmaFuncao = 0;
            folgasDomingoPorData[d.data].forEach(cid => {
              if (fNorm && String(colById[cid]?.funcao || '').trim().toLowerCase() === fNorm) {
                mesmaFuncao++;
              }
            });

            const totalNoDom = folgasDomingoPorData[d.data].size;
            const distUltimo = d.idxDom - ultimoDomingoAlocadoIdx[col.id];
            const penalidadeSeguido = distUltimo <= 1 ? 10 : 0;

            return { d, conflitosCobertura, penalidadeSeguido, mesmaFuncao, totalNoDom, distUltimo };
          });

          scored.sort((a, b) => {
            if (a.conflitosCobertura !== b.conflitosCobertura) return a.conflitosCobertura - b.conflitosCobertura;
            if (a.penalidadeSeguido !== b.penalidadeSeguido) return a.penalidadeSeguido - b.penalidadeSeguido;
            if (a.mesmaFuncao !== b.mesmaFuncao) return a.mesmaFuncao - b.mesmaFuncao;
            if (a.totalNoDom !== b.totalNoDom) return a.totalNoDom - b.totalNoDom;
            return b.distUltimo - a.distUltimo;
          });

          const melhor = scored[0];
          if (totalDomingosPeriodo <= 2 && melhor.conflitosCobertura > 0) break;

          folgasDomingoPorData[melhor.d.data].add(col.id);
          escolhidosNoMes.add(melhor.d.data);
          if (melhor.d.idxDom > ultimoDomingoAlocadoIdx[col.id]) {
            ultimoDomingoAlocadoIdx[col.id] = melhor.d.idxDom;
          }
        }
      });
    });
  }

  // 5. Alocar 2 Folgas por Semana (Segunda a Domingo — Escala 5x2 Real) respeitando streakInicial da base e coberturas!
  const folgasSemanaPorData = {};
  todosDias.forEach(d => { folgasSemanaPorData[d.data] = new Set(); });

  // Agrupar todosDias em semanas (Segunda a Domingo)
  const semanasGeracao = [];
  let semAtual = [];
  todosDias.forEach((d, idx) => {
    if (idx > 0 && d.diaSemana === 1 && semAtual.length > 0) {
      semanasGeracao.push(semAtual);
      semAtual = [];
    }
    semAtual.push(d);
  });
  if (semAtual.length > 0) semanasGeracao.push(semAtual);

  // Controlar dias consecutivos trabalhados acumulados ao fim de cada semana (iniciando com streakInicial da base!)
  const streakFimSemana = {};
  colaboradores.forEach(c => {
    streakFimSemana[c.id] = (histPorCol[c.id] && histPorCol[c.id].streakInicial) ? histPorCol[c.id].streakInicial : 0;
  });

  semanasGeracao.forEach((diasSem) => {
    const temDomNaSem = diasSem.some(d => d.diaSemana === 0);
    const diasUteisSem = diasSem.filter(d => d.diaSemana !== 0);

    // Ordenar por maior grau de conflito de cobertura para alocar primeiro
    const colsSemOrd = [...colaboradores].sort((a, b) => adj[b.id].size - adj[a.id].size);

    colsSemOrd.forEach(col => {
      const domDaSem = diasSem.find(d => d.diaSemana === 0);
      const folgaNoDom = Boolean(domDaSem && folgasDomingoPorData[domDaSem.data]?.has(col.id));
      const folgaFixaDia = folgaFixaMap[col.id];
      const streakAntes = streakFimSemana[col.id] || 0;

      // Quantas folgas em dias úteis (Seg..Sáb) esta semana precisa para fechar 2 folgas na semana (5x2)?
      let folgasUteisAlvo = 1;
      if (diasSem.length >= 7) {
        folgasUteisAlvo = folgaNoDom ? 1 : 2;
      } else if (diasSem.length >= 5) {
        folgasUteisAlvo = folgaNoDom ? 1 : Math.min(2, diasUteisSem.length);
      } else {
        // Semana parcial curta (< 5 dias): aplica folga fixa se o dia existir na janela
        folgasUteisAlvo = diasUteisSem.some(d => d.diaSemana === folgaFixaDia) ? 1 : 0;
      }

      const escolhidosSem = new Set();

      // 1ª folga útil: folga fixa semanal (se presente e não violar >6 dias seguidos com streakAntes)
      const diaFixoObj = diasUteisSem.find(d => d.diaSemana === folgaFixaDia);
      if (folgasUteisAlvo >= 1 && diaFixoObj) {
        const idxFixo = diasSem.indexOf(diaFixoObj);
        // Se só vai ter 1 folga útil e o dia fixo já estouraria 6 dias consecutivos com streakAntes, desloca apenas nesta 1ª semana
        if (folgasUteisAlvo === 1 && (streakAntes + idxFixo > 6)) {
          const maxIdxSeguro = Math.max(0, 6 - streakAntes);
          const seguro = diasUteisSem
            .filter(d => diasSem.indexOf(d) <= maxIdxSeguro)
            .sort((a, b) => {
              let ca = 0, cb = 0;
              adj[col.id].forEach(v => {
                if (folgasSemanaPorData[a.data].has(v)) ca++;
                if (folgasSemanaPorData[b.data].has(v)) cb++;
              });
              if (ca !== cb) return ca - cb;
              return folgasSemanaPorData[a.data].size - folgasSemanaPorData[b.data].size;
            })[0];
          if (seguro) {
            escolhidosSem.add(seguro.data);
            folgasSemanaPorData[seguro.data].add(col.id);
          }
        } else {
          escolhidosSem.add(diaFixoObj.data);
          folgasSemanaPorData[diaFixoObj.data].add(col.id);
        }
      }

      // Se ainda precisa de folga compensatória (semana 5x2 em que trabalha no domingo -> 2ª folga em Seg..Sáb)
      while (escolhidosSem.size < folgasUteisAlvo) {
        const candidatos = diasUteisSem.filter(d => !escolhidosSem.has(d.data));
        if (candidatos.length === 0) break;

        const avaliados = candidatos.map(cand => {
          // Simular o maior streak de trabalho nesta semana escolhendo 'cand'
          let s = streakAntes;
          let maxS = streakAntes;
          diasSem.forEach(dx => {
            const isF = (dx.diaSemana === 0 && folgaNoDom) || escolhidosSem.has(dx.data) || dx.data === cand.data;
            if (isF) s = 0;
            else {
              s++;
              if (s > maxS) maxS = s;
            }
          });
          // Penalizar se estourar 6 dias consecutivos ou se terminar a semana com streak muito alto (> 4)
          const estoura6 = maxS > 6 ? 100 : 0;
          const streakFinalAlto = s >= 5 ? 20 : 0;

          let conflitos = 0;
          adj[col.id].forEach(v => {
            if (folgasSemanaPorData[cand.data].has(v)) conflitos++;
          });

          const fNorm = String(col.funcao || '').trim().toLowerCase();
          let mesmaFuncao = 0;
          folgasSemanaPorData[cand.data].forEach(cid => {
            if (fNorm && String(colById[cid]?.funcao || '').trim().toLowerCase() === fNorm) mesmaFuncao++;
          });

          const totalNoDia = folgasSemanaPorData[cand.data].size;
          return { cand, estoura6, conflitos, maxS, streakFinalAlto, mesmaFuncao, totalNoDia };
        });

        avaliados.sort((a, b) => {
          if (a.estoura6 !== b.estoura6) return a.estoura6 - b.estoura6;
          if (a.conflitos !== b.conflitos) return a.conflitos - b.conflitos;
          if (a.streakFinalAlto !== b.streakFinalAlto) return a.streakFinalAlto - b.streakFinalAlto;
          if (a.mesmaFuncao !== b.mesmaFuncao) return a.mesmaFuncao - b.mesmaFuncao;
          if (a.totalNoDia !== b.totalNoDia) return a.totalNoDia - b.totalNoDia;
          return a.maxS - b.maxS;
        });

        const melhorCand = avaliados[0].cand;
        escolhidosSem.add(melhorCand.data);
        folgasSemanaPorData[melhorCand.data].add(col.id);
      }

      // Atualizar streakFimSemana para a próxima semana
      let sFinal = streakAntes;
      diasSem.forEach(dx => {
        const isF = (dx.diaSemana === 0 && folgaNoDom) || escolhidosSem.has(dx.data);
        if (isF) sFinal = 0;
        else sFinal++;
      });
      streakFimSemana[col.id] = sFinal;
    });
  });

  // 6. Construir o calendário diário completo + Coberturas + Auditoria CLT (considerando streakInicial da base!)
  const alertasCLT = [];
  let totalConflitosCobertura = 0;
  let totalDomingosDistribuido = 0;

  const statsCol = {};
  colaboradores.forEach(c => {
    const sIni = (histPorCol[c.id] && histPorCol[c.id].streakInicial) ? histPorCol[c.id].streakInicial : 0;
    statsCol[c.id] = {
      consecutivosAtual: sIni,
      maxDiasConsecutivos: sIni,
      totalFolgasFixas: 0,
      totalDomingosFolga: 0,
      datasDomingos: [],
      domingosPorMes: {}
    };
  });

  const diasProcessados = todosDias.map(d => {
    const statusPorColaborador = {};
    const emFolgaIds = new Set();

    // Primeiro marcar quem está de folga no dia
    colaboradores.forEach(c => {
      const st = statsCol[c.id];
      const ehFolgaDomingo = d.diaSemana === 0 && folgasDomingoPorData[d.data]?.has(c.id);
      const ehFolgaSemana = d.diaSemana !== 0 && folgasSemanaPorData[d.data]?.has(c.id);

      if (ehFolgaDomingo) {
        statusPorColaborador[c.id] = { tipo: 'FOLGA_DOMINGO', cobrindoNomes: [], conflito: null };
        emFolgaIds.add(c.id);
        st.consecutivosAtual = 0;
        st.totalDomingosFolga++;
        st.datasDomingos.push(formatBRDate(d.data));
        st.domingosPorMes[d.mesAno] = (st.domingosPorMes[d.mesAno] || 0) + 1;
        totalDomingosDistribuido++;
      } else if (ehFolgaSemana) {
        statusPorColaborador[c.id] = { tipo: 'FOLGA_FIXA', cobrindoNomes: [], conflito: null };
        emFolgaIds.add(c.id);
        st.consecutivosAtual = 0;
        st.totalFolgasFixas++;
      } else {
        statusPorColaborador[c.id] = { tipo: 'TRABALHO', cobrindoNomes: [], conflito: null };
        st.consecutivosAtual++;
        if (st.consecutivosAtual > st.maxDiasConsecutivos) {
          st.maxDiasConsecutivos = st.consecutivosAtual;
        }
      }
    });

    // Agora processar coberturas de quem está de folga hoje
    const folgasDia = [];
    colaboradores.forEach(c => {
      if (!emFolgaIds.has(c.id)) return;
      const cell = statusPorColaborador[c.id];
      const subId = c.cobertoPorId && idsValidos.has(c.cobertoPorId) && c.cobertoPorId !== c.id ? c.cobertoPorId : null;
      const sub = subId ? colById[subId] : null;

      let conflitoMsg = null;
      if (sub) {
        const subCell = statusPorColaborador[sub.id];
        if (emFolgaIds.has(sub.id)) {
          conflitoMsg = `Substituto ${sub.nome} também está de folga`;
          cell.conflito = conflitoMsg;
          subCell.conflito = `Folga coincide com ${c.nome}`;
          totalConflitosCobertura++;
        } else if (subCell.cobrindoNomes.length > 0) {
          conflitoMsg = `${sub.nome} já cobre ${subCell.cobrindoNomes.join(', ')}`;
          cell.conflito = conflitoMsg;
          subCell.cobrindoNomes.push(c.nome);
          subCell.conflito = `Sobrecarga: cobrindo ${subCell.cobrindoNomes.join(' e ')}`;
          totalConflitosCobertura++;
        } else {
          subCell.tipo = 'COBERTURA';
          subCell.cobrindoNomes.push(c.nome);
        }
      }

      folgasDia.push({
        colId: c.id,
        nome: c.nome,
        funcao: c.funcao || '-',
        tipo: cell.tipo,
        cobertoPorId: sub ? sub.id : null,
        cobertoPorNome: sub ? sub.nome : null,
        conflito: conflitoMsg
      });
    });

    return {
      data: d.data,
      diaSemana: d.diaSemana,
      mesAno: d.mesAno,
      statusPorColaborador,
      folgas: folgasDia
    };
  });

  // 7. Montar resumo por colaborador e auditoria final
  let maxDiasConsecutivosGlobal = 0;
  let todosCumpremDomingo = true;
  const mesesCompletos = mesesOrdenados.filter(ym => (domingosPorMes[ym] || []).length >= 3);

  const resumoColaboradores = colaboradores.map(c => {
    const st = statsCol[c.id];
    const metaDom = getDomingosMetaCol(c);
    if (st.maxDiasConsecutivos > maxDiasConsecutivosGlobal) {
      maxDiasConsecutivosGlobal = st.maxDiasConsecutivos;
    }

    let cumpreDomingoMinimo = true;
    mesesCompletos.forEach(ym => {
      const qtd = st.domingosPorMes[ym] || 0;
      if (qtd < 1) {
        cumpreDomingoMinimo = false;
        todosCumpremDomingo = false;
      }
    });

    const sub = c.cobertoPorId && colById[c.cobertoPorId] ? colById[c.cobertoPorId] : null;
    const nomesQueCobre = (cobreLista[c.id] || []).map(tid => colById[tid]?.nome).filter(Boolean);

    return {
      id: c.id,
      chapa: c.chapa || '',
      nome: c.nome,
      funcao: c.funcao || '-',
      regraDomingo: c.regraDomingo || 'padrao',
      metaDomingosMes: metaDom,
      folgaFixaDia: folgaFixaMap[c.id],
      cobertoPorId: sub ? sub.id : null,
      cobertoPorNome: sub ? sub.nome : null,
      cobreNomes: nomesQueCobre,
      totalFolgasFixas: st.totalFolgasFixas,
      totalDomingosFolga: st.totalDomingosFolga,
      datasDomingos: st.datasDomingos,
      maxDiasConsecutivos: st.maxDiasConsecutivos,
      cumpreDomingoMinimo
    };
  });

  if (contextoBase && contextoBase.escalaBaseTitulo) {
    alertasCLT.push(`🔗 <strong>Continuidade aplicada:</strong> Baseada em <strong>${escapeHtmlAttr(contextoBase.escalaBaseTitulo)}</strong> (encerrada em ${formatBRDate(contextoBase.dataFimBase)}). Os domingos de folga foram intercalados automaticamente e os dias trabalhados na virada foram respeitados.`);
  }
  if (totalConflitosCobertura > 0) {
    alertasCLT.push(`⚠️ <strong>Sugestão de Correção (Escala 5x2):</strong> Foram detectados <strong>${totalConflitosCobertura} conflito(s) de cobertura</strong> (marcados em vermelho). Na escala 5x2 com <strong>${domPadrao} domingo(s)/mês</strong>, cada folguista pode cobrir sem sobreposição nos domingos até <strong>${domPadrao === 2 ? 1 : 3} colega(s)</strong> (e até 5 na semana). Sugestão: redistribua os substitutos na Etapa 2 ou selecione "1 Domingo de folga por mês".`);
  }
  if (totalDomingosPeriodo <= 2 && !contextoBase) {
    alertasCLT.push(`ℹ️ <strong>Informativo (Escala 5x2):</strong> O período selecionado tem apenas <strong>${totalDomingosPeriodo} domingo(s)</strong> (${labelPeriodo}). Para visualizar o ciclo completo da escala 5x2 com <strong>${domPadrao} domingo(s) de folga por mês</strong>, gere escalas de <strong>1 mês (4 semanas) ou mais</strong>.`);
  }
  if (maxDiasConsecutivosGlobal > 6) {
    alertasCLT.push(`⚠️ <strong>Atenção Escala 5x2 / CLT:</strong> algum colaborador atingiu ${maxDiasConsecutivosGlobal} dias consecutivos trabalhados (acima do limite legal). Use "Editar Semana (Urgência)" para ajustar.`);
  }

  return {
    id: 'esc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    titulo: titulo || `Escala ${labelPeriodo} (${formatBRDate(dataInicio)} a ${formatBRDate(dataFim)})`,
    dataInicio,
    dataFim,
    labelPeriodo,
    domingosPorMesConfig: domPadrao,
    escalaBaseUsadaId: contextoBase ? contextoBase.escalaBaseId : null,
    escalaBaseUsadaTitulo: contextoBase ? contextoBase.escalaBaseTitulo : null,
    totalDias: todosDias.length,
    criadoEm: new Date().toISOString(),
    criadoPor: currentUser ? currentUser.name : 'Gestor',
    auditoria: {
      maxDiasConsecutivos: maxDiasConsecutivosGlobal,
      conformeOJ410: maxDiasConsecutivosGlobal <= 6,
      todosCumpremDomingo,
      totalDomingosDistribuido,
      totalConflitosCobertura,
      conformeTotal: maxDiasConsecutivosGlobal <= 6 && todosCumpremDomingo && totalConflitosCobertura === 0,
      alertas: alertasCLT
    },
    resumoColaboradores,
    dias: diasProcessados
  };
}

async function gerarEscalaCLT() {
  const validos = escalaColaboradores
    .map(c => ({ ...c, chapa: (c.chapa || '').trim(), nome: (c.nome || '').trim(), funcao: (c.funcao || '').trim() }))
    .filter(c => c.nome.length > 0);

  if (validos.length === 0) {
    alert('Informe pelo menos 1 colaborador com nome preenchido na Etapa 1 antes de gerar a escala.');
    return;
  }

  const semFuncao = validos.filter(c => !c.funcao);
  if (semFuncao.length > 0) {
    const ok = confirm(`Os colaboradores (${semFuncao.map(s => s.nome).join(', ')}) estão sem função preenchida. Deseja gerar a escala mesmo assim?`);
    if (!ok) return;
  }

  const periodo = calcularIntervaloPeriodoEscala();
  const tituloInput = document.getElementById('escalaTituloInput')?.value?.trim();
  const titulo = tituloInput || `Escala 5x2 ${periodo.labelPeriodo} (${formatBRDate(periodo.dataInicio)} a ${formatBRDate(periodo.dataFim)})`;

  // Ler regra de domingos selecionada no checkbox (2 ou 1 domingo/mês)
  const domingosPorMes = document.getElementById('escalaCheck1Dom')?.checked ? 1 : 2;
  escalaDomingosPorMesPadrao = domingosPorMes;

  // Extrair contexto histórico da escala base selecionada para continuidade & intercalação de domingos
  const baseId = document.getElementById('escalaBaseContinuidadeSelect')?.value || '';
  const escalaBaseObj = baseId ? (escalaSalvas || []).find(e => e.id === baseId) : null;
  const contextoBase = escalaBaseObj ? extrairContextoHistoricoBase(escalaBaseObj, periodo.dataInicio, validos) : null;

  // Salvar colaboradores automaticamente em background
  escalaColaboradores = validos;
  salvarColaboradoresEscala(false);
  renderEscalaColaboradores();
  renderEscalaCoberturas();

  escalaAtualGerada = construirEscalaCLTAlgoritmo(validos, periodo.dataInicio, periodo.dataFim, titulo, periodo.labelPeriodo, domingosPorMes, contextoBase);
  renderEscalaResultado();

  const resContainer = document.getElementById('escalaResultadoContainer');
  if (resContainer) {
    resContainer.classList.remove('hidden');
    resContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderEscalaResultado() {
  const esc = escalaAtualGerada;
  if (!esc) return;

  const aud = esc.auditoria || {};
  const selo = document.getElementById('escalaResStatusSelo');
  if (selo) {
    if (aud.conformeTotal) {
      selo.className = 'px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase bg-emerald-500/20 text-emerald-400 border border-emerald-500/40';
      selo.textContent = '✓ 100% CONFORME 5x2 / CLT';
    } else {
      selo.className = 'px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-500/20 text-amber-400 border border-amber-500/40';
      selo.textContent = '⚠ ATENÇÃO: VERIFICAR CONFLITOS (5x2)';
    }
  }

  const badgePeriodo = document.getElementById('escalaResPeriodoBadge');
  if (badgePeriodo) badgePeriodo.textContent = `${esc.labelPeriodo} • ${formatBRDate(esc.dataInicio)} até ${formatBRDate(esc.dataFim)}`;

  const elTitulo = document.getElementById('escalaResTitulo');
  if (elTitulo) elTitulo.textContent = esc.titulo;

  const elEq = document.getElementById('escalaKpiEquipe');
  if (elEq) elEq.textContent = `${esc.resumoColaboradores.length} colaboradores`;

  const elDias = document.getElementById('escalaKpiDias');
  if (elDias) elDias.textContent = `${esc.totalDias} dias programados`;

  const elMax = document.getElementById('escalaKpiMaxConsec');
  if (elMax) {
    elMax.textContent = `${aud.maxDiasConsecutivos || 0} dias`;
    elMax.className = `text-lg font-black ${(aud.maxDiasConsecutivos || 0) <= 6 ? 'text-emerald-400' : 'text-red-400'}`;
  }

  const elDom = document.getElementById('escalaKpiDomingos');
  if (elDom) elDom.textContent = `${aud.totalDomingosDistribuido || 0} folgas`;

  const elDomSub = document.getElementById('escalaKpiDomingosSub');
  if (elDomSub) {
    const cfgDom = esc.domingosPorMesConfig === 1 ? 1 : 2;
    elDomSub.textContent = cfgDom === 2 ? 'Escala 5x2: 2 domingos/mês' : 'Escala 5x2: 1 domingo/mês';
  }

  const elConf = document.getElementById('escalaKpiConflitos');
  if (elConf) {
    const nConf = aud.totalConflitosCobertura || 0;
    elConf.textContent = nConf === 0 ? '0 conflitos' : `${nConf} conflito(s)`;
    elConf.className = `text-lg font-black ${nConf === 0 ? 'text-emerald-400' : 'text-red-400'}`;
  }

  const elAlertas = document.getElementById('escalaAlertasCLT');
  if (elAlertas) {
    if (aud.alertas && aud.alertas.length > 0) {
      elAlertas.innerHTML = aud.alertas.map(a => `<div>${a}</div>`).join('');
      elAlertas.classList.remove('hidden');
    } else {
      elAlertas.classList.add('hidden');
    }
  }

  // Popular dropdown de meses da grade
  const meses = [...new Set(esc.dias.map(d => d.mesAno))].sort();
  const selMes = document.getElementById('escalaFiltroMes');
  if (selMes) {
    selMes.innerHTML = meses.map(ym => {
      const [ano, mes] = ym.split('-');
      const nomeMes = MESES_PT[parseInt(mes, 10) - 1] || mes;
      return `<option value="${ym}">${nomeMes} / ${ano}</option>`;
    }).join('');
    if (meses.length > 1) {
      selMes.innerHTML += `<option value="TODOS">Todos os Meses (${esc.totalDias} dias)</option>`;
    }
  }

  switchEscalaVisTab(escalaVisTabAtual || 'grade');
  if (window.lucide) window.lucide.createIcons();
}

function renderEscalaGrade() {
  const esc = escalaAtualGerada;
  const thead = document.getElementById('escalaGradeHead');
  const tbody = document.getElementById('escalaGradeBody');
  if (!esc || !thead || !tbody) return;

  const mesSel = document.getElementById('escalaFiltroMes')?.value || 'TODOS';
  const busca = (document.getElementById('escalaFiltroBusca')?.value || '').trim().toLowerCase();

  const diasFiltrados = mesSel === 'TODOS' ? esc.dias : esc.dias.filter(d => d.mesAno === mesSel);
  const colsFiltrados = esc.resumoColaboradores.filter(c => {
    if (!busca) return true;
    return c.nome.toLowerCase().includes(busca) || (c.funcao || '').toLowerCase().includes(busca);
  });

  thead.innerHTML = `
    <tr class="bg-[#101814] text-gray-400 text-[10px] uppercase border-b border-[#1f2b23]">
      <th class="py-2.5 px-3 sticky left-0 z-20 bg-[#101814] border-r border-[#1f2b23] min-w-[180px]">Colaborador / Função</th>
      <th class="py-2.5 px-2 text-center border-r border-[#1f2b23] min-w-[68px]">Fixa</th>
      ${diasFiltrados.map(d => {
        const [, mm, dd] = d.data.split('-');
        const isDom = d.diaSemana === 0;
        return `
          <th class="py-2 px-1.5 text-center min-w-[46px] border-r border-[#18221c] ${isDom ? 'bg-sky-950/50 text-sky-300' : ''}">
            <div class="font-black text-[11px] ${isDom ? 'text-sky-300' : 'text-white'}">${dd}/${mm}</div>
            <div class="text-[9px] ${isDom ? 'text-sky-400 font-bold' : 'text-gray-500'}">${DIAS_SEMANA_CURTO[d.diaSemana]}</div>
          </th>
        `;
      }).join('')}
    </tr>
  `;

  if (colsFiltrados.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${diasFiltrados.length + 2}" class="py-6 text-center text-gray-500 text-xs">Nenhum colaborador encontrado para o filtro.</td></tr>`;
    return;
  }

  tbody.innerHTML = colsFiltrados.map(col => `
    <tr class="hover:bg-[#111a15] transition-colors">
      <td class="py-2 px-3 sticky left-0 z-10 bg-[#0e1411] border-r border-[#1f2b23]">
        <div class="font-bold text-white text-xs leading-tight">${escapeHtmlAttr(col.nome)}</div>
        <div class="text-[10px] text-cyan-400">${col.chapa ? `<span class="text-gray-400 font-mono mr-1">${escapeHtmlAttr(col.chapa)}</span>• ` : ''}${escapeHtmlAttr(col.funcao)}</div>
      </td>
      <td class="py-2 px-2 text-center border-r border-[#1f2b23] text-[10px] font-bold text-emerald-400">
        ${DIAS_SEMANA_CURTO[col.folgaFixaDia] || '-'}
      </td>
      ${diasFiltrados.map(d => {
        const cell = d.statusPorColaborador && d.statusPorColaborador[col.id];
        const isDom = d.diaSemana === 0;
        let badgeHtml = `<span class="text-gray-300 text-[10px] font-semibold">T</span>`;
        let titleTxt = `${col.nome} — Trabalho em ${formatBRDate(d.data)}`;

        if (cell) {
          const isFolga = cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA';
          if (cell.conflito) {
            const letra = isFolga ? 'F' : 'T';
            badgeHtml = `<span class="inline-block px-2 py-0.5 rounded bg-red-500/25 text-red-300 border border-red-500/60 font-black text-[10px]">${letra}</span>`;
            titleTxt = `Atenção em ${formatBRDate(d.data)}: ${cell.conflito}`;
          } else if (cell.tipo === 'FOLGA_DOMINGO') {
            badgeHtml = `<span class="inline-block px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 font-black text-[10px]">F</span>`;
            titleTxt = `${col.nome} — Folga em ${formatBRDate(d.data)}`;
          } else if (cell.tipo === 'FOLGA_FIXA') {
            badgeHtml = `<span class="inline-block px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-black text-[10px]">F</span>`;
            titleTxt = `${col.nome} — Folga em ${formatBRDate(d.data)}`;
          } else {
            badgeHtml = `<span class="text-gray-300 text-[10px] font-semibold">T</span>`;
            titleTxt = `${col.nome} — Trabalho em ${formatBRDate(d.data)}`;
          }
        }

        return `
          <td title="${escapeHtmlAttr(titleTxt)}" class="py-1.5 px-1 text-center border-r border-[#17201b] ${isDom ? 'bg-sky-950/20' : ''}">
            ${badgeHtml}
          </td>
        `;
      }).join('')}
    </tr>
  `).join('');
}

function renderEscalaResumoEquipe() {
  const esc = escalaAtualGerada;
  const tbody = document.getElementById('escalaResumoEquipeBody');
  if (!esc || !tbody) return;

  tbody.innerHTML = esc.resumoColaboradores.map(r => {
    const okCLT = r.maxDiasConsecutivos <= 6 && r.cumpreDomingoMinimo;
    const domStr = (r.datasDomingos && r.datasDomingos.length > 0) ? r.datasDomingos.join(', ') : '-';
    const cobreStr = (r.cobreNomes && r.cobreNomes.length > 0) ? r.cobreNomes.join(', ') : '-';

    return `
      <tr class="hover:bg-[#111a15] transition-colors">
        <td class="py-2.5 px-3 font-bold text-white whitespace-nowrap">${escapeHtmlAttr(r.nome)}</td>
        <td class="py-2.5 px-3 text-cyan-400 whitespace-nowrap">${escapeHtmlAttr(r.funcao)}</td>
        <td class="py-2.5 px-3 font-bold text-emerald-400 whitespace-nowrap">${DIAS_SEMANA_COMPLETO[r.folgaFixaDia] || '-'}</td>
        <td class="py-2.5 px-3 text-gray-300 whitespace-nowrap">${escapeHtmlAttr(r.cobertoPorNome || 'Sem substituto')}</td>
        <td class="py-2.5 px-3 text-amber-300">${escapeHtmlAttr(cobreStr)}</td>
        <td class="py-2.5 px-3 text-center font-bold text-white">${r.totalFolgasFixas}</td>
        <td class="py-2.5 px-3 text-center font-bold text-sky-400">${r.totalDomingosFolga}</td>
        <td class="py-2.5 px-3 text-[11px] text-sky-300/90">${domStr}</td>
        <td class="py-2.5 px-3 text-center font-bold ${r.maxDiasConsecutivos <= 6 ? 'text-emerald-400' : 'text-red-400'}">${r.maxDiasConsecutivos}d</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          ${okCLT
            ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">CONFORME</span>'
            : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">VERIFICAR</span>'
          }
        </td>
      </tr>
    `;
  }).join('');
}

function renderEscalaCoberturasDiarias() {
  const esc = escalaAtualGerada;
  const tbody = document.getElementById('escalaCoberturasDiariasBody');
  if (!esc || !tbody) return;

  const mesSel = document.getElementById('escalaFiltroMes')?.value || 'TODOS';
  const busca = (document.getElementById('escalaFiltroBusca')?.value || '').trim().toLowerCase();
  const diasFiltrados = mesSel === 'TODOS' ? esc.dias : esc.dias.filter(d => d.mesAno === mesSel);

  const linhas = [];
  diasFiltrados.forEach(d => {
    const folgas = (d.folgas || []).filter(f => {
      if (!busca) return true;
      return f.nome.toLowerCase().includes(busca) ||
             (f.funcao || '').toLowerCase().includes(busca) ||
             (f.cobertoPorNome || '').toLowerCase().includes(busca);
    });

    folgas.forEach(f => {
      const isDom = f.tipo === 'FOLGA_DOMINGO';
      linhas.push(`
        <tr class="hover:bg-[#111a15] transition-colors">
          <td class="py-2 px-3 font-mono text-[11px] text-gray-300 whitespace-nowrap">${formatBRDate(d.data)}</td>
          <td class="py-2 px-3 whitespace-nowrap ${d.diaSemana === 0 ? 'text-sky-400 font-bold' : 'text-gray-400'}">${DIAS_SEMANA_COMPLETO[d.diaSemana]}</td>
          <td class="py-2 px-3 font-bold text-white whitespace-nowrap">${escapeHtmlAttr(f.nome)}</td>
          <td class="py-2 px-3 text-cyan-400 whitespace-nowrap">${escapeHtmlAttr(f.funcao)}</td>
          <td class="py-2 px-3 whitespace-nowrap">
            ${isDom
              ? '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40">Domingo (CLT)</span>'
              : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">Folga Fixa</span>'
            }
          </td>
          <td class="py-2 px-3 font-semibold ${f.cobertoPorNome ? 'text-amber-300' : 'text-gray-500'} whitespace-nowrap">
            ${escapeHtmlAttr(f.cobertoPorNome || 'Sem substituto fixo')}
          </td>
          <td class="py-2 px-3 text-center whitespace-nowrap">
            ${f.conflito
              ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/40" title="${escapeHtmlAttr(f.conflito)}">CONFLITO</span>`
              : '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">OK</span>'
            }
          </td>
        </tr>
      `);
    });
  });

  if (linhas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-gray-500 text-xs">Nenhuma folga programada para o filtro selecionado.</td></tr>`;
  } else {
    tbody.innerHTML = linhas.join('');
  }
}

async function salvarEscalaAtual() {
  if (!escalaAtualGerada) {
    alert('Gere uma escala primeiro antes de salvar.');
    return;
  }

  const ok = confirm(`Deseja salvar a escala "${escalaAtualGerada.titulo}" (${escalaAtualGerada.totalDias} dias) no histórico do sistema?`);
  if (!ok) return;

  try {
    const res = await fetch('/api/escala/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        escala: escalaAtualGerada,
        colaboradores: escalaColaboradores
      })
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao salvar escala.');
      return;
    }

    escalaSalvas = data.escalasSalvas || [];
    const countEl = document.getElementById('escalaSalvasCount');
    if (countEl) countEl.textContent = escalaSalvas.length;
    popularSeletorEscalaBaseContinuidade(false);

    alert('Escala salva com sucesso no banco de dados!');
  } catch (err) {
    console.error(err);
    alert('Erro de conexão ao salvar escala.');
  }
}

function renderEscalasSalvasList() {
  const container = document.getElementById('escalaSalvasList');
  if (!container) return;

  if (!escalaSalvas || escalaSalvas.length === 0) {
    container.innerHTML = `<div class="col-span-full py-10 text-center text-xs text-gray-500">Nenhuma escala salva no histórico ainda. Gere uma escala na aba "Montar Escala" e clique em "Salvar Escala".</div>`;
    return;
  }

  container.innerHTML = escalaSalvas.map(esc => {
    const aud = esc.auditoria || {};
    const dtCriado = esc.criadoEm ? new Date(esc.criadoEm).toLocaleString('pt-BR') : '-';
    return `
      <div class="bg-[#111814] border border-[#1d2a23] rounded-2xl p-4 flex flex-col justify-between gap-3">
        <div>
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${aud.conformeTotal ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'}">
              ${aud.conformeTotal ? 'CONFORME CLT' : 'COM ALERTAS'}
            </span>
            <span class="text-[10px] text-gray-500">${dtCriado}</span>
          </div>
          <h4 class="text-sm font-bold text-white">${escapeHtmlAttr(esc.titulo)}</h4>
          <p class="text-[11px] text-cyan-400 font-medium mt-0.5">
            ${formatBRDate(esc.dataInicio)} até ${formatBRDate(esc.dataFim)} (${esc.totalDias} dias • ${(esc.resumoColaboradores || []).length} colaboradores)
          </p>
          <p class="text-[10px] text-gray-400 mt-1">
            Máx. consecutivos: <strong>${aud.maxDiasConsecutivos || 0}d</strong> • Domingos: <strong>${aud.totalDomingosDistribuido || 0}</strong> • Conflitos: <strong>${aud.totalConflitosCobertura || 0}</strong>
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-[#19241e]">
          <button type="button" onclick="carregarEscalaSalva('${esc.id}')" class="px-3 py-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-bold rounded-lg text-xs flex items-center gap-1 transition">
            <i data-lucide="eye" class="w-3.5 h-3.5"></i> Visualizar
          </button>
          <button type="button" onclick="excluirEscalaSalva('${esc.id}', '${escapeHtmlAttr(esc.titulo)}')" class="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 font-bold rounded-lg text-xs flex items-center gap-1 transition">
            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Excluir
          </button>
        </div>
      </div>
    `;
  }).join('');

  if (window.lucide) window.lucide.createIcons();
}

function carregarEscalaSalva(id) {
  const esc = escalaSalvas.find(e => e.id === id);
  if (!esc) return;
  escalaAtualGerada = esc;
  switchEscalaSubtab('montar');
  renderEscalaResultado();
  const resContainer = document.getElementById('escalaResultadoContainer');
  if (resContainer) {
    resContainer.classList.remove('hidden');
    resContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function excluirEscalaSalva(id, titulo) {
  const ok = confirm(`Deseja realmente EXCLUIR a escala salva "${titulo}"?\n\nEsta ação não poderá ser desfeita.`);
  if (!ok) return;

  try {
    const res = await fetch('/api/escala/' + id, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao excluir escala.');
      return;
    }
    escalaSalvas = data.escalasSalvas || [];
    const countEl = document.getElementById('escalaSalvasCount');
    if (countEl) countEl.textContent = escalaSalvas.length;
    popularSeletorEscalaBaseContinuidade(false);
    renderEscalasSalvasList();
    alert('Escala excluída com sucesso!');
  } catch (err) {
    console.error(err);
    alert('Erro de conexão ao excluir escala.');
  }
}

function exportarEscalaPDF() {
  const esc = escalaAtualGerada;
  if (!esc) return;
  if (!window.jspdf) {
    alert('Biblioteca PDF indisponível no navegador.');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF('landscape', 'mm', 'a4');

  // Página 1: Resumo da Equipe e Conformidade Escala 5x2 / CLT
  const cfgDomPdf = esc.domingosPorMesConfig === 1 ? 1 : 2;
  doc.setFontSize(14);
  doc.setTextColor(16, 185, 129);
  doc.text(`ESCALA DE TRABALHO 5x2 (FOLGA FIXA SEMANAL + ${cfgDomPdf} DOMINGO${cfgDomPdf > 1 ? 'S' : ''}/MÊS)`, 14, 14);

  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  doc.text(`${esc.titulo}  |  Período: ${formatBRDate(esc.dataInicio)} a ${formatBRDate(esc.dataFim)} (${esc.totalDias} dias)  |  Gerado em: ${new Date().toLocaleDateString('pt-BR')}`, 14, 20);
  doc.text(`Auditoria Escala 5x2 / CLT: Máx. Consecutivos = ${esc.auditoria?.maxDiasConsecutivos || 0} dias (Teto DSR/CLT: 6d)  |  Domingos Distribuídos = ${esc.auditoria?.totalDomingosDistribuido || 0}  |  Conflitos = ${esc.auditoria?.totalConflitosCobertura || 0}`, 14, 25);

  const resumoBody = esc.resumoColaboradores.map(r => [
    r.nome,
    r.funcao,
    DIAS_SEMANA_COMPLETO[r.folgaFixaDia] || '-',
    r.cobertoPorNome || 'Sem substituto',
    (r.cobreNomes && r.cobreNomes.length > 0) ? r.cobreNomes.join(', ') : '-',
    String(r.totalFolgasFixas),
    String(r.totalDomingosFolga),
    (r.datasDomingos || []).join(', ') || '-',
    `${r.maxDiasConsecutivos}d`,
    (r.maxDiasConsecutivos <= 6 && r.cumpreDomingoMinimo) ? 'CONFORME' : 'VERIFICAR'
  ]);

  doc.autoTable({
    startY: 30,
    head: [['Colaborador', 'Função', 'Folga Fixa', 'Coberto Por', 'Cobre Folga De', 'Fixas', 'Doms', 'Datas Domingos', 'Máx.', 'CLT']],
    body: resumoBody,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 35, 30], textColor: [255, 255, 255], fontStyle: 'bold' }
  });

  // Páginas seguintes: Grade Mensal (dividida em quinzenas para máxima legibilidade no mural)
  const meses = [...new Set(esc.dias.map(d => d.mesAno))].sort();
  meses.forEach(ym => {
    const diasMes = esc.dias.filter(d => d.mesAno === ym);
    const [ano, mes] = ym.split('-');
    const nomeMes = MESES_PT[parseInt(mes, 10) - 1] || mes;

    // Dividir em blocos de até 16 dias por tabela
    for (let i = 0; i < diasMes.length; i += 16) {
      const bloco = diasMes.slice(i, i + 16);
      doc.addPage('a4', 'landscape');
      doc.setFontSize(12);
      doc.setTextColor(14, 116, 144);
      const parteLabel = diasMes.length > 16 ? (i === 0 ? ' (1ª Quinzena)' : ' (2ª Quinzena)') : '';
      doc.text(`ESCALA MENSAL: ${nomeMes.toUpperCase()} / ${ano}${parteLabel}`, 14, 14);
      doc.setFontSize(8);
      doc.setTextColor(90, 90, 90);
      doc.text('Legenda (Escala 5x2): T = Trabalho  |  F = Folga', 14, 19);

      const head = ['Colaborador', 'Função', ...bloco.map(d => `${d.data.slice(8, 10)}\n${DIAS_SEMANA_CURTO[d.diaSemana]}`)];
      const body = esc.resumoColaboradores.map(col => [
        col.nome,
        col.funcao,
        ...bloco.map(d => {
          const cell = d.statusPorColaborador && d.statusPorColaborador[col.id];
          if (!cell) return 'T';
          if (cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA') return 'F';
          return 'T';
        })
      ]);

      doc.autoTable({
        startY: 23,
        head: [head],
        body,
        theme: 'grid',
        styles: { fontSize: 6.5, cellPadding: 1.3, halign: 'center', valign: 'middle' },
        columnStyles: {
          0: { halign: 'left', cellWidth: 34, fontStyle: 'bold' },
          1: { halign: 'left', cellWidth: 26 }
        },
        headStyles: { fillColor: [14, 30, 40], textColor: [255, 255, 255], fontSize: 6.5 },
        didParseCell: function (data) {
          if (data.section === 'body' && data.column.index >= 2) {
            const val = String(data.cell.raw || '');
            if (val === 'F') {
              const diaObj = bloco[data.column.index - 2];
              if (diaObj && diaObj.diaSemana === 0) {
                data.cell.styles.fillColor = [224, 242, 254];
                data.cell.styles.textColor = [3, 105, 161];
              } else {
                data.cell.styles.fillColor = [209, 250, 229];
                data.cell.styles.textColor = [4, 120, 87];
              }
              data.cell.styles.fontStyle = 'bold';
            }
          }
        }
      });
    }
  });

  const safeName = String(esc.titulo || 'escala_trabalho').replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`${safeName}.pdf`);
}

async function exportarEscalaExcel() {
  const esc = escalaAtualGerada;
  if (!esc) return;

  try {
    const res = await fetch('/api/escala/export/excel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ escala: esc })
    });

    if (!res.ok) {
      alert('Erro ao gerar planilha Excel da escala.');
      return;
    }

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = String(esc.titulo || 'escala_trabalho').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `${safeName}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  } catch (err) {
    console.error(err);
    alert('Erro de conexão ao exportar Excel.');
  }
}

// =============================================================
// EDIÇÃO DE SEMANA (URGÊNCIAS) COM TRAVA LEGAL ESTRITA DA CLT
// =============================================================
let escalaEdicaoDraft = null;
let escalaEdicaoSemanas = [];
let escalaEdicaoCelulasAlteradas = new Set(); // chave: "dataISO|colId"

function agruparDiasEmSemanasEscala(dias) {
  if (!Array.isArray(dias) || dias.length === 0) return [];
  const semanas = [];
  let atual = [];

  dias.forEach((d, idx) => {
    // Inicia nova semana na segunda-feira (diaSemana === 1) se já houver dias acumulados
    if (idx > 0 && d.diaSemana === 1 && atual.length > 0) {
      semanas.push(atual);
      atual = [];
    }
    atual.push({ ...d, idxGlobal: idx });
  });
  if (atual.length > 0) semanas.push(atual);

  return semanas.map((lista, i) => ({
    numero: i + 1,
    dataInicio: lista[0].data,
    dataFim: lista[lista.length - 1].data,
    dias: lista
  }));
}

function clonarEscalaProfundo(esc) {
  return JSON.parse(JSON.stringify(esc));
}

function recalcularEscalaCompleta(esc, celulasAlteradasSet = null) {
  if (!esc || !Array.isArray(esc.dias) || !Array.isArray(esc.resumoColaboradores)) return esc;

  const colById = {};
  const idsValidos = new Set();
  const cobreLista = {};
  esc.resumoColaboradores.forEach(c => {
    colById[c.id] = c;
    idsValidos.add(c.id);
    cobreLista[c.id] = [];
  });
  esc.resumoColaboradores.forEach(c => {
    if (c.cobertoPorId && idsValidos.has(c.cobertoPorId) && c.cobertoPorId !== c.id) {
      cobreLista[c.cobertoPorId].push(c.id);
    }
  });

  const statsCol = {};
  esc.resumoColaboradores.forEach(c => {
    statsCol[c.id] = {
      consecutivosAtual: 0,
      inicioStreak: null,
      maxDiasConsecutivos: 0,
      streaksViolados: [],
      totalFolgasFixas: 0,
      totalDomingosFolga: 0,
      datasDomingos: [],
      domingosPorMes: {}
    };
  });

  const domingosPorMes = {};
  let totalConflitosCobertura = 0;
  let totalDomingosDistribuido = 0;
  const conflitosDetalhes = [];

  esc.dias.forEach(d => {
    if (d.diaSemana === 0) {
      if (!domingosPorMes[d.mesAno]) domingosPorMes[d.mesAno] = [];
      domingosPorMes[d.mesAno].push(d.data);
    }

    const emFolgaIds = new Set();
    esc.resumoColaboradores.forEach(c => {
      const st = statsCol[c.id];
      const cellOrig = d.statusPorColaborador && d.statusPorColaborador[c.id];
      const ehFolga = cellOrig && (cellOrig.tipo === 'FOLGA_DOMINGO' || cellOrig.tipo === 'FOLGA_FIXA');

      if (ehFolga) {
        const tipoFolga = d.diaSemana === 0 ? 'FOLGA_DOMINGO' : 'FOLGA_FIXA';
        d.statusPorColaborador[c.id] = { tipo: tipoFolga, cobrindoNomes: [], conflito: null };
        emFolgaIds.add(c.id);
        st.consecutivosAtual = 0;
        st.inicioStreak = null;
        if (tipoFolga === 'FOLGA_DOMINGO') {
          st.totalDomingosFolga++;
          st.datasDomingos.push(formatBRDate(d.data));
          st.domingosPorMes[d.mesAno] = (st.domingosPorMes[d.mesAno] || 0) + 1;
          totalDomingosDistribuido++;
        } else {
          st.totalFolgasFixas++;
        }
      } else {
        d.statusPorColaborador[c.id] = { tipo: 'TRABALHO', cobrindoNomes: [], conflito: null };
        if (st.consecutivosAtual === 0) st.inicioStreak = d.data;
        st.consecutivosAtual++;
        if (st.consecutivosAtual > st.maxDiasConsecutivos) {
          st.maxDiasConsecutivos = st.consecutivosAtual;
        }
        if (st.consecutivosAtual === 7) {
          st.streaksViolados.push({ inicio: st.inicioStreak, fim: d.data, dias: st.consecutivosAtual });
        } else if (st.consecutivosAtual > 7 && st.streaksViolados.length > 0) {
          const lastV = st.streaksViolados[st.streaksViolados.length - 1];
          lastV.fim = d.data;
          lastV.dias = st.consecutivosAtual;
        }
      }
    });

    // Recalcular coberturas do dia
    const folgasDia = [];
    esc.resumoColaboradores.forEach(c => {
      if (!emFolgaIds.has(c.id)) return;
      const cell = d.statusPorColaborador[c.id];
      const subId = c.cobertoPorId && idsValidos.has(c.cobertoPorId) && c.cobertoPorId !== c.id ? c.cobertoPorId : null;
      const sub = subId ? colById[subId] : null;

      let conflitoMsg = null;
      if (sub) {
        const subCell = d.statusPorColaborador[sub.id];
        if (emFolgaIds.has(sub.id)) {
          conflitoMsg = `${sub.nome} (substituto de ${c.nome}) também está de folga em ${formatBRDate(d.data)}`;
          cell.conflito = conflitoMsg;
          subCell.conflito = `Folga coincide com ${c.nome}`;
          totalConflitosCobertura++;
          conflitosDetalhes.push(conflitoMsg);
        } else if (subCell.cobrindoNomes.length > 0) {
          conflitoMsg = `${sub.nome} já cobre ${subCell.cobrindoNomes.join(', ')} em ${formatBRDate(d.data)}`;
          cell.conflito = conflitoMsg;
          subCell.cobrindoNomes.push(c.nome);
          subCell.conflito = `Sobrecarga: cobrindo ${subCell.cobrindoNomes.join(' e ')}`;
          totalConflitosCobertura++;
          conflitosDetalhes.push(conflitoMsg);
        } else {
          subCell.tipo = 'COBERTURA';
          subCell.cobrindoNomes.push(c.nome);
        }
      }

      folgasDia.push({
        colId: c.id,
        nome: c.nome,
        funcao: c.funcao || '-',
        tipo: cell.tipo,
        cobertoPorId: sub ? sub.id : null,
        cobertoPorNome: sub ? sub.nome : null,
        conflito: conflitoMsg
      });
    });

    d.folgas = folgasDia;
  });

  // Validar regras legais obrigatórias da CLT
  const errosCLT = [];
  const avisosOperacionais = [];
  const domPadrao = esc.domingosPorMesConfig === 1 ? 1 : 2;
  const mesesOrdenados = Object.keys(domingosPorMes).sort();
  const mesesCompletos = mesesOrdenados.filter(ym => (domingosPorMes[ym] || []).length >= 3);
  const semanas = agruparDiasEmSemanasEscala(esc.dias);

  let maxDiasConsecutivosGlobal = 0;
  let todosCumpremDomingo = true;

  esc.resumoColaboradores.forEach(c => {
    const st = statsCol[c.id];
    const metaDom = c.metaDomingosMes || (c.regraDomingo === '1' ? 1 : (c.regraDomingo === '2' || c.regraDomingo === 'quinzenal' ? 2 : domPadrao));

    if (st.maxDiasConsecutivos > maxDiasConsecutivosGlobal) {
      maxDiasConsecutivosGlobal = st.maxDiasConsecutivos;
    }

    // 1) Art. 67 CLT / OJ 410 TST: máximo 6 dias consecutivos trabalhados
    st.streaksViolados.forEach(v => {
      errosCLT.push(`<strong>${escapeHtmlAttr(c.nome)}</strong>: ficou com <strong>${v.dias} dias consecutivos trabalhados</strong> (${formatBRDate(v.inicio)} a ${formatBRDate(v.fim)}). A CLT (Art. 67) permite no máximo <strong>6 dias seguidos</strong> sem folga.`);
    });

    // 2) Escala 5x2 / CLT: 2 folgas obrigatórias na semana (período de Segunda a Domingo)
    semanas.forEach(sem => {
      const ehSemanaCompletaSegDom = sem.dias.length === 7 && sem.dias[0].diaSemana === 1 && sem.dias[6].diaSemana === 0;
      const ehSemana7Dias = sem.dias.length >= 7;
      if (!ehSemana7Dias) return;

      const folgasNaSemana = sem.dias.filter(d => {
        const cell = d.statusPorColaborador && d.statusPorColaborador[c.id];
        return cell && (cell.tipo === 'FOLGA_FIXA' || cell.tipo === 'FOLGA_DOMINGO');
      }).length;

      // Verificar se o colaborador teve alteração nesta semana (ou se a validação é global sem filtro de células alteradas)
      const colAlteradoNaSemana = !celulasAlteradasSet || sem.dias.some(d => celulasAlteradasSet.has(`${d.data}|${c.id}`));

      if (colAlteradoNaSemana && folgasNaSemana < 2) {
        const labelSem = ehSemanaCompletaSegDom ? 'Segunda a Domingo' : '7 dias';
        errosCLT.push(`<strong>${escapeHtmlAttr(c.nome)}</strong>: possui apenas <strong>${folgasNaSemana} folga(s)</strong> na <strong>Semana ${sem.numero}</strong> (${formatBRDate(sem.dataInicio)} a ${formatBRDate(sem.dataFim)} — ${labelSem}). São obrigatórias <strong>2 folgas por semana (Segunda a Domingo)</strong>.`);
      } else if (folgasNaSemana === 0) {
        errosCLT.push(`<strong>${escapeHtmlAttr(c.nome)}</strong>: ficou sem nenhuma folga (DSR) na <strong>Semana ${sem.numero}</strong> (${formatBRDate(sem.dataInicio)} a ${formatBRDate(sem.dataFim)}).`);
      }
    });

    // 3) Lei 10.101/2000 Art. 6º / CLT: mínimo de 1 domingo de folga no mês obrigatório
    let cumpreDomingo = true;
    mesesCompletos.forEach(ym => {
      const [ano, mes] = ym.split('-');
      const nomeMes = (MESES_PT[parseInt(mes, 10) - 1] || mes) + '/' + ano;
      const qtd = st.domingosPorMes[ym] || 0;

      if (qtd < 1) {
        cumpreDomingo = false;
        todosCumpremDomingo = false;
        errosCLT.push(`<strong>${escapeHtmlAttr(c.nome)}</strong>: ficou com <strong>0 domingos de folga</strong> em <strong>${nomeMes}</strong>. É obrigatório manter no mínimo <strong>1 domingo de folga no mês</strong> (Lei 10.101/2000 / CLT).`);
      } else if (metaDom >= 2 && qtd < 2 && (!celulasAlteradasSet || celulasAlteradasSet.size > 0)) {
        avisosOperacionais.push(`${c.nome} ficou com ${qtd} domingo de folga em ${nomeMes} (dentro do mínimo legal de 1 domingo/mês, abaixo da meta original de 2 domingos/mês).`);
      }
    });

    c.totalFolgasFixas = st.totalFolgasFixas;
    c.totalDomingosFolga = st.totalDomingosFolga;
    c.datasDomingos = st.datasDomingos;
    c.maxDiasConsecutivos = st.maxDiasConsecutivos;
    c.cumpreDomingoMinimo = cumpreDomingo;
  });

  if (conflitosDetalhes.length > 0) {
    conflitosDetalhes.slice(0, 5).forEach(msg => avisosOperacionais.push(msg));
    if (conflitosDetalhes.length > 5) {
      avisosOperacionais.push(`... e mais ${conflitosDetalhes.length - 5} conflito(s) de cobertura.`);
    }
  }

  const alertasAuditoria = [];
  if (totalConflitosCobertura > 0) {
    alertasAuditoria.push(`⚠️ <strong>Atenção Cobertura (Escala 5x2):</strong> Foram detectados <strong>${totalConflitosCobertura} conflito(s) de cobertura</strong> (marcados em vermelho). Verifique a aba "Mapa Diário de Coberturas".`);
  }
  if (errosCLT.length > 0) {
    errosCLT.forEach(e => alertasAuditoria.push(`❌ ${e}`));
  }

  esc.auditoria = {
    maxDiasConsecutivos: maxDiasConsecutivosGlobal,
    conformeOJ410: maxDiasConsecutivosGlobal <= 6,
    todosCumpremDomingo,
    totalDomingosDistribuido,
    totalConflitosCobertura,
    conformeTotal: errosCLT.length === 0 && totalConflitosCobertura === 0,
    alertas: alertasAuditoria
  };

  return {
    errosCLT,
    avisosOperacionais,
    podeFechar: errosCLT.length === 0
  };
}

function openModalEditarSemanaEscala() {
  if (!escalaAtualGerada || !Array.isArray(escalaAtualGerada.dias) || escalaAtualGerada.dias.length === 0) {
    alert('Gere ou carregue uma escala primeiro antes de editar uma semana.');
    return;
  }

  escalaEdicaoDraft = clonarEscalaProfundo(escalaAtualGerada);
  escalaEdicaoCelulasAlteradas = new Set();
  escalaEdicaoSemanas = agruparDiasEmSemanasEscala(escalaEdicaoDraft.dias);

  const sel = document.getElementById('escalaEditSemanaSelect');
  if (sel) {
    sel.innerHTML = escalaEdicaoSemanas.map((sem, idx) => `
      <option value="${idx}">Semana ${sem.numero}: ${formatBRDate(sem.dataInicio)} (${DIAS_SEMANA_CURTO[sem.dias[0].diaSemana]}) até ${formatBRDate(sem.dataFim)} (${DIAS_SEMANA_CURTO[sem.dias[sem.dias.length - 1].diaSemana]}) — ${sem.dias.length} dia(s)</option>
    `).join('');
  }

  const buscaInput = document.getElementById('escalaEditBuscaColab');
  if (buscaInput) buscaInput.value = '';

  const modal = document.getElementById('modalEditarSemanaEscala');
  if (modal) modal.classList.remove('hidden');

  renderTabelaEdicaoSemana();
  if (window.lucide) window.lucide.createIcons();
}

function resetarRascunhoEdicaoSemana() {
  if (escalaEdicaoCelulasAlteradas.size === 0) return;
  const ok = confirm('Deseja desfazer todas as alterações feitas neste editor e voltar ao estado original da escala?');
  if (!ok) return;

  escalaEdicaoDraft = clonarEscalaProfundo(escalaAtualGerada);
  escalaEdicaoCelulasAlteradas = new Set();
  escalaEdicaoSemanas = agruparDiasEmSemanasEscala(escalaEdicaoDraft.dias);
  renderTabelaEdicaoSemana();
}

function cancelarEdicaoSemanaEscala() {
  if (escalaEdicaoCelulasAlteradas.size > 0) {
    const ok = confirm(`Você possui ${escalaEdicaoCelulasAlteradas.size} alteração(ões) não aplicada(s). Deseja descartar e cancelar a edição?`);
    if (!ok) return;
  }
  escalaEdicaoDraft = null;
  escalaEdicaoCelulasAlteradas = new Set();
  const modal = document.getElementById('modalEditarSemanaEscala');
  if (modal) modal.classList.add('hidden');
}

function alternarDiaEdicaoSemana(dataISO, colId) {
  if (!escalaEdicaoDraft) return;
  const diaObj = escalaEdicaoDraft.dias.find(d => d.data === dataISO);
  if (!diaObj) return;

  const cell = diaObj.statusPorColaborador[colId];
  const eraFolga = cell && (cell.tipo === 'FOLGA_FIXA' || cell.tipo === 'FOLGA_DOMINGO');

  if (eraFolga) {
    diaObj.statusPorColaborador[colId] = { tipo: 'TRABALHO', cobrindoNomes: [], conflito: null };
  } else {
    const novoTipo = diaObj.diaSemana === 0 ? 'FOLGA_DOMINGO' : 'FOLGA_FIXA';
    diaObj.statusPorColaborador[colId] = { tipo: novoTipo, cobrindoNomes: [], conflito: null };
  }

  // Verificar se está igual ou diferente da escala original
  const diaOrig = escalaAtualGerada.dias.find(d => d.data === dataISO);
  const cellOrig = diaOrig && diaOrig.statusPorColaborador && diaOrig.statusPorColaborador[colId];
  const origEraFolga = cellOrig && (cellOrig.tipo === 'FOLGA_FIXA' || cellOrig.tipo === 'FOLGA_DOMINGO');
  const agoraEhFolga = !eraFolga;

  const chave = `${dataISO}|${colId}`;
  if (origEraFolga !== agoraEhFolga) {
    escalaEdicaoCelulasAlteradas.add(chave);
  } else {
    escalaEdicaoCelulasAlteradas.delete(chave);
  }

  // Atualizar estrutura de semanas do draft e re-renderizar com validação CLT em tempo real
  escalaEdicaoSemanas = agruparDiasEmSemanasEscala(escalaEdicaoDraft.dias);
  renderTabelaEdicaoSemana();
}

function renderTabelaEdicaoSemana() {
  if (!escalaEdicaoDraft) return;

  // 1. Rodar análise trabalhista completa (CLT) considerando 2 folgas obrigatórias/semana (Seg-Dom) e mín. 1 domingo/mês
  const validacao = recalcularEscalaCompleta(escalaEdicaoDraft, escalaEdicaoCelulasAlteradas);
  escalaEdicaoSemanas = agruparDiasEmSemanasEscala(escalaEdicaoDraft.dias);

  const selIdx = parseInt(document.getElementById('escalaEditSemanaSelect')?.value || '0', 10);
  const semana = escalaEdicaoSemanas[selIdx] || escalaEdicaoSemanas[0];
  if (!semana) return;

  const busca = (document.getElementById('escalaEditBuscaColab')?.value || '').trim().toLowerCase();
  const cols = escalaEdicaoDraft.resumoColaboradores.filter(c => {
    if (!busca) return true;
    return c.nome.toLowerCase().includes(busca) || (c.funcao || '').toLowerCase().includes(busca);
  });

  // Atualizar badge de alterações
  const badgeAlt = document.getElementById('escalaEditAlteracoesBadge');
  if (badgeAlt) {
    const nAlt = escalaEdicaoCelulasAlteradas.size;
    badgeAlt.textContent = nAlt === 1 ? '1 alteração' : `${nAlt} alterações`;
    badgeAlt.className = nAlt > 0
      ? 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300'
      : 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#141d18] border border-[#223128] text-gray-300';
  }

  // Renderizar cabeçalho da semana
  const thead = document.getElementById('escalaEditSemanaHead');
  const tbody = document.getElementById('escalaEditSemanaBody');

  if (thead) {
    thead.innerHTML = `
      <tr class="bg-[#111915] text-gray-400 text-[10px] uppercase border-b border-[#1f2b23]">
        <th class="py-2.5 px-3 min-w-[190px] border-r border-[#1f2b23]">Colaborador / Função</th>
        ${semana.dias.map(d => {
          const [, mm, dd] = d.data.split('-');
          const isDom = d.diaSemana === 0;
          return `
            <th class="py-2.5 px-2 text-center min-w-[78px] border-r border-[#18221c] ${isDom ? 'bg-sky-950/50 text-sky-300' : ''}">
              <div class="font-black text-xs ${isDom ? 'text-sky-300' : 'text-white'}">${dd}/${mm}</div>
              <div class="text-[10px] ${isDom ? 'text-sky-400 font-bold' : 'text-gray-400'}">${DIAS_SEMANA_CURTO[d.diaSemana]}</div>
            </th>
          `;
        }).join('')}
        <th class="py-2.5 px-2 text-center min-w-[96px]">Folgas (Seg–Dom)</th>
      </tr>
    `;
  }

  if (tbody) {
    if (cols.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${semana.dias.length + 2}" class="py-6 text-center text-gray-500 text-xs">Nenhum colaborador encontrado.</td></tr>`;
    } else {
      tbody.innerHTML = cols.map(col => {
        let folgasNaSem = 0;
        const tds = semana.dias.map(d => {
          const cell = d.statusPorColaborador && d.statusPorColaborador[col.id];
          const isFolga = cell && (cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA');
          if (isFolga) folgasNaSem++;

          const isDom = d.diaSemana === 0;
          const editado = escalaEdicaoCelulasAlteradas.has(`${d.data}|${col.id}`);
          const temConflito = Boolean(cell && cell.conflito);

          let btnClass = 'bg-[#151f1a] hover:bg-[#1e2c24] text-gray-200 border border-[#24342b]';
          let letra = 'T';

          if (temConflito) {
            btnClass = 'bg-red-500/25 hover:bg-red-500/35 text-red-200 border border-red-500/70';
            letra = isFolga ? 'F' : 'T';
          } else if (isFolga && isDom) {
            btnClass = 'bg-sky-500/25 hover:bg-sky-500/35 text-sky-200 border border-sky-500/60';
            letra = 'F';
          } else if (isFolga) {
            btnClass = 'bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-300 border border-emerald-500/60';
            letra = 'F';
          }

          const ringEditado = editado ? 'ring-2 ring-amber-400/80' : '';
          const pontoEditado = editado ? '<span class="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-400"></span>' : '';
          const titleTxt = temConflito
            ? `Atenção: ${cell.conflito} (Clique para alternar T/F)`
            : `${col.nome} — ${isFolga ? 'Folga (F)' : 'Trabalho (T)'} em ${formatBRDate(d.data)}. Clique para alternar.`;

          return `
            <td class="py-2 px-1.5 text-center border-r border-[#17201b] ${isDom ? 'bg-sky-950/15' : ''}">
              <button type="button" onclick="alternarDiaEdicaoSemana('${d.data}', '${col.id}')" title="${escapeHtmlAttr(titleTxt)}"
                class="relative w-12 h-8 rounded-lg font-black text-xs transition ${btnClass} ${ringEditado}">
                ${letra}
                ${pontoEditado}
              </button>
            </td>
          `;
        }).join('');

        const colAlteradoNestaSem = semana.dias.some(d => escalaEdicaoCelulasAlteradas.has(`${d.data}|${col.id}`));
        const semOk = semana.dias.length < 7 ? true : (colAlteradoNestaSem ? folgasNaSem >= 2 : folgasNaSem >= 1);

        return `
          <tr class="hover:bg-[#111915] transition-colors">
            <td class="py-2 px-3 border-r border-[#1f2b23]">
              <div class="font-bold text-white text-xs">${escapeHtmlAttr(col.nome)}</div>
              <div class="text-[10px] text-cyan-400">${escapeHtmlAttr(col.funcao)} • Máx: <span class="${col.maxDiasConsecutivos <= 6 ? 'text-emerald-400' : 'text-red-400 font-bold'}">${col.maxDiasConsecutivos}d</span></div>
            </td>
            ${tds}
            <td class="py-2 px-2 text-center font-bold text-xs ${semOk ? (folgasNaSem >= 2 ? 'text-emerald-400' : 'text-amber-300') : 'text-red-400'}">
              ${folgasNaSem}/2 ${folgasNaSem === 1 ? 'folga' : 'folgas'}
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // Renderizar Painel de Análise Legal CLT & Travar/Liberar botão de fechamento
  const box = document.getElementById('escalaEditValidacaoBox');
  const btnConfirmar = document.getElementById('btnConfirmarEdicaoSemana');

  if (box) {
    if (validacao.podeFechar) {
      let html = `
        <div class="flex items-start gap-2.5 text-emerald-300">
          <i data-lucide="shield-check" class="w-5 h-5 text-emerald-400 shrink-0 mt-0.5"></i>
          <div>
            <div class="text-xs font-black uppercase tracking-wide text-emerald-400">✓ Escala dentro dos padrões legais da CLT atual</div>
            <div class="text-[11px] text-gray-300 mt-0.5">Alterações validadas: <strong>2 folgas obrigatórias na semana (Segunda a Domingo)</strong>, <strong>mínimo de 1 domingo de folga no mês</strong> e limite máximo de 6 dias consecutivos. Fechamento liberado.</div>
          </div>
        </div>
      `;
      if (validacao.avisosOperacionais.length > 0) {
        html += `
          <div class="mt-2 pt-2 border-t border-amber-500/30 text-[11px] text-amber-300 space-y-1">
            <div class="font-bold text-amber-400">⚠️ Aviso Operacional de Cobertura (não impede o fechamento legal CLT):</div>
            ${validacao.avisosOperacionais.map(a => `<div>• ${escapeHtmlAttr(a)}</div>`).join('')}
          </div>
        `;
      }
      box.className = 'rounded-xl p-4 border border-emerald-500/40 bg-emerald-950/25 space-y-2';
      box.innerHTML = html;
    } else {
      let html = `
        <div class="flex items-start gap-2.5 text-red-300">
          <i data-lucide="shield-alert" class="w-5 h-5 text-red-400 shrink-0 mt-0.5"></i>
          <div class="space-y-1.5 flex-1">
            <div class="text-xs font-black uppercase tracking-wide text-red-400">⛔ FECHAMENTO BLOQUEADO — FORA DOS PADRÕES DA CLT (${validacao.errosCLT.length} irregularidade${validacao.errosCLT.length > 1 ? 's' : ''})</div>
            <div class="text-[11px] text-red-200">Corrija os pontos abaixo (nesta ou em outra semana do mês) para liberar o fechamento da edição:</div>
            <ul class="list-disc pl-4 space-y-1 text-[11px] text-red-200">
              ${validacao.errosCLT.map(err => `<li>${err}</li>`).join('')}
            </ul>
          </div>
        </div>
      `;
      if (validacao.avisosOperacionais.length > 0) {
        html += `
          <div class="mt-2 pt-2 border-t border-amber-500/30 text-[11px] text-amber-300 space-y-1">
            <div class="font-bold text-amber-400">⚠️ Avisos de Cobertura:</div>
            ${validacao.avisosOperacionais.map(a => `<div>• ${escapeHtmlAttr(a)}</div>`).join('')}
          </div>
        `;
      }
      box.className = 'rounded-xl p-4 border border-red-500/60 bg-red-950/35 space-y-2';
      box.innerHTML = html;
    }
  }

  if (btnConfirmar) {
    if (validacao.podeFechar) {
      btnConfirmar.disabled = false;
      btnConfirmar.className = 'px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-black rounded-xl text-xs flex items-center gap-1.5 shadow-md transition cursor-pointer';
      btnConfirmar.innerHTML = `<i data-lucide="shield-check" class="w-4 h-4"></i> Aplicar e Fechar Edição`;
    } else {
      btnConfirmar.disabled = true;
      btnConfirmar.className = 'px-5 py-2 bg-red-950/70 border border-red-500/50 text-red-300/80 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-not-allowed opacity-80';
      btnConfirmar.innerHTML = `<i data-lucide="lock" class="w-4 h-4"></i> Bloqueado pela CLT`;
    }
  }

  if (window.lucide) window.lucide.createIcons();
}

function confirmarEdicaoSemanaEscala() {
  if (!escalaEdicaoDraft) return;

  // Trava rigorosa no fechamento: revalida 100% das normas CLT (2 folgas/semana Seg-Dom + mín. 1 domingo/mês + máx. 6 dias seguidos)
  const validacao = recalcularEscalaCompleta(escalaEdicaoDraft, escalaEdicaoCelulasAlteradas);
  if (!validacao.podeFechar) {
    alert(
      'FECHAMENTO BLOQUEADO PELA LEGISLAÇÃO CLT!\n\n' +
      `Existem ${validacao.errosCLT.length} irregularidade(s) trabalhista(s) na escala editada.\n` +
      'Ajuste as folgas até que todas as regras da CLT estejam em conformidade (painel verde) antes de fechar.'
    );
    renderTabelaEdicaoSemana();
    return;
  }

  const nAlt = escalaEdicaoCelulasAlteradas.size;
  if (nAlt > 0) {
    const ok = confirm(
      `CONFIRMAR EDIÇÃO DE URGÊNCIA NA ESCALA?\n\n` +
      `• Alterações aplicadas: ${nAlt} célula(s)\n` +
      `• Auditoria CLT: 100% CONFORME (Máx. ${escalaEdicaoDraft.auditoria.maxDiasConsecutivos} dias consecutivos)\n\n` +
      `Deseja aplicar estas alterações e fechar o editor?`
    );
    if (!ok) return;

    escalaEdicaoDraft.editadaEm = new Date().toISOString();
    escalaAtualGerada = clonarEscalaProfundo(escalaEdicaoDraft);
    renderEscalaResultado();
  }

  escalaEdicaoDraft = null;
  escalaEdicaoCelulasAlteradas = new Set();
  const modal = document.getElementById('modalEditarSemanaEscala');
  if (modal) modal.classList.add('hidden');

  if (nAlt > 0) {
    alert('Edição aplicada com sucesso dentro dos padrões da CLT! Clique em "Salvar Escala" se desejar gravar esta atualização no histórico.');
  }
}

// =============================================================
// PWA ANDROID & NAVEGAÇÃO MOBILE (INSTALAÇÃO COMO APLICATIVO)
// =============================================================
let deferredPwaPrompt = null;

function isRunningAsInstalledApp() {
  return window.matchMedia('(display-mode: standalone)').matches ||
         window.navigator.standalone === true ||
         document.referrer.includes('android-app://');
}

function initPWAAndroid() {
  // Registrar Service Worker para habilitar download/instalação como App no Android
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js')
      .then(() => console.log('PWA Service Worker registrado com sucesso.'))
      .catch(err => console.warn('Falha ao registrar Service Worker:', err));
  }

  const btnHeader = document.getElementById('btnInstallAppHeader');
  const btnDrawer = document.getElementById('btnInstallAppDrawer');
  const banner = document.getElementById('pwaInstallBanner');

  // Se já estiver rodando como App instalado, esconde botões/banners de instalação
  if (isRunningAsInstalledApp()) {
    if (btnHeader) btnHeader.classList.add('hidden');
    if (btnDrawer) btnDrawer.classList.add('hidden');
    if (banner) banner.classList.add('hidden');
    return;
  }

  // Exibir botão discreto no header para permitir instalação a qualquer momento
  if (btnHeader) btnHeader.classList.remove('hidden');

  // Em dispositivos mobile Android/iOS, exibir banner amigável se usuário não dispensou
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const dismissed = localStorage.getItem('pwa_banner_dismissed') === '1';
  if (isMobile && !dismissed && banner) {
    banner.classList.remove('hidden');
  }

  // Capturar o prompt nativo oficial de instalação do Chrome/Edge Android
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (btnHeader) btnHeader.classList.remove('hidden');
    if (!dismissed && banner) banner.classList.remove('hidden');
  });

  // Quando o usuário concluir a instalação no Android
  window.addEventListener('appinstalled', () => {
    deferredPwaPrompt = null;
    if (btnHeader) btnHeader.classList.add('hidden');
    if (btnDrawer) btnDrawer.classList.add('hidden');
    if (banner) banner.classList.add('hidden');
  });
}

async function acionarInstalacaoPWA() {
  if (deferredPwaPrompt) {
    try {
      deferredPwaPrompt.prompt();
      const choice = await deferredPwaPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        deferredPwaPrompt = null;
        const banner = document.getElementById('pwaInstallBanner');
        const btnHeader = document.getElementById('btnInstallAppHeader');
        if (banner) banner.classList.add('hidden');
        if (btnHeader) btnHeader.classList.add('hidden');
      }
      return;
    } catch (err) {
      console.warn('Erro ao abrir prompt PWA:', err);
    }
  }

  // Fallback: exibir guia visual rápido para instalação pelo menu do navegador
  const modal = document.getElementById('modalPwaInstallHelp');
  if (modal) {
    modal.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
  }
}

function dispensarBannerPWA() {
  localStorage.setItem('pwa_banner_dismissed', '1');
  const banner = document.getElementById('pwaInstallBanner');
  if (banner) banner.classList.add('hidden');
}

function closeModalPwaHelp() {
  const modal = document.getElementById('modalPwaInstallHelp');
  if (modal) modal.classList.add('hidden');
}

function toggleMobileMenuDrawer(open) {
  const drawer = document.getElementById('mobileMenuDrawer');
  if (!drawer) return;
  if (open) {
    drawer.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
  } else {
    drawer.classList.add('hidden');
  }
}
