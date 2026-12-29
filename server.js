require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parseExcelLotesAtivos, parsePdfLotesAtivos } = require('./parsers');
const { isSupabaseConfigured, supabaseAdmin, supabaseClient, supabaseUrl, supabaseAnonKey } = require('./supabase');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'data', 'db.json');

app.use(cors());
app.use(express.json({ limit: '15mb' }));

// Cabeçalhos otimizados para PWA Android (Service Worker e Manifest)
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

app.get('/manifest.json', (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'manifest.json'));
});

app.use(express.static(path.join(__dirname, 'public')));

// Upload de relatórios e documentos (GTA, NF, etc.)
const upload = multer({ storage: multer.memoryStorage() });

function getDb() {
  if (!fs.existsSync(DB_FILE)) {
    return {
      users: [],
      units: [],
      baias: [],
      lotacao: {},
      movimentacoes: [],
      programacaoEmbarques: [],
      estoques: [],
      transferenciasInsumos: [],
      lastUpdate: new Date().toISOString()
    };
  }
  const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
  if (!data.programacaoEmbarques) data.programacaoEmbarques = [];
  if (!data.estoques) data.estoques = [];
  if (!data.transferenciasInsumos) data.transferenciasInsumos = [];
  return data;
}

function saveDb(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

// -------------------------------------------------------------
// CONFIGURAÇÕES GERAIS
// -------------------------------------------------------------
app.get('/api/config', (req, res) => {
  res.json({
    appName: 'Gestão de Dados de Confinamento',
    supabaseConfigured: isSupabaseConfigured,
    supabaseUrl: supabaseUrl || null,
    supabaseAnonKey: supabaseAnonKey || null,
    appUrl: process.env.APP_URL || `http://localhost:${PORT}`
  });
});

// -------------------------------------------------------------
// 1. AUTENTICAÇÃO, CONTROLE DE ACESSO (RBAC) & PERMISSÕES
// Perfis: admin | gestor | supervisor | observador | pendente
// -------------------------------------------------------------
app.get('/api/users/stats', async (req, res) => {
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('profiles').select('id, role');
      if (data) {
        return res.json({
          totalUsers: data.length,
          hasAdmin: data.some(u => u.role === 'admin')
        });
      }
    } catch (e) {
      console.warn(e.message);
    }
  }
  const db = getDb();
  res.json({ totalUsers: db.users.length, hasAdmin: db.users.some(u => u.role === 'admin') });
});

// Cadastro de usuário
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password, unitId } = req.body;
  if (!name || !email) {
    return res.status(400).json({ error: 'Preencha nome e e-mail.' });
  }

  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: existingProfiles } = await supabaseAdmin.from('profiles').select('id');
      const isFirstUser = !existingProfiles || existingProfiles.length === 0;
      
      // O primeiro usuário é Admin com acesso total.
      // Usuários subsequentes iniciam com status 'pendente' e sem módulos liberados até o Admin atribuir
      const role = isFirstUser ? 'admin' : 'pendente';
      const modulos = isFirstUser ? ['inicio', 'rebanho', 'importar', 'dashboard', 'embarque', 'estoque', 'escala', 'admin'] : [];

      const { data, error } = await supabaseAdmin.auth.signUp({
        email: email.toLowerCase(),
        password: password || 'TempPass@' + Math.random().toString(36).slice(-8),
        options: {
          data: {
            name,
            role,
            unit_id: unitId || (isFirstUser ? 'unit_1' : null),
            modulos
          },
          emailRedirectTo: `${appUrl}/#confirm`
        }
      });

      if (error) return res.status(400).json({ error: error.message });

      return res.json({
        success: true,
        isSupabase: true,
        user: data.user,
        message: isFirstUser
          ? 'Primeiro usuário registrado como Administrador! Link enviado por e-mail.'
          : 'Cadastro realizado! Você receberá o link para confirmar sua conta. Após a ativação, o Administrador liberará suas permissões e módulos de acesso.'
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Fallback Local
  const db = getDb();
  const existing = db.users.find(u => u.email.toLowerCase() === email.toLowerCase());
  if (existing) return res.status(400).json({ error: 'Email já cadastrado.' });

  const isFirstUser = db.users.length === 0;
  const role = isFirstUser ? 'admin' : 'pendente';
  const modulos = isFirstUser ? ['inicio', 'rebanho', 'importar', 'dashboard', 'embarque', 'estoque', 'escala', 'admin'] : [];

  const newUser = {
    id: 'user_' + Date.now(),
    name,
    email: email.toLowerCase(),
    password: password || '123456',
    role,
    unitId: isFirstUser ? (db.units[0]?.id || 'unit_1') : null,
    modulos,
    createdAt: new Date().toISOString()
  };

  db.users.push(newUser);
  saveDb(db);

  const { password: _, ...userWithoutPass } = newUser;
  res.json({
    user: userWithoutPass,
    message: isFirstUser
      ? 'Primeiro usuário registrado e promovido a Administrador!'
      : 'Cadastro realizado! Aguarde a atribuição de permissões e liberação dos módulos pelo Administrador.'
  });
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;

  if (isSupabaseConfigured && supabaseClient) {
    try {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: (email || '').toLowerCase(),
        password
      });

      if (error) {
        return res.status(401).json({ error: 'Credenciais inválidas ou e-mail não confirmado: ' + error.message });
      }

      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .single();

      return res.json({
        user: {
          id: data.user.id,
          email: data.user.email,
          name: profile ? profile.name : data.user.user_metadata?.name || data.user.email,
          role: profile ? profile.role : data.user.user_metadata?.role || 'pendente',
          unitId: profile ? profile.unit_id : data.user.user_metadata?.unit_id || null,
          modulos: profile?.modulos || data.user.user_metadata?.modulos || []
        },
        session: data.session
      });
    } catch (err) {
      console.error(err);
    }
  }

  // Fallback Local
  const db = getDb();
  if (db.users.length === 0) {
    return res.status(404).json({ error: 'Nenhum usuário cadastrado. Crie o primeiro usuário para ser o Administrador.' });
  }

  const user = db.users.find(u => u.email.toLowerCase() === (email || '').toLowerCase() && u.password === password);
  if (!user) {
    return res.status(401).json({ error: 'Credenciais inválidas. Verifique seu e-mail e senha.' });
  }

  const { password: _, ...clean } = user;
  res.json({ user: clean });
});

// Convite de Usuário pelo Admin
app.post('/api/users/invite', async (req, res) => {
  const { email, name, role, unitId, modulos } = req.body;
  if (!email) return res.status(400).json({ error: 'E-mail obrigatório.' });

  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const defaultMods = role === 'admin'
    ? ['inicio', 'rebanho', 'importar', 'dashboard', 'embarque', 'estoque', 'admin']
    : (modulos || ['inicio', 'rebanho', 'embarque']);

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(email.toLowerCase(), {
        data: {
          name: name || email.split('@')[0],
          role: role || 'observador',
          unit_id: unitId || null,
          modulos: defaultMods
        },
        redirectTo: `${appUrl}/#confirm`
      });

      if (error) return res.status(400).json({ error: error.message });

      return res.json({
        success: true,
        message: `Convite enviado para ${email}. O usuário definirá sua senha pelo link.`
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Fallback Local
  const db = getDb();
  if (db.users.find(u => u.email.toLowerCase() === email.toLowerCase())) {
    return res.status(400).json({ error: 'E-mail já cadastrado.' });
  }

  const newUser = {
    id: 'user_' + Date.now(),
    name: name || email.split('@')[0],
    email: email.toLowerCase(),
    password: 'temp',
    role: role || 'observador',
    unitId: unitId || null,
    modulos: defaultMods,
    createdAt: new Date().toISOString()
  };
  db.users.push(newUser);
  saveDb(db);

  res.json({
    success: true,
    message: `Usuário cadastrado com sucesso!`
  });
});

// Listagem de Usuários (para o Admin gerir)
app.get('/api/users', async (req, res) => {
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('profiles').select('*');
      if (data) {
        return res.json(data.map(p => ({
          id: p.id,
          name: p.name,
          email: p.email,
          role: p.role,
          unitId: p.unit_id,
          modulos: p.modulos || [],
          createdAt: p.created_at
        })));
      }
    } catch (e) {
      console.warn(e.message);
    }
  }

  const db = getDb();
  const usersClean = db.users.map(({ password, ...u }) => u);
  res.json(usersClean);
});

// Atualização de Status, Unidade e Módulos do Usuário pelo Admin
app.put('/api/users/:id', async (req, res) => {
  const { id } = req.params;
  const { name, email, role, unitId, modulos } = req.body;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const updates = {};
      if (name !== undefined) updates.name = name;
      if (email !== undefined) updates.email = email;
      if (role !== undefined) updates.role = role;
      if (unitId !== undefined) updates.unit_id = unitId;
      if (modulos !== undefined) updates.modulos = modulos;
      updates.updated_at = new Date().toISOString();

      const { data, error } = await supabaseAdmin
        .from('profiles')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (!error && data) return res.json(data);
    } catch (e) {
      console.warn(e.message);
    }
  }

  const db = getDb();
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Usuário não encontrado.' });

  if (name !== undefined) db.users[idx].name = name;
  if (email !== undefined) db.users[idx].email = email.toLowerCase();
  if (role !== undefined) db.users[idx].role = role;
  if (unitId !== undefined) db.users[idx].unitId = unitId;
  if (modulos !== undefined) db.users[idx].modulos = modulos;

  saveDb(db);
  const { password: _, ...clean } = db.users[idx];
  res.json(clean);
});

app.delete('/api/users/:id', async (req, res) => {
  const { id } = req.params;
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      await supabaseAdmin.auth.admin.deleteUser(id);
      await supabaseAdmin.from('profiles').delete().eq('id', id);
      return res.json({ success: true });
    } catch (e) {
      console.warn(e.message);
    }
  }
  const db = getDb();
  db.users = db.users.filter(u => u.id !== id);
  saveDb(db);
  res.json({ success: true });
});

// -------------------------------------------------------------
// DATABASE MAPPERS (SUPABASE SNAKE_CASE <-> JS CAMELCASE)
// -------------------------------------------------------------
function rowToUnit(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    code: r.code,
    type: r.type || 'Geral / Fazenda',
    capacity: Number(r.capacity) || 0,
    active: r.active !== undefined ? r.active : true,
    createdAt: r.created_at || r.createdAt
  };
}

function rowToEstoque(r) {
  if (!r) return null;
  return {
    id: r.id,
    unitId: r.unit_id || r.unitId,
    item: r.item,
    tipo: r.tipo || 'Suprimento',
    quantidade: Number(r.quantidade) || 0,
    unidadeMedida: r.unidade_medida || r.unidadeMedida || 'Un',
    minimo: Number(r.minimo) || 0,
    maximo: Number(r.maximo) || 0,
    updatedAt: r.updated_at || r.updatedAt || new Date().toISOString()
  };
}

function estoqueToRow(e) {
  return {
    id: e.id,
    unit_id: e.unitId,
    item: e.item,
    tipo: e.tipo || 'Suprimento',
    quantidade: Number(e.quantidade) || 0,
    unidade_medida: e.unidadeMedida || 'Un',
    minimo: Number(e.minimo) || 0,
    maximo: Number(e.maximo) || 0,
    updated_at: new Date().toISOString()
  };
}

