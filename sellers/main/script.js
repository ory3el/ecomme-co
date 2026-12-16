/* ── THEME ───────────────────────────────────────────────────────── */
function systemPrefersDark() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}
function effectiveTheme(pref) {
  return pref === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : pref;
}
function updateThemeSwitchUI(pref) {
  document.querySelectorAll('.theme-opt').forEach(function (btn) {
    var isActive = btn.dataset.themeChoice === pref;
    btn.setAttribute('aria-checked', String(isActive));
  });
}

function applyTheme(pref, opts) {
  opts = opts || {};
  try { localStorage.setItem('ecomme-theme', pref); } catch (e) {}
  var root = document.documentElement;
  if (!opts.silent) root.classList.add('theme-transition');
  root.setAttribute('data-theme', effectiveTheme(pref));
  root.setAttribute('data-theme-pref', pref);
  updateThemeSwitchUI(pref);
  if (!opts.silent) {
    window.setTimeout(function () { root.classList.remove('theme-transition'); }, 420);
  }
}

function initTheme() {
  var pref = document.documentElement.getAttribute('data-theme-pref') || 'auto';
  updateThemeSwitchUI(pref);

  // Live-follow the OS theme while the user's preference is "auto"
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () {
      var currentPref = document.documentElement.getAttribute('data-theme-pref') || 'auto';
      if (currentPref === 'auto') applyTheme('auto', { silent: false });
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
}

function initThemeToggle() {
  var wrap = document.getElementById('themeSwitch');
  if (!wrap) return;
  wrap.querySelectorAll('.theme-opt').forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyTheme(btn.dataset.themeChoice);
    });
  });
}

/* SCROLLBAR
   O painel usa as barras nativas (styles.css oculta .scrollbar-track/.custom-scrollbar).
   As posições relativas são mantidas para preservar o contexto dos elementos absolutos,
   mas não criamos trilhos invisíveis nem listeners artificiais de rolagem.
*/
const mainElement = document.querySelector('.app-main');
if (mainElement) mainElement.style.position = 'relative';
const sidebarElement = document.querySelector('.app-sb');
if (sidebarElement) sidebarElement.style.position = 'relative';

/* --------------------------------------------------------- */

function goToLogin() {
  const atualPage = window.location.pathname + window.location.search;
  window.location.href = '/login?redirect=' + encodeURIComponent(atualPage);
}

function goToStore() {
  const redirectSlug = String(myStoreData?.slug_url || '').toLowerCase();
  window.location.href = '/store/@' + redirectSlug;
}

function buttonLink(url) {
  window.location.href = url;
}

// const $ = id => document.getElementById(id);

// FAVICON
const favicon = document.getElementById('favicon');
    
function checkTheme(e) {
  if (!favicon) return;
  if (e.matches) {
    favicon.href = '/images/favicon-light.png';
  } else {
    favicon.href = '/images/favicon-blue.png';
  }
}
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
checkTheme(mqDark);
mqDark.addEventListener('change', checkTheme);


// ══ ESTADO COMPARTILHADO ═══════════════════════════════════
// Antes: myStoreId/editingProductId eram `let` presos dentro de um DOMContentLoaded e as demais funções
// só funcionavam porque a atribuição criava globais implícitas. Agora vivem num único escopo declarado.
// (userId e supabaseClient são declarados no <script> inline do index.html.)
let myStoreId = null;          // id da loja do usuário, no tipo original do banco (nunca convertido)
let myStoreData = null;        // última linha de `lojas` confirmada pelo banco
let editingProductId = null;
let appReady = false;          // só vira true depois de sessão + loja validadas
let storeChannel = null;       // canal Realtime único (evita assinaturas duplicadas)

let PRODS = [];
let ORDERS = [];
let productEngagementById = {};
let productEngagementStatus = 'idle';
let ordersByProduct = {};
let LEDGER = [];
let PAYOUTS = [];
let PAYOUT_ACCOUNT = null;
let BALANCE = null;
let ordersModule = 'unknown';  // 'ok' | 'missing' (migração não executada) | 'error'
let financeModule = 'unknown';
let productsModuleLoaded = false;
let productsModulePromise = null;
let ordersModuleLoaded = false;
let ordersModulePromise = null;
let financeModuleLoaded = false;
let financeModulePromise = null;
const months = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

// ══ HELPERS ════════════════════════════════════════════════
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtBRL = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDateTime = d => d ? new Date(d).toLocaleString('pt-BR', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' }) : '—';
const onlyDigits = v => String(v ?? '').replace(/\D/g, '');
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

function isNetworkError(err) {
  if (!err) return false;
  const m = String(err.message || err).toLowerCase();
  return err.name === 'AuthRetryableFetchError' || err.name === 'TypeError' || /failed to fetch|network|load failed|timeout/.test(m);
}
// 42P01 / PGRST205 = tabela inexistente; PGRST202 / 42883 = função inexistente → migração SQL ainda não executada
function isMissingRelation(err) {
  if (!err) return false;
  return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err.code) || /does not exist|could not find the (table|function)/i.test(err.message || '');
}
function hideLoading() {
  if (typeof hideLoadingModal === 'function') requestAnimationFrame(() => setTimeout(() => hideLoadingModal(), 180));
}