function rowToTransferencia(r) {
  if (!r) return null;
  return {
    id: r.id,
    numero: r.numero,
    dataCriacao: r.data_criacao || r.dataCriacao,
    dataNecessidade: r.data_necessidade || r.dataNecessidade,
    solicitanteUserId: r.solicitante_user_id || r.solicitanteUserId,
    solicitanteNome: r.solicitante_nome || r.solicitanteNome,
    solicitanteUnitId: r.solicitante_unit_id || r.solicitanteUnitId,
    solicitanteUnitNome: r.solicitante_unit_nome || r.solicitanteUnitNome,
    remetenteUnitId: r.remetente_unit_id || r.remetenteUnitId,
    remetenteUnitNome: r.remetente_unit_nome || r.remetenteUnitNome,
    material: r.material,
    volumeSolicitado: Number(r.volume_solicitado !== undefined ? r.volume_solicitado : r.volumeSolicitado),
    unidadeMedida: r.unidade_medida || r.unidadeMedida || 'Un',
    status: r.status,
    volumeAprovado: r.volume_aprovado !== null && r.volume_aprovado !== undefined ? Number(r.volume_aprovado) : (r.volumeAprovado !== null && r.volumeAprovado !== undefined ? Number(r.volumeAprovado) : null),
    dataPrevisaoEnvio: r.data_previsao_envio || r.dataPrevisaoEnvio,
    justificativaRejeicao: r.justificativa_rejeicao || r.justificativaRejeicao,
    dadosEnvio: r.dados_envio || r.dadosEnvio,
    dadosRecebimento: r.dados_recebimento || r.dadosRecebimento,
    documentos: r.documentos || [],
    createdAt: r.created_at || r.createdAt
  };
}

function transferenciaToRow(t) {
  return {
    id: t.id,
    numero: t.numero,
    data_criacao: t.dataCriacao,
    data_necessidade: t.dataNecessidade,
    solicitante_user_id: t.solicitanteUserId,
    solicitante_nome: t.solicitanteNome,
    solicitante_unit_id: t.solicitanteUnitId,
    solicitante_unit_nome: t.solicitanteUnitNome,
    remetente_unit_id: t.remetenteUnitId,
    remetente_unit_nome: t.remetenteUnitNome,
    material: t.material,
    volume_solicitado: Number(t.volumeSolicitado),
    unidade_medida: t.unidadeMedida,
    status: t.status,
    volume_aprovado: t.volumeAprovado !== null && t.volumeAprovado !== undefined ? Number(t.volumeAprovado) : null,
    data_previsao_envio: t.dataPrevisaoEnvio || null,
    justificativa_rejeicao: t.justificativaRejeicao || null,
    dados_envio: t.dadosEnvio || null,
    dados_recebimento: t.dadosRecebimento || null,
    documentos: t.documentos || [],
    updated_at: new Date().toISOString()
  };
}

function rowToEmbarque(r) {
  if (!r) return null;
  return {
    id: r.id,
    dataEmbarque: r.data_embarque || r.dataEmbarque,
    origemUnidadeId: r.origem_unidade_id || r.origemUnidadeId,
    origemUnidadeNome: r.origem_unidade_nome || r.origemUnidadeNome,
    destinoUnidadeId: r.destino_unidade_id || r.destinoUnidadeId,
    destinoUnidadeNome: r.destino_unidade_nome || r.destinoUnidadeNome,
    qtdCabecas: Number(r.qtd_cabecas !== undefined ? r.qtd_cabecas : r.qtdCabecas),
    categoria: r.categoria,
    tipoCarga: r.tipo_carga || r.tipoCarga || 'Gado',
    observacoes: r.observacoes,
    criadoPorUserId: r.criado_por_user_id || r.criadoPorUserId,
    criadoPorNome: r.criado_por_nome || r.criadoPorNome,
    criadoPorRole: r.criado_por_role || r.criadoPorRole,
    status: r.status,
    documentos: r.documentos || [],
    createdAt: r.created_at || r.createdAt
  };
}

function embarqueToRow(e) {
  return {
    id: e.id,
    data_embarque: e.dataEmbarque,
    origem_unidade_id: e.origemUnidadeId,
    origem_unidade_nome: e.origemUnidadeNome,
    destino_unidade_id: e.destinoUnidadeId,
    destino_unidade_nome: e.destinoUnidadeNome,
    qtd_cabecas: Number(e.qtdCabecas),
    categoria: e.categoria,
    tipo_carga: e.tipoCarga || 'Gado',
    observacoes: e.observacoes,
    criado_por_user_id: e.criadoPorUserId,
    criado_por_nome: e.criadoPorNome,
    criado_por_role: e.criadoPorRole,
    status: e.status || 'PROGRAMADO',
    documentos: e.documentos || [],
    updated_at: new Date().toISOString()
  };
}

function rowToBaia(r) {
  if (!r) return null;
  let meta = {};
  if (r.obs && typeof r.obs === 'string' && r.obs.startsWith('{')) {
    try { meta = JSON.parse(r.obs); } catch (e) {}
  }
  return {
    id: r.id,
    linha: meta.linha || r.linha || '',
    lote: r.lote,
    baia: r.baia,
    raca: r.raca,
    categoria: r.categoria,
    tipoEntrada: meta.tipoEntrada || r.tipo_entrada || 'Compra',
    qtdAnimais: Number(r.qtd_animais !== undefined ? r.qtd_animais : r.qtdAnimais) || 0,
    mortes: Number(meta.mortes !== undefined ? meta.mortes : (r.mortes || 0)) || 0,
    dataEntrada: r.data_entrada || r.dataEntrada,
    pesoEntrada: r.peso_entrada || r.pesoEntrada,
    dieta: r.dieta,
    dtAdap: r.dt_adap || r.dtAdap,
    diasAdap: r.dias_adap || r.diasAdap || 0,
    dtTerm: r.dt_term || r.dtTerm,
    diasTerm: r.dias_term || r.diasTerm || 0,
    diasConfin: r.dias_confin || r.diasConfin || 0,
    diasTrato: Number(meta.diasTrato !== undefined ? meta.diasTrato : (r.dias_trato || 0)) || 0,
    consumoMO: r.consumo_mo || r.consumoMO || 0,
    consumoMS: Number(meta.consumoMS !== undefined ? meta.consumoMS : (r.consumo_ms || 0)) || 0,
    consumoPV: Number(meta.consumoPV !== undefined ? meta.consumoPV : (r.consumo_pv || 0)) || 0,
    gpd: r.gpd || 1.4,
    pesoAbatePrev: r.peso_abate_prev || r.pesoAbatePrev,
    pesoEstimadoHoje: r.peso_estimado_hoje || r.pesoEstimadoHoje,
    dataEstimadaEmbarque: r.data_estimada_embarque || r.dataEstimadaEmbarque,
    obs: meta.obs !== undefined ? meta.obs : r.obs
  };
}

function baiaToRow(b) {
  const meta = {
    linha: b.linha || '',
    tipoEntrada: b.tipoEntrada || 'Compra',
    mortes: Number(b.mortes) || 0,
    diasTrato: Number(b.diasTrato) || 0,
    consumoMS: Number(b.consumoMS) || 0,
    consumoPV: Number(b.consumoPV) || 0,
    obs: typeof b.obs === 'string' && !b.obs.startsWith('{') ? b.obs : ''
  };

  return {
    id: b.id || (b.baia + '_' + (b.lote || 'vazia')),
    lote: b.lote,
    baia: b.baia,
    raca: b.raca || 'NE',
    categoria: b.categoria || 'Macho',
    qtd_animais: Number(b.qtdAnimais) || 0,
    data_entrada: b.dataEntrada || null,
    peso_entrada: b.pesoEntrada ? Number(b.pesoEntrada) : null,
    dieta: b.dieta || '',
    dt_adap: b.dtAdap || null,
    dias_adap: b.diasAdap ? Number(b.diasAdap) : 0,
    dt_term: b.dtTerm || null,
    dias_term: b.diasTerm ? Number(b.diasTerm) : 0,
    dias_confin: b.diasConfin ? Number(b.diasConfin) : 0,
    consumo_mo: b.consumoMO ? Number(b.consumoMO) : 0,
    gpd: b.gpd ? Number(b.gpd) : 1.4,
    peso_abate_prev: b.pesoAbatePrev ? Number(b.pesoAbatePrev) : null,
    peso_estimado_hoje: b.pesoEstimadoHoje ? Number(b.pesoEstimadoHoje) : null,
    data_estimada_embarque: b.dataEstimadaEmbarque || null,
    obs: JSON.stringify(meta),
    updated_at: new Date().toISOString()
  };
}

// -------------------------------------------------------------
// 2. GESTÃO DE UNIDADES (Supabase PostgreSQL + Fallback Local)
// -------------------------------------------------------------
app.get('/api/units', async (req, res) => {
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('units').select('*').order('name');
      if (!error && data && data.length > 0) {
        return res.json(data.map(rowToUnit));
      }
    } catch (e) {
      console.warn('Erro ao ler units do Supabase:', e.message);
    }
  }
  const db = getDb();
  res.json(db.units || []);
});

app.post('/api/units', async (req, res) => {
  const { name, code, type, capacity } = req.body;
  if (!name) return res.status(400).json({ error: 'Nome da unidade obrigatório.' });

  const newUnit = {
    id: 'unit_' + Date.now(),
    name,
    code: code || name.toUpperCase().replace(/\s+/g, '_').slice(0, 15),
    type: type || 'Geral / Fazenda',
    capacity: Number(capacity) || 0,
    active: true,
    created_at: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('units').insert([newUnit]).select().single();
      if (!error && data) {
        const saved = rowToUnit(data);
        const db = getDb();
        db.units.push(saved);
        saveDb(db);
        return res.json(saved);
      }
    } catch (e) {
      console.warn('Erro insert unit Supabase:', e.message);
    }
  }

  const db = getDb();
  db.units.push(newUnit);
  saveDb(db);
  res.json(newUnit);
});

app.put('/api/units/:id', async (req, res) => {
  const { id } = req.params;
  const { name, code, type, capacity, active } = req.body;
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (code !== undefined) updates.code = code;
  if (type !== undefined) updates.type = type;
  if (capacity !== undefined) updates.capacity = Number(capacity);
  if (active !== undefined) updates.active = active;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('units').update(updates).eq('id', id).select().single();
      if (!error && data) {
        const updated = rowToUnit(data);
        const db = getDb();
        const idx = db.units.findIndex(u => u.id === id);
        if (idx !== -1) db.units[idx] = updated;
        saveDb(db);
        return res.json(updated);
      }
    } catch (e) {
      console.warn('Erro update unit Supabase:', e.message);
    }
  }

  const db = getDb();
  const unit = db.units.find(u => u.id === id);
  if (!unit) return res.status(404).json({ error: 'Unidade não encontrada' });
  Object.assign(unit, updates);
  saveDb(db);
  res.json(unit);
});

app.delete('/api/units/:id', async (req, res) => {
  const { id } = req.params;
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      await supabaseAdmin.from('units').delete().eq('id', id);
    } catch (e) {
      console.warn('Erro delete unit Supabase:', e.message);
    }
  }
  const db = getDb();
  db.units = db.units.filter(u => u.id !== id);
  saveDb(db);
  res.json({ success: true });
});

// -------------------------------------------------------------
// 3. PROGRAMAÇÃO DE EMBARQUES & AGENDAMENTOS (Supabase)
// -------------------------------------------------------------
app.get('/api/embarques', async (req, res) => {
  const { unitId, status } = req.query;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      let q = supabaseAdmin.from('programacao_embarques').select('*').order('data_embarque');
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (!error && data) {
        let list = data.map(rowToEmbarque);
        if (unitId) {
          list = list.filter(e => e.origemUnidadeId === unitId || e.destinoUnidadeId === unitId);
        }
        return res.json(list);
      }
    } catch (e) {
      console.warn('Erro ao ler embarques do Supabase:', e.message);
    }
  }

  const db = getDb();
  let embarques = db.programacaoEmbarques || [];
  if (unitId) {
    embarques = embarques.filter(e => e.origemUnidadeId === unitId || e.destinoUnidadeId === unitId);
  }
  if (status) {
    embarques = embarques.filter(e => e.status === status);
  }
  embarques.sort((a, b) => new Date(a.dataEmbarque) - new Date(b.dataEmbarque));
  res.json(embarques);
});

app.post('/api/embarques', async (req, res) => {
  const {
    dataEmbarque,
    origemUnidadeId,
    destinoUnidadeId,
    qtdCabecas,
    categoria,
    tipoCarga,
    observacoes,
    usuarioId,
    usuarioNome,
    usuarioRole,
    usuarioUnitId
  } = req.body;

  if (!dataEmbarque || !origemUnidadeId || !destinoUnidadeId || !qtdCabecas) {
    return res.status(400).json({ error: 'Preencha a data do embarque, unidades de origem e destino e quantidade de cabeças.' });
  }

  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  const isSupervisorRemetente = usuarioRole === 'supervisor' && usuarioUnitId === origemUnidadeId;

  if (!isGestorOuAdmin && !isSupervisorRemetente) {
    return res.status(403).json({ error: 'Apenas o titular/supervisor da unidade remetente ou gestores podem programar embarques.' });
  }

  // Obter nomes das unidades
  let origemNome = 'Origem';
  let destinoNome = 'Destino';

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: uList } = await supabaseAdmin.from('units').select('id, name');
      if (uList) {
        const uO = uList.find(u => u.id === origemUnidadeId);
        const uD = uList.find(u => u.id === destinoUnidadeId);
        if (uO) origemNome = uO.name;
        if (uD) destinoNome = uD.name;
      }
    } catch (e) {}
  } else {
    const db = getDb();
    const uO = db.units.find(u => u.id === origemUnidadeId);
    const uD = db.units.find(u => u.id === destinoUnidadeId);
    if (uO) origemNome = uO.name;
    if (uD) destinoNome = uD.name;
  }

  const novoEmbarque = {
    id: 'emb_' + Date.now(),
    dataEmbarque,
    origemUnidadeId,
    origemUnidadeNome: origemNome,
    destinoUnidadeId,
    destinoUnidadeNome: destinoNome,
    qtdCabecas: Number(qtdCabecas) || 0,
    categoria: categoria || 'Geral',
    tipoCarga: tipoCarga || 'Gado',
    observacoes: observacoes || '',
    criadoPorUserId: usuarioId,
    criadoPorNome: usuarioNome,
    criadoPorRole: usuarioRole,
    status: 'PROGRAMADO',
    documentos: [],
    createdAt: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const row = embarqueToRow(novoEmbarque);
      const { data, error } = await supabaseAdmin.from('programacao_embarques').insert([row]).select().single();
      if (!error && data) {
        const saved = rowToEmbarque(data);
        const db = getDb();
        db.programacaoEmbarques.push(saved);
        saveDb(db);
        return res.json(saved);
      }
    } catch (e) {
      console.warn('Erro ao inserir embarque no Supabase:', e.message);
    }
  }

  const db = getDb();
  db.programacaoEmbarques.push(novoEmbarque);
  saveDb(db);
  res.json(novoEmbarque);
});

app.put('/api/embarques/:id', async (req, res) => {
  const { id } = req.params;
  const {
    dataEmbarque,
    origemUnidadeId,
    destinoUnidadeId,
    qtdCabecas,
    categoria,
    tipoCarga,
    observacoes,
    status,
    usuarioId,
    usuarioRole
  } = req.body;

  let embAtual = null;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('programacao_embarques').select('*').eq('id', id).single();
      if (data) embAtual = rowToEmbarque(data);
    } catch (e) {}
  }

  if (!embAtual) {
    const db = getDb();
    embAtual = db.programacaoEmbarques.find(e => e.id === id);
  }

  if (!embAtual) return res.status(404).json({ error: 'Agendamento de embarque não encontrado.' });

  const isCriador = embAtual.criadoPorUserId === usuarioId;
  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';

  if (!isCriador && !isGestorOuAdmin) {
    return res.status(403).json({ error: 'Apenas quem programou o embarque ou um Gestor/Admin podem editá-lo.' });
  }

  const updates = { updated_at: new Date().toISOString() };
  if (dataEmbarque !== undefined) updates.data_embarque = dataEmbarque;
  if (origemUnidadeId !== undefined) updates.origem_unidade_id = origemUnidadeId;
  if (destinoUnidadeId !== undefined) updates.destino_unidade_id = destinoUnidadeId;
  if (qtdCabecas !== undefined) updates.qtd_cabecas = Number(qtdCabecas);
  if (categoria !== undefined) updates.categoria = categoria;
  if (tipoCarga !== undefined) updates.tipo_carga = tipoCarga;
  if (observacoes !== undefined) updates.observacoes = observacoes;
  if (status !== undefined) updates.status = status;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('programacao_embarques').update(updates).eq('id', id).select().single();
      if (!error && data) {
        const updated = rowToEmbarque(data);
        const db = getDb();
        const idx = db.programacaoEmbarques.findIndex(e => e.id === id);
        if (idx !== -1) db.programacaoEmbarques[idx] = updated;
        saveDb(db);
        return res.json(updated);
      }
    } catch (e) {
      console.warn('Erro update embarque Supabase:', e.message);
    }
  }

  const db = getDb();
  const emb = db.programacaoEmbarques.find(e => e.id === id);
  if (dataEmbarque !== undefined) emb.dataEmbarque = dataEmbarque;
  if (qtdCabecas !== undefined) emb.qtdCabecas = Number(qtdCabecas);
  if (categoria !== undefined) emb.categoria = categoria;
  if (tipoCarga !== undefined) emb.tipoCarga = tipoCarga;
  if (observacoes !== undefined) emb.observacoes = observacoes;
  if (status !== undefined) emb.status = status;
  emb.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json(emb);
});

app.post('/api/embarques/:id/documentos', upload.single('documento'), async (req, res) => {
  const { id } = req.params;
  const { tipoDoc, usuarioNome } = req.body;
  const nomeArquivo = req.file ? req.file.originalname : (req.body.nomeArquivo || 'Documento_' + Date.now());

  const novoDoc = {
    id: 'doc_' + Date.now(),
    nome: nomeArquivo,
    tipo: tipoDoc || 'GTA',
    tamanho: req.file ? req.file.size : 0,
    enviadoPor: usuarioNome || 'Usuário',
    dataUpload: new Date().toISOString().split('T')[0]
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: cur } = await supabaseAdmin.from('programacao_embarques').select('documentos').eq('id', id).single();
      if (cur) {
        const docList = Array.isArray(cur.documentos) ? cur.documentos : [];
        docList.push(novoDoc);
        const { data: updated } = await supabaseAdmin.from('programacao_embarques').update({
          documentos: docList,
          updated_at: new Date().toISOString()
        }).eq('id', id).select().single();
        return res.json({ success: true, documento: novoDoc, embarque: rowToEmbarque(updated) });
      }
    } catch (e) {
      console.warn('Erro anexo doc embarque Supabase:', e.message);
    }
  }

  const db = getDb();
  const emb = db.programacaoEmbarques.find(e => e.id === id);
  if (!emb) return res.status(404).json({ error: 'Embarque não encontrado.' });
  if (!emb.documentos) emb.documentos = [];
  emb.documentos.push(novoDoc);
  saveDb(db);
  res.json({ success: true, documento: novoDoc, embarque: emb });
});

// -------------------------------------------------------------
// 4. ESTOQUES DE GADO & SUPRIMENTOS (Supabase PostgreSQL)
// -------------------------------------------------------------
app.get('/api/estoques', async (req, res) => {
  const { unitId } = req.query;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      let q = supabaseAdmin.from('estoques').select('*').order('item');
      if (unitId) q = q.eq('unit_id', unitId);
      const { data, error } = await q;
      if (!error && data) {
        return res.json(data.map(rowToEstoque));
      }
    } catch (e) {
      console.warn('Erro ao ler estoques do Supabase:', e.message);
    }
  }

  const db = getDb();
  let estoques = db.estoques || [];
  if (unitId) estoques = estoques.filter(e => e.unitId === unitId);
  res.json(estoques);
});

app.post('/api/estoques', async (req, res) => {
  const { unitId, item, tipo, quantidade, unidadeMedida, minimo, maximo, usuarioRole } = req.body;
  if (usuarioRole !== 'admin') {
    return res.status(403).json({ error: 'Apenas o Administrador pode cadastrar novos estoques para as unidades.' });
  }

  const novoEstoque = {
    id: 'est_' + Date.now(),
    unitId,
    item,
    tipo: tipo || 'Suprimento',
    quantidade: Number(quantidade) || 0,
    unidadeMedida: unidadeMedida || 'Un',
    minimo: Number(minimo) || 0,
    maximo: Number(maximo) || 0,
    updatedAt: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const row = estoqueToRow(novoEstoque);
      const { data, error } = await supabaseAdmin.from('estoques').insert([row]).select().single();
      if (!error && data) {
        const saved = rowToEstoque(data);
        const db = getDb();
        db.estoques.push(saved);
        saveDb(db);
        return res.json(saved);
      }
    } catch (e) {
      console.warn('Erro ao inserir estoque no Supabase:', e.message);
    }
  }

  const db = getDb();
  db.estoques.push(novoEstoque);
  saveDb(db);
  res.json(novoEstoque);
});

app.put('/api/estoques/:id', async (req, res) => {
  const { id } = req.params;
  const { unitId, item, tipo, quantidade, unidadeMedida, minimo, maximo, usuarioRole } = req.body;
  if (usuarioRole !== 'admin') {
    return res.status(403).json({ error: 'Apenas o Administrador pode editar as configurações de estoque.' });
  }

  const updates = { updated_at: new Date().toISOString() };
  if (unitId !== undefined) updates.unit_id = unitId;
  if (item !== undefined) updates.item = item;
  if (tipo !== undefined) updates.tipo = tipo;
  if (quantidade !== undefined) updates.quantidade = Number(quantidade);
  if (unidadeMedida !== undefined) updates.unidade_medida = unidadeMedida;
  if (minimo !== undefined) updates.minimo = Number(minimo);
  if (maximo !== undefined) updates.maximo = Number(maximo);

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('estoques').update(updates).eq('id', id).select().single();
      if (!error && data) {
        const updated = rowToEstoque(data);
        const db = getDb();
        const idx = db.estoques.findIndex(e => e.id === id);
        if (idx !== -1) db.estoques[idx] = updated;
        saveDb(db);
        return res.json(updated);
      }
    } catch (e) {
      console.warn('Erro update estoque Supabase:', e.message);
    }
  }

  const db = getDb();
  const est = db.estoques.find(e => e.id === id);
  if (!est) return res.status(404).json({ error: 'Estoque não encontrado.' });
  if (unitId !== undefined) est.unitId = unitId;
  if (item !== undefined) est.item = item;
  if (tipo !== undefined) est.tipo = tipo;
  if (quantidade !== undefined) est.quantidade = Number(quantidade);
  if (unidadeMedida !== undefined) est.unidadeMedida = unidadeMedida;
  if (minimo !== undefined) est.minimo = Number(minimo);
  if (maximo !== undefined) est.maximo = Number(maximo);
  est.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json(est);
});

app.delete('/api/estoques/:id', async (req, res) => {
  const { id } = req.params;
  const { usuarioRole } = req.query;
  if (usuarioRole !== 'admin') {
    return res.status(403).json({ error: 'Apenas o Administrador pode remover um cadastro de estoque.' });
  }

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      await supabaseAdmin.from('estoques').delete().eq('id', id);
    } catch (e) {
      console.warn('Erro delete estoque Supabase:', e.message);
    }
  }

  const db = getDb();
  db.estoques = db.estoques.filter(e => e.id !== id);
  saveDb(db);
  res.json({ success: true });
});