// Validadores (mesma lógica do cadastro)
function isValidCPF(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (let t = 9; t < 11; t++) {
    let sum = 0;
    for (let i = 0; i < t; i++) sum += +d[i] * (t + 1 - i);
    if (((sum * 10) % 11) % 10 !== +d[t]) return false;
  }
  return true;
}
function isValidCNPJ(d) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const calc = len => {
    const w = len === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += +d[i] * w[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === +d[12] && calc(13) === +d[13];
}
const isValidEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
function isValidPhoneBR(d) {
  if (d.length < 10 || d.length > 11) return false;
  const ddd = +d.slice(0, 2);
  return ddd >= 11 && ddd <= 99 && (d.length === 10 || d[2] === '9');
}
function parseBRL(str) {
  const n = parseFloat(String(str || '').replace(/[^\d,]/g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

// ══ STATUS DA LOJA → AÇÕES PERMITIDAS ══════════════════════
// Regra adotada (ajuste se sua política for outra):
//   ativa     → tudo liberado
//   pendente  → pode configurar a loja e preparar produtos; NÃO pode solicitar saque
//   suspensa  → somente leitura (nenhuma gravação)
const ACTIVE_STATUS = ['ativa', 'active'];
const SUSPENDED_STATUS = ['suspensa', 'suspenso', 'suspended', 'bloqueada', 'bloqueado', 'blocked', 'rejeitada', 'rejected'];
function storePhase(status) {
  const s = String(status || 'pendente').toLowerCase().trim();
  if (ACTIVE_STATUS.includes(s)) return 'active';
  if (SUSPENDED_STATUS.includes(s)) return 'suspended';
  return 'pending';
}
function storeCan(action) {
  const phase = storePhase(myStoreData && myStoreData.status);
  if (phase === 'suspended') return false;
  if (action === 'payout' || action === 'orders') return phase === 'active';
  return true;
}
function denyAction(action) {
  const phase = storePhase(myStoreData && myStoreData.status);
  const msg = phase === 'suspended'
    ? 'Sua loja está suspensa. Enquanto durar a suspensão, não é possível alterar dados. Fale com o suporte.'
    : (action === 'payout' ? 'Saques só ficam disponíveis depois que sua loja for aprovada.' : 'Esta ação só fica disponível depois que sua loja for aprovada.');
  toast(msg, 'err');
  return false;
}

// ══ PORTÃO DE ACESSO ═══════════════════════════════════════
const GATE_PANES = { checking: 'gateChecking', login: 'gateLogin', noStore: 'gateNoStore', error: 'gateError' };
function showGate(which) {
  const gate = $('authGate'), shell = $('appShell');
  Object.values(GATE_PANES).forEach(id => { const el = $(id); if (el) el.style.display = 'none'; });
  if (which === 'app') {
    gate.classList.add('hidden');
    shell.removeAttribute('inert');
    shell.style.visibility = '';
    shell.style.display = 'flex';
    shell.style.flexDirection = 'column';
    hideLoading();
    return;
  }
  const pane = $(GATE_PANES[which]);
  if (pane) pane.style.display = which === 'checking' ? 'flex' : 'block';
  gate.style.display = 'flex';
  gate.classList.remove('hidden');
  shell.setAttribute('inert', '');
  shell.style.visibility = 'hidden';
  if (which !== 'checking') hideLoading();
}

async function initDashboard() {
  initTheme();
  initThemeToggle();
  setText('dashDate', new Date().toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long', year:'numeric' }));
  showGate('checking');
  try {
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
    if (userError && isNetworkError(userError)) { showGate('error'); return; }
    if (!user || userError) { console.warn('User session not active.'); showGate('login'); return; }
    userId = user.id;

    // Uma única consulta decide: loja existe? (falha de rede NUNCA é tratada como "sem loja")
    const store = await fetchInitialStoreStatus();
    if (store && store.failed) { showGate('error'); return; }
    if (!store) { console.warn('Usuário autenticado, mas não possui loja.'); showGate('noStore'); return; }

    // O perfil é necessário para preencher a navegação antes de liberar o painel.
    await loadProfile(user);
    appReady = true;
    showGate('app');
    initNavigation();

    // Produtos, pedidos e financeiro são carregados sob demanda conforme a seção aberta.
    subscribeToStoreStatus();
    const target = pageFromHash() || localStorage.getItem('activePage') || 'dashboard';
    navigate(PAGE_LABELS[target] ? target : 'dashboard');
  } catch (err) {
    console.error('Falha ao iniciar o painel:', err);
    showGate('error');
  }
}
window.addEventListener('DOMContentLoaded', initDashboard);

// ══ PERFIL (mesma consulta de antes; sem os resquícios do formulário de cadastro) ═══
async function loadProfile(user) {
  try {
    const { data: profile, error } = await supabaseClient.from('profiles').select('full_name, avatar_url').eq('id', user.id).maybeSingle();
    if (error) throw error;
    if (!profile) return;
    const fullName = profile.full_name || 'Cliente';
    const email = user.email || '';
    setText('accSidebarName', fullName);
    setText('accSidebarEmail', email);
    if (profile.avatar_url && $('accSidebarAvatar')) $('accSidebarAvatar').src = profile.avatar_url;

    const parts = fullName.trim().split(' ');
    if ($('profileFirstName')) $('profileFirstName').value = parts[0] || '';
    if ($('profileLastName')) $('profileLastName').value = parts.slice(1).join(' ') || '';
    if ($('profileEmail')) $('profileEmail').value = email;
    if ($('sb-name') && fullName) $('sb-name').textContent = fullName;

    if (profile.avatar_url) {
      ['profileAvatar', 'headerAvatar'].forEach(id => {
        const img = $(id);
        if (!img) return;
        img.src = profile.avatar_url;
        Object.assign(img.style, { filter: 'none', width: '100%', height: '100%', borderRadius: '100%', objectFit: 'cover' });
      });
    }
  } catch (err) {
    console.warn('Perfil não carregado:', err);
    toast('Não foi possível carregar seu perfil agora.', 'err');
  }
}

// ══ PRODUTOS: carregamento ═════════════════════════════════
let stockZeroSyncWarningShown = false;

async function loadMyProducts() {
  if (myStoreId === null || myStoreId === undefined) return false;
  const { data, error } = await supabaseClient
    .from('products').select('*').eq('loja_id', myStoreId).order('id', { ascending: false });
  if (error) {
    console.error('Erro ao carregar produtos:', error);
    toast(isNetworkError(error) ? 'Sem conexão: não foi possível carregar seus produtos.' : 'Não foi possível carregar seus produtos.', 'err');
    return false;
  }

  // Estoque conhecido igual a zero força o produto para paused, inclusive produtos antigos.
  const loadedProducts = data || [];
  const zeroStockActiveIds = loadedProducts
    .filter(product => prodHasZeroStock(product) && !prodIsPaused(product))
    .map(product => product.id);
  if (zeroStockActiveIds.length) {
    const { data: pausedRows, error: pauseError } = await supabaseClient.from('products')
      .update({ badge: 'paused' }).eq('loja_id', myStoreId).in('id', zeroStockActiveIds).select('id');
    const persistedIds = new Set((pausedRows || []).map(row => String(row.id)));
    if (pauseError || persistedIds.size !== zeroStockActiveIds.length) {
      console.warn('[Ecomme estoque] Não foi possível persistir a pausa de todos os produtos sem estoque:', pauseError || 'Alguns produtos não foram atualizados.');
      if (!stockZeroSyncWarningShown) {
        toast('Alguns produtos sem estoque não puderam ser pausados no banco. Verifique as permissões da tabela products.', 'err');
        stockZeroSyncWarningShown = true;
      }
    }
  }
  // Mesmo se a sincronização falhar, a interface nunca oferece ativação para estoque zero.
  loadedProducts.forEach(product => { if (prodHasZeroStock(product)) product.badge = 'paused'; });
  PRODS = loadedProducts;
  productsModuleLoaded = true;
  rebuildProductFilterIndex();
  buildProdTable();
  loadStoreProductEngagement().catch(error => console.warn('[Ecomme métricas] Falha ao carregar indicadores:', error));
  const bdg = $('sbProdBdg');
  if (bdg) { bdg.textContent = PRODS.length; bdg.style.display = PRODS.length > 0 ? 'inline-block' : 'none'; }
  buildTopProducts();
  requestPendingProductColorAnalysis();
  refreshDashboardViews();
  return true;
}

// Processa gradualmente produtos antigos que ainda não possuem cores analisadas.
function requestPendingProductColorAnalysis() {
  if (window.__ecommeColorBackfillStarted || !supabaseClient?.functions?.invoke) return;
  window.__ecommeColorBackfillStarted = true;
  supabaseClient.functions.invoke('analyze-product-colors', { body: { action: 'analyze_pending', limit: 6 } })
    .then(({ data, error }) => {
      if (error) console.warn('[Ecomme cores] Não foi possível iniciar a análise dos produtos antigos:', error);
      else if (data?.processed) console.info(`[Ecomme cores] ${data.processed} produto(s) analisado(s) nesta visita.`);
    })
    .catch(error => console.warn('[Ecomme cores] Falha na análise gradual:', error));
}
// ══ NAVEGAÇÃO ══════════════════════════════════════════════
let hasUnsavedChanges = false;
let dirtySource = null;        // 'config' | 'product' — define o que é descartado
let pendingPage = null;
let navBound = false;

const PAGE_LABELS = { dashboard:'Dashboard', 'novo-produto':'Novo Produto', produtos:'Meus Produtos', pedidos:'Pedidos', financas:'Financeiro', config:'Configurações', loja:'Minha Loja' };
const HASH_PAGES = { painel:'dashboard', dashboard:'dashboard', produtos:'produtos', 'produtos/novo':'novo-produto', 'novo-produto':'novo-produto', pedidos:'pedidos', financas:'financas', saque:'financas', configuracoes:'config', config:'config', loja:'loja' };

// Antes: '#painel'.replace('/seller/main','') nunca casava com o mapa (a chave não tem '#').
function pageFromHash() {
  const h = decodeURIComponent(location.hash || '').replace(/^#\/?/, '').replace(/^sellers?\/main\/?/, '').replace(/\/$/, '');
  return HASH_PAGES[h] || null;
}

// Retorna true se a navegação aconteceu. Nunca depende de `event` global.
function navigate(page, btn, opts) {
  opts = opts || {};
  if (!appReady) return false;                          // nada é ativado antes de sessão + loja validadas
  const panel = $('page-' + page);
  if (!panel) return false;
  if (hasUnsavedChanges && !opts.force) {
    pendingPage = page;
    showConfirm('Você tem alterações não salvas. <br>Deseja sair sem salvar?', 'Atenção', '⚠️');
    return false;
  }
  document.querySelectorAll('.page').forEach(p => p.classList.remove('on'));
  document.querySelectorAll('.nav-btn, .mob-btn').forEach(b => b.classList.remove('on'));
  panel.classList.add('on');
  document.querySelectorAll(`[data-page="${page}"]`).forEach(b => b.classList.add('on'));
  setText('bcText', PAGE_LABELS[page] || page);
  try { localStorage.setItem('activePage', page); } catch (e) {}
  const mainEl = document.querySelector('.app-main');
  if (mainEl) mainEl.scrollTo({ top: 0, behavior: 'smooth' });
  // Cada módulo é buscado uma única vez por sessão e apenas quando necessário.
  ensurePageData(page).catch(error => console.error(`[Ecomme painel] Falha ao carregar a seção ${page}:`, error));
  return true;
}

// Um único listener por botão (antes havia dois: um navegava, o outro tentava bloquear).
function initNavigation() {
  if (navBound) return;
  navBound = true;
  initProductsTable();   // ligação dos cliques da tabela de produtos (Editar/Duplicar/Pausar/Exportar/Excluir)
  initOrdersWrap();      // ligação dos cliques dos cards de pedidos (Detalhes/Despachar/Aprovar devolução)
  document.querySelectorAll('.nav-btn[data-page], .mob-btn[data-page]').forEach(btn => {
    btn.addEventListener('click', ev => {
      ev.preventDefault();
      const page = btn.dataset.page;
      if (navigate(page) && page === 'novo-produto') clearProductForm();
    });
  });
  window.addEventListener('hashchange', () => { const p = pageFromHash(); if (p) navigate(p); });

  // Só campos do formulário de produto e das configurações contam como "alterações" (busca/filtros não).
  [['#page-config', 'config'], ['#page-novo-produto', 'product']].forEach(([sel, source]) => {
    document.querySelectorAll(`${sel} .inp, ${sel} .ta, ${sel} .sel, ${sel} input[type="checkbox"]`).forEach(el => {
      // O @ tem salvamento próprio e confirmação transacional; não entra no botão geral de configurações.
      if (el.id === 'cfgStoreSlug') return;
      const mark = () => { if (appReady) { hasUnsavedChanges = true; dirtySource = source; } };
      el.addEventListener('input', mark);
      el.addEventListener('change', mark);
    });
  });
}

// "Sair sem salvar": descarta de verdade o que estava em edição e só então navega.
function discardUnsaved() {
  const src = dirtySource;
  hasUnsavedChanges = false;
  dirtySource = null;
  if (src === 'config' && myStoreData) renderStoreState(myStoreData.status, myStoreData.slug_url, myStoreData);
  if (src === 'product') clearProductForm();
}
function confirmUnsave() {
  const modal = $('confirmModal');
  if (modal) modal.classList.remove('active');
  if (typeof confirmTimerId !== 'undefined' && confirmTimerId) clearInterval(confirmTimerId);
  discardUnsaved();
  const dest = pendingPage;
  pendingPage = null;
  if (dest) navigate(dest, null, { force: true });
}

window.addEventListener('beforeunload', event => {
  if (hasUnsavedChanges) { event.preventDefault(); event.returnValue = ''; }
});
// ══ CSV (exportações reais; células que começam com = + - @ são neutralizadas) ═══
function downloadCsv(filename, rows) {
  const cell = v => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = '\uFEFF' + rows.map(r => r.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ══ INDICADORES DE INTENÇÃO DE COMPRA (dados agregados) ═══════════════
function isMissingProductEngagementRpc(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || code === '42P01' ||
    message.includes('track_product_engagement') || message.includes('get_store_product_engagement') ||
    message.includes('does not exist');
}

async function loadStoreProductEngagement() {
  const ids = PRODS.map(product => String(product.id)).filter(Boolean);
  productEngagementById = {};
  if (!ids.length || !myStoreId) {
    productEngagementStatus = 'ready';
    buildProdTable();
    return;
  }
  productEngagementStatus = 'loading';
  const batches = [];
  for (let index = 0; index < ids.length; index += 100) batches.push(ids.slice(index, index + 100));
  try {
    for (const batch of batches) {
      const { data, error } = await supabaseClient.rpc('get_store_product_engagement', {
        p_store_id: String(myStoreId),
        p_product_ids: batch
      });
      if (error) throw error;
      (data || []).forEach(row => {
        productEngagementById[String(row.product_id)] = {
          views: Number(row.views) || 0,
          favorites: Number(row.favorites) || 0,
          carts: Number(row.carts) || 0,
          shares: Number(row.shares) || 0
        };
      });
    }
    productEngagementStatus = 'ready';
  } catch (error) {
    productEngagementStatus = isMissingProductEngagementRpc(error) ? 'missing' : 'error';
    if (productEngagementStatus === 'missing') {
      console.warn('[Ecomme métricas] Execute product-engagement-analytics.sql no Supabase para habilitar os indicadores.');
    } else {
      console.error('[Ecomme métricas] Não foi possível carregar os indicadores:', error);
    }
  }
  buildProdTable();
}

function ensureProductAnalyticsModal() {
  let modal = $('productAnalyticsModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'productAnalyticsModal';
  modal.className = 'pa-modal';
  modal.setAttribute('aria-hidden', 'true');
  modal.innerHTML = `
    <div class="pa-backdrop" data-pa-close></div>
    <section class="pa-dialog" role="dialog" aria-modal="true" aria-labelledby="paTitle">
      <header class="pa-header">
        <div><span class="pa-eyebrow">ANÁLISE DO PRODUTO</span><h3 id="paTitle">Intenção de compra</h3><p id="paProductName"></p></div>
        <button type="button" class="pa-close" data-pa-close aria-label="Fechar indicadores"><i class="fa-solid fa-xmark"></i></button>
      </header>
      <div class="pa-body">
        <div class="pa-grid">
          <article class="pa-metric pa-blue"><span><i class="fa-regular fa-eye"></i> Visualizações</span><strong id="paViews">—</strong><small>Visitantes únicos aproximados</small></article>
          <article class="pa-metric pa-pink"><span><i class="fa-regular fa-heart"></i> Favoritos</span><strong id="paFavorites">—</strong><small id="paFavoritesRate">—</small></article>
          <article class="pa-metric pa-orange"><span><i class="fa-solid fa-cart-shopping"></i> Carrinho</span><strong id="paCarts">—</strong><small id="paCartsRate">—</small></article>
          <article class="pa-metric pa-purple"><span><i class="fa-solid fa-share-nodes"></i> Compartilhamentos</span><strong id="paShares">—</strong><small id="paSharesRate">—</small></article>
          <article class="pa-metric pa-green pa-metric-wide"><span><i class="fa-solid fa-bag-shopping"></i> Pedidos com este produto</span><strong id="paOrders">—</strong><small id="paUnits">—</small></article>
        </div>
        <p class="pa-footnote" id="paFootnote"></p>
      </div>
      <footer class="pa-footer"><button type="button" class="btn btn-o" data-pa-close>Fechar</button></footer>
    </section>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', event => {
    if (event.target.closest('[data-pa-close]')) closeProductAnalytics();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('productAnalyticsModal')?.classList.contains('is-open')) closeProductAnalytics();
  });
  return modal;
}

function formatEngagementCount(value) {
  return Math.max(0, Number(value) || 0).toLocaleString('pt-BR');
}

function engagementRate(value, views) {
  return views > 0 ? `${(Number(value || 0) / views * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% das visualizações` : 'Sem visualizações registradas';
}

function openProductAnalytics(productId) {
  const product = findProd(productId);
  if (!product) return;
  const modal = ensureProductAnalyticsModal();
  const stats = productEngagementById[String(productId)] || { views: 0, favorites: 0, carts: 0, shares: 0 };
  const views = stats.views || 0;
  const orders = Number(ordersByProduct[String(productId)]) || 0;
  const units = Number(soldByProduct[String(productId)]) || 0;
  $('paProductName').textContent = product.name || 'Produto';
  $('paViews').textContent = formatEngagementCount(views);
  $('paFavorites').textContent = formatEngagementCount(stats.favorites);
  $('paCarts').textContent = formatEngagementCount(stats.carts);
  $('paShares').textContent = formatEngagementCount(stats.shares);
  $('paOrders').textContent = formatEngagementCount(orders);
  $('paFavoritesRate').textContent = engagementRate(stats.favorites, views);
  $('paCartsRate').textContent = engagementRate(stats.carts, views);
  $('paSharesRate').textContent = engagementRate(stats.shares, views);
  $('paUnits').textContent = `${formatEngagementCount(units)} ${units === 1 ? 'unidade vendida' : 'unidades vendidas'}`;
  $('paFootnote').textContent = productEngagementStatus === 'missing'
    ? 'Os eventos de visualização, favoritos, carrinho e compartilhamento ainda não estão configurados. Execute o arquivo product-engagement-analytics.sql no SQL Editor do Supabase e recarregue o painel.'
    : productEngagementStatus === 'error'
      ? 'Não foi possível carregar os eventos de engajamento agora. Tente atualizar o painel.'
      : ordersModule === 'ok'
        ? 'Os pedidos e unidades refletem o histórico de até 200 pedidos mais recentes carregados pelo painel. Os demais indicadores contam navegadores únicos por produto.'
        : 'Os pedidos dependem do módulo de pedidos. Os demais indicadores contam navegadores únicos por produto.';
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('pa-modal-open');
  modal.querySelector('.pa-close')?.focus();
}

function closeProductAnalytics() {
  const modal = $('productAnalyticsModal');
  if (!modal) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('pa-modal-open');
}

// ══ MODAL DE DETALHES DO PRODUTO ═══════════════════════════
let productDetailsOpener = null;

function safeProductImageUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(String(value), window.location.href);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch (error) { return ''; }
}

function ensureProductDetailsModal() {
  let modal = $('productDetailsModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'productDetailsModal';
  modal.className = 'pd-modal';
  modal.setAttribute('aria-hidden', 'true');
  modal.innerHTML = `
    <div class="pd-backdrop" data-pd-close></div>
    <section class="pd-dialog" role="dialog" aria-modal="true" aria-labelledby="pdTitle">
      <header class="pd-header">
        <div><span class="pd-eyebrow">CATÁLOGO DA LOJA</span><h3 id="pdTitle">Detalhes do produto</h3><p id="pdSubtitle"></p></div>
        <button type="button" class="pd-close" data-pd-close aria-label="Fechar detalhes"><i class="fa-solid fa-xmark"></i></button>
      </header>
      <div class="pd-content" id="pdContent"></div>
      <footer class="pd-footer" id="pdActions"></footer>
    </section>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', event => {
    if (event.target.closest('[data-pd-close]')) { closeProductDetails(); return; }
    const thumb = event.target.closest('[data-pd-image-index]');
    if (thumb) {
      const hero = modal.querySelector('#pdHeroImage');
      if (hero && thumb.dataset.imageUrl) {
        hero.src = thumb.dataset.imageUrl;
        modal.querySelectorAll('.pd-thumb').forEach(button => button.classList.toggle('is-active', button === thumb));
      }
      return;
    }
    const action = event.target.closest('[data-pd-action]');
    if (!action) return;
    const id = modal.dataset.productId;
    const product = findProd(id);
    if (!product) { closeProductDetails(); return; }
    const command = action.dataset.pdAction;
    if (command === 'export') { exportProductsCsv([product]); toast('Dados do produto exportados.', 'ok'); return; }
    if (command === 'analytics') { closeProductDetails(); openProductAnalytics(id); return; }
    if (command === 'view') {
      window.open(`/product/${encodeURIComponent(String(product.id))}/`, '_blank', 'noopener,noreferrer');
      return;
    }
    closeProductDetails();
    if (command === 'edit') editProduct(id);
    else if (command === 'duplicate') duplicateProduct(id);
    else if (command === 'pause') toggleProductPause(id);
    else if (command === 'delete') deleteProduct(id);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('productDetailsModal')?.classList.contains('is-open')) closeProductDetails();
  });
  return modal;
}

function openProductDetails(productId, opener) {
  const product = findProd(productId);
  if (!product) return;
  const modal = ensureProductDetailsModal();
  const stats = productEngagementById[String(productId)] || {};
  const unitsSold = Number(soldByProduct[String(productId)]) || 0;
  const ordersCount = Number(ordersByProduct[String(productId)]) || 0;
  const stockKnown = Object.prototype.hasOwnProperty.call(product, 'stock') && product.stock !== null;
  const stock = stockKnown ? prodStock(product) : null;
  const paused = prodIsPaused(product);
  const category = prodCategory(product) || 'Sem categoria';
  const images = [...new Set([product.image_url, ...(Array.isArray(product.gallery_urls) ? product.gallery_urls : [])]
    .map(safeProductImageUrl).filter(Boolean))];
  const hero = images[0] || '';
  const description = String(product.desc || product.description || '').trim();
  const features = Array.isArray(product.features) ? product.features.map(item => typeof item === 'string' ? item : item?.name || item?.label || '').filter(Boolean) : [];
  const warranty = product.warranty_contract && typeof product.warranty_contract === 'object'
    ? [product.warranty_contract.duration, product.warranty_contract.unit, product.warranty_contract.coverage].filter(Boolean).join(' · ')
    : [product.warranty_type, product.warranty].filter(Boolean).join(' · ');
  const engagementValue = key => productEngagementStatus === 'ready'
    ? formatEngagementCount(stats[key] || 0)
    : productEngagementStatus === 'missing' ? 'N/D' : productEngagementStatus === 'error' ? '—' : 'Carregando…';
  const stockLabel = stockKnown ? `${formatEngagementCount(stock)} un.` : 'Não informado';
  const stockClass = stockKnown && stock === 0 ? 'is-empty' : stockKnown && stock < 5 ? 'is-low' : 'is-ok';
  const featuresHtml = features.length ? `<div class="pd-feature-list">${features.map(feature => `<span>${escapeHtml(feature)}</span>`).join('')}</div>` : '';
  const thumbnailsHtml = images.length > 1 ? `<div class="pd-thumbnails" aria-label="Imagens do produto">${images.map((url, index) => `<button type="button" class="pd-thumb ${index === 0 ? 'is-active' : ''}" data-pd-image-index="${index}" data-image-url="${escapeHtml(url)}" aria-label="Exibir imagem ${index + 1}"><img src="${escapeHtml(url)}" alt="" loading="lazy"></button>`).join('')}</div>` : '';
  const statusHtml = paused
    ? '<span class="pd-status is-paused"><i class="fa-solid fa-pause"></i> Pausado</span>'
    : '<span class="pd-status is-active"><i class="fa-solid fa-circle"></i> Ativo</span>';

  modal.dataset.productId = String(product.id);
  modal.querySelector('#pdTitle').textContent = product.name || 'Produto sem nome';
  modal.querySelector('#pdSubtitle').textContent = `ID ${product.id}${product.sku ? ` · SKU ${product.sku}` : ''}`;
  modal.querySelector('#pdContent').innerHTML = `
    <div class="pd-layout">
      <div class="pd-visual-column">
        <div class="pd-hero ${hero ? '' : 'is-empty'}">${hero ? `<img id="pdHeroImage" src="${escapeHtml(hero)}" alt="${escapeHtml(product.name || 'Imagem do produto')}">` : `<div class="pd-no-image"><span>${escapeHtml(product.emoji || '📦')}</span><small>Sem imagem cadastrada</small></div>`}</div>
        ${thumbnailsHtml}
        <div class="pd-identifiers"><span><i class="fa-solid fa-fingerprint"></i> ${escapeHtml(String(product.id))}</span>${product.sku ? `<span><i class="fa-solid fa-barcode"></i> ${escapeHtml(product.sku)}</span>` : ''}</div>
      </div>
      <div class="pd-info-column">
        <div class="pd-topline">${statusHtml}<span class="pd-category">${escapeHtml(category)}</span></div>
        <div class="pd-price-block"><small>Preço de venda</small><strong>${fmtBRL(product.price)}</strong>${product.shipping ? '<span class="pd-shipping"><i class="fa-solid fa-truck-fast"></i> Frete grátis</span>' : ''}</div>
        <div class="pd-summary-grid">
          <article class="pd-summary-card"><span><i class="fa-solid fa-boxes-stacked"></i> Estoque</span><strong class="${stockClass}">${escapeHtml(stockLabel)}</strong></article>
          <article class="pd-summary-card"><span><i class="fa-solid fa-bag-shopping"></i> Unidades vendidas</span><strong>${ordersModule === 'ok' ? formatEngagementCount(unitsSold) : '—'}</strong><small>${ordersModule === 'ok' ? `${formatEngagementCount(ordersCount)} pedido(s) · até 200 pedidos recentes` : 'Módulo de pedidos indisponível'}</small></article>
        </div>
        <section class="pd-intent-section">
          <div class="pd-section-heading"><span>Intenção de compra</span><button type="button" data-pd-action="analytics">Ver indicadores <i class="fa-solid fa-arrow-up-right-from-square"></i></button></div>
          <div class="pd-intent-grid">
            <div><small><i class="fa-regular fa-eye"></i> Visualizações</small><strong>${engagementValue('views')}</strong></div>
            <div><small><i class="fa-regular fa-heart"></i> Favoritos</small><strong>${engagementValue('favorites')}</strong></div>
            <div><small><i class="fa-solid fa-cart-shopping"></i> Carrinhos</small><strong>${engagementValue('carts')}</strong></div>
            <div><small><i class="fa-solid fa-share-nodes"></i> Compartilhamentos</small><strong>${engagementValue('shares')}</strong></div>
          </div>
          <p class="pd-intent-note">${productEngagementStatus === 'missing' ? 'Indicadores não configurados no banco de dados.' : productEngagementStatus === 'error' ? 'Não foi possível carregar os indicadores.' : 'Contagens agregadas disponíveis para este produto.'}</p>
        </section>
      </div>
    </div>
    <div class="pd-description-grid">
      <section class="pd-description-block"><div class="pd-section-heading">Descrição</div><p>${description ? escapeHtml(description).replace(/\r?\n/g, '<br>') : '<span class="pd-muted">Nenhuma descrição cadastrada.</span>'}</p>${featuresHtml}</section>
      <section class="pd-extra-block"><div class="pd-section-heading">Informações adicionais</div><dl>
        <div><dt>Categoria</dt><dd>${escapeHtml(category)}</dd></div>
        <div><dt>SKU</dt><dd>${escapeHtml(product.sku || 'Não informado')}</dd></div>
        <div><dt>Frete</dt><dd>${product.shipping ? 'Frete grátis' : 'Conforme configuração da loja'}</dd></div>
        ${warranty ? `<div><dt>Garantia</dt><dd>${escapeHtml(warranty)}</dd></div>` : ''}
        <div><dt>Status</dt><dd>${paused ? 'Pausado' : 'Ativo'}</dd></div>
      </dl></section>
    </div>`;
  modal.querySelector('#pdActions').innerHTML = `
    <div class="pd-action-primary">
      <button type="button" class="pd-btn pd-btn-primary" data-pd-action="edit"><i class="fa-solid fa-pen"></i> Editar produto</button>
      <a class="pd-btn pd-btn-outline" href="/product/${encodeURIComponent(String(product.id))}/" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square"></i> Página do produto</a>
    </div>
    <div class="pd-action-secondary">
      <button type="button" class="pd-btn" data-pd-action="duplicate"><i class="fa-regular fa-copy"></i> Duplicar</button>
      <button type="button" class="pd-btn" data-pd-action="pause"><i class="fa-solid ${paused ? 'fa-play' : 'fa-pause'}"></i> ${paused ? 'Reativar' : 'Pausar'}</button>
      <button type="button" class="pd-btn" data-pd-action="export"><i class="fa-solid fa-file-arrow-down"></i> Exportar CSV</button>
      <button type="button" class="pd-btn pd-btn-danger" data-pd-action="delete"><i class="fa-regular fa-trash-can"></i> Excluir</button>
    </div>`;
  productDetailsOpener = opener || null;
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('pd-modal-open');
  modal.querySelector('.pd-close')?.focus();
}

function closeProductDetails() {
  const modal = $('productDetailsModal');
  if (!modal) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('pd-modal-open');
  if (productDetailsOpener?.isConnected) productDetailsOpener.focus({ preventScroll: true });
  productDetailsOpener = null;
}

// ══ PRODUTOS: lista, filtros, ações ════════════════════════
let prodFilter = 'all', prodQuery = '', prodCat = '', prodPageNum = 1;
const PROD_PAGE_SIZE = 20;
let soldByProduct = {};                       // preenchido a partir dos itens de pedidos reais

const findProd = id => PRODS.find(p => String(p.id) === String(id));   // ids comparados como texto
const prodIsPaused = p => p.badge === 'paused';
const prodHasZeroStock = p => p && Object.prototype.hasOwnProperty.call(p, 'stock') && p.stock !== null && p.stock !== '' && Number.isFinite(Number(p.stock)) && Number(p.stock) <= 0;
const prodStock = p => Number(p.stock) || 0;
const prodCategory = p => Array.isArray(p.cat) ? (p.cat[0] || '') : (p.cat || '');

// Índice derivado: evita recalcular nome, categoria, estoque e contagens a cada tecla.
let productFilterIndex = [];
let productFilterStats = { all: 0, active: 0, paused: 0, low: 0, categories: [] };
let productFilterCategoriesKey = null;
let prodSearchFrame = 0;

function rebuildProductFilterIndex() {
  const categories = new Set();
  const stats = { all: PRODS.length, active: 0, paused: 0, low: 0, categories: [] };
  productFilterIndex = PRODS.map(product => {
    const category = prodCategory(product);
    const paused = prodIsPaused(product);
    const stock = prodStock(product);
    const row = {
      product,
      name: String(product.name || '').toLowerCase(),
      id: String(product.id ?? '').toLowerCase(),
      category,
      paused,
      lowStock: stock < 5
    };
    if (category) categories.add(category);
    if (paused) stats.paused++;
    else stats.active++;
    if (row.lowStock) stats.low++;
    return row;
  });
  stats.categories = [...categories].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  productFilterStats = stats;
  productFilterCategoriesKey = null;
}

function getFilteredProds() {
  const q = prodQuery.trim().toLowerCase();
  const result = [];
  for (const row of productFilterIndex) {
    if (prodFilter === 'active' && row.paused) continue;
    if (prodFilter === 'paused' && !row.paused) continue;
    if (prodFilter === 'low' && !row.lowStock) continue;
    if (prodCat && row.category !== prodCat) continue;
    if (q && !row.name.includes(q) && !row.id.includes(q)) continue;
    result.push(row.product);
  }
  return result;
}

function updateProdCounts() {
  const counts = productFilterStats;
  document.querySelectorAll('#page-produtos .stab[data-filter]').forEach(tab => {
    tab.textContent = `${tab.dataset.label} (${counts[tab.dataset.filter] ?? 0})`;
  });
  const sel = $('prodCatFilter');
  if (!sel) return;
  const cats = counts.categories;
  const key = JSON.stringify(cats);
  if (productFilterCategoriesKey !== key) {
    sel.innerHTML = '<option value="">Todas as categorias</option>' + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    productFilterCategoriesKey = key;
  }
  const selected = cats.includes(prodCat) ? prodCat : '';
  if (sel.value !== selected) sel.value = selected;
  if (prodCat !== selected) prodCat = selected;
}

function buildProdTable(filter) {
  if (filter !== undefined) { prodFilter = filter; prodPageNum = 1; }
  const body = $('prodTbody');
  if (!body) return;
  if (productFilterIndex.length !== PRODS.length) rebuildProductFilterIndex();
  updateProdCounts();

  const all = getFilteredProds();
  const pages = Math.max(1, Math.ceil(all.length / PROD_PAGE_SIZE));
  if (prodPageNum > pages) prodPageNum = pages;
  const slice = all.slice((prodPageNum - 1) * PROD_PAGE_SIZE, prodPageNum * PROD_PAGE_SIZE);
  const renderSignature = slice.length
    ? `${ordersModule}|${productEngagementStatus}|` + slice.map(p => {
        const engagement = productEngagementById[String(p.id)] || {};
        return JSON.stringify([p.id, p.name, p.sku, prodCategory(p), p.price, prodStock(p), p.badge, p.image_url, p.emoji, soldByProduct[String(p.id)] || 0, engagement.views || 0]);
      }).join('|')
    : `empty:${PRODS.length ? 'filtered' : 'catalog'}:${PRODS.length}`;

  // Busca e filtros não recriam a tabela quando a mesma página de linhas continua visível.
  if (body.dataset.renderSignature !== renderSignature) {
    if (!slice.length) {
      body.innerHTML = `<tr class="empty-row"><td colspan="10">${PRODS.length ? 'Nenhum produto encontrado com esses filtros.' : 'Você ainda não cadastrou produtos. Clique em “+ Novo Produto” para começar.'}</td></tr>`;
    } else {
      body.innerHTML = slice.map(p => {
      const stock = prodStock(p);
      const stClass = stock < 5 ? 'stock-low' : stock < 15 ? 'stock-med' : 'stock-ok';
      const isPaused = prodIsPaused(p);
      const statusLabel = isPaused ? 'Pausado' : 'Ativo';
      const statusAction = isPaused ? 'reativar' : 'pausar';
      const stTag = `<button type="button" class="tag ${isPaused ? 'tag-gray' : 'tag-green'} status-tag-btn" data-act="pause" data-id="${escapeHtml(p.id)}" aria-pressed="${isPaused}" aria-label="Status ${statusLabel}. Clique para ${statusAction} ${escapeHtml(p.name)}" title="Clique para ${statusAction} o produto"><i class="fa-solid ${isPaused ? 'fa-pause' : 'fa-circle'}" aria-hidden="true"></i> ${statusLabel}</button>`;
      const sold = soldByProduct[String(p.id)];
      const soldTxt = (ordersModule === 'ok') ? `${sold || 0} vendas` : '—';
      const engagement = productEngagementById[String(p.id)] || {};
      const viewsTxt = productEngagementStatus === 'missing' ? 'Configurar' : productEngagementStatus === 'loading' ? 'Carregando…' : formatEngagementCount(engagement.views || 0);
      const media = p.image_url
        ? `<img src="${escapeHtml(p.image_url)}" loading="lazy" decoding="async" fetchpriority="low" width="44" height="44" alt="${escapeHtml(p.name)}">`
        : '';
      const id = escapeHtml(p.id);
      return `<tr class="product-data-row" data-product-row data-id="${id}" tabindex="0" aria-label="Ver detalhes do produto ${escapeHtml(p.name)}">
      <td class="chk-col"><input type="checkbox" class="chk" aria-label="Selecionar ${escapeHtml(p.name)}"></td>
      <td><div class="fac gap10">
        <div class="prod-thumb">${escapeHtml(p.emoji || '📦')}${media}</div>
        <div><div class="fs12 fw6">${escapeHtml(p.name)}</div><div class="fs10 muted">ID: ${id}</div></div>
      </div></td>
      <td class="fs11 muted">${escapeHtml(p.sku || '—')}</td>
      <td><span class="tag tag-blue fs10">${escapeHtml(prodCategory(p) || 'Sem categoria')}</span></td>
      <td class="sora fw7 blue fs13">${fmtBRL(p.price)}</td>
      <td><button type="button" class="stock-val stock-edit-btn ${stClass}" data-act="stock" data-id="${id}" aria-haspopup="dialog" aria-label="Alterar estoque de ${escapeHtml(p.name)}. Atualmente ${stock} unidades." title="Clique para alterar o estoque">${stock} un.</button></td>
      <td class="fs11 muted">${soldTxt}</td>
      <td data-label="Intenção de compra"><button type="button" class="pa-open-btn" data-act="analytics" data-id="${id}"><i class="fa-solid fa-chart-line"></i><span>Indicadores</span><small>${viewsTxt} visualizações</small></button></td>
      <td>${stTag}</td>
      <td><div class="fac gap4 row-acts">
        <button class="btn btn-ghost btn-xs" data-act="edit" data-id="${id}"><i class="fa-solid fa-pen"></i> Editar</button>
        <div class="action-dots" role="button" tabindex="0" aria-label="Mais ações" aria-haspopup="menu" onclick="toggleMenu(event, this)"><i class="fa-solid fa-ellipsis-vertical"></i>
          <div class="action-menu" role="menu">
            <div class="am-item" role="menuitem" data-act="dup" data-id="${id}"><i class="fa-regular fa-copy"></i> Duplicar</div>
            <div class="am-item" role="menuitem" data-act="pause" data-id="${id}">${prodIsPaused(p) ? '<i class="fa-solid fa-play"></i> Reativar' : '<i class="fa-solid fa-pause"></i> Pausar'}</div>
            <div class="am-item" role="menuitem" data-act="export" data-id="${id}"><i class="fa-solid fa-file-arrow-down"></i> Exportar (CSV)</div>
            <div class="am-item red" role="menuitem" data-act="del" data-id="${id}"><i class="fa-regular fa-trash-can"></i> Excluir</div>
          </div>
        </div>
      </div></td>
    </tr>`;
      }).join('');
    }
    body.dataset.renderSignature = renderSignature;
  }
  setText('prodCount', `Mostrando ${slice.length} de ${all.length} produtos`);
  const prev = $('prodPrev'), next = $('prodNext');
  if (prev) prev.disabled = prodPageNum <= 1;
  if (next) next.disabled = prodPageNum >= pages;
}

function initProductsTable() {
  const tb = $('prodTbody');
  if (!tb || tb.dataset.bound) return;
  tb.dataset.bound = '1';
  tb.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act]');
    if (el) {
      ev.stopPropagation();
      closeActionMenus();
      const id = el.dataset.id;
      ({ edit: editProduct, dup: duplicateProduct, pause: toggleProductPause, del: deleteProduct,
         stock: openStockEditModal,
         analytics: openProductAnalytics,
         export: pid => { const p = findProd(pid); if (p) exportProductsCsv([p]); } })[el.dataset.act]?.(id, el);
      return;
    }
    const row = ev.target.closest('tr[data-product-row]');
    if (!row || ev.target.closest('button,a,input,select,textarea,[role="menu"],.action-dots,.action-menu')) return;
    openProductDetails(row.dataset.id, row);
  });
  tb.addEventListener('keydown', ev => {
    if (!['Enter', ' '].includes(ev.key) || ev.target !== ev.target.closest('tr[data-product-row]')) return;
    ev.preventDefault();
    const row = ev.target.closest('tr[data-product-row]');
    if (row) openProductDetails(row.dataset.id, row);
  });
}

function toggleAll(cb) { document.querySelectorAll('#prodTbody .chk').forEach(c => c.checked = cb.checked); }
function filterProds(btn, f) {
  document.querySelectorAll('#page-produtos .stab').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  buildProdTable(f);
}
function onProdSearch(el) {
  prodQuery = el.value;
  prodPageNum = 1;
  if (prodSearchFrame) cancelAnimationFrame(prodSearchFrame);
  prodSearchFrame = requestAnimationFrame(() => { prodSearchFrame = 0; buildProdTable(); });
}
function onProdCatChange(el) { prodCat = el.value; prodPageNum = 1; buildProdTable(); }
function prodPage(delta) { prodPageNum = Math.max(1, prodPageNum + delta); buildProdTable(); }

let activeActionMenu = null;

function closeActionMenus() {
  const menu = activeActionMenu;
  activeActionMenu = null;
  if (menu && menu.isConnected) menu.classList.remove('on');
}

function toggleMenu(e, el) {
  // Clique num ITEM do menu: deixa a delegação da tabela tratar a ação.
  if (e.target.closest('.action-menu')) return;
  e.stopPropagation();
  const menu = el.querySelector('.action-menu');
  if (!menu) return;
  if (activeActionMenu === menu && menu.classList.contains('on')) {
    closeActionMenus();
    return;
  }
  closeActionMenus();
  menu.classList.add('on');
  activeActionMenu = menu;
}
document.addEventListener('click', closeActionMenus);

function exportProductsCsv(list) {
  const rows = [['ID', 'Nome', 'Categoria', 'Preço', 'Estoque', 'Status']];
  (list || PRODS).forEach(p => rows.push([p.id, p.name, prodCategory(p), Number(p.price || 0).toFixed(2).replace('.', ','), prodStock(p), prodIsPaused(p) ? 'Pausado' : 'Ativo']));
  downloadCsv('produtos.csv', rows);
}

async function toggleProductPause(id) {
  const p = findProd(id);
  if (!p) return;
  if (!storeCan('products')) return denyAction('products');
  if (prodIsPaused(p) && prodHasZeroStock(p)) {
    showAlert('Para deixar o produto ativo adicione no mínimo 1 ao estoque', 'Produto sem estoque', '📦');
    return;
  }
  const next = prodIsPaused(p) ? 'new' : 'paused';        // 'new' é o valor que o próprio painel grava ao publicar
  const { data, error } = await supabaseClient.from('products').update({ badge: next })
    .eq('id', p.id).eq('loja_id', myStoreId).select('id');
  if (error || !data || !data.length) {
    console.error('Erro ao alterar status do produto:', error);
    toast(error ? 'Não foi possível alterar o status do produto.' : 'Nenhuma alteração foi feita (sem permissão ou produto removido).', 'err');
    return;
  }
  await loadMyProducts();
  toast(next === 'paused' ? 'Produto pausado.' : 'Produto reativado.', 'ok');
}

let stockEditProductId = null;
let stockEditOpener = null;
let stockEditSaving = false;

function ensureStockEditModal() {
  let modal = $('stockEditModal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'stockEditModal';
  modal.className = 'stock-edit-modal';
  modal.setAttribute('aria-hidden', 'true');
  modal.innerHTML = `
    <div class="stock-edit-backdrop" data-stock-close></div>
    <section class="stock-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="stockEditTitle" aria-describedby="stockEditDescription">
      <button type="button" class="stock-edit-close" data-stock-close aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      <div class="stock-edit-icon"><i class="fa-solid fa-boxes-stacked"></i></div>
      <div class="stock-edit-heading">
        <span>GERENCIAMENTO DE ESTOQUE</span>
        <h2 id="stockEditTitle">Alterar estoque</h2>
        <p id="stockEditDescription">Atualize a quantidade disponível deste produto.</p>
      </div>
      <form id="stockEditForm" novalidate>
        <label class="stock-edit-label" for="stockEditInput">Quantidade em estoque</label>
        <div class="stock-edit-input-wrap">
          <input id="stockEditInput" name="stock" type="number" inputmode="numeric" min="0" step="1" required autocomplete="off">
          <span>unidades</span>
        </div>
        <small class="stock-edit-product-name" id="stockEditProductName"></small>
        <p class="stock-edit-error" id="stockEditError" role="alert" hidden></p>
        <div class="stock-edit-actions">
          <button type="button" class="stock-edit-cancel" data-stock-close>Cancelar</button>
          <button type="submit" class="stock-edit-save"><i class="fa-solid fa-check"></i> Salvar estoque</button>
        </div>
      </form>
    </section>`;
  document.body.appendChild(modal);

  modal.addEventListener('click', event => {
    if (event.target.closest('[data-stock-close]') && !stockEditSaving) closeStockEditModal();
  });
  $('stockEditForm')?.addEventListener('submit', event => {
    event.preventDefault();
    saveStockEdit();
  });
  return modal;
}

function openStockEditModal(id, opener) {
  const product = findProd(id);
  if (!product) return;
  if (!storeCan('products')) return denyAction('products');

  const modal = ensureStockEditModal();
  stockEditProductId = String(product.id);
  stockEditOpener = opener || document.activeElement;
  stockEditSaving = false;
  const input = $('stockEditInput');
  const error = $('stockEditError');
  const save = modal.querySelector('.stock-edit-save');
  $('stockEditProductName').textContent = product.name || 'Produto sem nome';
  input.value = String(prodStock(product));
  input.removeAttribute('aria-invalid');
  error.hidden = true;
  error.textContent = '';
  if (save) { save.disabled = false; save.innerHTML = '<i class="fa-solid fa-check"></i> Salvar estoque'; }
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('stock-edit-open');
  requestAnimationFrame(() => { input.focus(); input.select(); });
}

function closeStockEditModal() {
  const modal = $('stockEditModal');
  if (!modal || stockEditSaving) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('stock-edit-open');
  stockEditProductId = null;
  if (stockEditOpener?.isConnected) stockEditOpener.focus({ preventScroll: true });
  stockEditOpener = null;
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('stockEditModal')?.classList.contains('is-open')) {
    event.preventDefault();
    closeStockEditModal();
  }
});

async function saveStockEdit() {
  if (stockEditSaving) return;
  const product = findProd(stockEditProductId);
  const input = $('stockEditInput');
  const errorBox = $('stockEditError');
  const saveButton = $('stockEditModal')?.querySelector('.stock-edit-save');
  if (!product || !input || !errorBox || !saveButton) return;
  if (!storeCan('products')) return denyAction('products');

  const raw = input.value.trim();
  const quantity = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(quantity) || quantity < 0) {
    errorBox.textContent = 'Informe uma quantidade inteira igual ou maior que zero.';
    errorBox.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }

  stockEditSaving = true;
  saveButton.disabled = true;
  saveButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
  input.disabled = true;
  try {
    const updateData = { stock: quantity };
    // Estoque zerado pausa o anúncio. Estoque positivo não reativa automaticamente.
    if (quantity === 0) updateData.badge = 'paused';
    const { data, error } = await supabaseClient.from('products').update(updateData)
      .eq('id', product.id).eq('loja_id', myStoreId).select('id, stock, badge');
    if (error) throw error;
    if (!data?.length) throw new Error('O produto não foi atualizado. Verifique as permissões da loja.');

    product.stock = Number(data[0].stock ?? quantity);
    if (data[0].badge) product.badge = data[0].badge;
    if (quantity === 0) product.badge = 'paused';

    stockEditSaving = false;
    closeStockEditModal();
    rebuildProductFilterIndex();
    buildProdTable();
    // A linha local ja foi atualizada pela resposta do UPDATE. Recarregar todos os
    // produtos e as metricas de engajamento aqui repetia varias consultas sem necessidade.
    refreshDashboardViews();
    const productBadge = $('sbProdBdg');
    if (productBadge) {
      productBadge.textContent = PRODS.length;
      productBadge.style.display = PRODS.length > 0 ? 'inline-block' : 'none';
    }
    toast(quantity === 0 ? 'Estoque atualizado. Produto pausado automaticamente.' : 'Estoque atualizado com sucesso.', 'ok');
  } catch (err) {
    console.error('Erro ao atualizar estoque:', err);
    errorBox.textContent = err?.message || 'Não foi possível atualizar o estoque. Tente novamente.';
    errorBox.hidden = false;
    stockEditSaving = false;
    saveButton.disabled = false;
    saveButton.innerHTML = '<i class="fa-solid fa-check"></i> Salvar estoque';
    input.disabled = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
}

async function duplicateProduct(id) {
  const p = findProd(id);
  if (!p) return;
  if (!storeCan('products')) return denyAction('products');
  toast('Duplicando produto...', 'info');
  try {
    const copy = {
      id: await getUniqueProductId(), loja_id: myStoreId,
      name: String(p.name || '').slice(0, 110) + ' (cópia)',
      cat: p.cat, brand: p.brand || null, price: p.price, desc: p.desc, shipping: p.shipping,
      image_url: p.image_url, gallery_urls: p.gallery_urls,
      badge: 'paused', features: p.features || []
    };
    if ('stock' in p) copy.stock = p.stock;
    if ('warranty_type' in p) {
      copy.warranty_type = p.warranty_type || null;
      copy.warranty = p.warranty || null;
      copy.warranty_contract = p.warranty_contract || null;
    }
    const { data, error } = await supabaseClient.from('products').insert([copy]).select('id');
    if (error) throw error;
    if (!data || !data.length) throw new Error('O banco não confirmou a criação da cópia.');
    const duplicatedId = data[0]?.id;
    if (duplicatedId && supabaseClient?.functions?.invoke) {
      supabaseClient.functions.invoke('analyze-product-colors', { body: { product_id: duplicatedId } })
        .then(({ error }) => { if (error) console.warn('[Ecomme cores] Não foi possível analisar a cópia do produto:', error); })
        .catch(error => console.warn('[Ecomme cores] Falha ao solicitar análise da cópia:', error));
    }
    await loadMyProducts();
    toast('Cópia criada como pausada. Revise e reative quando quiser.', 'ok');
  } catch (err) {
    console.error('Erro ao duplicar produto:', err);
    toast('Não foi possível duplicar o produto.', 'err');
  }
}

function editProduct(id) {
  const p = findProd(id);
  if (!p) return;
  if (!storeCan('products')) return denyAction('products');
  if (hasUnsavedChanges) { toast('Salve ou descarte as alterações pendentes antes de editar outro produto.', 'err'); return; }
  clearProductForm();                                     // zera imagens/estado antes de carregar o produto
  editingProductId = p.id;

  if ($('npName')) $('npName').value = p.name || '';
  if ($('npBrand')) $('npBrand').value = p.brand || '';
  if ($('npDesc')) $('npDesc').value = p.desc || '';
  if ($('npPrice')) $('npPrice').value = fmtBRL(p.price);
  if ($('npStock')) $('npStock').value = ('stock' in p) ? prodStock(p) : '';
  if ($('npWarrantyType')) $('npWarrantyType').value = p.warranty_type || '';
  const savedWarranty = p.warranty_contract && typeof p.warranty_contract === 'object' ? p.warranty_contract : null;
  if ($('npWarrantyContractEnabled')) $('npWarrantyContractEnabled').checked = !!savedWarranty;
  if ($('npWarrantyContractDuration')) $('npWarrantyContractDuration').value = savedWarranty?.duration || '';
  if ($('npWarrantyContractUnit')) $('npWarrantyContractUnit').value = savedWarranty?.unit || 'months';
  if ($('npWarrantyContractCoverage')) $('npWarrantyContractCoverage').value = savedWarranty?.coverage || '';
  if ($('npWarrantyContractHow')) $('npWarrantyContractHow').value = savedWarranty?.how_to_claim || '';
  if ($('npWarrantyContractPlace')) $('npWarrantyContractPlace').value = savedWarranty?.claim_place || '';
  if ($('npWarrantyContractCharges')) $('npWarrantyContractCharges').value = savedWarranty?.charges || '';
  updateWarrantyLegalInfo();
  toggleWarrantyContractFields();
  if ($('freeShip')) $('freeShip').checked = !!p.shipping;
  if ($('npCat')) {
    const catSelect = $('npCat');
    const catValue = prodCategory(p);
    for (let i = 0; i < catSelect.options.length; i++) {
      if (catValue && catSelect.options[i].text.includes(catValue)) { catSelect.selectedIndex = i; break; }
    }
  }
  const gallery = Array.isArray(p.gallery_urls) ? p.gallery_urls : [];
  productExistingUrls = [p.image_url || null, gallery[1] || null, gallery[2] || null, gallery[3] || null, gallery[4] || null];

  document.querySelectorAll('button[onclick="publishProduct()"]').forEach(btn => {
    btn.innerHTML = btn.innerHTML.replace('Publicar Produto', 'Salvar Produto').replace('fa-rocket', 'fa-floppy-disk');
  });
  setText('labelNewProduct', `Editar Produto | ${p.name}`);

  updatePreview();
  updateGalleryUI();
  hasUnsavedChanges = false;
  dirtySource = null;
  navigate('novo-produto');
  toast('Modo edição ativado', 'info');
}

// ── Imagens do bucket "products": só apaga o que ninguém mais referencia ──
const PRODUCTS_BUCKET = 'products';
function storagePathFromUrl(url) {
  const marker = `/storage/v1/object/public/${PRODUCTS_BUCKET}/`;
  const s = String(url || '');
  const i = s.indexOf(marker);
  if (i === -1) return null;
  try { return decodeURIComponent(s.slice(i + marker.length).split('?')[0]); } catch (e) { return null; }
}
async function isImageReferencedElsewhere(url, excludeProductId) {
  const a = await supabaseClient.from('products').select('id').eq('image_url', url).neq('id', excludeProductId).limit(1);
  if (a.error || (a.data && a.data.length)) return true;               // na dúvida, NÃO apaga
  const b = await supabaseClient.from('products').select('id').contains('gallery_urls', [url]).neq('id', excludeProductId).limit(1);
  if (b.error || (b.data && b.data.length)) return true;
  return false;
}
async function removeUnreferencedImages(urls, excludeProductId) {
  const paths = [];
  for (const u of new Set((urls || []).filter(Boolean))) {
    const path = storagePathFromUrl(u);
    if (!path) continue;
    if (await isImageReferencedElsewhere(u, excludeProductId)) continue;
    paths.push(path);
  }
  if (!paths.length) return;
  const { error } = await supabaseClient.storage.from(PRODUCTS_BUCKET).remove(paths);
  if (error) console.warn('Não foi possível remover imagens antigas do Storage:', error);
}

async function deleteProduct(id) {
  const p = findProd(id);
  if (!p) return;
  if (!storeCan('products')) return denyAction('products');
  if (!confirm(`Tem certeza que deseja EXCLUIR PERMANENTEMENTE o produto "${p.name}"?\nEssa ação não pode ser desfeita.`)) return;
  toast('Excluindo produto...', 'info');
  const urls = [p.image_url, ...(Array.isArray(p.gallery_urls) ? p.gallery_urls : [])];

  // 1º o banco (com confirmação de linha apagada); só depois o Storage
  const { data, error } = await supabaseClient.from('products').delete()
    .eq('id', p.id).eq('loja_id', myStoreId).select('id');
  if (error) {
    console.error('Erro ao excluir produto:', error);
    toast('Não foi possível excluir o produto. Tente novamente.', 'err');
    return;
  }
  if (!data || !data.length) {
    toast('Nenhum produto foi excluído (sem permissão ou já removido).', 'err');
    await loadMyProducts();
    return;
  }
  await removeUnreferencedImages(urls, p.id);
  await loadMyProducts();
  toast('Produto excluído permanentemente! 🗑️', 'ok');
}

// ══ PEDIDOS (public.store_orders — ver migração SQL) ═══════
let ordFilter = 'all';
const ORD_STATUS = { pending:'⏳ Aguardando Despacho', transit:'🚚 Em Trânsito', delivered:'✅ Entregue', returned:'↩ Devolução Solicitada', cancelled:'✖ Cancelado' };
const ORD_TAG = { pending:'tag-orange', transit:'tag-blue', delivered:'tag-green', returned:'tag-yellow', cancelled:'tag-gray' };
// Só exibição (ORD_STATUS, com emoji, continua alimentando a exportação CSV sem mudanças)
const ORD_BADGE = { pending:['clock','Aguardando despacho'], transit:['truck-fast','Em trânsito'], delivered:['circle-check','Entregue'], returned:['rotate-left','Devolução solicitada'], cancelled:['ban','Cancelado'] };
function ordBadge(status) {
  const b = ORD_BADGE[status];
  return `<span class="tag ${ORD_TAG[status] || 'tag-gray'}">${b ? `<i class="fa-solid fa-${b[0]}"></i> ${b[1]}` : escapeHtml(status)}</span>`;
}

function friendlyRpcError(err) {
  if (isMissingRelation(err)) return 'Este recurso ainda não está configurado no banco de dados (migração SQL pendente).';
  if (isNetworkError(err)) return 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';
  if (['P0002', '22023', '42501'].includes(err && err.code) && err.message) return err.message;
  return 'Não foi possível concluir a operação. Tente novamente em instantes.';
}

async function loadOrders() {
  const { data, error } = await supabaseClient
    .from('store_orders')
    .select('id, code, status, customer_name, ship_city, ship_state, total, tracking_code, created_at, return_requested_at, return_approved_at, store_order_items(product_id, name, variant, qty, unit_price)')
    .eq('loja_id', myStoreId)
    .neq('status', 'awaiting_payment')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    ORDERS = [];
    if (isMissingRelation(error)) ordersModule = 'missing';
    else { ordersModule = 'error'; console.error('Erro ao carregar pedidos:', error); toast('Não foi possível carregar seus pedidos agora.', 'err'); }
  } else {
    ordersModule = 'ok';
    ORDERS = data || [];
  }
  ordersModuleLoaded = !error || isMissingRelation(error);
  soldByProduct = {};
  ordersByProduct = {};
  ORDERS.filter(o => ['pending', 'transit', 'delivered'].includes(o.status)).forEach(o => {
    const seenInOrder = new Set();
    (o.store_order_items || []).forEach(it => {
      const k = String(it.product_id);
      soldByProduct[k] = (soldByProduct[k] || 0) + (Number(it.qty) || 0);
      if (!seenInOrder.has(k)) {
        ordersByProduct[k] = (ordersByProduct[k] || 0) + 1;
        seenInOrder.add(k);
      }
    });
  });
  buildOrders();
  updateOrderCounts();
  buildProdTable();
  refreshDashboardViews();
}

function updateOrderCounts() {
  const count = s => ORDERS.filter(o => o.status === s).length;
  const counts = { all: ORDERS.length, pending: count('pending'), transit: count('transit'), delivered: count('delivered'), returned: count('returned') };
  document.querySelectorAll('#page-pedidos .stab[data-filter]').forEach(tab => {
    tab.textContent = `${tab.dataset.label} (${counts[tab.dataset.filter] ?? 0})`;
  });
  setText('ordersSub', `${counts.pending} pedidos aguardando despacho`);
  const bdg = $('sbOrdBdg');
  if (bdg) { bdg.textContent = counts.pending; bdg.style.display = counts.pending > 0 ? 'inline-block' : 'none'; }
}

function buildOrders(filter) {
  if (filter !== undefined) ordFilter = filter;
  const wrap = $('ordersWrap');
  if (!wrap) return;
  if (ordersModule === 'missing') {
    wrap.innerHTML = '<div class="card card-pad empty-box">O módulo de pedidos ainda não está configurado no banco de dados. Execute a migração SQL (seção 6) para ativá-lo.</div>';
    return;
  }
  if (ordersModule === 'error') {
    wrap.innerHTML = '<div class="card card-pad empty-box">Não foi possível carregar os pedidos. Recarregue a página para tentar novamente.</div>';
    return;
  }
  const data = ordFilter === 'all' ? ORDERS : ORDERS.filter(o => o.status === ordFilter);
  if (!data.length) {
    wrap.innerHTML = `<div class="card card-pad empty-box">${ORDERS.length ? 'Nenhum pedido neste filtro.' : 'Você ainda não recebeu pedidos.'}</div>`;
    return;
  }
  wrap.innerHTML = data.map(o => {
    const id = escapeHtml(o.id);
    const items = (o.store_order_items || []).map(it => `
            <div class="fac gap10">
              <div class="ord-em"><i class="fa-solid fa-box"></i></div>
              <div class="ord-info">
                <div class="ord-item-name">${escapeHtml(it.name)}</div>
                <div class="ord-item-var">${it.variant ? escapeHtml(it.variant) + ' · ' : ''}Qtd: ${Number(it.qty) || 0} · ${fmtBRL(it.unit_price)}</div>
              </div>
            </div>`).join('');
    const place = [o.ship_city, o.ship_state].filter(Boolean).join(' / ');
    return `
    <div class="ord">
      <div class="ord-hd">
        <div class="fac gap12">
          <span class="ord-id">#${escapeHtml(o.code)}</span><span class="muted fs11">·</span>
          <span class="fs11 muted">${fmtDateTime(o.created_at)}</span>
          ${place ? `<span class="fs11 muted">·</span><span class="fs11 muted"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(place)}</span>` : ''}
        </div>
        ${ordBadge(o.status)}
      </div>
      <div class="ord-body">
        <div class="ord-items">${items}</div>
        <div class="ord-side">
          <div class="fs11 muted mb4"><i class="fa-regular fa-user"></i> ${escapeHtml(o.customer_name || 'Cliente')}</div>
          <div class="ord-total">${fmtBRL(o.total)}</div>
        </div>
      </div>
      <div class="ord-ft">
        <div class="fac gap8">
          <button class="btn btn-ghost btn-xs" data-ord-act="details" data-id="${id}"><i class="fa-regular fa-eye"></i> Detalhes</button>
        </div>
        <div class="ord-actions">
          ${o.status === 'pending' ? `
            <input class="tracking-inp" placeholder="Cód. rastreamento (ex: BR123456789BR)" id="track-${id}" maxlength="40">
            <button class="btn btn-p btn-xs" data-ord-act="dispatch" data-id="${id}"><i class="fa-solid fa-truck-fast"></i> Marcar como despachado</button>` : ''}
          ${o.status === 'transit' ? `<span class="tag tag-blue"><i class="fa-solid fa-barcode"></i> Rastreio: ${escapeHtml(o.tracking_code || '—')}</span>` : ''}
          ${o.status === 'returned' && !o.return_approved_at ? `<button class="btn btn-danger btn-xs" data-ord-act="return" data-id="${id}">Aprovar Devolução</button>` : ''}
          ${o.status === 'returned' && o.return_approved_at ? '<span class="tag tag-gray">Devolução aprovada</span>' : ''}
        </div>
      </div>
      <div class="ord-details" id="ord-details-${id}" style="display:none">
        Cliente: <strong>${escapeHtml(o.customer_name || '—')}</strong> · Entrega: ${escapeHtml(place || '—')}<br>
        Rastreio: ${escapeHtml(o.tracking_code || 'ainda não informado')}
      </div>
    </div>`;
  }).join('');
}

function initOrdersWrap() {
  const wrap = $('ordersWrap');
  if (!wrap || wrap.dataset.bound) return;
  wrap.dataset.bound = '1';
  wrap.addEventListener('click', ev => {
    const el = ev.target.closest('[data-ord-act]');
    if (!el) return;
    const id = el.dataset.id;
    if (el.dataset.ordAct === 'dispatch') dispatchOrder(id, el);
    else if (el.dataset.ordAct === 'return') approveReturn(id, el);
    else if (el.dataset.ordAct === 'details') { const d = $('ord-details-' + id); if (d) d.style.display = d.style.display === 'none' ? 'block' : 'none'; }
  });
}

function filterOrds(btn) {
  document.querySelectorAll('.order-filter-tabs .stab').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  buildOrders(btn.dataset.filter || 'all');
}

async function dispatchOrder(id, btn) {
  if (!storeCan('orders')) return denyAction('orders');
  const code = ($('track-' + id)?.value || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,40}$/.test(code)) { toast('Informe um código de rastreamento válido (8 a 40 letras/números).', 'err'); return; }
  if (btn) btn.disabled = true;
  const { error } = await supabaseClient.rpc('seller_dispatch_order', { p_order_id: id, p_tracking: code });
  if (error) {
    console.error('Erro ao despachar pedido:', error);
    toast(friendlyRpcError(error), 'err');
    if (btn) btn.disabled = false;
    return;
  }
  await loadOrders();
  refreshDashboardViews();
  toast(`Pedido despachado! Código: ${code} 🚚`, 'ok');
}

async function approveReturn(id, btn) {
  if (!storeCan('orders')) return denyAction('orders');
  if (!confirm('Aprovar esta devolução? O estorno será lançado no seu extrato.')) return;
  if (btn) btn.disabled = true;
  const { error } = await supabaseClient.rpc('seller_approve_return', { p_order_id: id });
  if (error) {
    console.error('Erro ao aprovar devolução:', error);
    toast(friendlyRpcError(error), 'err');
    if (btn) btn.disabled = false;
    return;
  }
  await Promise.all([loadOrders(), loadFinance()]);
  refreshDashboardViews();
  toast('Devolução aprovada e estorno lançado.', 'ok');
}

function exportOrdersCsv() {
  if (ordersModule !== 'ok' || !ORDERS.length) { toast('Não há pedidos para exportar.', 'info'); return; }
  const rows = [['Pedido', 'Data', 'Cliente', 'Cidade/UF', 'Status', 'Total', 'Rastreio']];
  ORDERS.forEach(o => rows.push([o.code, new Date(o.created_at).toLocaleString('pt-BR'), o.customer_name || '', [o.ship_city, o.ship_state].filter(Boolean).join('/'),
    ORD_STATUS[o.status] || o.status, Number(o.total).toFixed(2).replace('.', ','), o.tracking_code || '']));
  downloadCsv('pedidos.csv', rows);
}

// ══ FINANCEIRO (seller_ledger / seller_payout_* / seller_balance) ═══
async function loadFinance() {
  const [bal, ledger, payouts, acct] = await Promise.all([
    supabaseClient.rpc('seller_balance'),
    supabaseClient.from('seller_ledger').select('id, order_id, kind, gross, commission, net, status, release_at, created_at, store_orders(code)')
      .eq('loja_id', myStoreId).order('created_at', { ascending: false }).limit(200),
    supabaseClient.from('seller_payout_requests').select('id, amount, method, status, created_at, processed_at')
      .eq('loja_id', myStoreId).order('created_at', { ascending: false }).limit(100),
    supabaseClient.from('seller_payout_accounts')
      .select('loja_id, bank, account_type, agency, account, pix_key, holder_name, holder_document')
      .eq('loja_id', myStoreId).maybeSingle()
  ]);
  const errs = [bal.error, ledger.error, payouts.error, acct.error].filter(Boolean);
  if (errs.length) {
    BALANCE = null; LEDGER = []; PAYOUTS = []; PAYOUT_ACCOUNT = null;
    if (errs.some(isMissingRelation)) financeModule = 'missing';
    else { financeModule = 'error'; console.error('Erro ao carregar financeiro:', errs); toast('Não foi possível carregar os dados financeiros agora.', 'err'); }
  } else {
    financeModule = 'ok';
    BALANCE = (bal.data && bal.data[0]) || { available_amount: 0, pending_amount: 0, paid_amount: 0, refunded_amount: 0, reserved_amount: 0 };
    LEDGER = ledger.data || [];
    PAYOUTS = payouts.data || [];
    PAYOUT_ACCOUNT = acct.data || null;
  }
  financeModuleLoaded = !errs.length || errs.some(isMissingRelation);
  renderFinance();
  fillPayoutAccountForm();
}

// Carregamento sob demanda: evita consultar tabelas que o vendedor ainda não abriu.
async function ensureProductsLoaded() {
  if (productsModuleLoaded) return true;
  if (!productsModulePromise) {
    const body = $('prodTbody');
    if (body && !PRODS.length) body.innerHTML = '<tr class="empty-row"><td colspan="10">Carregando seus produtos...</td></tr>';
    setText('prodCount', 'Carregando produtos...');
    productsModulePromise = loadMyProducts().then(result => {
      if (result !== false) productsModuleLoaded = true;
      else if (body && !PRODS.length) {
        body.innerHTML = '<tr class="empty-row"><td colspan="10">Não foi possível carregar os produtos. Acesse novamente esta seção para tentar outra vez.</td></tr>';
        setText('prodCount', 'Produtos indisponíveis');
      }
      return result !== false;
    }).finally(() => { productsModulePromise = null; });
  }
  return productsModulePromise;
}
async function ensureOrdersLoaded() {
  if (ordersModuleLoaded) return true;
  if (!ordersModulePromise) {
    ordersModulePromise = loadOrders().then(() => ordersModuleLoaded).finally(() => { ordersModulePromise = null; });
  }
  return ordersModulePromise;
}
async function ensureFinanceLoaded() {
  if (financeModuleLoaded) return true;
  if (!financeModulePromise) {
    financeModulePromise = loadFinance().then(() => financeModuleLoaded).finally(() => { financeModulePromise = null; });
  }
  return financeModulePromise;
}
async function ensurePageData(page) {
  if (page === 'dashboard') {
    await Promise.all([ensureProductsLoaded(), ensureOrdersLoaded()]);
  } else if (page === 'produtos') {
    await Promise.all([ensureProductsLoaded(), ensureOrdersLoaded()]);
  } else if (page === 'pedidos') {
    await ensureOrdersLoaded();
  } else if (page === 'financas') {
    await ensureFinanceLoaded();
  }
}

function renderFinance() {
  const ok = financeModule === 'ok';
  const dash = '—';
  const b = BALANCE || {};
  setText('balAvail', ok ? fmtBRL(b.available_amount) : dash);
  setText('balPending', ok ? fmtBRL(b.pending_amount) : dash);
  setText('balAvailNote', ok ? `Atualizado em ${fmtDateTime(new Date())}` : (financeModule === 'missing' ? 'Módulo financeiro ainda não configurado no banco' : 'Dados indisponíveis'));
  setText('balPendingNote', ok ? 'Vendas aguardando liberação' : '');
  setText('finDate', fmtDateTime(new Date()));

  const now = new Date();
  const monthSales = LEDGER.filter(g => g.kind === 'sale' && new Date(g.created_at).getMonth() === now.getMonth() && new Date(g.created_at).getFullYear() === now.getFullYear());
  setText('balMonth', ok ? fmtBRL(monthSales.reduce((s, g) => s + Number(g.gross), 0)) : dash);
  setText('balMonthNote', ok ? `${months[now.getMonth()]} ${now.getFullYear()} · ${monthSales.length} venda(s)` : '');

  const sub = $('wcSub');
  if (sub) sub.textContent = ok
    ? `Disponível: ${fmtBRL(b.available_amount)}${Number(b.reserved_amount) > 0 ? ` · Em análise: ${fmtBRL(b.reserved_amount)}` : ''}`
    : 'Os dados de saldo não estão disponíveis no momento.';

  const dest = $('saqueDest');
  if (dest) {
    const a = PAYOUT_ACCOUNT;
    let label = null;
    if (a && (a.pix_key || '').trim()) label = 'PIX — ' + String(a.pix_key).replace(/.(?=.{4})/g, '•');
    else if (a && (a.agency || '').trim() && (a.account || '').trim()) label = `${a.bank || 'Banco'} — Ag ${a.agency} · Cc ••${String(a.account).slice(-3)}`;
    dest.innerHTML = `<option>${escapeHtml(label || 'Cadastre seus dados de recebimento (Configurações → Recebimentos)')}</option>`;
    dest.disabled = true;
  }
  const btn = document.querySelector('.btn-withdraw');
  if (btn) btn.disabled = !ok;
  buildExtract();
}

const EXTRACT_ICONS = { 'Venda': ['<i class="fa-solid fa-arrow-trend-up"></i>', 'ext-sale'], 'Devolução': ['<i class="fa-solid fa-rotate-left"></i>', 'ext-refund'], 'Saque': ['<i class="fa-solid fa-money-bill-transfer"></i>', 'ext-payout'], 'Ajuste': ['<i class="fa-solid fa-sliders"></i>', 'ext-adjust'] };
function extractRows() {
  const rows = [];
  LEDGER.forEach(g => rows.push({ date: g.created_at, type: g.kind === 'sale' ? 'Venda' : g.kind === 'refund' ? 'Devolução' : 'Ajuste',
    order: (g.store_orders && g.store_orders.code) || '—', gross: Number(g.gross), comm: Number(g.commission), net: Number(g.net),
    status: g.status === 'available' ? 'available' : 'pending' }));
  PAYOUTS.forEach(p => rows.push({ date: p.created_at, type: 'Saque', order: '—', gross: -Number(p.amount), comm: 0, net: -Number(p.amount),
    status: p.status === 'paid' ? 'done' : p.status === 'rejected' ? 'rejected' : 'processing' }));
  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  const period = $('extractPeriod') ? $('extractPeriod').value : '30';
  const since = new Date();
  if (period === 'month') since.setDate(1); else since.setDate(since.getDate() - Number(period));
  since.setHours(0, 0, 0, 0);
  return rows.filter(r => new Date(r.date) >= since);
}

function buildExtract() {
  const body = $('extractBody');
  if (!body) return;
  if (financeModule !== 'ok') {
    body.innerHTML = `<tr class="empty-row"><td colspan="8">${financeModule === 'missing' ? 'O módulo financeiro ainda não está configurado no banco de dados (migração SQL pendente).' : 'Não foi possível carregar o extrato.'}</td></tr>`;
    setText('extractCount', 'Mostrando 0 de 0 transações'); setText('extractTotal', '—');
    return;
  }
  const rows = extractRows();
  const tags = { available: '<span class="tag tag-green">Disponível</span>', pending: '<span class="tag tag-orange">Pendente</span>',
    done: '<span class="tag tag-gray">Concluído</span>', processing: '<span class="tag tag-blue">Em processamento</span>', rejected: '<span class="tag tag-gray">Recusado</span>' };
  body.innerHTML = rows.length ? rows.map(r => {
    const [ico, cls] = EXTRACT_ICONS[r.type] || ['•', 'ext-adjust'];
    const neg = r.net < 0;
    return `<tr>
      <td><div class="fac gap8"><div class="ext-row-icon ${cls}">${ico}</div><span class="fs12 fw6">${r.type}</span></div></td>
      <td class="fs11 muted">${r.type}</td>
      <td class="fs11">${escapeHtml(r.order)}</td>
      <td class="fs12 fw6">${fmtBRL(r.gross)}</td>
      <td class="fs11 red">${r.comm ? '-' + fmtBRL(r.comm) : '—'}</td>
      <td class="fs13 fw7 ${neg ? 'ext-val-neg' : 'ext-val-pos'}">${fmtBRL(r.net)}</td>
      <td>${tags[r.status] || ''}</td>
      <td class="fs11 muted">${fmtDateTime(r.date)}</td>
    </tr>`;
  }).join('') : '<tr class="empty-row"><td colspan="8">Nenhuma transação no período.</td></tr>';
  setText('extractCount', `Mostrando ${rows.length} de ${rows.length} transações`);
  setText('extractTotal', fmtBRL(rows.reduce((s, r) => s + r.net, 0)));
}

function exportExtractCsv() {
  if (financeModule !== 'ok') { toast('O extrato não está disponível no momento.', 'info'); return; }
  const rows = [['Data', 'Tipo', 'Pedido', 'Bruto', 'Comissão', 'Líquido', 'Status']];
  extractRows().forEach(r => rows.push([new Date(r.date).toLocaleString('pt-BR'), r.type, r.order, r.gross.toFixed(2).replace('.', ','), r.comm.toFixed(2).replace('.', ','), r.net.toFixed(2).replace('.', ','), r.status]));
  if (rows.length === 1) { toast('Não há transações no período.', 'info'); return; }
  downloadCsv('extrato.csv', rows);
}

function formatSaque(inp) {
  const v = inp.value.replace(/\D/g, '');
  inp.value = v ? 'R$ ' + (parseInt(v, 10) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
}

let payoutBusy = false;
async function doSaque() {
  if (payoutBusy) return;
  if (!storeCan('payout')) return denyAction('payout');
  if (financeModule !== 'ok') { toast('O módulo financeiro não está disponível.', 'err'); return; }
  const amount = parseBRL($('saqueVal')?.value);
  if (!(amount > 0)) { toast('Informe o valor do saque.', 'err'); return; }
  if (amount > Number((BALANCE || {}).available_amount || 0)) { toast('O valor é maior que o saldo disponível.', 'err'); return; }
  if (!PAYOUT_ACCOUNT) { toast('Cadastre seus dados de recebimento antes de sacar.', 'err'); showCfgFromAnywhere('pagamentos'); return; }

  payoutBusy = true;
  const btn = document.querySelector('.btn-withdraw');
  if (btn) btn.disabled = true;
  try {
    const { error } = await supabaseClient.rpc('request_payout', { p_amount: amount });
    if (error) { console.error('Erro ao solicitar saque:', error); toast(friendlyRpcError(error), 'err'); return; }
    if ($('saqueVal')) $('saqueVal').value = '';
    await loadFinance();
    toast('Solicitação de saque registrada. Acompanhe o status no extrato.', 'ok');
  } finally {
    payoutBusy = false;
    if (btn) btn.disabled = financeModule !== 'ok';
  }
}
function showCfgFromAnywhere(panel) {
  if (!navigate('config')) return;
  const item = Array.from(document.querySelectorAll('.cfg-nav-item')).find(i => (i.getAttribute('onclick') || '').includes(`'${panel}'`));
  showCfg(panel, item);
}

// ══ DASHBOARD (KPIs, gráfico, pedidos recentes e top produtos — somente dados reais) ═══
function refreshDashboardViews() {
  const ok = ordersModule === 'ok';
  const valid = ORDERS.filter(o => ['pending', 'transit', 'delivered'].includes(o.status));
  const now = new Date();
  const inMonth = valid.filter(o => { const d = new Date(o.created_at); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const revenue = inMonth.reduce((s, o) => s + Number(o.total), 0);
  setText('kpiRevenue', ok ? fmtBRL(revenue) : '—');
  setText('kpiOrders', ok ? String(inMonth.length) : '—');
  setText('kpiTicket', ok ? fmtBRL(inMonth.length ? revenue / inMonth.length : 0) : '—');
  const rated = PRODS.map(p => Number(p.rating)).filter(r => r > 0);
  setText('kpiRating', rated.length ? (rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(1).replace('.', ',') : '--');
  buildRecentOrders();
  buildTopProducts();
}

function buildRecentOrders() {
  const body = $('recentOrdersBody');
  if (!body) return;
  if (ordersModule !== 'ok' || !ORDERS.length) {
    body.innerHTML = `<tr class="empty-row"><td colspan="6">${ordersModule === 'missing' ? 'Módulo de pedidos ainda não configurado.' : 'Nenhum pedido recebido ainda.'}</td></tr>`;
    return;
  }
  body.innerHTML = ORDERS.slice(0, 5).map(o => {
    const items = o.store_order_items || [];
    const prod = items.length ? escapeHtml(items[0].name) + (items.length > 1 ? ` +${items.length - 1}` : '') : '—';
    return `<tr><td class="td-link fs11">#${escapeHtml(o.code)}</td><td class="fs12">${escapeHtml(o.customer_name || 'Cliente')}</td><td class="fs12">${prod}</td>
      <td class="fs12 fw6">${fmtBRL(o.total)}</td><td>${ordBadge(o.status)}</td>
      <td class="fs11 muted">${fmtDateTime(o.created_at)}</td></tr>`;
  }).join('');
}

function buildTopProducts() {
  const box = $('topProdsBox');
  if (!box) return;
  const qty = {};
  ORDERS.filter(o => ['pending', 'transit', 'delivered'].includes(o.status)).forEach(o =>
    (o.store_order_items || []).forEach(it => { qty[it.name] = (qty[it.name] || 0) + (it.qty || 0); }));
  const top = Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 5);
  box.innerHTML = top.length
    ? top.map(([name, q], i) => `<div class="top-prod"><span class="top-rank r${i + 1}">${i + 1}</span><span class="top-prod-name">${escapeHtml(name)}</span><span class="top-prod-sales">${q} un.</span></div>`).join('')
    : `<div class="empty-box">${ordersModule === 'ok' ? 'Os produtos mais vendidos aparecem aqui assim que houver pedidos.' : 'Disponível quando o módulo de pedidos estiver ativo.'}</div>`;
}
// ══ NEW PRODUCT ══════════════════════════════════════════
let currentPreviewBlobUrl = null;
let currentPreviewFile = null;

const emos = {'📱 Eletrônicos':'📱','👗 Moda':'👗','🏠 Casa':'🏠','💪 Fitness':'💪','💄 Beleza':'💄','🐾 Pets':'🐾','📦 Diversos':'📦'};
function setProductPreviewImage(previewEl, src, alt, placeholder) {
  let image = previewEl.querySelector('img.pv-img');
  if (src) {
    if (!image) {
      image = document.createElement('img');
      image.className = 'pv-img';
      image.alt = alt || 'Preview';
      image.decoding = 'async';
      previewEl.replaceChildren(image);
    } else if (image.alt !== (alt || 'Preview')) {
      image.alt = alt || 'Preview';
    }
    // Não recria o nó nem reaplica o mesmo src a cada tecla digitada.
    if (image.dataset.previewSrc !== src) {
      image.dataset.previewSrc = src;
      image.src = src;
    }
    delete previewEl.dataset.placeholder;
    return;
  }
  const text = placeholder || '📦';
  if (image || previewEl.dataset.placeholder !== text) {
    previewEl.replaceChildren(document.createTextNode(text));
    previewEl.dataset.placeholder = text;
  }
}

function updatePreview() {
  const nameEl = $('npName'), priceEl = $('npPrice'), catEl = $('npCat'), descEl = $('npDesc');
  const n = nameEl?.value || 'Nome do produto';
  const p = priceEl?.value || 'R$ 0,00';
  const c = catEl?.value || 'Categoria';
  const d = descEl?.value || 'Descrição curta aqui...';

  const previewName = $('previewName');
  const previewPrice = $('previewPrice');
  const previewCat = $('previewCat');
  const previewDesc = $('previewDesc');
  if (previewName && previewName.textContent !== n) previewName.textContent = n;
  if (previewPrice && previewPrice.textContent !== p) previewPrice.textContent = p;
  if (previewCat && previewCat.textContent !== c) previewCat.textContent = c;
  if (previewDesc) {
    const shortDescription = d.slice(0, 80);
    if (previewDesc.textContent !== shortDescription) previewDesc.textContent = shortDescription;
  }

  const previewEl = $('previewImg');
  if (previewEl) {
    const mainImageFile = productImagesFiles[0];
    const isEditing = editingProductId !== null && editingProductId !== undefined && editingProductId !== '';
    if (mainImageFile) {
      if (currentPreviewFile !== mainImageFile) {
        if (currentPreviewBlobUrl) URL.revokeObjectURL(currentPreviewBlobUrl);
        currentPreviewBlobUrl = URL.createObjectURL(mainImageFile);
        currentPreviewFile = mainImageFile;
      }
      setProductPreviewImage(previewEl, currentPreviewBlobUrl, 'Preview do produto', '');
    } else if (isEditing) {
      const existingMain = productExistingUrls[0];
      if (existingMain) {
        setProductPreviewImage(previewEl, existingMain, 'Imagem do produto', '');
      } else {
        setProductPreviewImage(previewEl, '', '', emos[c] || '📦');
      }
    } else {
      setProductPreviewImage(previewEl, '', '', emos[c] || '📦');
    }
  }

  const setChecklist = (id, valid) => {
    const el = $(id);
    if (!el || el.dataset.valid === String(!!valid)) return;
    el.dataset.valid = String(!!valid);
    el.style.color = valid ? 'var(--green)' : 'var(--red)';
    const icon = el.querySelector('i');
    if (icon) icon.className = valid ? 'fa-solid fa-check' : 'fa-solid fa-xmark';
  };
  setChecklist('chk-name', !!n && n !== 'Nome do produto');
  setChecklist('chk-cat', !!c && c !== 'Selecionar...' && c !== 'Categoria');
  setChecklist('chk-price', !!p && p !== 'R$ 0,00');
  setChecklist('chk-desc', d.length > 10);
}

// ══ MARGEM (cálculo real; sem números aleatórios e sem percentual inventado) ═══
// Preencha com a comissão real da Ecomme quando ela for definida (ex.: 0.09 = 9%). null = não exibe o líquido.
const PLATFORM_COMMISSION_RATE = null;

function maskMoney(el) {
  const v = onlyDigits(el.value).slice(0, 9);
  el.value = v ? 'R$ ' + (parseInt(v, 10) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
}
function calcMargin() {
  const box = $('marginCalc');
  if (!box) return;
  const cost = parseBRL($('npCost') && $('npCost').value);
  const price = parseBRL($('npPrice') && $('npPrice').value);
  if (!(cost > 0) || !(price > 0)) { box.style.display = 'none'; return; }
  box.style.display = 'flex';
  const margin = ((price - cost) / price) * 100;
  setText('marginVal', `${margin.toFixed(1).replace('.', ',')}% (${fmtBRL(price - cost)})`);
  const wrap = $('netWrap');
  if (wrap) {
    wrap.style.display = PLATFORM_COMMISSION_RATE === null ? 'none' : '';
    if (PLATFORM_COMMISSION_RATE !== null) setText('netVal', fmtBRL(price * (1 - PLATFORM_COMMISSION_RATE) - cost));
  }
}
/* ---------------- GALERIA DE IMAGENS DO PRODUTO ---------------- */
let productImagesFiles = [null, null, null, null, null]; 
// URLs que o produto em edição já possui no banco (uma por slot). Antes a galeria consultava PRODS a cada renderização
// e a exclusão de uma imagem existente nunca era refletida.
let productExistingUrls = [null, null, null, null, null];
let targetSecondarySlot = null;
let activeImageSlot = 0;
let droppedImageQueue = [];
let droppedImageQueueActive = false;

function triggerImageUpload(slotIndex) {
  const isSlotOccupied = (index) => productImagesFiles[index] !== null || !!productExistingUrls[index];

  if (slotIndex > 0 && isSlotOccupied(slotIndex)) {
    openImageActionModal(slotIndex);
    return;
  }

  let targetSlot = slotIndex;
  for (let i = 0; i < slotIndex; i++) {
    if (!isSlotOccupied(i)) {
      targetSlot = i;
      break; 
    }
  }
  
  activeImageSlot = targetSlot;
  const fileInput = document.getElementById('npImage');
  if(fileInput) {
    fileInput.value = '';
    fileInput.click();
  }
}

/* ---------------- Image Action Modal ------------------ */
function openImageActionModal(slotIndex) {
  targetSecondarySlot = slotIndex;
  const modal = document.getElementById('imageActionModal');
  if (modal) modal.classList.add('active');
}

function closeImageActionModal() {
  const modal = document.getElementById('imageActionModal');
  if (modal) modal.classList.remove('active');
  targetSecondarySlot = null;
}

function actionChangeImage() {
  const slot = targetSecondarySlot;
  closeImageActionModal();
  
  if (slot !== null) {
    activeImageSlot = slot;
    const fileInput = document.getElementById('npImage');
    if(fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  }
}

function actionDeleteImage() {
  if (targetSecondarySlot !== null) {
    deleteImageSlot(targetSecondarySlot);
    closeImageActionModal();
  }
}

/* ---------------- EXCLUSÃO E ATUALIZAÇÃO VISUAL ---------------- */
async function deleteImageSlot(slotIndex, event) {
  if (event) {
    event.stopPropagation(); 
  }

  const affectedBlocks = [];
  for (let i = slotIndex; i < 5; i++) {
    const block = document.getElementById(`img-block-${i}`);
    if (block && block.classList.contains('has-image')) {
      affectedBlocks.push(block.querySelector('.img-preview-container'));
    }
  }

  affectedBlocks.forEach(preview => {
    if (preview) preview.classList.add('img-animate-out');
  });
  
  const fileToRemove = productImagesFiles[slotIndex];
  if (fileToRemove && fileToRemove.previewUrl) {
    URL.revokeObjectURL(fileToRemove.previewUrl);
  }

  await new Promise(resolve => setTimeout(resolve, 300));
  
  productImagesFiles.splice(slotIndex, 1);
  productImagesFiles.push(null);
  productExistingUrls.splice(slotIndex, 1);
  productExistingUrls.push(null);
  hasUnsavedChanges = true; dirtySource = 'product';
  
  updatePreview();
  updateGalleryUI();

  for (let i = slotIndex; i < 5; i++) {
    const block = document.getElementById(`img-block-${i}`);
    if (block && block.classList.contains('has-image')) {
      const preview = block.querySelector('.img-preview-container');
      if (preview) {
        preview.classList.add('img-animate-in');
        setTimeout(() => preview.classList.remove('img-animate-in'), 300);
      }
    }
  }
}

async function downloadProductImage(slotIndex, event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 4) return;

  const localFile = productImagesFiles[slotIndex];
  const imageUrl = productExistingUrls[slotIndex];
  if (!localFile && !imageUrl) {
    toast('Esta posição não possui uma imagem para baixar.', 'info');
    return;
  }

  const button = event?.currentTarget || document.querySelector(`.btn-download-product-image[data-slot="${slotIndex}"]`);
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.classList.add('is-downloading');
  }

  let objectUrl = null;
  try {
    let imageBlob = localFile;
    let storagePath = null;

    if (!imageBlob && imageUrl) {
      // Baixa o objeto original diretamente do bucket, sem passar por canvas,
      // redimensionamento, conversão de formato ou compressão.
      storagePath = typeof storagePathFromUrl === 'function' ? storagePathFromUrl(imageUrl) : null;
      if (storagePath) {
        const { data, error } = await supabaseClient.storage.from(PRODUCTS_BUCKET).download(storagePath);
        if (error) throw error;
        imageBlob = data;
      } else {
        // Fallback para imagens que não usam uma URL pública direta do bucket.
        const response = await fetch(imageUrl, { cache: 'no-store' });
        if (!response.ok) throw new Error(`Falha ao baixar imagem (${response.status}).`);
        imageBlob = await response.blob();
      }
    }

    if (!(imageBlob instanceof Blob) || !imageBlob.size) {
      throw new Error('O arquivo original da imagem está vazio ou indisponível.');
    }

    const productName = String($('npName')?.value || findProd(editingProductId)?.name || 'produto')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .toLowerCase() || 'produto';
    const sourceName = localFile?.name || storagePath?.split('/').pop() || '';
    const sourceExtension = sourceName.match(/\.([a-z0-9]{2,5})$/i)?.[1];
    const mimeExtensions = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/avif': 'avif'
    };
    const extension = (sourceExtension || mimeExtensions[imageBlob.type] || 'jpg').toLowerCase();

    objectUrl = URL.createObjectURL(imageBlob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `ecomme-${productName}-imagem-${slotIndex + 1}.${extension}`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();

    // Mantém a URL viva tempo suficiente para o navegador iniciar o download.
    setTimeout(() => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }, 10000);
    toast('Download da imagem original iniciado.', 'ok');
  } catch (error) {
    console.error('[Ecomme] Não foi possível baixar a imagem original:', error);
    toast('Não foi possível baixar a imagem original. Tente novamente.', 'err');
  } finally {
    if (button?.isConnected) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.classList.remove('is-downloading');
    }
  }
}

function updateGalleryUI() {
  const showDownloadButtons = editingProductId !== null && editingProductId !== undefined && String(editingProductId).trim() !== '';

  for (let i = 0; i < 5; i++) {
    const block = document.getElementById(`img-block-${i}`);
    if (!block) continue;

    // Preserve the button declared in index.html; block.innerHTML below rebuilds only
    // the image controls and would otherwise destroy the download control.
    let downloadButton = block.querySelector('.btn-download-product-image');
    if (!downloadButton) {
      downloadButton = document.createElement('button');
      downloadButton.type = 'button';
      downloadButton.className = 'btn-download-product-image';
      downloadButton.innerHTML = '<i class="fa-solid fa-download" aria-hidden="true"></i>';
      downloadButton.title = 'Baixar imagem original';
    }
    downloadButton.dataset.slot = String(i);
    downloadButton.setAttribute('aria-label', `Baixar imagem ${i + 1} original`);
    downloadButton.onclick = event => downloadProductImage(i, event);

    const file = productImagesFiles[i];
    let innerHtmlContent = '';
    const deleteBtnHTML = i === 0 ? `<button type="button" class="btn-delete-main-img" onclick="deleteImageSlot(0, event)" title="Excluir imagem"><i class="fa-solid fa-trash"></i></button>` : '';
    const removeBgBtnHTML = `<button type="button" class="btn-remove-bg" data-slot="${i}" onclick="showBgRemovalPlansModal(event)" title="Remover fundo com IA" aria-label="Remover fundo da imagem ${i + 1} com IA"><i class="fa-solid fa-wand-magic-sparkles"></i><span>Remover fundo</span></button>`;
    const dbImageUrl = productExistingUrls[i] || null;
    const hasImage = !!(file || dbImageUrl);

    if (file) {
      const url = file.previewUrl || (file.previewUrl = URL.createObjectURL(file));
      innerHtmlContent = `
        <div class="img-preview-container"><img src="${url}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;" alt="Imagem ${i + 1}"></div>
        <div class="img-edit-overlay"><i class="fa-solid fa-pen"></i></div>
        ${removeBgBtnHTML}${deleteBtnHTML}
      `;
      block.classList.add('has-image');
    } else if (dbImageUrl) {
      const altText = i === 0 ? 'Imagem do Produto' : `Imagem ${i + 1}`;
      innerHtmlContent = `
        <div class="img-preview-container"><img src="${escapeHtml(dbImageUrl)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;" alt="${altText}"></div>
        <div class="img-edit-overlay"><i class="fa-solid fa-pen"></i></div>
        ${removeBgBtnHTML}${deleteBtnHTML}
      `;
      block.classList.add('has-image');
    } else {
      innerHtmlContent = `
        <div class="img-preview-container">${i === 0 ? '<div class="fs24" style="font-size:50px"><i class="fa-solid fa-image"></i></div>' : '<i class="fa-solid fa-plus fs20 muted"></i>'}</div>
        <div class="img-edit-overlay"><i class="fa-solid fa-pen"></i></div>
      `;
      block.classList.remove('has-image');
    }

    block.innerHTML = innerHtmlContent;
    downloadButton.hidden = !(showDownloadButtons && hasImage);
    downloadButton.disabled = false;
    downloadButton.removeAttribute('aria-busy');
    downloadButton.classList.remove('is-downloading');
    block.classList.toggle('is-product-editing', showDownloadButtons && hasImage);
    block.appendChild(downloadButton);
  }

  updateBgRemovalButtons();
}
const BG_REMOVAL_ENDPOINT = 'https://cedrpcezoaqaeivrfuxn.supabase.co/functions/v1/remove-product-background';
const BG_REMOVAL_PUBLIC_KEY = 'sb_publishable_mgumCH-bhkDOZfzqaMjKzQ_OwPVESs0';
let bgRemovalInProgress = false;
let bgRemovalPreviewUrl = null;

function updateBgRemovalButtons() {
  document.querySelectorAll('.btn-remove-bg').forEach(button => {
    const slot = Number(button.dataset.slot);
    button.disabled = bgRemovalInProgress;
    button.classList.toggle('is-processing', bgRemovalInProgress && slot === activeImageSlot);
  });
}

function setBgRemovalStage(stage, message = '') {
  const modal = $('bgRemovalModal');
  if (!modal) return;
  modal.classList.add('active');
  modal.setAttribute('aria-hidden', 'false');
  modal.setAttribute('aria-labelledby', stage === 'locked' ? 'bgRemovalPlansTitle' : 'bgRemovalTitle');
  $('bgRemovalLoading').hidden = stage !== 'loading';
  $('bgRemovalSuccess').hidden = stage !== 'success';
  $('bgRemovalError').hidden = stage !== 'error';
  $('bgRemovalPlans').hidden = stage !== 'locked';
  const closeButton = $('bgRemovalClose');
  if (closeButton) closeButton.hidden = stage === 'loading';
  if (stage === 'error') $('bgRemovalErrorText').textContent = message || 'Não foi possível remover o fundo. Tente novamente.';
  if (stage === 'success') {
    const preview = $('bgRemovalResultPreview');
    if (preview && bgRemovalPreviewUrl) preview.src = bgRemovalPreviewUrl;
    requestAnimationFrame(() => $('bgRemovalSuccess')?.classList.add('is-visible'));
  } else {
    $('bgRemovalSuccess')?.classList.remove('is-visible');
  }
}

function showBgRemovalPlansModal(event) {
  if (event) { event.preventDefault(); event.stopPropagation(); }
  if (bgRemovalInProgress) return;
  setBgRemovalStage('locked');
}

function closeBgRemovalModal() {
  if (bgRemovalInProgress) return;
  const modal = $('bgRemovalModal');
  if (modal) { modal.classList.remove('active'); modal.setAttribute('aria-hidden', 'true'); }
  if (bgRemovalPreviewUrl) { URL.revokeObjectURL(bgRemovalPreviewUrl); bgRemovalPreviewUrl = null; }
  const preview = $('bgRemovalResultPreview');
  if (preview) preview.removeAttribute('src');
}

async function convertImageToPng(file) {
  if (file.type === 'image/png') return file;
  if (!window.createImageBitmap) throw new Error('Seu navegador não consegue preparar esta imagem. Use Chrome, Edge ou Firefox atualizado.');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('Não foi possível preparar a imagem.'); }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Não foi possível converter a imagem para PNG.');
  return new File([blob], `ecomme-product-${Date.now()}.png`, { type: 'image/png', lastModified: Date.now() });
}

async function getProductImageFileForBgRemoval(slotIndex) {
  const currentFile = productImagesFiles[slotIndex];
  if (currentFile) return convertImageToPng(currentFile);
  const imageUrl = productExistingUrls[slotIndex];
  if (!imageUrl) throw new Error('Selecione uma imagem antes de remover o fundo.');
  const response = await fetch(imageUrl, { mode: 'cors', cache: 'no-store' });
  if (!response.ok) throw new Error('Não foi possível carregar a imagem atual. Selecione-a novamente e tente outra vez.');
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('O arquivo atual não é uma imagem válida.');
  return convertImageToPng(new File([blob], `ecomme-product-${Date.now()}.png`, { type: blob.type || 'image/png' }));
}

async function removeProductBackground(slotIndex, event) {
  if (event) { event.preventDefault(); event.stopPropagation(); }
  if (bgRemovalInProgress) return;
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 4) return;
  if (!productImagesFiles[slotIndex] && !productExistingUrls[slotIndex]) { toast('Adicione uma imagem antes de remover o fundo.', 'err'); return; }
  if (productImagesFiles[slotIndex]?.bgRemoved) { toast('O fundo desta imagem já foi removido.', 'info'); return; }
  activeImageSlot = slotIndex;
  bgRemovalInProgress = true;
  updateBgRemovalButtons();
  setBgRemovalStage('loading');
  try {
    const imageFile = await getProductImageFileForBgRemoval(slotIndex);
    if (imageFile.size > 5 * 1024 * 1024) throw new Error('A imagem preparada ultrapassou o limite de 5 MB. Reduza a imagem e tente novamente.');
    const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) throw new Error('Sua sessão expirou. Entre novamente na sua conta.');
    const formData = new FormData();
    formData.append('image', imageFile, imageFile.name);
    const response = await fetch(BG_REMOVAL_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, apikey: BG_REMOVAL_PUBLIC_KEY },
      body: formData
    });
    if (!response.ok) {
      let details = '';
      try { const result = await response.json(); details = result.error || result.message || ''; } catch (_) {}
      if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente na sua conta.');
      if (response.status === 403) throw new Error('Sua conta não possui uma loja autorizada para usar esta ferramenta.');
      if (response.status === 429) throw new Error('Limite temporário de remoções atingido. Tente novamente mais tarde.');
      throw new Error(details || `O serviço de IA não conseguiu processar a imagem (HTTP ${response.status}).`);
    }
    const resultBlob = await response.blob();
    if (!resultBlob.type.includes('image/')) throw new Error('O serviço retornou um arquivo inválido.');
    if (resultBlob.size > 15 * 1024 * 1024) throw new Error('A imagem resultante ficou muito grande.');
    const resultFile = new File([resultBlob], `ecomme-bg-removed-${Date.now()}.png`, { type: 'image/png', lastModified: Date.now() });
    resultFile.bgRemoved = true;
    if (productImagesFiles[slotIndex]?.previewUrl) URL.revokeObjectURL(productImagesFiles[slotIndex].previewUrl);
    productImagesFiles[slotIndex] = resultFile;
    productExistingUrls[slotIndex] = null;
    hasUnsavedChanges = true;
    dirtySource = 'product';
    activeImageSlot = slotIndex;
    updateGalleryUI();
    updatePreview();
    bgRemovalPreviewUrl = URL.createObjectURL(resultFile);
    setBgRemovalStage('success');
  } catch (error) {
    console.error('[Ecomme IA] Erro ao remover fundo:', error);
    setBgRemovalStage('error', error.message || 'Não foi possível remover o fundo. Tente novamente.');
  } finally {
    bgRemovalInProgress = false;
    updateBgRemovalButtons();
    if ($('bgRemovalClose')) $('bgRemovalClose').hidden = false;
  }
}

let cropperInstance = null;
let originalFileName = "";
let originalFileType = "";

function openCropModal(event) {
  const file = event?.file || event?.target?.files?.[0];
  if (!file) return;

  if (file.size > 5 * 1024 * 1024) {
    toast('A imagem deve ter no máximo 5MB ⚠️', 'err');
    if (event?.target) event.target.value = '';
    return;
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    toast('Formato não suportado. Use JPG, PNG ou WEBP.', 'err');
    if (event?.target) event.target.value = '';
    return;
  }

  originalFileName = file.name;
  originalFileType = file.type;
  const reader = new FileReader();
  reader.onload = function(e) {
    const imgElement = document.getElementById('imageToCrop');
    imgElement.src = e.target.result;
    document.getElementById('cropModal').style.display = 'flex';
    document.getElementById('cropModal').classList.add('active');
    if (cropperInstance) cropperInstance.destroy();
    cropperInstance = new Cropper(imgElement, {
      autoCropArea: 1,
      aspectRatio: 1,
      viewMode: 1,
      dragMode: 'move',
      background: false,
    });
  };
  reader.onerror = () => {
    toast('Não foi possível ler esta imagem. Tente outro arquivo.', 'err');
    if (event?.target) event.target.value = '';
    if (droppedImageQueueActive) closeCropModal();
  };
  reader.readAsDataURL(file);
}