app.post('/api/estoques/:id/movimentar', async (req, res) => {
  const { id } = req.params;
  const { tipoMovimento, quantidade, motivo, usuarioUnitId, usuarioRole, usuarioNome } = req.body;
  const qtd = Number(quantidade) || 0;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: estRow } = await supabaseAdmin.from('estoques').select('*').eq('id', id).single();
      if (estRow) {
        const est = rowToEstoque(estRow);
        const isTitular = usuarioRole === 'supervisor' && usuarioUnitId === est.unitId;
        const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
        if (!isTitular && !isGestorOuAdmin) {
          return res.status(403).json({ error: 'Somente o titular responsável pela unidade pode movimentar seus estoques.' });
        }
        if (tipoMovimento === 'SAIDA' && est.quantidade < qtd) {
          return res.status(400).json({ error: 'Saldo insuficiente no estoque.' });
        }
        const novaQtd = tipoMovimento === 'ENTRADA' ? (est.quantidade + qtd) : (est.quantidade - qtd);
        const { data: updatedRow } = await supabaseAdmin.from('estoques').update({
          quantidade: novaQtd,
          updated_at: new Date().toISOString()
        }).eq('id', id).select().single();

        return res.json({ success: true, estoque: rowToEstoque(updatedRow) });
      }
    } catch (e) {
      console.warn('Erro movimentar estoque Supabase:', e.message);
    }
  }

  const db = getDb();
  const est = db.estoques.find(e => e.id === id);
  if (!est) return res.status(404).json({ error: 'Estoque não encontrado.' });
  const isTitular = usuarioRole === 'supervisor' && usuarioUnitId === est.unitId;
  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  if (!isTitular && !isGestorOuAdmin) {
    return res.status(403).json({ error: 'Somente o titular responsável pela unidade pode movimentar seus estoques.' });
  }
  if (tipoMovimento === 'SAIDA' && est.quantidade < qtd) {
    return res.status(400).json({ error: 'Saldo insuficiente no estoque.' });
  }
  if (tipoMovimento === 'ENTRADA') est.quantidade += qtd;
  else est.quantidade -= qtd;
  est.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ success: true, estoque: est });
});

// -------------------------------------------------------------
// 5. SOLICITAÇÃO & TRANSFERÊNCIA DE INSUMOS (Supabase PostgreSQL)
// -------------------------------------------------------------
app.get('/api/transferencias-insumos', async (req, res) => {
  const { unitId } = req.query;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin
        .from('transferencias_insumos')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data) {
        let list = data.map(rowToTransferencia);
        if (unitId) {
          list = list.filter(t => t.solicitanteUnitId === unitId || t.remetenteUnitId === unitId);
        }
        return res.json(list);
      }
    } catch (e) {
      console.warn('Erro ao ler transferencias_insumos do Supabase:', e.message);
    }
  }

  const db = getDb();
  let list = db.transferenciasInsumos || [];
  if (unitId) {
    list = list.filter(t => t.solicitanteUnitId === unitId || t.remetenteUnitId === unitId);
  }
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(list);
});

app.post('/api/transferencias-insumos', async (req, res) => {
  const {
    solicitanteUnitId,
    remetenteUnitId,
    material,
    volumeSolicitado,
    unidadeMedida,
    dataNecessidade,
    usuarioId,
    usuarioNome,
    usuarioRole,
    usuarioUnitId
  } = req.body;

  if (!solicitanteUnitId || !remetenteUnitId || !material || !volumeSolicitado || !dataNecessidade) {
    return res.status(400).json({ error: 'Preencha todos os campos obrigatórios (unidades, material, volume e data da necessidade).' });
  }

  if (solicitanteUnitId === remetenteUnitId) {
    return res.status(400).json({ error: 'A unidade solicitante deve ser diferente da unidade remetente.' });
  }

  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  const isTitularSolicitante = usuarioRole === 'supervisor' && usuarioUnitId === solicitanteUnitId;

  if (!isGestorOuAdmin && !isTitularSolicitante) {
    return res.status(403).json({ error: 'Apenas o titular da unidade solicitante ou o gestor podem solicitar transferência de insumos.' });
  }

  let solicitanteNome = 'Solicitante';
  let remetenteNome = 'Remetente';
  let totalCount = 0;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: uList } = await supabaseAdmin.from('units').select('id, name');
      if (uList) {
        const uS = uList.find(u => u.id === solicitanteUnitId);
        const uR = uList.find(u => u.id === remetenteUnitId);
        if (uS) solicitanteNome = uS.name;
        if (uR) remetenteNome = uR.name;
      }
      const { count } = await supabaseAdmin.from('transferencias_insumos').select('*', { count: 'exact', head: true });
      totalCount = count || 0;
    } catch (e) {}
  } else {
    const db = getDb();
    const uS = db.units.find(u => u.id === solicitanteUnitId);
    const uR = db.units.find(u => u.id === remetenteUnitId);
    if (uS) solicitanteNome = uS.name;
    if (uR) remetenteNome = uR.name;
    totalCount = db.transferenciasInsumos.length;
  }

  const numeroSequencial = 1000 + (totalCount + 1);
  const numeroSolicitacao = 'SOL-' + numeroSequencial;

  const novaSolicitacao = {
    id: 'sol_' + Date.now(),
    numero: numeroSolicitacao,
    dataCriacao: new Date().toISOString().split('T')[0],
    dataNecessidade,
    solicitanteUserId: usuarioId,
    solicitanteNome: usuarioNome,
    solicitanteUnitId,
    solicitanteUnitNome: solicitanteNome,
    remetenteUnitId,
    remetenteUnitNome: remetenteNome,
    material,
    volumeSolicitado: Number(volumeSolicitado),
    unidadeMedida: unidadeMedida || 'Un',
    status: 'PENDENTE',
    volumeAprovado: null,
    dataPrevisaoEnvio: null,
    justificativaRejeicao: null,
    dadosEnvio: null,
    dadosRecebimento: null,
    documentos: [],
    createdAt: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const row = transferenciaToRow(novaSolicitacao);
      const { data, error } = await supabaseAdmin.from('transferencias_insumos').insert([row]).select().single();
      if (!error && data) {
        const saved = rowToTransferencia(data);
        const db = getDb();
        db.transferenciasInsumos.push(saved);
        saveDb(db);
        return res.json(saved);
      }
    } catch (e) {
      console.warn('Erro ao inserir transferencia no Supabase:', e.message);
    }
  }

  const db = getDb();
  db.transferenciasInsumos.push(novaSolicitacao);
  saveDb(db);
  res.json(novaSolicitacao);
});

// Responder à solicitação (Aceitar -> TRANSFERÊNCIA CONFIRMADA, ou Rejeitar)
app.post('/api/transferencias-insumos/:id/responder', async (req, res) => {
  const { id } = req.params;
  const {
    decisao,
    volumeAprovado,
    dataPrevisaoEnvio,
    justificativaRejeicao,
    usuarioId,
    usuarioNome,
    usuarioRole,
    usuarioUnitId
  } = req.body;

  let sol = null;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('transferencias_insumos').select('*').eq('id', id).single();
      if (data) sol = rowToTransferencia(data);
    } catch (e) {}
  }

  if (!sol) {
    const db = getDb();
    sol = db.transferenciasInsumos.find(t => t.id === id);
  }

  if (!sol) return res.status(404).json({ error: 'Solicitação não encontrada.' });

  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  const isTitularRemetente = usuarioRole === 'supervisor' && usuarioUnitId === sol.remetenteUnitId;

  if (!isGestorOuAdmin && !isTitularRemetente) {
    return res.status(403).json({ error: 'Apenas o titular da unidade remetente ou gestores podem responder a esta solicitação.' });
  }

  const updates = { updated_at: new Date().toISOString() };

  if (decisao === 'REJEITAR') {
    if (!justificativaRejeicao) {
      return res.status(400).json({ error: 'É obrigatório informar uma justificativa ao rejeitar a solicitação.' });
    }
    updates.status = 'REJEITADA';
    updates.justificativa_rejeicao = justificativaRejeicao;
    sol.status = 'REJEITADA';
    sol.justificativaRejeicao = justificativaRejeicao;
  } else if (decisao === 'ACEITAR') {
    if (!dataPrevisaoEnvio || !volumeAprovado) {
      return res.status(400).json({ error: 'Ao aceitar, confirme a data prevista para envio e o volume aprovado.' });
    }
    updates.status = 'CONFIRMADA';
    updates.volume_aprovado = Number(volumeAprovado);
    updates.data_previsao_envio = dataPrevisaoEnvio;
    sol.status = 'CONFIRMADA';
    sol.volumeAprovado = Number(volumeAprovado);
    sol.dataPrevisaoEnvio = dataPrevisaoEnvio;
  } else {
    return res.status(400).json({ error: 'Decisão inválida. Escolha ACEITAR ou REJEITAR.' });
  }

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('transferencias_insumos').update(updates).eq('id', id).select().single();
      if (!error && data) {
        sol = rowToTransferencia(data);
      }
    } catch (e) {
      console.warn('Erro update responder transferencia Supabase:', e.message);
    }
  }

  const db = getDb();
  const idx = db.transferenciasInsumos.findIndex(t => t.id === id);
  if (idx !== -1) db.transferenciasInsumos[idx] = sol;
  saveDb(db);

  res.json({ success: true, solicitacao: sol });
});

// Confirmar Envio do Material (Unidade Remetente): Baixa automática no estoque!
app.post('/api/transferencias-insumos/:id/enviar', async (req, res) => {
  const { id } = req.params;
  const { motorista, numeroNF, usuarioUnitId, usuarioRole, usuarioNome } = req.body;

  if (!motorista) {
    return res.status(400).json({ error: 'Informe o nome do motorista transportador.' });
  }

  let sol = null;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('transferencias_insumos').select('*').eq('id', id).single();
      if (data) sol = rowToTransferencia(data);
    } catch (e) {}
  }

  if (!sol) {
    const db = getDb();
    sol = db.transferenciasInsumos.find(t => t.id === id);
  }

  if (!sol) return res.status(404).json({ error: 'Solicitação não encontrada.' });

  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  const isTitularRemetente = usuarioRole === 'supervisor' && usuarioUnitId === sol.remetenteUnitId;

  if (!isGestorOuAdmin && !isTitularRemetente) {
    return res.status(403).json({ error: 'Apenas o titular da unidade remetente pode confirmar o envio do material.' });
  }

  const volumeEnvio = sol.volumeAprovado || sol.volumeSolicitado;

  // Localizar e subtrair estoque no Supabase
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: estRows } = await supabaseAdmin
        .from('estoques')
        .select('*')
        .eq('unit_id', sol.remetenteUnitId);

      const estRem = (estRows || []).find(e => e.item.trim().toLowerCase() === sol.material.trim().toLowerCase());
      if (estRem) {
        if (Number(estRem.quantidade) < volumeEnvio) {
          return res.status(400).json({
            error: `Saldo insuficiente na unidade remetente. Saldo disponível: ${estRem.quantidade} ${estRem.unidade_medida}, Volume do envio: ${volumeEnvio}`
          });
        }
        await supabaseAdmin.from('estoques').update({
          quantidade: Number(estRem.quantidade) - volumeEnvio,
          updated_at: new Date().toISOString()
        }).eq('id', estRem.id);
      }
    } catch (e) {
      console.warn('Erro ao baixar estoque no Supabase:', e.message);
    }
  }

  // Baixa local db.json
  const db = getDb();
  const estLocal = db.estoques.find(e => 
    e.unitId === sol.remetenteUnitId && 
    e.item.trim().toLowerCase() === sol.material.trim().toLowerCase()
  );
  if (estLocal) {
    estLocal.quantidade -= volumeEnvio;
    estLocal.updatedAt = new Date().toISOString();
  }

  const dadosEnvio = {
    motorista,
    numeroNF: numeroNF || '',
    dataEnvio: new Date().toISOString().split('T')[0],
    enviadoPor: usuarioNome
  };

  sol.status = 'ENVIADA';
  sol.dadosEnvio = dadosEnvio;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('transferencias_insumos').update({
        status: 'ENVIADA',
        dados_envio: dadosEnvio,
        updated_at: new Date().toISOString()
      }).eq('id', id).select().single();
      if (data) sol = rowToTransferencia(data);
    } catch (e) {
      console.warn('Erro update envio transferencia Supabase:', e.message);
    }
  }

  const idx = db.transferenciasInsumos.findIndex(t => t.id === id);
  if (idx !== -1) db.transferenciasInsumos[idx] = sol;
  saveDb(db);

  res.json({
    success: true,
    message: `Envio confirmado! Saldo de ${volumeEnvio} subtraído do estoque da unidade remetente.`,
    solicitacao: sol
  });
});