function closeCropModal(continueDroppedQueue = false) {
  const modal = document.getElementById('cropModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
  if (cropperInstance) {
    cropperInstance.destroy();
    cropperInstance = null;
  }
  const fileInput = document.getElementById('npImage');
  if (fileInput) fileInput.value = '';

  if (droppedImageQueueActive) {
    if (continueDroppedQueue && droppedImageQueue.length) {
      setTimeout(processNextDroppedImage, 120);
    } else {
      droppedImageQueue = [];
      droppedImageQueueActive = false;
    }
  }
}

function clearProductGalleryDragState(gallery) {
  if (!gallery) return;
  gallery.classList.remove('is-drag-over');
  gallery.querySelectorAll('.img-block.is-drag-over').forEach(block => block.classList.remove('is-drag-over'));
}

function handleProductImageDrop(files, preferredSlot = null) {
  if (droppedImageQueueActive || cropperInstance) {
    toast('Finalize o recorte atual antes de importar outras imagens.', 'info');
    return;
  }

  const selectedFiles = Array.from(files || []);
  const validFiles = selectedFiles.filter(file => {
    const valid = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    if (!valid) toast(`Formato não suportado: ${file.name}. Use JPG, PNG ou WEBP.`, 'err');
    else if (file.size > 5 * 1024 * 1024) toast(`${file.name}: a imagem deve ter no máximo 5MB.`, 'err');
    return valid && file.size <= 5 * 1024 * 1024;
  });
  if (!validFiles.length) return;

  const occupied = index => !!(productImagesFiles[index] || productExistingUrls[index]);
  const availableSlots = Number.isInteger(preferredSlot)
    ? Array.from({ length: 5 - preferredSlot }, (_, index) => preferredSlot + index)
    : Array.from({ length: 5 }, (_, index) => index).filter(index => !occupied(index));
  if (!availableSlots.length) {
    toast('Todos os 5 espaços de imagem já estão preenchidos.', 'info');
    return;
  }

  droppedImageQueue = validFiles.slice(0, availableSlots.length).map((file, index) => ({ file, slot: availableSlots[index] }));
  if (validFiles.length > availableSlots.length) toast(`Limite de 5 imagens. ${availableSlots.length} arquivo(s) serão importados.`, 'info');
  droppedImageQueueActive = true;
  processNextDroppedImage();
}

function processNextDroppedImage() {
  if (!droppedImageQueueActive) return;
  const next = droppedImageQueue.shift();
  if (!next) {
    droppedImageQueueActive = false;
    return;
  }
  activeImageSlot = next.slot;
  openCropModal({ file: next.file });
}

function initProductGalleryDragDrop() {
  const gallery = document.getElementById('productGalleryDropzone');
  if (!gallery || gallery.dataset.dragDropReady === 'true') return;
  gallery.dataset.dragDropReady = 'true';

  const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
  gallery.addEventListener('dragenter', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const slot = event.target.closest('.img-block');
    if (slot && gallery.contains(slot)) slot.classList.add('is-drag-over');
    else gallery.classList.add('is-drag-over');
  });
  gallery.addEventListener('dragover', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const slot = event.target.closest('.img-block');
    gallery.querySelectorAll('.img-block.is-drag-over').forEach(block => block.classList.toggle('is-drag-over', block === slot));
    gallery.classList.toggle('is-drag-over', !slot);
  });
  gallery.addEventListener('dragleave', event => {
    const slot = event.target.closest('.img-block');
    if (slot && (!event.relatedTarget || !slot.contains(event.relatedTarget))) slot.classList.remove('is-drag-over');
    if (!event.relatedTarget || !gallery.contains(event.relatedTarget)) clearProductGalleryDragState(gallery);
  });
  gallery.addEventListener('drop', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const slot = event.target.closest('.img-block');
    const slotIndex = slot ? Number(slot.id.replace('img-block-', '')) : null;
    clearProductGalleryDragState(gallery);
    handleProductImageDrop(event.dataTransfer.files, Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex <= 4 ? slotIndex : null);
  });
}

document.addEventListener('DOMContentLoaded', initProductGalleryDragDrop);

async function executeCrop() {
  if (!cropperInstance) {
    toast('Erro: O recortador não foi inicializado corretamente. ⚠️', 'err');
    return;
  }

  // PNG e WEBP podem conter transparência; mantenha o canal alfa ao exportar o recorte.
  const preserveTransparency = ['image/png', 'image/webp'].includes(originalFileType);
  const outputType = preserveTransparency ? 'image/png' : 'image/jpeg';
  const outputExtension = preserveTransparency ? 'png' : 'jpg';
  const outputName = `${originalFileName.replace(/\.[^.]+$/, '') || 'produto'}.${outputExtension}`;

  cropperInstance.getCroppedCanvas({
    width: 600,
    height: 600,
    imageSmoothingQuality: 'high'
  }).toBlob(blob => {
    if (!blob) {
      toast('Erro ao processar o recorte da imagem.', 'err');
      closeCropModal();
      return;
    }

    const croppedFile = new File([blob], outputName, { type: outputType, lastModified: Date.now() });
    const oldFile = productImagesFiles[activeImageSlot];
    if (oldFile?.previewUrl) URL.revokeObjectURL(oldFile.previewUrl);
    productImagesFiles[activeImageSlot] = croppedFile;
    productExistingUrls[activeImageSlot] = null;
    hasUnsavedChanges = true;
    dirtySource = 'product';
    updateGalleryUI();
    updatePreview();
    closeCropModal(true);
  }, outputType, preserveTransparency ? undefined : 0.9);
}

// Lembre-se de atualizar a função clearProductForm() para limpar esse array quando sair
// Adicione isso dentro da sua função clearProductForm() existente:
// productImagesFiles = [null, null, null, null, null];
// updateGalleryUI();


/* ---------------------------------------------- */
// ── GARANTIA DO PRODUTO (CDC) ─────────────────────────────────
function updateWarrantyLegalInfo() {
  const type = $('npWarrantyType')?.value || '';
  const info = $('npWarrantyLegalInfo');
  if (!info) return;
  if (type === 'durable') {
    info.textContent = 'Produto durável: 90 dias para reclamar de vícios aparentes ou de fácil constatação. O prazo começa na entrega; para vício oculto, começa quando ele fica evidenciado.';
  } else if (type === 'non_durable') {
    info.textContent = 'Produto não durável: 30 dias para reclamar de vícios aparentes ou de fácil constatação. O prazo começa na entrega; para vício oculto, começa quando ele fica evidenciado.';
  } else {
    info.textContent = 'Selecione a classificação para visualizar o prazo legal aplicável a vícios aparentes ou de fácil constatação.';
  }
}

function toggleWarrantyContractFields() {
  const enabled = !!$('npWarrantyContractEnabled')?.checked;
  const fields = $('npWarrantyContractFields');
  if (!fields) return;
  fields.hidden = !enabled;
  fields.setAttribute('aria-hidden', String(!enabled));
}