// Confirmar Recebimento do Material (Unidade Destinatária): Soma automática e arquivamento!
app.post('/api/transferencias-insumos/:id/receber', async (req, res) => {
  const { id } = req.params;
  const { usuarioUnitId, usuarioRole, usuarioNome } = req.body;

  let sol = null;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('transferencias_insumos').select('*').eq('id', id).single();
      if (data) sol = rowToTransferencia(data);
    } catch (e) {}
  }

  if (!sol) {
    const db = getDb();
    sol = db.transferenciasInsumos.find(t => t.id === id);
  }

  if (!sol) return res.status(404).json({ error: 'Solicitação não encontrada.' });

  const isGestorOuAdmin = usuarioRole === 'admin' || usuarioRole === 'gestor';
  const isTitularDestino = usuarioRole === 'supervisor' && usuarioUnitId === sol.solicitanteUnitId;

  if (!isGestorOuAdmin && !isTitularDestino) {
    return res.status(403).json({ error: 'Apenas o titular da unidade solicitante/destinatária pode confirmar o recebimento.' });
  }

  const volumeRecebido = sol.volumeAprovado || sol.volumeSolicitado;

  // Localizar ou criar estoque no destino no Supabase
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: estRows } = await supabaseAdmin
        .from('estoques')
        .select('*')
        .eq('unit_id', sol.solicitanteUnitId);

      const estDest = (estRows || []).find(e => e.item.trim().toLowerCase() === sol.material.trim().toLowerCase());
      if (estDest) {
        await supabaseAdmin.from('estoques').update({
          quantidade: Number(estDest.quantidade) + volumeRecebido,
          updated_at: new Date().toISOString()
        }).eq('id', estDest.id);
      } else {
        await supabaseAdmin.from('estoques').insert([{
          id: 'est_' + Date.now(),
          unit_id: sol.solicitanteUnitId,
          item: sol.material,
          tipo: 'Suprimento',
          quantidade: volumeRecebido,
          unidade_medida: sol.unidadeMedida,
          minimo: 0,
          maximo: 0,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        }]);
      }
    } catch (e) {
      console.warn('Erro ao somar estoque no Supabase:', e.message);
    }
  }

  // Localizar ou criar estoque local db.json
  const db = getDb();
  let estLocal = db.estoques.find(e => 
    e.unitId === sol.solicitanteUnitId && 
    e.item.trim().toLowerCase() === sol.material.trim().toLowerCase()
  );
  if (!estLocal) {
    estLocal = {
      id: 'est_' + Date.now(),
      unitId: sol.solicitanteUnitId,
      item: sol.material,
      tipo: 'Suprimento',
      quantidade: volumeRecebido,
      unidadeMedida: sol.unidadeMedida,
      minimo: 0,
      maximo: 0,
      updatedAt: new Date().toISOString()
    };
    db.estoques.push(estLocal);
  } else {
    estLocal.quantidade += volumeRecebido;
    estLocal.updatedAt = new Date().toISOString();
  }

  const dadosRecebimento = {
    dataRecebimento: new Date().toISOString().split('T')[0],
    recebidoPor: usuarioNome
  };

  sol.status = 'ARQUIVADA';
  sol.dadosRecebimento = dadosRecebimento;

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data } = await supabaseAdmin.from('transferencias_insumos').update({
        status: 'ARQUIVADA',
        dados_recebimento: dadosRecebimento,
        updated_at: new Date().toISOString()
      }).eq('id', id).select().single();
      if (data) sol = rowToTransferencia(data);
    } catch (e) {
      console.warn('Erro update recebimento transferencia Supabase:', e.message);
    }
  }

  const idx = db.transferenciasInsumos.findIndex(t => t.id === id);
  if (idx !== -1) db.transferenciasInsumos[idx] = sol;
  saveDb(db);

  res.json({
    success: true,
    message: `Recebimento confirmado! Saldo de ${volumeRecebido} ${sol.unidadeMedida} incorporado ao estoque da sua unidade. Transferência arquivada com sucesso.`,
    solicitacao: sol
  });
});

// Anexar Documentos (NF / Comprovantes) na Transferência de Insumos
app.post('/api/transferencias-insumos/:id/documentos', upload.single('documento'), async (req, res) => {
  const { id } = req.params;
  const { tipoDoc, usuarioNome } = req.body;
  const nomeArquivo = req.file ? req.file.originalname : (req.body.nomeArquivo || 'Doc_' + Date.now());

  const novoDoc = {
    id: 'doc_' + Date.now(),
    nome: nomeArquivo,
    tipo: tipoDoc || 'NF',
    tamanho: req.file ? req.file.size : 0,
    enviadoPor: usuarioNome || 'Usuário',
    dataUpload: new Date().toISOString().split('T')[0]
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data: cur } = await supabaseAdmin.from('transferencias_insumos').select('documentos').eq('id', id).single();
      if (cur) {
        const docList = Array.isArray(cur.documentos) ? cur.documentos : [];
        docList.push(novoDoc);
        const { data: updated } = await supabaseAdmin.from('transferencias_insumos').update({
          documentos: docList,
          updated_at: new Date().toISOString()
        }).eq('id', id).select().single();
        return res.json({ success: true, documento: novoDoc, solicitacao: rowToTransferencia(updated) });
      }
    } catch (e) {
      console.warn('Erro anexo doc transferencia Supabase:', e.message);
    }
  }

  const db = getDb();
  const sol = db.transferenciasInsumos.find(t => t.id === id);
  if (!sol) return res.status(404).json({ error: 'Solicitação não encontrada.' });
  if (!sol.documentos) sol.documentos = [];
  sol.documentos.push(novoDoc);
  saveDb(db);
  res.json({ success: true, documento: novoDoc, solicitacao: sol });
});

// -------------------------------------------------------------
// 6. REBANHO & POSIÇÃO ATUAL (Supabase PostgreSQL)
// -------------------------------------------------------------
app.get('/api/rebanho', async (req, res) => {
  let baias = [];

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin.from('baias').select('*');
      if (!error && data && data.length > 0) {
        baias = data.map(rowToBaia);
        baias.sort((a, b) => {
          const numA = parseInt(a.baia, 10);
          const numB = parseInt(b.baia, 10);
          if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
          if (!isNaN(numA)) return -1;
          if (!isNaN(numB)) return 1;
          return String(a.baia).localeCompare(String(b.baia), undefined, { numeric: true });
        });
      }
    } catch (e) {
      console.warn('Erro ao ler baias do Supabase:', e.message);
    }
  }

  if (baias.length === 0) {
    const db = getDb();
    baias = db.baias || [];
  }

  const totalAnimais = baias.reduce((acc, b) => acc + (b.qtdAnimais || 0), 0);
  const curraisOcupados = baias.filter(b => (b.qtdAnimais || 0) > 0).length;
  const prontosEmbarque = baias.filter(b => {
    return (b.pesoAbatePrev && b.pesoEstimadoHoje && b.pesoEstimadoHoje >= b.pesoAbatePrev) ||
           (b.diasConfin && b.diasConfin >= 90 && b.qtdAnimais > 0);
  }).length;

  res.json({
    baias,
    resumo: {
      totalAnimais,
      curraisOcupados,
      prontosEmbarque,
      totalLotes: baias.length,
      lastUpdate: new Date().toISOString()
    }
  });
});

// -------------------------------------------------------------
// 7. IMPORTAÇÃO DE RELATÓRIOS (Excel / PDF)
// -------------------------------------------------------------
app.post('/api/import/preview', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });

    const filename = req.file.originalname.toLowerCase();
    let lotes = [];

    if (filename.endsWith('.xlsx') || filename.endsWith('.xls')) {
      lotes = parseExcelLotesAtivos(req.file.buffer);
    } else if (filename.endsWith('.pdf')) {
      lotes = await parsePdfLotesAtivos(req.file.buffer);
    } else {
      return res.status(400).json({ error: 'Formato inválido. Apenas .xlsx, .xls ou .pdf são aceitos.' });
    }

    let baiasAtuais = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      try {
        const { data } = await supabaseAdmin.from('baias').select('*');
        if (data) baiasAtuais = data.map(rowToBaia);
      } catch (e) {}
    }
    if (baiasAtuais.length === 0) {
      const db = getDb();
      baiasAtuais = db.baias || [];
    }

    const comparacao = lotes.map(novo => {
      const atual = baiasAtuais.find(b => b.baia === novo.baia || b.baia === novo.curralOriginal);
      return {
        novo,
        atual: atual || null,
        status: !atual ? 'NOVO_LOTE' : (atual.qtdAnimais !== novo.qtdAnimais ? 'ALTERADO_QTD' : 'ATUALIZADO')
      };
    });

    const totalAnimais = lotes.reduce((acc, l) => acc + (l.qtdAnimais || 0), 0);

    res.json({
      filename: req.file.originalname,
      totalLotes: lotes.length,
      totalAnimais,
      itens: comparacao
    });
  } catch (err) {
    res.status(500).json({ error: 'Falha ao processar arquivo: ' + err.message });
  }
});

app.post('/api/import/confirm', async (req, res) => {
  try {
    const { lotes } = req.body;
    if (!lotes || !Array.isArray(lotes)) {
      return res.status(400).json({ error: 'Lista de lotes inválida.' });
    }

    // Persistir no Supabase
    if (isSupabaseConfigured && supabaseAdmin) {
      try {
        const rows = lotes.map(l => baiaToRow(l));
        await supabaseAdmin.from('baias').upsert(rows, { onConflict: 'baia' });
      } catch (e) {
        console.warn('Erro ao salvar baias no Supabase:', e.message);
      }
    }

    const db = getDb();
    for (const novo of lotes) {
      const idx = db.baias.findIndex(b => b.baia === novo.baia || b.baia === novo.curralOriginal);
      if (idx >= 0) {
        db.baias[idx] = { ...db.baias[idx], ...novo, id: db.baias[idx].id };
      } else {
        db.baias.push({
          id: 'baia_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
          ...novo
        });
      }
    }
    db.lastUpdate = new Date().toISOString();
    saveDb(db);

    res.json({ success: true, count: lotes.length, message: `${lotes.length} lotes sincronizados e salvos com sucesso!` });
  } catch (err) {
    res.status(500).json({ error: 'Falha ao salvar dados: ' + err.message });
  }
});