function getProductWarrantyData() {
  const type = $('npWarrantyType')?.value || '';
  if (!['durable', 'non_durable'].includes(type)) {
    toast('Selecione se o produto é durável ou não durável para informar a garantia legal.', 'err');
    $('npWarrantyType')?.focus();
    return null;
  }

  const legalDays = type === 'durable' ? 90 : 30;
  const typeLabel = type === 'durable' ? 'produto durável' : 'produto não durável';
  let contract = null;

  if ($('npWarrantyContractEnabled')?.checked) {
    const duration = Number.parseInt($('npWarrantyContractDuration')?.value, 10);
    const unit = $('npWarrantyContractUnit')?.value || 'months';
    const coverage = ($('npWarrantyContractCoverage')?.value || '').trim();
    const howToClaim = ($('npWarrantyContractHow')?.value || '').trim();
    const claimPlace = ($('npWarrantyContractPlace')?.value || '').trim();
    const charges = ($('npWarrantyContractCharges')?.value || '').trim();
    if (!Number.isInteger(duration) || duration < 1) {
      toast('Informe um prazo válido para a garantia contratual.', 'err');
      $('npWarrantyContractDuration')?.focus();
      return null;
    }
    if (!['days', 'months', 'years'].includes(unit)) {
      toast('Selecione uma unidade válida para o prazo da garantia contratual.', 'err');
      $('npWarrantyContractUnit')?.focus();
      return null;
    }
    const required = [
      [coverage, 'Descreva o que a garantia contratual cobre.', 'npWarrantyContractCoverage'],
      [howToClaim, 'Informe como o consumidor pode solicitar a garantia.', 'npWarrantyContractHow'],
      [claimPlace, 'Informe onde a garantia pode ser acionada.', 'npWarrantyContractPlace'],
      [charges, 'Informe os encargos aplicáveis ou indique que não há custos adicionais.', 'npWarrantyContractCharges']
    ];
    for (const [value, message, id] of required) {
      if (!value) { toast(message, 'err'); $(id)?.focus(); return null; }
    }
    contract = { duration, unit, coverage, how_to_claim: howToClaim, claim_place: claimPlace, charges };
  }

  const legalSummary = `Garantia legal (CDC): ${legalDays} dias para vícios aparentes ou de fácil constatação (${typeLabel}). Para vício oculto, o prazo começa quando o problema fica evidenciado.`;
  const contractUnitLabels = {
    days: contract?.duration === 1 ? 'dia' : 'dias',
    months: contract?.duration === 1 ? 'mês' : 'meses',
    years: contract?.duration === 1 ? 'ano' : 'anos'
  };
  const contractSummary = contract
    ? ` Garantia contratual: ${contract.duration} ${contractUnitLabels[contract.unit]}.`
    : '';

  return { warranty_type: type, warranty: `${legalSummary}${contractSummary}`, warranty_contract: contract };
}

// ══ PUBLICAR / SALVAR PRODUTO ═══════════════════════════════
let isPublishing = false;
const IMG_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function setPublishBusy(busy) {
  isPublishing = busy;
  document.querySelectorAll('button[onclick="publishProduct()"]').forEach(b => { b.disabled = busy; });
}

async function uploadProductImage(file, index) {
  const ext = IMG_EXT[file.type] || 'jpg';
  const fileName = `${Date.now()}-slot${index}-${Math.random().toString(36).substring(2)}.${ext}`;
  const { error } = await supabaseClient.storage.from(PRODUCTS_BUCKET).upload(fileName, file, { contentType: file.type || 'image/jpeg', upsert: false });
  if (error) throw error;
  const { data } = supabaseClient.storage.from(PRODUCTS_BUCKET).getPublicUrl(fileName);
  return { path: fileName, url: data.publicUrl };
}

async function publishProduct() {
  if (isPublishing) return;
  if (!storeCan('products')) return denyAction('products');
  if (myStoreId === null || myStoreId === undefined) { toast('Sua loja não foi carregada. Recarregue a página.', 'err'); return; }

  const isEditing = editingProductId !== null && editingProductId !== '';
  const name = ($('npName')?.value || '').trim();
  const brand = ($('npBrand')?.value || '').trim().slice(0, 80);
  const desc = ($('npDesc')?.value || '').trim();
  const price = parseBRL($('npPrice')?.value);
  const stockRaw = ($('npStock')?.value || '').trim();
  const catSel = $('npCat');
  const shipping = $('freeShip')?.checked || false;
  const hasMainImage = !!(productImagesFiles[0] || productExistingUrls[0]);

  // Antes: o teste comparava com "Selecionar..." mas o placeholder é "Selecione...": categoria nunca era exigida.
  if (name.length < 3) { toast('Informe o nome do produto (mínimo 3 caracteres).', 'err'); return; }
  if (!catSel || catSel.selectedIndex <= 0) { toast('Selecione uma categoria.', 'err'); return; }
  if (!(price > 0)) { toast('Informe um preço de venda maior que zero.', 'err'); return; }
  if (desc.length < 10) { toast('A descrição curta precisa ter pelo menos 10 caracteres.', 'err'); return; }
  if (stockRaw !== '' && !/^\d+$/.test(stockRaw)) { toast('O estoque deve ser um número inteiro (0 ou mais).', 'err'); return; }
  if (!hasMainImage) { toast('Adicione pelo menos a imagem principal (bloco maior) do produto.', 'err'); return; }
  const warrantyData = getProductWarrantyData();
  if (!warrantyData) return;

  const editing = isEditing ? findProd(editingProductId) : null;
  if (isEditing && !editing) { toast('Produto não encontrado. Volte para a lista e tente novamente.', 'err'); return; }

  setPublishBusy(true);
  const uploaded = [];                       // arquivos novos: removidos se algo falhar depois
  try {
    toast('Enviando imagens e processando...', 'info');
    const finalUrls = [null, null, null, null, null];
    for (let i = 0; i < 5; i++) {
      if (productImagesFiles[i]) {
        const up = await uploadProductImage(productImagesFiles[i], i);
        uploaded.push(up.path);
        finalUrls[i] = up.url;
      } else {
        finalUrls[i] = productExistingUrls[i] || null;
      }
    }

    const catText = catSel.value.replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim();   // remove o emoji do texto da opção
    const productData = {
      name, brand: brand || null, cat: [catText], price: Number(price.toFixed(2)), desc, shipping,
      image_url: finalUrls[0], gallery_urls: finalUrls,
      ...warrantyData
    };
    if (stockRaw !== '') productData.stock = parseInt(stockRaw, 10);
    const effectiveStock = stockRaw !== '' ? Number(productData.stock) : (editing && Object.prototype.hasOwnProperty.call(editing, 'stock') && editing.stock !== null ? Number(editing.stock) : null);
    if (Number.isFinite(effectiveStock) && effectiveStock <= 0) productData.badge = 'paused';

    const write = async () => {
      if (isEditing) {
        return supabaseClient.from('products').update(productData).eq('id', editing.id).eq('loja_id', myStoreId).select('id');
      }
      const row = { ...productData, id: await getUniqueProductId(), loja_id: myStoreId, badge: Number.isFinite(effectiveStock) && effectiveStock <= 0 ? 'paused' : 'new', features: [] };
      return supabaseClient.from('products').insert([row]).select('id');
    };

    let res = await write();
    // Coluna "stock" ausente (migração não executada): tenta de novo sem ela e avisa claramente.
    if (res.error && /stock/i.test(res.error.message || '') && ['PGRST204', '42703'].includes(res.error.code)) {
      delete productData.stock;
      res = await write();
      if (!res.error) toast('Produto salvo, mas o estoque NÃO foi gravado: falta a coluna "stock" (execute a migração SQL).', 'err');
    }
    if (res.error && ['PGRST204', '42703'].includes(res.error.code) && /warranty/i.test(res.error.message || '')) {
      const migrationError = new Error('As colunas de garantia ainda não existem na tabela products. Execute o arquivo supabase/migrations/20261109_add_product_warranty_fields.sql no SQL Editor do Supabase.');
      migrationError.code = 'WARRANTY_SCHEMA_MISSING';
      throw migrationError;
    }
    if (res.error) throw res.error;
    if (!res.data || !res.data.length) throw new Error('O banco não confirmou a gravação (nenhuma linha afetada).');

    // A análise ocorre no backend e não bloqueia a publicação do produto.
    const savedProductId = res.data[0]?.id;
    if (savedProductId && supabaseClient?.functions?.invoke) {
      supabaseClient.functions.invoke('analyze-product-colors', { body: { product_id: savedProductId } })
        .then(({ error }) => { if (error) console.warn('[Ecomme cores] Produto salvo, mas a análise automática de cores não foi concluída:', error); })
        .catch(error => console.warn('[Ecomme cores] Falha ao solicitar análise:', error));
    }

    // Só depois da confirmação: apaga do Storage as imagens que saíram deste produto e ninguém mais usa
    if (editing) {
      const oldUrls = [editing.image_url, ...(Array.isArray(editing.gallery_urls) ? editing.gallery_urls : [])].filter(Boolean);
      const removed = oldUrls.filter(u => !finalUrls.includes(u));
      await removeUnreferencedImages(removed, editing.id);
    }

    toast(isEditing ? 'Produto atualizado com sucesso! 💾' : 'Produto publicado com sucesso! 🚀', 'ok');
    hasUnsavedChanges = false; dirtySource = null;
    clearProductForm();
    await loadMyProducts();
    navigate('produtos');
  } catch (err) {
    console.error('Erro ao salvar produto:', err);
    if (uploaded.length) {
      const { error: rmErr } = await supabaseClient.storage.from(PRODUCTS_BUCKET).remove(uploaded);
      if (rmErr) console.warn('Não foi possível limpar imagens enviadas:', rmErr);
    }
    if (err?.code === 'WARRANTY_SCHEMA_MISSING') {
      toast(err.message, 'err');
    } else {
      toast(isNetworkError(err) ? 'Sem conexão. Nada foi salvo; tente novamente.' : 'Não foi possível salvar o produto. Suas informações continuam no formulário.', 'err');
    }
  } finally {
    setPublishBusy(false);
  }
}
// --------------------------------------------------------
function clearProductForm() {
  droppedImageQueue = [];
  droppedImageQueueActive = false;
  if (typeof productImagesFiles !== 'undefined') {
    productImagesFiles.forEach(file => {
      if (file && file.previewUrl) {
        URL.revokeObjectURL(file.previewUrl);
      }
    });

    productImagesFiles = [null, null, null, null, null];
  }
  productExistingUrls = [null, null, null, null, null];

  editingProductId = null;
  if (currentPreviewBlobUrl) {
    URL.revokeObjectURL(currentPreviewBlobUrl);
    currentPreviewBlobUrl = null;
  }

  currentPreviewFile = null;
  document.querySelectorAll('input[type="file"]').forEach(input => {
    input.value = '';
  });

  if (typeof updateGalleryUI === 'function') {
    updateGalleryUI();
  }

  if ($('npName')) $('npName').value = '';
  if ($('npBrand')) $('npBrand').value = '';
  if ($('npPrice')) $('npPrice').value = '';
  if ($('npStock')) $('npStock').value = '';
  if ($('npCost')) $('npCost').value = '';
  if (typeof calcMargin === 'function') calcMargin();
  if ($('npDesc')) $('npDesc').value = '';
  if ($('npCat')) $('npCat').selectedIndex = 0;
  if ($('npWarrantyType')) $('npWarrantyType').value = '';
  if ($('npWarrantyContractEnabled')) $('npWarrantyContractEnabled').checked = false;
  ['npWarrantyContractDuration', 'npWarrantyContractCoverage', 'npWarrantyContractHow', 'npWarrantyContractPlace', 'npWarrantyContractCharges'].forEach(id => { if ($(id)) $(id).value = ''; });
  if ($('npWarrantyContractUnit')) $('npWarrantyContractUnit').value = 'months';
  updateWarrantyLegalInfo();
  toggleWarrantyContractFields();
  if ($('freeShip')) $('freeShip').checked = false;
  if ($('npImage')) $('npImage').value = '';

  const labelNewProduct = document.getElementById('labelNewProduct');
  labelNewProduct.textContent = 'Cadastrar Novo Produto';
  
  const previewEl = document.getElementById('previewImg');
  if (previewEl) {
    previewEl.innerHTML = '📦';
  }

  document.querySelectorAll('button[onclick="publishProduct()"]').forEach(btn => {
    if (btn.innerHTML.includes('Salvar')) {
      btn.innerHTML = btn.innerHTML
        .replace('Salvar Produto', 'Publicar Produto')
        .replace('fa-floppy-disk', 'fa-rocket');
    }
  });

  updatePreview();
  resetPublishChecklist();
}

/* ---------------------------------------- */
function resetPublishChecklist() {
  const checklist = {
    'chk-name': 'Nome do produto',
    'chk-cat': 'Categoria selecionada',
    'chk-price': 'Preço de venda',
    'chk-desc': 'Descrição curta'
  };

  Object.entries(checklist).forEach(([id, text]) => {
    const el = document.getElementById(id);

    if (!el) return;
    el.dataset.valid = 'false';
    el.style.color = 'var(--red)';
    const icon = el.querySelector('i');
    if (icon) {
      icon.className = 'fa-solid fa-xmark';
    }
  });
}

// --------------------------------------------------------
const rnd4 = () => Math.floor(Math.random() * 10000).toString().padStart(4, '0');

function generateCustomId() {
  return `${rnd4()}-${rnd4()}-${rnd4()}`;
}

async function getUniqueProductId() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const newId = generateCustomId();
    const { data, error } = await supabaseClient.from('products').select('id').eq('id', newId).maybeSingle();
    if (error) throw error;                 // erro de rede/permissão não é "id livre"
    if (!data) return newId;
  }
  throw new Error('Não foi possível gerar um identificador único para o produto.');
}


// ══ CONFIG ══════════════════════════════════════════════
function showCfg(id, el){
  document.querySelectorAll('.cfg-panel').forEach(p=>p.classList.remove('on'));
  document.querySelectorAll('.cfg-nav-item').forEach(i=>i.classList.remove('on'));
  const panel=document.getElementById('cfg-'+id);
  if(panel) panel.classList.add('on');
  if(el) el.classList.add('on');
}


// ══ TOAST (um só: antes havia 3 versões e o tipo "err" era ignorado, exibindo erro como sucesso) ═══
let toastTimer = null;
function showToast(msg, type) {
  const t = $('toast2');
  if (!t) return;
  const kind = type === 'err' ? 'err' : type === 'info' ? 'info' : 'ok';
  t.classList.remove('ok', 'err', 'info');
  t.classList.add(kind);
  const ico = t.querySelector('.toast2-icon');
  if (ico) ico.textContent = kind === 'err' ? '!' : kind === 'info' ? 'i' : '✓';
  setText('toastMsg2', msg);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), kind === 'err' ? 4200 : 2800);
}
function toast(msg, type = 'ok') { showToast(msg, type); }
function toast2(msg, type = 'info') { showToast(msg, type); }

// Atalho do menu da conta (a lista de desejos fica na vitrine)
function openFav() { closeAcc(); buttonLink('/'); }
// ══ LOJA: leitura, estado em tempo real e configurações ═════
const STORE_COLUMNS = 'id, status, slug_url, nome_loja, verified, slogan, descricao, email, telefone, nome_razao, nome_fantasia, inscricao_estadual, documento, regime_tributario, complemento, endereco, numero, cidade, estado, cep, tipo_pessoa, prazo_envio, formas_envio, frete_gratis_ativo, frete_valor_minimo, politica_devolucao, cor_destaque';
const STORE_ASSETS_BUCKET = 'store-assets';
let STORE_IMAGES = { logo: null, capa: null };
let storeSlugCheckTimer = null;
let storeSlugCheckSequence = 0;
let storeSlugCheckData = null;
let storeSlugDirty = false;
let storeSlugSaving = false;
const STORE_RESERVED_SLUGS = ['loja','admin','ecomme','shop','store','techprime','minha-loja','app','suporte','api','login','register','sellers','seller','main','dashboard','products','categories','offers','terms','settings','support','affiliates','affiliate'];
const STORE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const setVal = (id, v) => { const el = $(id); if (el) el.value = v ?? ''; };

function setStoreNameWithVerified(target, name, verified) {
  const el = typeof target === 'string' ? $(target) : target;
  if (!el) return;
  el.replaceChildren();
  const label = document.createElement('span');
  label.className = 'store-name-label';
  label.textContent = String(name || 'Minha loja');
  el.appendChild(label);
  if (verified !== true) return;
  const badge = document.createElement('img');
  badge.className = 'ecomme-store-verified';
  badge.src = '/images/icons/store-verified.svg';
  badge.alt = 'Loja verificada';
  badge.title = 'Loja verificada pela Ecomme';
  badge.width = 16;
  badge.height = 16;
  el.appendChild(badge);
}

async function loadStoreVerifiedValue(storeId, fallbackValue) {
  if (!storeId || typeof supabaseClient === 'undefined') return fallbackValue === true;
  try {
    const { data, error } = await supabaseClient.from('lojas').select('verified').eq('id', storeId).maybeSingle();
    if (error) throw error;
    return data?.verified === true;
  } catch (error) {
    console.warn('Não foi possível consultar a verificação da loja:', error);
    return fallbackValue === true;
  }
}
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 500);

function formatDocument(d, tipo) {
  const x = onlyDigits(d);
  if (x.length === 11) return x.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (x.length === 14) return x.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return String(d ?? '');
}
function formatPhone(d) {
  const x = onlyDigits(d);
  if (x.length === 11) return x.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (x.length === 10) return x.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return String(d ?? '');
}
const isPJ = () => (myStoreData && myStoreData.tipo_pessoa === 'pj') || (!myStoreData?.tipo_pessoa && onlyDigits($('store-cnpj-cpf')?.value).length === 14);

function normalizeStoreSlug(value) {
  return String(value ?? '').replace(/^@+/, '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s-]/g, '')
    .trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
function isValidStoreSlug(value) {
  return value.length >= 3 && value.length <= 40 && STORE_SLUG_RE.test(value);
}
function formatStoreSlugDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
}
function setStoreSlugFeedback(message, kind) {
  const el = $('cfgStoreSlugFeedback');
  if (!el) return;
  el.textContent = message || '';
  el.className = 'store-slug-feedback' + (kind ? ' is-' + kind : '');
}
function updateStoreSlugSaveButton() {
  const btn = $('btn-save-store-slug');
  const input = $('cfgStoreSlug');
  if (!btn || !input) return;
  const current = String(myStoreData?.slug_url || '').toLowerCase();
  const desired = input.value.trim().toLowerCase();
  const canSave = !storeSlugSaving && !input.disabled && desired !== current &&
    isValidStoreSlug(desired) && !!storeSlugCheckData?.available && !!storeSlugCheckData?.can_change;
  btn.disabled = !canSave;
  btn.innerHTML = storeSlugSaving
    ? '<i class="fa-solid fa-spinner fa-spin"></i> Alterando...'
    : '<i class="fa-solid fa-check"></i> Alterar nome de usuário';
}
function renderStoreSlugCooldown(data) {
  const el = $('cfgStoreSlugCooldown');
  if (!el) return;
  if (data && data.can_change === false && data.cooldown_until) {
    el.textContent = 'Você poderá alterar novamente em ' + formatStoreSlugDate(data.cooldown_until) + '.';
    el.classList.add('is-warning');
  } else {
    el.textContent = 'Após salvar, uma nova alteração ficará bloqueada por 14 dias.';
    el.classList.remove('is-warning');
  }
}
function onStoreSlugInput(value) {
  const input = $('cfgStoreSlug');
  if (!input) return;
  const normalized = normalizeStoreSlug(value);
  if (input.value !== normalized) input.value = normalized;
  storeSlugDirty = normalized !== String(myStoreData?.slug_url || '').toLowerCase();
  storeSlugCheckData = null;
  const preview = $('cfgStoreSlugPreview');
  if (preview) preview.textContent = normalized || 'sua-loja';
  updateStoreSlugSaveButton();
  clearTimeout(storeSlugCheckTimer);
  const seq = ++storeSlugCheckSequence;
  if (!normalized) {
    setStoreSlugFeedback('Digite um nome de usuário para verificar.', 'neutral');
    renderStoreSlugCooldown(null);
    return;
  }
  if (!isValidStoreSlug(normalized)) {
    setStoreSlugFeedback(normalized.length < 3 ? 'Use pelo menos 3 caracteres.' : 'Use apenas letras minúsculas, números e hífens, sem hífens no início ou no fim.', 'error');
    updateStoreSlugSaveButton();
    return;
  }
  if (STORE_RESERVED_SLUGS.includes(normalized)) {
    setStoreSlugFeedback('Esse nome é reservado pela Ecomme. Escolha outro.', 'error');
    updateStoreSlugSaveButton();
    return;
  }
  setStoreSlugFeedback('Verificando disponibilidade...', 'loading');
  storeSlugCheckTimer = setTimeout(() => checkStoreSlugAvailability(normalized, seq), 400);
}
async function checkStoreSlugAvailability(value, sequence) {
  const input = $('cfgStoreSlug');
  const slug = value || String(input?.value || '').trim().toLowerCase();
  const seq = sequence || ++storeSlugCheckSequence;
  if (!slug || !isValidStoreSlug(slug) || STORE_RESERVED_SLUGS.includes(slug)) return;
  try {
    const { data, error } = await supabaseClient.rpc('seller_check_my_store_slug', { p_slug: slug });
    if (error) throw error;
    if (seq !== storeSlugCheckSequence) return;
    const result = Array.isArray(data) ? data[0] : data;
    storeSlugCheckData = result || null;
    renderStoreSlugCooldown(result);
    if (!result || result.valid === false) {
      setStoreSlugFeedback('Esse formato de nome de usuário não é permitido.', 'error');
    } else if (slug === String(result.current_slug || '').toLowerCase()) {
      setStoreSlugFeedback('Este é o endereço atual da sua loja.', 'neutral');
    } else if (result.available) {
      setStoreSlugFeedback('@' + slug + ' está disponível!', 'success');
    } else {
      setStoreSlugFeedback('Esse nome já está em uso ou reservado temporariamente.', 'error');
    }
    if (result && result.can_change === false && slug !== String(result.current_slug || '').toLowerCase()) {
      setStoreSlugFeedback(result.available ? 'Nome disponível, mas a alteração está temporariamente bloqueada.' : 'Nome indisponível e a alteração está temporariamente bloqueada.', 'warning');
    }
  } catch (err) {
    if (seq !== storeSlugCheckSequence) return;
    console.error('Erro ao verificar nome de usuário da loja:', err);
    storeSlugCheckData = null;
    setStoreSlugFeedback('Não foi possível verificar agora. Tente novamente.', 'error');
  }
  updateStoreSlugSaveButton();
}
async function loadStoreSlugEditor(slug) {
  const input = $('cfgStoreSlug');
  if (!input) return;
  storeSlugDirty = false;
  input.value = String(slug || myStoreData?.slug_url || '').toLowerCase();
  const preview = $('cfgStoreSlugPreview');
  if (preview) preview.textContent = input.value || 'sua-loja';
  storeSlugCheckData = null;
  await checkStoreSlugAvailability(input.value);
}
async function saveStoreSlug() {
  const input = $('cfgStoreSlug');
  const btn = $('btn-save-store-slug');
  if (!input || storeSlugSaving || !myStoreId || !userId) return;
  if (!storeCan('config')) return denyAction('config');
  const slug = input.value.trim().toLowerCase();
  if (!isValidStoreSlug(slug) || STORE_RESERVED_SLUGS.includes(slug)) {
    setStoreSlugFeedback('Informe um nome válido, com 3 a 40 caracteres.', 'error');
    return;
  }
  if (slug === String(myStoreData?.slug_url || '').toLowerCase()) {
    setStoreSlugFeedback('Este já é o endereço atual da sua loja.', 'neutral');
    return;
  }
  if (storeSlugCheckTimer) clearTimeout(storeSlugCheckTimer);
  await checkStoreSlugAvailability(slug);
  if (!storeSlugCheckData?.available) {
    toast('Esse nome de usuário não está disponível.', 'err');
    return;
  }
  if (!storeSlugCheckData?.can_change) {
    toast('Você só poderá alterar o nome de usuário após completar o prazo de 14 dias.', 'err');
    return;
  }
  storeSlugSaving = true;
  const inputWasReadOnly = input.readOnly;
  input.readOnly = true;
  updateStoreSlugSaveButton();
  if (btn) btn.disabled = true;
  try {
    const { data, error } = await supabaseClient.rpc('seller_change_my_store_slug', { p_new_slug: slug });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result || result.success !== true) throw new Error('O banco não confirmou a alteração do endereço.');
    myStoreData = { ...myStoreData, slug_url: result.new_slug || slug, slug_last_changed_at: result.slug_changed_at || null };
    storeSlugDirty = false;
    renderStoreState(myStoreData.status, myStoreData.slug_url, myStoreData);
    await loadStoreSlugEditor(myStoreData.slug_url);
    toast('Nome de usuário alterado! O endereço anterior ficará reservado por 14 dias.', 'ok');
  } catch (err) {
    console.error('Erro ao alterar nome de usuário da loja:', err);
    const message = String(err?.message || '');
    if (message.includes('STORE_SLUG_COOLDOWN')) {
      setStoreSlugFeedback('A alteração está bloqueada. Aguarde o prazo de 14 dias.', 'warning');
      toast('Você só poderá alterar o nome de usuário após completar o prazo de 14 dias.', 'err');
    } else if (message.includes('STORE_SLUG_UNAVAILABLE') || err?.code === '23505') {
      setStoreSlugFeedback('Esse nome acabou de ser reservado ou já está em uso. Escolha outro.', 'error');
      toast('Esse nome de usuário não está mais disponível.', 'err');
    } else if (message.includes('STORE_SLUG_INVALID') || message.includes('STORE_SLUG_RESERVED')) {
      setStoreSlugFeedback('Esse nome de usuário não é permitido.', 'error');
      toast('Escolha um nome de usuário válido.', 'err');
    } else {
      toast(isNetworkError(err) ? 'Sem conexão. O nome de usuário não foi alterado.' : 'Não foi possível alterar o nome de usuário. Tente novamente.', 'err');
    }
    await checkStoreSlugAvailability(slug);
  } finally {
    storeSlugSaving = false;
    input.readOnly = inputWasReadOnly;
    updateStoreSlugSaveButton();
  }
}