// -------------------------------------------------------------
// 8. DASHBOARD & MOVIMENTAÇÕES (Supabase + Fallback)
// -------------------------------------------------------------
app.get('/api/dashboard/movimentacoes', async (req, res) => {
  const { dataInicio, dataFim, tipo, baia, categoria } = req.query;

  let movs = [];
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      let q = supabaseAdmin.from('movimentacoes').select('*').order('data', { ascending: false });
      if (dataInicio) q = q.gte('data', dataInicio);
      if (dataFim) q = q.lte('data', dataFim);
      const { data, error } = await q;
      if (!error && data && data.length > 0) {
        movs = data.map(m => ({
          id: m.id,
          lote: m.lote,
          baia: m.baia,
          data: m.data,
          tipo: m.tipo,
          quantidade: m.quantidade,
          categoria: m.categoria,
          peso: m.peso,
          precoArroba: m.preco_arroba,
          valorCabeca: m.valor_cabeca,
          valorTotal: m.valor_total,
          origemDestino: m.origem_destino,
          obs: m.obs
        }));
      }
    } catch (e) {
      console.warn('Erro ao ler movimentacoes do Supabase:', e.message);
    }
  }

  if (movs.length === 0) {
    const db = getDb();
    movs = db.movimentacoes || [];
    if (dataInicio) movs = movs.filter(m => m.data >= dataInicio);
    if (dataFim) movs = movs.filter(m => m.data <= dataFim);
  }

  // Excluir registros internos de configuração do sistema
  movs = movs.filter(m => !String(m.tipo || '').startsWith('SYS_') && !String(m.id || '').startsWith('sys_'));

  const norm = str => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  // Filtro por Tipo (normalizado contra acentos)
  if (tipo) {
    const targetTipo = norm(tipo);
    movs = movs.filter(m => norm(m.tipo).includes(targetTipo));
  }

  // Filtro inteligente por Baia
  if (baia) {
    const bTerm = norm(baia);
    const bNum = parseInt(baia, 10);
    movs = movs.filter(m => {
      const mb = norm(m.baia);
      const od = norm(m.origemDestino);
      const obs = norm(m.obs);
      if (mb.includes(bTerm) || od.includes(bTerm) || obs.includes(bTerm)) return true;
      if (!isNaN(bNum)) {
        if (parseInt(m.baia, 10) === bNum) return true;
        const regex = new RegExp(`(?:b[-_]|baia\\s*)0*${bNum}(?:\\b|[^0-9])`, 'i');
        if (regex.test(od) || regex.test(obs) || regex.test(mb)) return true;
      }
      return false;
    });
  }

  // Filtro por Categoria
  if (categoria) {
    const targetCat = norm(categoria);
    movs = movs.filter(m => norm(m.categoria).includes(targetCat));
  }

  // Ordenar por data decrescente
  movs.sort((a, b) => (b.data || '').localeCompare(a.data || ''));

  const porTipo = {};
  const porMes = {};
  let totalCabecas = 0;
  let valorTotalGeral = 0;

  movs.forEach(m => {
    const t = m.tipo || 'OUTROS';
    porTipo[t] = (porTipo[t] || 0) + (m.quantidade || 0);
    const mes = m.data ? m.data.substring(0, 7) : 'Sem data';
    if (!porMes[mes]) porMes[mes] = { mes, entradas: 0, saidas: 0, mortes: 0 };

    const tNorm = norm(t);
    if (tNorm.includes('entrada')) porMes[mes].entradas += (m.quantidade || 0);
    else if (tNorm.includes('venda') || tNorm.includes('abate') || tNorm.includes('saida')) porMes[mes].saidas += (m.quantidade || 0);
    else if (tNorm.includes('morte')) porMes[mes].mortes += (m.quantidade || 0);

    totalCabecas += (m.quantidade || 0);
    valorTotalGeral += (m.valorTotal || 0);
  });

  res.json({
    movimentacoes: movs,
    totalRegistros: movs.length,
    totalCabecas,
    valorTotalGeral,
    porTipo,
    evolucaoMensal: Object.values(porMes).sort((a, b) => a.mes.localeCompare(b.mes))
  });
});

// -------------------------------------------------------------
// 7.1. MÓDULO DE MOVIMENTAÇÃO DE GADO (ESTOQUE DE ANIMAIS VIVOS)
// -------------------------------------------------------------

// Obter ou inicializar base de auditoria independente
function getAuditoriaBase() {
  const db = getDb();
  if (!db.auditoriaGado) {
    db.auditoriaGado = {
      dataBase: '2026-10-28',
      saldoBaseM: 5154,
      saldoBaseF: 1176,
      totalBase: 6330,
      descricao: 'Saldo base inicial da auditoria de rebanho'
    };
    saveDb(db);
  }
  return db.auditoriaGado;
}

// Saldo consolidado de auditoria de animais vivos, machos e fêmeas (100% independente do relatório importado)
app.get('/api/gado/saldo', async (req, res) => {
  try {
    const auditoriaBase = getAuditoriaBase();
    let totalMachos = auditoriaBase.saldoBaseM || 0;
    let totalFemeas = auditoriaBase.saldoBaseF || 0;

    // Ajustar estritamente com as movimentações manuais inseridas pelo módulo de auditoria
    let movsGado = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      const { data } = await supabaseAdmin.from('movimentacoes').select('tipo, categoria, quantidade, id').like('id', 'mov_gado_%');
      if (data) movsGado = data;
    }
    if (movsGado.length === 0) {
      const db = getDb();
      movsGado = (db.movimentacoes || []).filter(m => String(m.id || '').startsWith('mov_gado_'));
    }

    movsGado.forEach(m => {
      const t = String(m.tipo || '').toUpperCase();
      const c = String(m.categoria || '').toUpperCase();
      const qtd = Number(m.quantidade) || 0;
      const isMacho = c === 'M' || c === 'MACHO' || c.includes('BOI');

      if (t.includes('ENTRADA')) {
        if (isMacho) totalMachos += qtd;
        else totalFemeas += qtd;
      } else if (t.includes('SAIDA') || t.includes('SAÍDA') || t.includes('VENDA') || t.includes('ABATE') || t.includes('MORTE')) {
        if (isMacho) totalMachos = Math.max(0, totalMachos - qtd);
        else totalFemeas = Math.max(0, totalFemeas - qtd);
      }
    });

    const totalVivos = totalMachos + totalFemeas;
    const pctMachos = totalVivos > 0 ? Number(((totalMachos / totalVivos) * 100).toFixed(1)) : 0;
    const pctFemeas = totalVivos > 0 ? Number(((totalFemeas / totalVivos) * 100).toFixed(1)) : 0;

    // Obter saldo do Relatório Importado (Baias) APENAS para confronto de auditoria
    let baias = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      const { data } = await supabaseAdmin.from('baias').select('qtd_animais');
      if (data && data.length > 0) baias = data;
    }
    if (baias.length === 0) {
      const db = getDb();
      baias = db.baias || [];
    }
    const saldoRelatorioImportado = baias.reduce((acc, b) => acc + (Number(b.qtd_animais !== undefined ? b.qtd_animais : b.qtdAnimais) || 0), 0);
    const diferencaConfronto = totalVivos - saldoRelatorioImportado;

    res.json({
      totalVivos,
      totalMachos,
      totalFemeas,
      machos: totalMachos,
      femeas: totalFemeas,
      pctMachos,
      pctFemeas,
      totalCurrais: baias.length,
      saldoRelatorioImportado,
      diferencaConfronto,
      dataBaseAuditoria: auditoriaBase.dataBase,
      saldoBaseM: auditoriaBase.saldoBaseM,
      saldoBaseF: auditoriaBase.saldoBaseF
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao calcular saldo de gado: ' + err.message });
  }
});

// Listagem e Dash interna de movimentações de gado
app.get('/api/gado/movimentacoes', async (req, res) => {
  try {
    const { dataInicio, dataFim, tipo, sexo } = req.query;

    let movs = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      let q = supabaseAdmin.from('movimentacoes').select('*').order('data', { ascending: false });
      if (dataInicio) q = q.gte('data', dataInicio);
      if (dataFim) q = q.lte('data', dataFim);
      const { data } = await q;
      if (data && data.length > 0) movs = data;
    }
    if (movs.length === 0) {
      const db = getDb();
      movs = db.movimentacoes || [];
      if (dataInicio) movs = movs.filter(m => m.data >= dataInicio);
      if (dataFim) movs = movs.filter(m => m.data <= dataFim);
    }

    // Excluir registros internos de configuração do sistema
    movs = movs.filter(m => !String(m.tipo || '').startsWith('SYS_') && !String(m.id || '').startsWith('sys_'));

    const norm = str => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    if (tipo && tipo !== 'TODOS') {
      const tNorm = norm(tipo);
      movs = movs.filter(m => norm(m.tipo).includes(tNorm));
    }

    if (sexo && sexo !== 'TODOS') {
      const sNorm = norm(sexo);
      movs = movs.filter(m => {
        const cat = norm(m.categoria);
        if (sNorm === 'm') return cat === 'm' || cat.includes('macho') || cat.includes('boi');
        if (sNorm === 'f') return cat === 'f' || cat.includes('femea') || cat.includes('novilha') || cat.includes('vaca');
        return true;
      });
    }

    movs.sort((a, b) => (b.data || '').localeCompare(a.data || ''));

    let totalEntradas = 0, totalEntradasM = 0, totalEntradasF = 0;
    let totalSaidas = 0, totalSaidasM = 0, totalSaidasF = 0;
    let totalMortes = 0;
    const porTipo = {};
    const porSexo = { M: 0, F: 0 };

    movs.forEach(m => {
      const t = String(m.tipo || '').toUpperCase();
      const tNorm = norm(t);
      const cat = norm(m.categoria);
      const isM = cat === 'm' || cat.includes('macho') || cat.includes('boi');
      const qtd = Number(m.quantidade) || 0;

      porTipo[m.tipo] = (porTipo[m.tipo] || 0) + qtd;
      if (isM) porSexo.M += qtd; else porSexo.F += qtd;

      if (tNorm.includes('entrada')) {
        totalEntradas += qtd;
        if (isM) totalEntradasM += qtd; else totalEntradasF += qtd;
      } else if (tNorm.includes('saida') || tNorm.includes('venda') || tNorm.includes('abate')) {
        totalSaidas += qtd;
        if (isM) totalSaidasM += qtd; else totalSaidasF += qtd;
      } else if (tNorm.includes('morte')) {
        totalMortes += qtd;
        totalSaidas += qtd;
        if (isM) totalSaidasM += qtd; else totalSaidasF += qtd;
      }
    });

    res.json({
      movimentacoes: movs,
      totalRegistros: movs.length,
      kpis: {
        totalEntradas,
        totalEntradasM,
        totalEntradasF,
        totalSaidas,
        totalSaidasM,
        totalSaidasF,
        totalMortes,
        saldoPeriodo: totalEntradas - totalSaidas
      },
      porTipo,
      porSexo
    });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar movimentações de gado: ' + err.message });
  }
});