function renderStoreState(status, slug, data) {
  data = data || {};
  const pendingUI = $('store-pending-state'), activeUI = $('store-active-state'), suspendedUI = $('store-suspended-state');
  if (!pendingUI || !activeUI) { console.error('Erro: elementos de estado da loja não encontrados no HTML.'); return; }

  const phase = storePhase(status);
  const safeSlug = slug || 'loja-em-configuracao';
  const storeLabel = data.nome_loja || 'Minha loja';

  pendingUI.style.display = phase === 'pending' ? 'block' : 'none';
  activeUI.style.display = phase === 'active' ? 'block' : 'none';
  if (suspendedUI) suspendedUI.style.display = phase === 'suspended' ? 'block' : 'none';

  const headerStore = $('header-store');
  if (phase === 'active') {
    if (headerStore) { setStoreNameWithVerified(headerStore, storeLabel, data.verified === true); headerStore.style.display = 'flex'; }
    setStoreNameWithVerified('sb-store', storeLabel, data.verified === true);
    setText('sb-storename', `@${safeSlug}`);
  } else {
    if (headerStore) headerStore.style.display = 'none';
    setText('sb-store', phase === 'suspended' ? 'Loja suspensa' : 'Loja em Análise..');
    setText('sb-storename', phase === 'suspended' ? 'Fale com o suporte.' : 'Aguarde um momento.');
  }
  setStoreNameWithVerified('storeName', storeLabel, data.verified === true);
  setStoreNameWithVerified('storeNameBy', storeLabel, data.verified === true);

  // Configurações: preenchidas em QUALQUER estado (antes só quando ativa)
  setVal('cfgStoreName', data.nome_loja);
  setVal('cfgStoreSlogan', data.slogan);
  setVal('cfgStoreDesc', data.descricao);
  setVal('cfgStoreEmail', data.email);
  setVal('cfgStorePhone', data.telefone);
  if ($('cfgStoreSlug') && !storeSlugDirty && document.activeElement !== $('cfgStoreSlug')) {
    setVal('cfgStoreSlug', data.slug_url || '');
    setText('cfgStoreSlugPreview', data.slug_url || 'sua-loja');
  }
  setVal('store-cnpj-cpf', data.documento);
  setVal('store-legal-name', data.nome_razao);
  setVal('store-trade-name', data.nome_fantasia);
  setVal('store-ie', data.inscricao_estadual);
  if ($('store-tax-regime') && data.regime_tributario) $('store-tax-regime').value = data.regime_tributario;
  const compl = data.complemento ? ` ${data.complemento}` : '';
  setVal('store-address', [data.endereco && `${data.endereco}${data.numero ? ', ' + data.numero : ''}${compl}`, data.cidade && `${data.cidade}${data.estado ? '/' + data.estado : ''}`, data.cep && `CEP ${data.cep}`].filter(Boolean).join(' - '));

  // Frete e política (gravados no cadastro; agora também carregados e editáveis)
  if ($('cfgPrazo') && data.prazo_envio) $('cfgPrazo').value = data.prazo_envio;
  const formas = Array.isArray(data.formas_envio) ? data.formas_envio : [];
  document.querySelectorAll('#cfgFormas input[type="checkbox"]').forEach(cb => { cb.checked = formas.includes(cb.value); });
  if ($('cfgFreteAtivo')) $('cfgFreteAtivo').checked = !!data.frete_gratis_ativo;
  setVal('cfgFreteMin', data.frete_valor_minimo);
  setVal('cfgPolitica', data.politica_devolucao);

  // PF não possui nome fantasia / IE / regime: esses campos ficam desabilitados e não são exigidos
  const pf = (data.tipo_pessoa || '') === 'pf';
  ['store-trade-name', 'store-ie', 'store-tax-regime'].forEach(id => { const el = $(id); if (el) el.disabled = pf; });

  setConfigReadOnly(phase === 'suspended');
  renderStoreImages();
}

function setConfigReadOnly(ro) {
  document.querySelectorAll('#page-config .inp, #page-config .ta, #page-config .sel, #page-config input, #page-config textarea, #page-config select').forEach(el => {
    if (ro) { el.dataset.wasDisabled = el.disabled ? '1' : '0'; el.disabled = true; }
    else if (el.dataset.wasDisabled !== undefined) { el.disabled = el.dataset.wasDisabled === '1'; delete el.dataset.wasDisabled; }
  });
  const save = $('btn-save-config');
  if (save) save.disabled = ro;
  const slugSave = $('btn-save-store-slug');
  if (slugSave && ro) slugSave.disabled = true;
  else if (slugSave) updateStoreSlugSaveButton();
}

async function fetchInitialStoreStatus() {
  if (!userId) return null;
  try {
    const { data: storeResult, error } = await supabaseClient.rpc('get_my_store_private');
    const data = Array.isArray(storeResult) ? storeResult[0] : storeResult;
    if (error) {
      console.error('Erro ao buscar a loja:', error);
      return { failed: true };            // falha NÃO é "sem loja"
    }
    if (!data) return null;
    myStoreId = data.id;
    data.verified = await loadStoreVerifiedValue(data.id, data.verified);
    myStoreData = data;
    renderStoreState(data.status, data.slug_url, data);
    loadStoreImages();
    loadStoreSlugEditor(data.slug_url).catch(err => console.warn('Não foi possível carregar o estado do nome de usuário:', err));
    return data;
  } catch (err) {
    console.error('Erro inesperado ao carregar loja:', err);
    return { failed: true };
  }
}

// Imagens: logo_url/capa_url (Storage) ou, para cadastros antigos, logo_base64/capa_base64.
// Consultas tolerantes: se a migração ainda não criou as colunas novas, cai para as antigas.
async function loadStoreImages() {
  try {
    let res = await supabaseClient.from('lojas').select('logo_url, capa_url').eq('id', myStoreId).maybeSingle();
    if (res.error) res = await supabaseClient.from('lojas').select('logo_base64, capa_base64').eq('id', myStoreId).maybeSingle();
    if (res.error || !res.data) return;
    STORE_IMAGES = { logo: res.data.logo_url || res.data.logo_base64 || null, capa: res.data.capa_url || res.data.capa_base64 || null };
    renderStoreImages();
  } catch (e) { /* imagens são opcionais */ }
}
function renderStoreImages() {
  renderStoreImages1();
  renderStoreBannerPreview();
  const box = $('cfgLogoPreview');
  if (!box) return;
  const name = (myStoreData && myStoreData.nome_loja) || '';
  if (STORE_IMAGES.logo) {
    box.textContent = '';
    const img = document.createElement('img');
    img.src = STORE_IMAGES.logo; img.alt = 'Logotipo da loja';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit';
    box.appendChild(img);
  } else {
    box.textContent = (name.match(/\p{L}/gu) || []).slice(0, 2).join('').toUpperCase() || '🏪';
  }
}
function renderStoreImages1() {
  const sbImage = $('sbLogoPreview');
  if (!sbImage) return;
  const name1 = (myStoreData && myStoreData.nome_loja) || '';
  if (STORE_IMAGES.logo) {
    sbImage.textContent = '';
    const img1 = document.createElement('img');
    img1.src = STORE_IMAGES.logo;
    img1.alt = 'Logotipo da loja';
    img1.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit';
    sbImage.appendChild(img1);
  } else {
    sbImage.textContent = (name1.match(/\p{L}/gu) || []).slice(0, 2).join('').toUpperCase() || '🏪';
  }
}

function renderStoreBannerPreview() {
  const preview = $('cfgBannerPreview');
  if (!preview) return;

  preview.replaceChildren();
  if (STORE_IMAGES.capa) {
    const image = document.createElement('img');
    image.src = STORE_IMAGES.capa;
    image.alt = 'Banner atual da loja';
    image.loading = 'lazy';
    image.decoding = 'async';
    preview.appendChild(image);
    return;
  }

  const label = document.createElement('span');
  label.textContent = 'Seu banner aparecerá aqui na página pública da loja';
  preview.appendChild(label);
}

function subscribeToStoreStatus() {
  if (!userId || storeChannel) return;            // uma única assinatura por sessão
  storeChannel = supabaseClient
    .channel('store-status-channel')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'lojas', filter: `id=eq.${myStoreId}` }, payload => {
      const before = storePhase(myStoreData && myStoreData.status);
      myStoreData = { ...(myStoreData || {}), ...payload.new };   // o payload omite colunas grandes inalteradas: mescla
      const after = storePhase(myStoreData.status);
      if (!hasUnsavedChanges || after !== before) renderStoreState(myStoreData.status, myStoreData.slug_url, myStoreData);
      if (before !== 'active' && after === 'active') toast('Sua loja foi ativada e já está no ar! 🎉', 'ok');
      if (before !== 'suspended' && after === 'suspended') toast('Sua loja foi suspensa. Fale com o suporte.', 'err');
    })
    .subscribe();
}
function unsubscribeFromStoreStatus() {
  if (storeChannel) { try { supabaseClient.removeChannel(storeChannel); } catch (e) {} storeChannel = null; }
}
window.addEventListener('pagehide', unsubscribeFromStoreStatus);

// ── Recebimentos (public.seller_payout_accounts) ──
function fillPayoutAccountForm() {
  const a = PAYOUT_ACCOUNT || {};
  setVal('dataAgencia', a.agency); setVal('dataConta', a.account); setVal('dataPix', a.pix_key);
  setVal('dataTitular', a.holder_name); setVal('titular-cnpj-cpf', a.holder_document);
  if ($('dataBanco') && a.bank) $('dataBanco').value = a.bank;
  if ($('dataTipoConta') && a.account_type) $('dataTipoConta').value = a.account_type;
}
function collectPayoutAccount() {
  const row = {
    bank: $('dataBanco') ? $('dataBanco').value : '',
    account_type: $('dataTipoConta') ? $('dataTipoConta').value : '',
    agency: cleanText($('dataAgencia')?.value, 20), account: cleanText($('dataConta')?.value, 24),
    pix_key: cleanText($('dataPix')?.value, 100), holder_name: cleanText($('dataTitular')?.value, 120),
    holder_document: cleanText($('titular-cnpj-cpf')?.value, 20)
  };
  const touched = !!(row.agency || row.account || row.pix_key || row.holder_name || row.holder_document);
  return { row, touched };
}

// ── Salvar configurações: valida → grava → confirma → só então atualiza a tela ──
function validateConfig() {
  const fail = (field, msg) => ({ ok: false, field, msg });
  const name = cleanText($('cfgStoreName')?.value, 60);
  const slogan = cleanText($('cfgStoreSlogan')?.value, 50);
  const desc = cleanText($('cfgStoreDesc')?.value, 600);
  const email = String($('cfgStoreEmail')?.value || '').trim().toLowerCase();
  const phoneDigits = onlyDigits($('cfgStorePhone')?.value);
  const docDigits = onlyDigits($('store-cnpj-cpf')?.value);
  const legal = cleanText($('store-legal-name')?.value, 120);
  const pj = isPJ();

  if (name.length < 3) return fail('cfgStoreName', 'O nome da loja precisa ter pelo menos 3 caracteres.');
  if (desc.length < 10) return fail('cfgStoreDesc', 'A descrição da loja precisa ter pelo menos 10 caracteres.');
  if (!isValidEmail(email)) return fail('cfgStoreEmail', 'Informe um e-mail de contato válido.');
  if (!isValidPhoneBR(phoneDigits)) return fail('cfgStorePhone', 'Informe um telefone/WhatsApp válido com DDD.');
  if (pj ? !isValidCNPJ(docDigits) : !isValidCPF(docDigits)) return fail('store-cnpj-cpf', pj ? 'CNPJ inválido.' : 'CPF inválido.');
  if (legal.length < 3) return fail('store-legal-name', pj ? 'Informe a razão social.' : 'Informe o nome completo.');

  const data = {
    nome_loja: name, slogan, descricao: desc, email, telefone: formatPhone(phoneDigits),
    documento: formatDocument(docDigits), nome_razao: legal
  };
  if (pj) {
    const trade = cleanText($('store-trade-name')?.value, 120);
    const ie = onlyDigits($('store-ie')?.value);
    const regime = $('store-tax-regime')?.value || '';
    if (trade.length < 2) return fail('store-trade-name', 'Informe o nome fantasia.');
    if (ie.length < 8) return fail('store-ie', 'Informe a inscrição estadual.');
    if (!regime || /selecione/i.test(regime)) return fail('store-tax-regime', 'Selecione o regime tributário.');
    Object.assign(data, { nome_fantasia: trade, inscricao_estadual: ie, regime_tributario: regime });
  }

  // Frete / política (colunas gravadas pelo cadastro)
  if ($('cfgPrazo')) data.prazo_envio = $('cfgPrazo').value;
  const formas = Array.from(document.querySelectorAll('#cfgFormas input[type="checkbox"]:checked')).map(cb => cb.value);
  if ($('cfgFormas')) {
    if (!formas.length) return fail('cfgFormas', 'Selecione pelo menos uma forma de envio.');
    data.formas_envio = formas;
  }
  if ($('cfgFreteAtivo')) {
    const ativo = $('cfgFreteAtivo').checked;
    const min = parseBRL($('cfgFreteMin')?.value);
    if (ativo && !(min > 0)) return fail('cfgFreteMin', 'Informe o valor mínimo para frete grátis.');
    data.frete_gratis_ativo = ativo;
    data.frete_valor_minimo = ativo ? 'R$ ' + min.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ($('cfgFreteMin')?.value || '');
  }
  if ($('cfgPolitica')) data.politica_devolucao = cleanText($('cfgPolitica').value, 1000);

  // Recebimentos (opcional; se preencher, precisa estar completo)
  const pay = collectPayoutAccount();
  if (pay.touched) {
    const hasPix = !!pay.row.pix_key;
    const hasBank = !!(pay.row.agency && pay.row.account);
    if (!hasPix && !hasBank) return fail('dataPix', 'Informe uma chave PIX ou agência e conta.');
    if (pay.row.holder_name.length < 3) return fail('dataTitular', 'Informe o nome do titular.');
    const hd = onlyDigits(pay.row.holder_document);
    if (!(isValidCPF(hd) || isValidCNPJ(hd))) return fail('titular-cnpj-cpf', 'CPF/CNPJ do titular inválido.');
    pay.row.holder_document = formatDocument(hd);
  }
  return { ok: true, data, pay };
}

let savingConfig = false;
async function saveConfig(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  if (savingConfig) return;
  if (!userId || myStoreId === null) { toast('Sua sessão não está ativa. Recarregue a página.', 'err'); return; }
  if (!storeCan('config')) return denyAction('config');

  const v = validateConfig();
  if (!v.ok) {
    showAlert(v.msg, 'Revise os dados', '🚫');
    const el = $(v.field);
    if (el && el.focus) { el.focus(); }
    return;
  }

  const btn = $('btn-save-config');
  const original = btn ? btn.innerText : '';
  savingConfig = true;
  if (btn) { btn.innerText = 'Salvando...'; btn.disabled = true; }
  try {
    const { data: updatedRows, error } = await supabaseClient.from('lojas').update(v.data)
      .eq('id', myStoreId).select('id');
    if (error) throw error;
    if (!updatedRows || updatedRows.length !== 1) throw new Error('O banco não confirmou a atualização (nenhuma linha afetada).');

    const { data: refreshedResult, error: refreshError } = await supabaseClient.rpc('get_my_store_private');
    const refreshedStore = Array.isArray(refreshedResult) ? refreshedResult[0] : refreshedResult;
    if (refreshError) throw refreshError;
    if (!refreshedStore || refreshedStore.id !== myStoreId) throw new Error('Não foi possível confirmar os dados atualizados da loja.');
    refreshedStore.verified = await loadStoreVerifiedValue(myStoreId, typeof refreshedStore.verified === 'boolean' ? refreshedStore.verified : myStoreData?.verified);

    let payoutFailed = false;
    if (v.pay.touched) {
      const { data: acc, error: accErr } = await supabaseClient.from('seller_payout_accounts')
        .upsert({ loja_id: myStoreId, ...v.pay.row, updated_at: new Date().toISOString() }, { onConflict: 'loja_id' }).select().single();
      if (accErr) {
        payoutFailed = true;
        console.error('Erro ao salvar recebimentos:', accErr);
      } else { PAYOUT_ACCOUNT = acc; renderFinance(); }
    }

    myStoreData = { ...myStoreData, ...refreshedStore };
    renderStoreState(myStoreData.status, myStoreData.slug_url, myStoreData);   // a tela só muda depois da confirmação
    if (payoutFailed) {
      toast('Dados da loja salvos, mas os dados de recebimento NÃO foram gravados. Tente novamente.', 'err');
    } else {
      hasUnsavedChanges = false; dirtySource = null;
      toast('As configurações foram salvas com sucesso!', 'ok');
    }
  } catch (err) {
    console.error('Erro ao salvar configurações:', err);
    toast(isNetworkError(err) ? 'Sem conexão. Nada foi salvo; suas alterações continuam na tela.' : 'Não foi possível salvar. Suas alterações continuam na tela.', 'err');
  } finally {
    savingConfig = false;
    if (btn) { btn.innerText = original; btn.disabled = storePhase(myStoreData && myStoreData.status) === 'suspended'; }
  }
}

/* ── CROPPER EXCLUSIVO DO LOGOTIPO ── */
let logoCropperInstance = null;
let logoCropSelectionId = 0;
let logoCropProcessing = false;

/* ── Selecionar o logotipo e abrir o recorte ── */
function onCfgLogoSelected(input) {
  const file = input.files && input.files[0];

  input.value = '';

  if (!file) return;
  if (!storeCan('config')) return denyAction('config');

  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    toast('Formato não suportado. Use PNG, JPG ou WEBP.', 'err');
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    toast('O logotipo deve ter no máximo 2 MB.', 'err');
    return;
  }

  if (typeof Cropper === 'undefined') {
    toast('Não foi possível carregar o recortador de imagens.', 'err');
    return;
  }

  const image = $('logoImageToCrop');
  const modal = $('logoCropModal');

  if (!image || !modal) {
    toast('Não foi possível abrir o recorte do logotipo.', 'err');
    return;
  }

  const selectionId = ++logoCropSelectionId;
  const reader = new FileReader();

  reader.onerror = () => {
    if (selectionId !== logoCropSelectionId) return;
    toast('Não foi possível ler a imagem selecionada.', 'err');
  };

  reader.onload = () => {
    if (selectionId !== logoCropSelectionId) return;

    image.onload = () => {
      if (selectionId !== logoCropSelectionId) return;

      if (logoCropperInstance) {
        logoCropperInstance.destroy();
        logoCropperInstance = null;
      }

      modal.classList.add('active');

      requestAnimationFrame(() => {
        if (selectionId !== logoCropSelectionId) return;

        logoCropperInstance = new Cropper(image, {
          aspectRatio: 1,
          viewMode: 1,
          dragMode: 'move',
          autoCropArea: 1,
          responsive: true,
          background: false,
          checkOrientation: true,
          zoomOnWheel: true,
          movable: true,
          zoomable: true,
          rotatable: false,
          scalable: false
        });
      });
    };

    image.onerror = () => {
      if (selectionId !== logoCropSelectionId) return;
      toast('Não foi possível carregar essa imagem.', 'err');
    };

    image.src = reader.result;
  };

  reader.readAsDataURL(file);
}

/* ── Fechar o recorte do logotipo ── */
function closeLogoCropModal() {
  logoCropSelectionId++;
  logoCropProcessing = false;

  const modal = $('logoCropModal');
  const image = $('logoImageToCrop');
  const button = $('btnApplyLogoCrop');

  if (logoCropperInstance) {
    logoCropperInstance.destroy();
    logoCropperInstance = null;
  }

  if (modal) modal.classList.remove('active');

  if (image) {
    image.onload = null;
    image.onerror = null;
    image.removeAttribute('src');
  }

  if (button) button.disabled = false;
}

/* ── Aplicar o corte quadrado e enviar o arquivo ── */
function applyLogoCrop() {
  if (!logoCropperInstance || logoCropProcessing) return;

  const selectionId = logoCropSelectionId;
  const button = $('btnApplyLogoCrop');

  const canvas = logoCropperInstance.getCroppedCanvas({
    width: 600,
    height: 600,
    fillColor: '#ffffff',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high'
  });

  if (!canvas) {
    toast('Não foi possível processar o recorte.', 'err');
    return;
  }

  logoCropProcessing = true;
  if (button) button.disabled = true;

  canvas.toBlob(async (blob) => {
    if (selectionId !== logoCropSelectionId) return;

    if (!blob) {
      logoCropProcessing = false;
      if (button) button.disabled = false;
      toast('Não foi possível gerar a imagem recortada.', 'err');
      return;
    }

    const outputType = blob.type || 'image/webp';
    const extension = IMG_EXT[outputType] || 'webp';

    const croppedFile = new File(
      [blob],
      `logo-${Date.now()}.${extension}`,
      {
        type: outputType,
        lastModified: Date.now()
      }
    );

    if (croppedFile.size > 2 * 1024 * 1024) {
      logoCropProcessing = false;
      if (button) button.disabled = false;
      toast('O recorte ficou acima de 2 MB. Ajuste a imagem e tente novamente.', 'err');
      return;
    }

    closeLogoCropModal();
    await uploadStoreLogo(croppedFile);

  }, 'image/webp', 0.92);
}

/* ── Upload seguro: Storage + lojas.logo_url ── */
async function uploadStoreLogo(file) {
  if (!storeCan('config')) return denyAction('config');

  if (!userId || !myStoreId) {
    toast('Não foi possível identificar sua loja. Atualize a página e tente novamente.', 'err');
    return;
  }

  if (!IMG_EXT[file.type]) {
    toast('Formato final da imagem não suportado.', 'err');
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    toast('O logotipo deve ter no máximo 2 MB.', 'err');
    return;
  }

  const oldUrl = STORE_IMAGES.logo;
  const path = `${userId}/logo-${Date.now()}.${IMG_EXT[file.type]}`;

  try {
    toast('Enviando logotipo...', 'info');

    const { error: upErr } = await supabaseClient
      .storage
      .from(STORE_ASSETS_BUCKET)
      .upload(path, file, {
        contentType: file.type,
        cacheControl: '3600',
        upsert: false
      });

    if (upErr) throw upErr;

    const url = supabaseClient
      .storage
      .from(STORE_ASSETS_BUCKET)
      .getPublicUrl(path).data.publicUrl;

    const { data, error } = await supabaseClient
      .from('lojas')
      .update({ logo_url: url })
      .eq('id', myStoreId)
      .select('id');

    if (error || !data || data.length !== 1) {
      await supabaseClient
        .storage
        .from(STORE_ASSETS_BUCKET)
        .remove([path]);

      throw error || new Error(
        'O banco não confirmou a atualização do logotipo.'
      );
    }

    STORE_IMAGES.logo = url;
    renderStoreImages();

    // Remover o arquivo anterior somente se pertencer ao bucket da loja.
    const marker = `/storage/v1/object/public/${STORE_ASSETS_BUCKET}/`;

    if (oldUrl && oldUrl.includes(marker)) {
      const oldPath = decodeURIComponent(
        oldUrl.split(marker)[1].split('?')[0]
      );

      const { error: removeError } = await supabaseClient
        .storage
        .from(STORE_ASSETS_BUCKET)
        .remove([oldPath]);

      if (removeError) {
        console.warn('O logotipo foi atualizado, mas o arquivo anterior não foi removido:', removeError);
      }
    }

    toast('Logotipo atualizado!', 'ok');

  } catch (err) {
    console.error('Erro ao atualizar logotipo:', err);

    toast(
      isMissingRelation(err) || /bucket|logo_url/i.test(err.message || '')
        ? 'O armazenamento de logotipos ainda não está configurado.'
        : 'Não foi possível atualizar o logotipo.',
      'err'
    );
  }
}

/* ── CROPPER E UPLOAD DO BANNER DA LOJA ── */
let bannerCropperInstance = null;
let bannerCropSelectionId = 0;
let bannerCropProcessing = false;
const STORE_BANNER_MAX_SIZE = 5 * 1024 * 1024;
const STORE_BANNER_ASPECT_RATIO = 16 / 3;

function onCfgBannerSelected(input) {
  const file = input.files && input.files[0];
  input.value = '';

  if (!file) return;
  if (!storeCan('config')) return denyAction('config');

  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    toast('Formato não suportado. Use PNG, JPG ou WEBP.', 'err');
    return;
  }

  if (file.size > STORE_BANNER_MAX_SIZE) {
    toast('O banner deve ter no máximo 5 MB.', 'err');
    return;
  }

  if (typeof Cropper === 'undefined') {
    toast('Não foi possível carregar o recortador de imagens.', 'err');
    return;
  }

  const image = $('bannerImageToCrop');
  const modal = $('bannerCropModal');
  if (!image || !modal) {
    toast('Não foi possível abrir o recorte do banner.', 'err');
    return;
  }

  const selectionId = ++bannerCropSelectionId;
  const reader = new FileReader();

  reader.onerror = () => {
    if (selectionId !== bannerCropSelectionId) return;
    toast('Não foi possível ler a imagem selecionada.', 'err');
  };

  reader.onload = () => {
    if (selectionId !== bannerCropSelectionId) return;

    image.onload = () => {
      if (selectionId !== bannerCropSelectionId) return;

      if (bannerCropperInstance) {
        bannerCropperInstance.destroy();
        bannerCropperInstance = null;
      }

      modal.classList.add('active');
      requestAnimationFrame(() => {
        if (selectionId !== bannerCropSelectionId) return;

        bannerCropperInstance = new Cropper(image, {
          aspectRatio: STORE_BANNER_ASPECT_RATIO,
          viewMode: 1,
          dragMode: 'move',
          autoCropArea: 0.98,
          responsive: true,
          background: false,
          checkOrientation: true,
          zoomOnWheel: true,
          movable: true,
          zoomable: true,
          rotatable: false,
          scalable: false,
          cropBoxMovable: false,
          cropBoxResizable: false
        });
      });
    };

    image.onerror = () => {
      if (selectionId !== bannerCropSelectionId) return;
      toast('Não foi possível carregar essa imagem.', 'err');
    };

    image.src = reader.result;
  };

  reader.readAsDataURL(file);
}

function closeBannerCropModal() {
  bannerCropSelectionId++;
  bannerCropProcessing = false;

  const modal = $('bannerCropModal');
  const image = $('bannerImageToCrop');
  const button = $('btnApplyBannerCrop');

  if (bannerCropperInstance) {
    bannerCropperInstance.destroy();
    bannerCropperInstance = null;
  }

  if (modal) modal.classList.remove('active');
  if (image) {
    image.onload = null;
    image.onerror = null;
    image.removeAttribute('src');
  }
  if (button) button.disabled = false;
}

function applyBannerCrop() {
  if (!bannerCropperInstance || bannerCropProcessing) return;

  const selectionId = bannerCropSelectionId;
  const button = $('btnApplyBannerCrop');
  const canvas = bannerCropperInstance.getCroppedCanvas({
    width: 1920,
    height: 360,
    fillColor: '#0F172A',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high'
  });

  if (!canvas) {
    toast('Não foi possível processar o recorte do banner.', 'err');
    return;
  }

  bannerCropProcessing = true;
  if (button) button.disabled = true;

  canvas.toBlob(async blob => {
    if (selectionId !== bannerCropSelectionId) return;

    if (!blob) {
      bannerCropProcessing = false;
      if (button) button.disabled = false;
      toast('Não foi possível gerar o banner recortado.', 'err');
      return;
    }

    const outputType = blob.type || 'image/webp';
    const extension = IMG_EXT[outputType] || 'webp';
    const croppedFile = new File([blob], `banner-${Date.now()}.${extension}`, {
      type: outputType,
      lastModified: Date.now()
    });

    if (croppedFile.size > STORE_BANNER_MAX_SIZE) {
      bannerCropProcessing = false;
      if (button) button.disabled = false;
      toast('O banner recortado ficou acima de 5 MB. Ajuste a imagem e tente novamente.', 'err');
      return;
    }

    closeBannerCropModal();
    await uploadStoreBanner(croppedFile);
  }, 'image/webp', 0.90);
}

async function uploadStoreBanner(file) {
  if (!storeCan('config')) return denyAction('config');

  if (!userId || !myStoreId) {
    toast('Não foi possível identificar sua loja. Atualize a página e tente novamente.', 'err');
    return;
  }

  if (!IMG_EXT[file.type] || file.size > STORE_BANNER_MAX_SIZE) {
    toast('O arquivo final do banner não é válido ou excede 5 MB.', 'err');
    return;
  }

  const oldUrl = STORE_IMAGES.capa;
  const path = `${userId}/banner-${Date.now()}.${IMG_EXT[file.type]}`;
  let uploaded = false;

  try {
    const button = $('btn-cfg-banner');
    if (button) {
      button.disabled = true;
      button.dataset.originalText = button.innerHTML;
      button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enviando...';
    }
    toast('Enviando banner...', 'info');

    const { error: uploadError } = await supabaseClient.storage
      .from(STORE_ASSETS_BUCKET)
      .upload(path, file, {
        contentType: file.type,
        cacheControl: '3600',
        upsert: false
      });
    if (uploadError) throw uploadError;
    uploaded = true;

    const url = supabaseClient.storage
      .from(STORE_ASSETS_BUCKET)
      .getPublicUrl(path).data.publicUrl;

    const { data, error } = await supabaseClient
      .from('lojas')
      .update({ capa_url: url })
      .eq('id', myStoreId)
      .select('id, capa_url');

    if (error || !Array.isArray(data) || data.length !== 1 || data[0].capa_url !== url) {
      await supabaseClient.storage.from(STORE_ASSETS_BUCKET).remove([path]);
      uploaded = false;
      throw error || new Error('O banco não confirmou a atualização do banner.');
    }

    STORE_IMAGES.capa = url;
    myStoreData = { ...(myStoreData || {}), capa_url: url };
    renderStoreBannerPreview();

    // Remove o banner anterior apenas quando ele pertence ao mesmo bucket.
    const marker = `/storage/v1/object/public/${STORE_ASSETS_BUCKET}/`;
    if (oldUrl && oldUrl.includes(marker)) {
      const oldPath = decodeURIComponent(oldUrl.split(marker)[1].split('?')[0]);
      const { error: removeError } = await supabaseClient.storage
        .from(STORE_ASSETS_BUCKET)
        .remove([oldPath]);
      if (removeError) console.warn('Banner atualizado, mas o arquivo anterior não foi removido:', removeError);
    }

    toast('Banner da loja atualizado!', 'ok');
  } catch (err) {
    console.error('Erro ao atualizar banner da loja:', err);
    if (uploaded) {
      await supabaseClient.storage.from(STORE_ASSETS_BUCKET).remove([path]).catch(() => {});
    }
    toast(
      /bucket|capa_url|storage/i.test(String(err && err.message || ''))
        ? 'Não foi possível acessar o armazenamento ou atualizar a capa da loja. Verifique o bucket store-assets e as permissões.'
        : (isNetworkError(err) ? 'Sem conexão. O banner não foi alterado.' : (err.message || 'Não foi possível atualizar o banner da loja.')),
      'err'
    );
  } finally {
    const button = $('btn-cfg-banner');
    if (button) {
      button.disabled = storePhase(myStoreData && myStoreData.status) === 'suspended';
      button.innerHTML = button.dataset.originalText || '<i class="fa-solid fa-image"></i> Alterar banner';
      delete button.dataset.originalText;
    }
  }
}

// ── STYLES INJECTOR ──
function injectModalStyles() {
  if (document.getElementById('modal-alert-styles')) return;

  const style = document.createElement('style');
  style.id = 'modal-alert-styles';
  style.textContent = `
    .modal-alert-container {
      position: fixed;
      top: 0; left: 0; width: 100%; height: 100%;
      /*background: rgba(0, 0, 0, 0.6);*/
      backdrop-filter: blur(12px);
      display: flex; align-items: center; justify-content: center;
      z-index: 500000;
      opacity: 0; pointer-events: none;
      transition: opacity 0.3s ease;
    }
    .modal-alert-container.active {
      opacity: 1; pointer-events: auto;
    }
    .modal-alert-content {
      background: rgba(255, 255, 255, 0.8);
      backdrop-filter: blur(12px);
      padding: 30px;
      border-radius: 36px;
      max-width: 440px;
      width: 90%;
      text-align: center;
      box-shadow: 0 10px 30px rgba(0,0,0,0.2);
      transform: scale(0.8);
      transition: transform 0.3s ease;
    }
    .modal-alert-container.active .modal-alert-content {
      transform: scale(1);
    }
    .modal-alert-icon {
      font-size: 44px;
      margin-bottom: 15px;
    }
    .modal-alert-content h3 {
      margin: 0 0 10px 0;
      font-family: 'Sora', 'Poppins', sans-serif;
      color: #10161a;
      font-size: 20px;
      font-weight: 700;
    }
    .modal-alert-content p {
      color: #707c8a;
      font-size: 14.5px;
      line-height: 1.5;
      margin: 0 0 24px 0;
    }
    .modal-alert-buttons {
      display: flex;
      gap: 12px;
      justify-content: center;
    }
    .btn-alert-confirm {
      background: #2563EB;
      color: #fff;
      border: none;
      padding: 11px 24px;
      border-radius: 250px;
      font-weight: 600;
      cursor: pointer;
      font-size: 14px;
      transition: background 0.2s;
    }
    .btn-alert-confirm:hover {
      background: #1d4ed8;
    }
    .btn-alert-confirm-red {
      background: #eb2525;
      color: #fff;
      border: none;
      padding: 11px 24px;
      border-radius: 250px;
      font-weight: 600;
      cursor: pointer;
      font-size: 14px;
      transition: background 0.2s;
    }
    .btn-alert-confirm:hover {
      background: #d81d1d;
    }
    .btn-alert-cancel {
      background: #e8ebf0;
      color: #10161a;
      border: none;
      padding: 11px 24px;
      border-radius: 250px;
      font-weight: 600;
      cursor: pointer;
      font-size: 14px;
      transition: background 0.2s;
    }
    .btn-alert-cancel:hover {
      background: #d1d5db;
    }
  `;
  document.head.appendChild(style);
}

// ── POP-UP WARNING ──
async function showAlert(message, title, icon) {
  injectModalStyles();
  
  let alertModal = document.getElementById('alertModal');
  
  if (!alertModal) {
    alertModal = document.createElement('div');
    alertModal.id = 'alertModal';
    alertModal.className = 'modal-alert-container';
    alertModal.innerHTML = `
      <div class="modal-alert-content">
        <div class="modal-alert-icon" id="alertIcon">${icon}</div>
        <h3 id="alertTitle">${title}</h3>
        <p id="alertMsg">${message}</p>
        <div class="modal-alert-buttons">
          <button class="btn-alert-confirm" onclick="closeAlert()">OK</button>
        </div>
      </div>
    `;
    document.body.appendChild(alertModal);
  } else {

    document.getElementById('alertMsg').textContent = message;
    document.getElementById('alertTitle').textContent = title;
    document.getElementById('alertIcon').textContent = icon;
  }
  
  alertModal.offsetHeight;
  alertModal.classList.add('active');
}

// ── POP-UP CONFIRM ──
let confirmTimerId = null;

async function showConfirm(message, title, icon) { 
  injectModalStyles();
  
  let confirmModal = document.getElementById('confirmModal');
  
  if (!confirmModal) {
    confirmModal = document.createElement('div');
    confirmModal.id = 'confirmModal';
    confirmModal.className = 'modal-alert-container';
    confirmModal.innerHTML = `
      <div class="modal-alert-content">
        <div class="modal-alert-icon" id="confirmIcon">${icon}</div>
        <h3 id="confirmTitle">${title}</h3>
        <p id="confirmMsg">${message}</p>
        <div class="modal-alert-buttons">
          <button class="btn-alert-cancel" onclick="closeConfirm()">Voltar</button>
          <button class="btn-alert-confirm" id="btnConfirmUnsave" onclick="confirmUnsave()">Sair sem salvar</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(confirmModal); 
  } else {
    document.getElementById('confirmMsg').innerHTML = message;
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmIcon').innerHTML = icon; 
  }
  
  // ── LOGIC 3s ──
  const confirmBtn = document.getElementById('btnConfirmUnsave');
  let timeLeft = 3;
  
  confirmBtn.disabled = true;
  confirmBtn.style.opacity = '0.5';
  confirmBtn.style.cursor = 'not-allowed';
  confirmBtn.style.transition = 'all 0.3s ease';
  confirmBtn.textContent = `Sair sem salvar (${timeLeft}s)`;
  
  if (confirmTimerId) clearInterval(confirmTimerId);
  
  confirmTimerId = setInterval(() => {
    timeLeft--;
    if (timeLeft > 0) {
      confirmBtn.textContent = `Sair sem salvar (${timeLeft}s)`;
    } else {
      clearInterval(confirmTimerId);
      confirmBtn.disabled = false;
      confirmBtn.style.opacity = '1';
      confirmBtn.style.cursor = 'pointer';
      confirmBtn.textContent = 'Sair sem salvar';
    }
  }, 1000);
  
  confirmModal.offsetHeight;
  confirmModal.classList.add('active');
}
  
function closeAlert() {
  const alertModal = document.getElementById('alertModal');
  if (alertModal) {
    alertModal.classList.remove('active');
  }
}

function closeConfirm() {
  const confirmModal = document.getElementById('confirmModal');
  if (confirmModal) {
    confirmModal.classList.remove('active');
  }
  if (confirmTimerId) clearInterval(confirmTimerId);
}

// ── POP-UP LOGOUT ──
let confirmRedTimerId = null;

async function showConfirmRed(message, title, icon) { 
  injectModalStyles();
  
  let confirmRedModal = document.getElementById('confirmRedModal');
  
  if (!confirmRedModal) {
    confirmRedModal = document.createElement('div');
    confirmRedModal.id = 'confirmRedModal';
    confirmRedModal.className = 'modal-alert-container';
    confirmRedModal.innerHTML = `
      <div class="modal-alert-content">
        <div class="modal-alert-icon" id="confirmRedIcon">${icon}</div>
        <h3 id="confirmRedTitle">${title}</h3>
        <p id="confirmRedMsg">${message}</p>
        <div class="modal-alert-buttons">
          <button class="btn-alert-cancel" onclick="closeConfirmRed()">Voltar</button>
          <button class="btn-alert-confirm-red" id="btnConfirmLogout" onclick="confirmLogout()">Sair da conta</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(confirmRedModal); 
  } else {
    document.getElementById('confirmRedMsg').innerHTML = message;
    document.getElementById('confirmRedTitle').textContent = title;
    document.getElementById('confirmRedIcon').innerHTML = icon; 
  }
  
  // ── LOGIC 3s ──
  const confirmRedBtn = document.getElementById('btnConfirmLogout');
  let timeLeft = 3;
  
  confirmRedBtn.disabled = true;
  confirmRedBtn.style.opacity = '0.5';
  confirmRedBtn.style.cursor = 'not-allowed';
  confirmRedBtn.style.transition = 'all 0.3s ease';
  confirmRedBtn.textContent = `Sair da conta (${timeLeft}s)`;
  
  if (confirmRedTimerId) clearInterval(confirmRedTimerId);
  
  confirmRedTimerId = setInterval(() => {
    timeLeft--;
    if (timeLeft > 0) {
      confirmRedBtn.textContent = `Sair da conta (${timeLeft}s)`;
    } else {
      clearInterval(confirmRedTimerId);
      confirmRedBtn.disabled = false;
      confirmRedBtn.style.opacity = '1';
      confirmRedBtn.style.cursor = 'pointer';
      confirmRedBtn.textContent = 'Sair da conta';
    }
  }, 1000);
  
  confirmRedModal.offsetHeight;
  confirmRedModal.classList.add('active');
}
  

function confirmLogout() {
  const confirmRedModal = document.getElementById('confirmRedModal');
  doLogout();
  
  if (confirmRedModal) {
    confirmRedModal.classList.remove('active');
  }
}

function closeConfirmRed() {
  const confirmRedModal = document.getElementById('confirmRedModal');
  if (confirmRedModal) {
    confirmRedModal.classList.remove('active');
  }
  if (confirmRedTimerId) clearInterval(confirmRedTimerId);
}

/* ─── MORE ───────────────────────────────────────────────────────── */
function openMore() {
  closeAcc();
  if (typeof closeMore === 'function')
  $('moreSidebar').classList.add('on');
  $('moreOverlay').classList.add('on');
  document.body.classList.add("nobodyscroll");
}

function closeMore() {
  $('moreSidebar').classList.remove('on');
  $('moreOverlay').classList.remove('on');
  document.body.classList.remove("nobodyscroll");
}

/* ─── ACC SIDEBAR ────────────────────────────────────────────────── */
function openAcc() {
  const sb = document.getElementById('accSidebar');
  const ov = document.getElementById('accOverlay');
  if (sb) sb.classList.add('on');
  if (ov) ov.classList.add('on');
  document.body.classList.add("nobodyscroll");
}

function closeAcc() {
  const sb = document.getElementById('accSidebar');
  const ov = document.getElementById('accOverlay');
  if (sb) sb.classList.remove('on');
  if (ov) ov.classList.remove('on');
  document.body.classList.remove("nobodyscroll");
}

// ---------------------------------
supabaseClient.auth.onAuthStateChange(
  async (event, session) => {
    if (event === 'SIGNED_OUT') {
      localStorage.removeItem(
        'local_session_id'
      );
      if (typeof stopSessionCheck === 'function') {
        stopSessionCheck();
      }
      unsubscribeFromStoreStatus();
    }
  }
);

// LOGOUT
const waitt = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function doLogout() {
  toast('Saindo da conta... 👋', 'info');
  const localSessionId = localStorage.getItem('local_session_id');
  const { data: { user } } = await supabaseClient.auth.getUser();
  if (localSessionId && user) {
    const { error: deleteError } = await supabaseClient
        .from('user_sessions')
        .delete()
        .eq('id', localSessionId)
        .eq('user_id', user.id);
    
    if (deleteError) {console.error('Erro ao remover sessão do banco:', deleteError);}
  }
  sessionStorage.setItem('remote_logout_notice_shown', 'true');
  localStorage.removeItem('local_session_id');
  const { error: signOutError } = await supabaseClient.auth.signOut({scope: 'local'});
  if (signOutError) {console.error('Erro ao fazer logout:', signOutError); }
  toast('Você saiu da conta.', 'info');
  await waitt(700);
  window.location.reload();
}

function sanitizeInput(input) {
  if (typeof input !== 'string') return input;
  return input.replace(/[&<>"']/g, function(m) {
    return {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    }[m];
  });
}

function sanitizeInputAbc123(input) {
  /* Letters (including accents), Numbers, Spaces, Dots, '@', '(', ')' and '-' */
  if (typeof input !== 'string') return input;
  return input.replace(/[^a-zA-ZÀ-ÿ0-9\.'"@()\s\-]/g, '');
}

function sanitizeInput123(input) {
  /* Numbers, Dots, Hyphens, Slashes and Parentheses (For Docs and Phones) */
  if (typeof input !== 'string') return input;
  return input.replace(/[^0-9\.\-\/\(\)\s]/g, '');
}

/* ----------------------------------------------------- */
function openConfirmLogout() {
  showConfirmRed('Tem certeza que quer sair? <br>Suas informações não serão perdidas.', 'Sair da Conta', '<i class="fa-solid fa-right-from-bracket"></i>');
}