// Cadastrar nova movimentação de gado
app.post('/api/gado/movimentacoes', async (req, res) => {
  try {
    const {
      tipo,
      sexo,
      quantidade,
      data,
      unidadeOrigem,
      unidadeDestino,
      motivoMorte,
      peso,
      precoArroba,
      valorTotal,
      baia,
      lote,
      obs
    } = req.body;

    if (!tipo) return res.status(400).json({ error: 'Informe o tipo de movimentação.' });
    if (!sexo || (sexo !== 'M' && sexo !== 'F')) return res.status(400).json({ error: 'Informe o sexo do animal (M ou F).' });
    const qtdNum = parseInt(quantidade, 10);
    if (!qtdNum || qtdNum <= 0) return res.status(400).json({ error: 'Informe uma quantidade válida maior que zero.' });

    // Validações obrigatórias
    if (tipo === 'ENTRADA_TRANSFERENCIA' && !unidadeOrigem) {
      return res.status(400).json({ error: 'Em caso de entrada por transferência, a Unidade de Origem é obrigatória.' });
    }
    if (tipo === 'SAIDA_TRANSFERENCIA' && !unidadeDestino) {
      return res.status(400).json({ error: 'Em caso de saída por transferência, a Unidade de Destino é obrigatória.' });
    }

    const dt = data || new Date().toISOString().split('T')[0];
    const origDest = tipo === 'ENTRADA_TRANSFERENCIA'
      ? unidadeOrigem
      : (tipo === 'SAIDA_TRANSFERENCIA' ? unidadeDestino : (unidadeDestino || unidadeOrigem || null));

    let observacaoFinal = obs || '';
    if (motivoMorte) {
      observacaoFinal = `Causa: ${motivoMorte}${observacaoFinal ? ' | ' + observacaoFinal : ''}`;
    }

    const newMov = {
      id: `mov_gado_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      lote: lote || null,
      baia: baia || null,
      data: dt,
      pedido: null,
      tipo: tipo,
      quantidade: qtdNum,
      categoria: sexo === 'M' ? 'Macho' : 'Fêmea',
      peso_origem: null,
      peso: peso ? Number(peso) : null,
      preco_arroba: precoArroba ? Number(precoArroba) : null,
      valor_cabeca: peso && precoArroba ? Number(((peso / 30) * precoArroba).toFixed(2)) : null,
      valor_total: valorTotal ? Number(valorTotal) : null,
      origem_destino: origDest,
      obs: observacaoFinal || null,
      created_at: new Date().toISOString()
    };

    // Salvar no Supabase
    if (isSupabaseConfigured && supabaseAdmin) {
      try {
        const { error } = await supabaseAdmin.from('movimentacoes').insert([newMov]);
        if (error) console.error('Erro ao salvar movimentação no Supabase:', error);
      } catch (e) {
        console.warn('Falha Supabase movimentacoes:', e.message);
      }
    }

    // Salvar no fallback local db.json
    const db = getDb();
    if (!db.movimentacoes) db.movimentacoes = [];
    db.movimentacoes.unshift(newMov);
    db.lastUpdate = new Date().toISOString();
    saveDb(db);

    res.json({ success: true, movimentacao: newMov });
  } catch (err) {
    res.status(500).json({ error: 'Falha ao registrar movimentação de gado: ' + err.message });
  }
});

// Excluir movimentação de gado
app.delete('/api/gado/movimentacoes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (isSupabaseConfigured && supabaseAdmin) {
      await supabaseAdmin.from('movimentacoes').delete().eq('id', id);
    }
    const db = getDb();
    if (db.movimentacoes) {
      db.movimentacoes = db.movimentacoes.filter(m => m.id !== id);
      db.lastUpdate = new Date().toISOString();
      saveDb(db);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Falha ao excluir movimentação: ' + err.message });
  }
});

// -------------------------------------------------------------
// 8. EXPORTAÇÕES (EXCEL XLSX)
// -------------------------------------------------------------
app.get('/api/export/excel', async (req, res) => {
  const { tipo, dataInicio, dataFim } = req.query;
  const wb = XLSX.utils.book_new();

  if (tipo === 'movimentacoes') {
    let movs = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      try {
        let q = supabaseAdmin.from('movimentacoes').select('*').order('data', { ascending: false });
        if (dataInicio) q = q.gte('data', dataInicio);
        if (dataFim) q = q.lte('data', dataFim);
        const { data } = await q;
        if (data && data.length > 0) movs = data;
      } catch (e) {}
    }
    if (movs.length === 0) {
      const db = getDb();
      movs = db.movimentacoes || [];
      if (dataInicio) movs = movs.filter(m => m.data >= dataInicio);
      if (dataFim) movs = movs.filter(m => m.data <= dataFim);
    }

    movs = movs.filter(m => !String(m.tipo || '').startsWith('SYS_') && !String(m.id || '').startsWith('sys_'));

    const dataRows = movs.map(m => ({
      'Lote': m.lote,
      'Baia': m.baia,
      'Data': m.data,
      'Tipo de Movimento': m.tipo,
      'Quantidade (Cab)': m.quantidade,
      'Categoria': m.categoria,
      'Peso (kg)': m.peso,
      'Preço R$/@': m.preco_arroba || m.precoArroba,
      'Valor Total (R$)': m.valor_total || m.valorTotal,
      'Origem / Destino': m.origem_destino || m.origemDestino,
      'Observações': m.obs
    }));

    const ws = XLSX.utils.json_to_sheet(dataRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Movimentações');
  } else {
    let baias = [];
    if (isSupabaseConfigured && supabaseAdmin) {
      try {
        const { data } = await supabaseAdmin.from('baias').select('*');
        if (data && data.length > 0) baias = data.map(rowToBaia);
      } catch (e) {}
    }
    if (baias.length === 0) {
      const db = getDb();
      baias = db.baias || [];
    }

    const dataRows = baias.map(b => ({
      'Baia': b.baia,
      'Lote': b.lote,
      'Raça': b.raca,
      'Categoria': b.categoria,
      'Nº Animais': b.qtdAnimais,
      'Data Entrada': b.dataEntrada,
      'Peso Entrada (kg)': b.pesoEntrada,
      'Dieta Atual': b.dieta,
      'Dias Confinamento': b.diasConfin,
      'Consumo MO': b.consumoMO,
      'GPD (kg/dia)': b.gpd,
      'Peso Abate Previsto (kg)': b.pesoAbatePrev,
      'Peso Estimado Hoje (kg)': b.pesoEstimadoHoje,
      'Previsão Embarque': b.dataEstimadaEmbarque,
      'Observações': b.obs
    }));

    const ws = XLSX.utils.json_to_sheet(dataRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Rebanho Atual');
  }

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename=relatorio_${tipo || 'rebanho'}_${Date.now()}.xlsx`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

// -------------------------------------------------------------
// 9. MÓDULO DE ESCALA DE TRABALHO 5x2 (CLT - FOLGA FIXA + DOMINGOS)
// -------------------------------------------------------------
const ESCALA_SYS_ID = 'sys_escala_trabalho_v1';
const ESCALA_BASE_ID = 'esc_base_pecuaria_2026_12_21';
const DEFAULT_ESCALA_FUNCOES = [
  'Pecuária',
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

function buildEscalaBaseInicialPecuaria() {
  // Quadro Base Pré-Existente: 21/12/2026 a 03/01/2027 (2 semanas completas - Escala 5x2)
  const datas = [
    { data: '2026-12-21', diaSemana: 1, mesAno: '2026-12' },
    { data: '2026-12-22', diaSemana: 2, mesAno: '2026-12' },
    { data: '2026-12-23', diaSemana: 3, mesAno: '2026-12' },
    { data: '2026-12-24', diaSemana: 4, mesAno: '2026-12' },
    { data: '2026-12-25', diaSemana: 5, mesAno: '2026-12' },
    { data: '2026-12-26', diaSemana: 6, mesAno: '2026-12' },
    { data: '2026-12-27', diaSemana: 0, mesAno: '2026-12' },
    { data: '2026-12-28', diaSemana: 1, mesAno: '2026-12' },
    { data: '2026-12-29', diaSemana: 2, mesAno: '2026-12' },
    { data: '2026-12-30', diaSemana: 3, mesAno: '2026-12' },
    { data: '2026-12-31', diaSemana: 4, mesAno: '2026-12' },
    { data: '2027-01-01', diaSemana: 5, mesAno: '2027-01' },
    { data: '2027-01-02', diaSemana: 6, mesAno: '2027-01' },
    { data: '2027-01-03', diaSemana: 0, mesAno: '2027-01' }
  ];

  // Transcrição exata do Quadro de Horário de Trabalho · Confinamento · Escala 5x2 (21/12/2026 a 03/01/2027)
  const baseRows = [
    { id: 'col_02448', chapa: '02448', nome: 'NILSON GOMES DA CONCEICAO', funcao: 'Pecuária', seq: 'TTTTFFTTFTTTTF', fixaSug: 2 },
    { id: 'col_02449', chapa: '02449', nome: 'GEISON VIEIRA FERREIRA', funcao: 'Pecuária', seq: 'FTTTTTFTTTFFTT', fixaSug: 1 },
    { id: 'col_02438', chapa: '02438', nome: 'REGIVALDO DA SILVA OLIVEIRA', funcao: 'Pecuária', seq: 'TTTTFTFFTTTTFT', fixaSug: 1 },
    { id: 'col_02133', chapa: '02133', nome: 'GEOVANE CONCEICAO DE LEMOS', funcao: 'Pecuária', seq: 'TTTFFTTTTTFTTF', fixaSug: 4 },
    { id: 'col_02065', chapa: '02065', nome: 'ANTONIO PEDRO FERREIRA COSTA', funcao: 'Pecuária', seq: 'FTTTTTFTFTTFTT', fixaSug: 2 },
    { id: 'col_02564', chapa: '02564', nome: 'ANTONIO CARLOS DE MORAIS SILVA', funcao: 'Pecuária', seq: 'TFTTFTTTTFTTTF', fixaSug: 3 },
    { id: 'col_02212', chapa: '02212', nome: 'PAULO FERREIRA DE ABREU', funcao: 'Pecuária', seq: 'TTTFFTTTTTFTTF', fixaSug: 4 },
    { id: 'col_02544', chapa: '02544', nome: 'DHEYMISON DE OLIVEIRA BARBOSA', funcao: 'Pecuária', seq: 'TTFTTTFTFTTFTT', fixaSug: 3 },
    { id: 'col_02585', chapa: '02585', nome: 'ERINEUDE OLIVEIRA', funcao: 'Pecuária', seq: 'TTTTTFFTTTTFFT', fixaSug: 6 }
  ];

  const colaboradores = baseRows.map(r => ({
    id: r.id,
    chapa: r.chapa,
    nome: r.nome,
    funcao: r.funcao,
    folgaFixaPreferencial: 'auto',
    regraDomingo: 'padrao',
    cobertoPorId: ''
  }));

  const fmtBR = iso => {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };

  const stats = {};
  baseRows.forEach(r => {
    stats[r.id] = { consec: 0, maxConsec: 0, fixas: 0, doms: 0, datasDom: [] };
  });

  const dias = datas.map((d, idx) => {
    const statusPorColaborador = {};
    const folgas = [];

    baseRows.forEach(r => {
      const ch = r.seq[idx];
      const st = stats[r.id];
      if (ch === 'F') {
        const tipo = d.diaSemana === 0 ? 'FOLGA_DOMINGO' : 'FOLGA_FIXA';
        statusPorColaborador[r.id] = { tipo, cobrindoNomes: [], conflito: null };
        st.consec = 0;
        if (tipo === 'FOLGA_DOMINGO') {
          st.doms++;
          st.datasDom.push(fmtBR(d.data));
        } else {
          st.fixas++;
        }
        folgas.push({
          colId: r.id,
          nome: r.nome,
          funcao: r.funcao,
          tipo,
          cobertoPorId: null,
          cobertoPorNome: null,
          conflito: null
        });
      } else {
        statusPorColaborador[r.id] = { tipo: 'TRABALHO', cobrindoNomes: [], conflito: null };
        st.consec++;
        if (st.consec > st.maxConsec) st.maxConsec = st.consec;
      }
    });

    return {
      data: d.data,
      diaSemana: d.diaSemana,
      mesAno: d.mesAno,
      statusPorColaborador,
      folgas
    };
  });

  let maxConsecGlobal = 0;
  let totalDoms = 0;
  const resumoColaboradores = baseRows.map(r => {
    const st = stats[r.id];
    if (st.maxConsec > maxConsecGlobal) maxConsecGlobal = st.maxConsec;
    totalDoms += st.doms;
    return {
      id: r.id,
      chapa: r.chapa,
      nome: r.nome,
      funcao: r.funcao,
      regraDomingo: 'padrao',
      metaDomingosMes: 2,
      folgaFixaDia: r.fixaSug,
      cobertoPorId: null,
      cobertoPorNome: null,
      cobreNomes: [],
      totalFolgasFixas: st.fixas,
      totalDomingosFolga: st.doms,
      datasDomingos: st.datasDom,
      maxDiasConsecutivos: st.maxConsec,
      cumpreDomingoMinimo: true
    };
  });

  const escalaBase = {
    id: ESCALA_BASE_ID,
    titulo: 'Quadro Base Pecuária 5x2 (21/12/2026 a 03/01/2027)',
    isBasePreexistente: true,
    dataInicio: '2026-12-21',
    dataFim: '2027-01-03',
    labelPeriodo: '2 Semanas (Escalas Base)',
    domingosPorMesConfig: 2,
    totalDias: 14,
    criadoEm: '2026-12-21T08:00:00.000Z',
    criadoPor: 'Base Oficial Confinamento',
    auditoria: {
      maxDiasConsecutivos: maxConsecGlobal,
      conformeOJ410: maxConsecGlobal <= 6,
      todosCumpremDomingo: true,
      totalDomingosDistribuido: totalDoms,
      totalConflitosCobertura: 0,
      conformeTotal: true,
      alertas: []
    },
    resumoColaboradores,
    dias
  };

  return { colaboradores, escalaBase };
}

async function loadEscalaStore() {
  let store = null;
  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { data, error } = await supabaseAdmin
        .from('movimentacoes')
        .select('obs')
        .eq('id', ESCALA_SYS_ID)
        .maybeSingle();
      if (!error && data && data.obs) {
        store = JSON.parse(data.obs);
      }
    } catch (e) {
      console.warn('Erro ao ler escala do Supabase:', e.message);
    }
  }

  if (!store) {
    const db = getDb();
    store = db.escalaTrabalho || { colaboradores: [], escalasSalvas: [], funcoes: [...DEFAULT_ESCALA_FUNCOES] };
  }

  if (!Array.isArray(store.colaboradores)) store.colaboradores = [];
  if (!Array.isArray(store.escalasSalvas)) store.escalasSalvas = [];
  if (!Array.isArray(store.funcoes) || store.funcoes.length === 0) {
    store.funcoes = [...DEFAULT_ESCALA_FUNCOES];
  } else if (!store.funcoes.some(f => String(f).toLowerCase() === 'pecuária')) {
    store.funcoes.unshift('Pecuária');
  }

  // Garantir que as duas escalas base pré-existentes (21/12/2026 a 03/01/2027) e seus colaboradores estejam presentes
  if (!store.baseInicialRemovida) {
    const { colaboradores: baseCols, escalaBase } = buildEscalaBaseInicialPecuaria();
    let changed = false;

    if (!store.escalasSalvas.some(e => e.id === ESCALA_BASE_ID)) {
      store.escalasSalvas.push(escalaBase);
      changed = true;
    }

    // Se ainda não há colaboradores cadastrados, carrega os 9 da escala base automaticamente
    const nomesPreenchidos = store.colaboradores.filter(c => c && c.nome && c.nome.trim());
    if (nomesPreenchidos.length === 0) {
      store.colaboradores = baseCols;
      changed = true;
    } else {
      // Faz merge apenas dos colaboradores da base que ainda não existem por nome/chapa
      const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      baseCols.forEach(bc => {
        const existe = store.colaboradores.some(c =>
          (c.chapa && bc.chapa && String(c.chapa).trim() === String(bc.chapa).trim()) ||
          norm(c.nome) === norm(bc.nome)
        );
        if (!existe) {
          store.colaboradores.push(bc);
          changed = true;
        }
      });
    }

    if (changed) {
      await saveEscalaStore(store);
    }
  }

  return store;
}

async function saveEscalaStore(store) {
  const payload = {
    colaboradores: Array.isArray(store.colaboradores) ? store.colaboradores : [],
    escalasSalvas: Array.isArray(store.escalasSalvas) ? store.escalasSalvas : [],
    funcoes: Array.isArray(store.funcoes) && store.funcoes.length > 0 ? store.funcoes : [...DEFAULT_ESCALA_FUNCOES],
    baseInicialRemovida: Boolean(store.baseInicialRemovida),
    updatedAt: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabaseAdmin) {
    try {
      const { error } = await supabaseAdmin.from('movimentacoes').upsert([{
        id: ESCALA_SYS_ID,
        lote: 'SISTEMA',
        baia: 'ESCALA',
        data: '2000-01-01',
        pedido: null,
        tipo: 'SYS_ESCALA_CONFIG',
        quantidade: 0,
        categoria: 'SISTEMA',
        obs: JSON.stringify(payload),
        created_at: new Date().toISOString()
      }], { onConflict: 'id' });
      if (error) console.warn('Erro upsert escala no Supabase:', error.message);
    } catch (e) {
      console.warn('Falha ao salvar escala no Supabase:', e.message);
    }
  }

  try {
    const db = getDb();
    db.escalaTrabalho = payload;
    db.lastUpdate = new Date().toISOString();
    saveDb(db);
  } catch (e) {
    console.warn('Erro ao salvar escala no db.json:', e.message);
  }

  return payload;
}

app.get('/api/escala/dados', async (req, res) => {
  try {
    const store = await loadEscalaStore();
    res.json(store);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao carregar dados de escala: ' + err.message });
  }
});

app.post('/api/escala/colaboradores', async (req, res) => {
  try {
    const { colaboradores, funcoes } = req.body;
    if (!Array.isArray(colaboradores)) {
      return res.status(400).json({ error: 'Lista de colaboradores inválida.' });
    }
    const store = await loadEscalaStore();
    store.colaboradores = colaboradores;
    if (Array.isArray(funcoes) && funcoes.length > 0) {
      store.funcoes = funcoes;
    }
    const saved = await saveEscalaStore(store);
    res.json({ success: true, colaboradores: saved.colaboradores, funcoes: saved.funcoes });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar colaboradores: ' + err.message });
  }
});

app.post('/api/escala/funcoes', async (req, res) => {
  try {
    const { funcoes } = req.body;
    if (!Array.isArray(funcoes)) {
      return res.status(400).json({ error: 'Lista de funções/cargos inválida.' });
    }
    const limpas = [...new Set(funcoes.map(f => String(f || '').trim()).filter(Boolean))];
    const store = await loadEscalaStore();
    store.funcoes = limpas.length > 0 ? limpas : [...DEFAULT_ESCALA_FUNCOES];
    const saved = await saveEscalaStore(store);
    res.json({ success: true, funcoes: saved.funcoes });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar funções/cargos: ' + err.message });
  }
});

app.post('/api/escala/salvar', async (req, res) => {
  try {
    const { escala, colaboradores } = req.body;
    if (!escala || !escala.id) {
      return res.status(400).json({ error: 'Dados da escala inválidos.' });
    }
    const store = await loadEscalaStore();
    if (Array.isArray(colaboradores)) {
      store.colaboradores = colaboradores;
    }
    const idx = store.escalasSalvas.findIndex(e => e.id === escala.id);
    if (idx >= 0) {
      store.escalasSalvas[idx] = escala;
    } else {
      store.escalasSalvas.unshift(escala);
    }
    // Limitar histórico a 30 escalas mais recentes para manter payload leve
    if (store.escalasSalvas.length > 30) {
      store.escalasSalvas = store.escalasSalvas.slice(0, 30);
    }
    const saved = await saveEscalaStore(store);
    res.json({ success: true, escala, escalasSalvas: saved.escalasSalvas });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao salvar escala: ' + err.message });
  }
});

app.delete('/api/escala/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const store = await loadEscalaStore();
    if (id === ESCALA_BASE_ID) {
      store.baseInicialRemovida = true;
    }
    store.escalasSalvas = store.escalasSalvas.filter(e => e.id !== id);
    const saved = await saveEscalaStore(store);
    res.json({ success: true, escalasSalvas: saved.escalasSalvas });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao excluir escala: ' + err.message });
  }
});

app.post('/api/escala/export/excel', (req, res) => {
  try {
    const { escala } = req.body;
    if (!escala || !Array.isArray(escala.dias) || !Array.isArray(escala.resumoColaboradores)) {
      return res.status(400).json({ error: 'Escala inválida para exportação.' });
    }

    const wb = XLSX.utils.book_new();
    const diasSemanaNomes = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
    const diasCurto = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

    // Aba 1: Resumo da Equipe e Conformidade Escala 5x2 / CLT
    const resumoRows = escala.resumoColaboradores.map(r => ({
      'Colaborador': r.nome,
      'Função': r.funcao,
      'Folga Fixa Semanal': diasSemanaNomes[r.folgaFixaDia] || '-',
      'Coberto Por': r.cobertoPorNome || 'Sem substituto',
      'Cobre Folga De': (r.cobreNomes && r.cobreNomes.length > 0) ? r.cobreNomes.join(', ') : '-',
      'Total Folgas Fixas': r.totalFolgasFixas || 0,
      'Total Domingos de Folga': r.totalDomingosFolga || 0,
      'Datas dos Domingos': (r.datasDomingos || []).join(', '),
      'Máx. Dias Consecutivos': r.maxDiasConsecutivos || 0,
      'Status Escala 5x2 / CLT': (r.maxDiasConsecutivos <= 6 && r.cumpreDomingoMinimo) ? 'CONFORME 5x2 / CLT' : 'VERIFICAR'
    }));
    const wsResumo = XLSX.utils.json_to_sheet(resumoRows);
    XLSX.utils.book_append_sheet(wb, wsResumo, 'Resumo Equipe 5x2');

    // Agrupar dias por mês para criar uma aba por mês
    const mesesMap = {};
    escala.dias.forEach(d => {
      const ym = d.data.slice(0, 7);
      if (!mesesMap[ym]) mesesMap[ym] = [];
      mesesMap[ym].push(d);
    });

    Object.keys(mesesMap).sort().forEach(ym => {
      const diasMes = mesesMap[ym];
      const [ano, mes] = ym.split('-');
      const sheetName = `Escala ${mes}-${ano}`.slice(0, 31);

      const rows = escala.resumoColaboradores.map(col => {
        const row = {
          'Colaborador': col.nome,
          'Função': col.funcao,
          'Folga Fixa': diasCurto[col.folgaFixaDia] || '-'
        };
        diasMes.forEach(d => {
          const [, , dd] = d.data.split('-');
          const header = `${dd}/${mes} (${diasCurto[d.diaSemana]})`;
          const cell = d.statusPorColaborador && d.statusPorColaborador[col.id];
          if (!cell) {
            row[header] = 'T';
          } else if (cell.tipo === 'FOLGA_DOMINGO' || cell.tipo === 'FOLGA_FIXA') {
            row[header] = 'F';
          } else {
            row[header] = 'T';
          }
        });
        return row;
      });

      const wsMes = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, wsMes, sheetName);
    });

    // Aba final: Mapa Diário de Folgas e Coberturas
    const cobRows = [];
    escala.dias.forEach(d => {
      const [yyyy, mm, dd] = d.data.split('-');
      const dataFmt = `${dd}/${mm}/${yyyy}`;
      const folgasDia = (d.folgas || []);
      if (folgasDia.length === 0) {
        cobRows.push({
          'Data': dataFmt,
          'Dia da Semana': diasSemanaNomes[d.diaSemana],
          'Colaborador em Folga': 'Equipe Completa',
          'Função': '-',
          'Tipo de Folga': '-',
          'Coberto Por': '-',
          'Status Cobertura': 'OK'
        });
      } else {
        folgasDia.forEach(f => {
          cobRows.push({
            'Data': dataFmt,
            'Dia da Semana': diasSemanaNomes[d.diaSemana],
            'Colaborador em Folga': f.nome,
            'Função': f.funcao,
            'Tipo de Folga': f.tipo === 'FOLGA_DOMINGO' ? 'Domingo (CLT)' : 'Folga Fixa Semanal',
            'Coberto Por': f.cobertoPorNome || 'Sem substituto',
            'Status Cobertura': f.conflito ? `CONFLITO: ${f.conflito}` : 'OK'
          });
        });
      }
    });
    const wsCob = XLSX.utils.json_to_sheet(cobRows);
    XLSX.utils.book_append_sheet(wb, wsCob, 'Coberturas Diárias');

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const safeName = String(escala.titulo || 'escala_trabalho').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename=${safeName}.xlsx`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: 'Falha ao exportar Excel da escala: ' + err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Gestão de Dados de Confinamento rodando em http://localhost:${PORT}`);
  console.log(`Supabase Conectado: ${isSupabaseConfigured ? 'SIM' : 'NÃO (armazenamento local)'}`);
});
