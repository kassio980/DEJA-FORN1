const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionsBitField,
  REST,
  Routes,
  AttachmentBuilder
} = require('discord.js');
const JsonDatabase = require('./database.js');
const fs = require('fs');
const path = require('path');

// ==================== CONFIGURAÇÃO ====================
// Suporta tanto variáveis de ambiente (Render) quanto arquivo config.json (local)
let config = {};

if (process.env.BOT_TOKEN) {
  config = {
    token: process.env.BOT_TOKEN,
    clientId: process.env.CLIENT_ID || '',
    prefix: process.env.PREFIX || '/'
  };
} else {
  const configPath = path.join(__dirname, 'config.json');
  if (!fs.existsSync(configPath)) {
    console.error('❌ Nenhuma configuração encontrada!');
    console.error('   - No Render: Configure as variáveis de ambiente');
    console.error('   - Local: Crie um config.json baseado no config.example.json');
    process.exit(1);
  }
  config = require(configPath);
}

// ==================== HEALTH CHECK (RENDER) ====================
const http = require('http');
const healthPort = process.env.PORT ? parseInt(process.env.PORT) : null;

if (healthPort) {
  const healthServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      status: 'online', 
      bot: 'Bot de Tickets - DEJA FORN',
      timestamp: new Date().toISOString()
    }));
  });
  
  healthServer.listen(healthPort, () => {
    console.log(`🩺 Health check rodando na porta ${healthPort}`);
  });
}

// ==================== BANCO DE DADOS ====================
const dbDir = path.join(__dirname, 'database');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir);
const db = new JsonDatabase(path.join(dbDir, 'tickets.json'));

db.exec(`
  CREATE TABLE IF NOT EXISTS opcoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    emoji TEXT,
    descricao TEXT,
    categoria_id TEXT,
    mensagem_inicial TEXT,
    ordem INTEGER DEFAULT 0
  );
  
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canal_id TEXT UNIQUE,
    usuario_id TEXT NOT NULL,
    usuario_nome TEXT,
    opcao_id INTEGER,
    opcao_nome TEXT,
    atendente_id TEXT,
    atendente_nome TEXT,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    fechado_em DATETIME,
    ultima_atividade DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'aberto',
    FOREIGN KEY (opcao_id) REFERENCES opcoes(id)
  );
  
  CREATE TABLE IF NOT EXISTS mensagens_ticket (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER,
    usuario_id TEXT,
    usuario_nome TEXT,
    conteudo TEXT,
    tipo TEXT DEFAULT 'mensagem',
    enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id)
  );
  
  CREATE TABLE IF NOT EXISTS config (
    chave TEXT PRIMARY KEY,
    valor TEXT
  );
`);

// Insere opções padrão se não existirem
const opcoesCheck = db.prepare('SELECT COUNT(*) as total FROM opcoes').get();
if (!opcoesCheck || opcoesCheck.total === 0) {
  const opcoesPadrao = [
    { nome: 'Ajuda', emoji: '🆘', descricao: 'Precisa de ajuda?', ordem: 1 },
    { nome: 'Financeiro', emoji: '💰', descricao: 'Atendimento financeiro', ordem: 2 },
    { nome: 'Compras', emoji: '🛒', descricao: 'Dúvidas sobre compras', ordem: 3 },
    { nome: 'Suporte', emoji: '🛠️', descricao: 'Suporte técnico', ordem: 4 },
    { nome: 'Parceria', emoji: '🤝', descricao: 'Propostas de parceria', ordem: 5 },
    { nome: 'Entrega', emoji: '📦', descricao: 'Problemas com entrega', ordem: 6 }
  ];
  
  opcoesPadrao.forEach(op => {
    db.prepare(`
      INSERT INTO opcoes (nome, emoji, descricao, ordem)
      VALUES (?, ?, ?, ?)
    `).run(op.nome, op.emoji, op.descricao, op.ordem);
  });
}

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

// ==================== FUNÇÕES AUXILIARES ====================
function getConfig(chave, padrao = null) {
  const row = db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave);
  return row ? row.valor : padrao;
}

function setConfig(chave, valor) {
  db.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)').run(chave, valor);
}

function getOpcoes() {
  return db.prepare('SELECT * FROM opcoes ORDER BY ordem ASC').all();
}

function isAdmin(member) {
  return member.permissions.has(PermissionsBitField.Flags.Administrator);
}

function isEquipe(member) {
  const equipeRoleId = getConfig('equipeRoleId');
  if (!equipeRoleId) return isAdmin(member);
  return member.roles.cache.has(equipeRoleId) || isAdmin(member);
}

// ==================== REGISTRAR COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  
  const comandos = [
    {
      name: 'tickets',
      description: 'Painel administrativo de tickets',
      options: [
        {
          name: 'config',
          type: 1,
          description: 'Abrir painel de configuração de tickets'
        }
      ]
    }
  ];
  
  try {
    console.log('🔄 Registrando comandos...');
    await rest.put(
      Routes.applicationCommands(config.clientId),
      { body: comandos }
    );
    console.log('✅ Comandos registrados!');
  } catch (error) {
    console.error('Erro ao registrar comandos:', error);
  }
}

// ==================== EVENTO READY ====================
client.on('ready', async () => {
  console.log(`✅ Bot de Tickets conectado como ${client.user.tag}`);
  await registrarComandos();
  
  // Verifica fechamento por inatividade a cada minuto
  setInterval(verificarInatividade, 60000);
});

// ==================== VERIFICAR INATIVIDADE ====================
async function verificarInatividade() {
  const inatividadeMinutos = parseInt(getConfig('inatividadeMinutos', '0'));
  if (inatividadeMinutos === 0) return;
  
  const ticketsAbertos = db.prepare(`
    SELECT * FROM tickets 
    WHERE status = 'aberto' 
    AND ultima_atividade < DATETIME('now', ? || ' minutes')
  `).all(`-${inatividadeMinutos}`);
  
  for (const ticket of ticketsAbertos) {
    try {
      const canal = await client.channels.fetch(ticket.canal_id).catch(() => null);
      if (canal) {
        // Envia aviso 5 minutos antes
        const diffMinutos = (Date.now() - new Date(ticket.ultima_atividade).getTime()) / 60000;
        if (diffMinutos >= inatividadeMinutos - 5 && diffMinutos < inatividadeMinutos - 4) {
          await canal.send(`⚠️ **Aviso:** Este ticket será fechado automaticamente em 5 minutos por inatividade.`);
        } else if (diffMinutos >= inatividadeMinutos) {
          await fecharTicket(ticket, canal, 'Inatividade');
        }
      }
    } catch (e) {}
  }
}

// ==================== COMANDO /TICKETS CONFIG ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  if (interaction.commandName === 'tickets' && interaction.options.getSubcommand() === 'config') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Você não tem permissão!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('🎫 PAINEL DE TICKETS - ADMINISTRAÇÃO')
      .setDescription('Configure todo o sistema de tickets:')
      .setFooter({ text: 'Sistema de Tickets Premium V3' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_select_menu')
          .setLabel('📋 Gerenciar Select Menu')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cfg_painel_principal')
          .setLabel('🎨 Painel Principal')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cfg_painel_interno')
          .setLabel('🎟️ Painel do Ticket')
          .setStyle(ButtonStyle.Primary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_equipe')
          .setLabel('👥 Cargo da Equipe')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_destinos')
          .setLabel('📂 Destinos')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_transcript')
          .setLabel('📜 Transcript')
          .setStyle(ButtonStyle.Secondary)
      );
    
    const botoes3 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_geral')
          .setLabel('⚙️ Configurações')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('cfg_atualizar_painel')
          .setLabel('🔄 Atualizar Painel')
          .setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({
      embeds: [embed],
      components: [botoes, botoes2, botoes3],
      ephemeral: true
    });
  }
});

// ==================== HANDLERS DE BOTÕES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  
  const customId = interaction.customId;
  
  // ========== ADMIN: GERENCIAR SELECT MENU ==========
  if (customId === 'cfg_select_menu') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const opcoes = getOpcoes();
    let descricao = '';
    opcoes.forEach((op, idx) => {
      descricao += `${idx + 1}. ${op.emoji || ''} **${op.nome}** - ${op.descricao || 'Sem descrição'}\n`;
    });
    
    const embed = new EmbedBuilder()
      .setColor('#0099FF')
      .setTitle('📋 GERENCIAR SELECT MENU')
      .setDescription(descricao || 'Nenhuma opção cadastrada.');
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('opcao_adicionar')
          .setLabel('➕ Adicionar')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('opcao_editar')
          .setLabel('✏️ Editar')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('opcao_excluir')
          .setLabel('🗑️ Excluir')
          .setStyle(ButtonStyle.Danger)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('opcao_subir')
          .setLabel('⬆️ Subir')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('opcao_descer')
          .setLabel('⬇️ Descer')
          .setStyle(ButtonStyle.Secondary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes, botoes2], ephemeral: true });
  }
  
  // ========== ADICIONAR OPÇÃO ==========
  if (customId === 'opcao_adicionar') {
    const modal = new ModalBuilder()
      .setCustomId('modal_opcao_adicionar')
      .setTitle('➕ Adicionar Opção');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_nome').setLabel('Nome').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_emoji').setLabel('Emoji (ex: 🆘)').setStyle(TextInputStyle.Short).setRequired(false)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_descricao').setLabel('Descrição').setStyle(TextInputStyle.Short).setRequired(true))
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== EDITAR OPÇÃO ==========
  if (customId === 'opcao_editar') {
    const opcoes = getOpcoes();
    if (opcoes.length === 0) return interaction.reply({ content: '❌ Nenhuma opção cadastrada!', ephemeral: true });
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_editar_opcao')
      .setPlaceholder('Selecione a opção para editar')
      .addOptions(opcoes.map(op => ({
        label: op.nome,
        value: op.id.toString(),
        emoji: op.emoji || '📄',
        description: op.descricao?.substring(0, 50) || 'Sem descrição'
      })));
    
    await interaction.reply({ content: 'Selecione a opção:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== EXCLUIR OPÇÃO ==========
  if (customId === 'opcao_excluir') {
    const opcoes = getOpcoes();
    if (opcoes.length === 0) return interaction.reply({ content: '❌ Nenhuma opção cadastrada!', ephemeral: true });
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_excluir_opcao')
      .setPlaceholder('Selecione a opção para excluir')
      .addOptions(opcoes.map(op => ({
        label: op.nome,
        value: op.id.toString(),
        emoji: op.emoji || '📄'
      })));
    
    await interaction.reply({ content: 'Selecione a opção para excluir:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== SUBIR OPÇÃO ==========
  if (customId === 'opcao_subir') {
    const opcoes = getOpcoes();
    if (opcoes.length === 0) return interaction.reply({ content: '❌ Nenhuma opção!', ephemeral: true });
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_subir_opcao')
      .setPlaceholder('Selecione a opção para subir')
      .addOptions(opcoes.map(op => ({
        label: `${op.ordem}. ${op.nome}`,
        value: op.id.toString(),
        emoji: op.emoji || '📄'
      })));
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== DESCER OPÇÃO ==========
  if (customId === 'opcao_descer') {
    const opcoes = getOpcoes();
    if (opcoes.length === 0) return interaction.reply({ content: '❌ Nenhuma opção!', ephemeral: true });
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_descer_opcao')
      .setPlaceholder('Selecione a opção para descer')
      .addOptions(opcoes.map(op => ({
        label: `${op.ordem}. ${op.nome}`,
        value: op.id.toString(),
        emoji: op.emoji || '📄'
      })));
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== PAINEL PRINCIPAL ==========
  if (customId === 'cfg_painel_principal') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('🎨 PERSONALIZAR PAINEL PRINCIPAL')
      .setDescription('Personalize a aparência do painel de tickets:');
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pp_titulo').setLabel('📌 Título').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('pp_descricao').setLabel('📝 Descrição').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('pp_cor').setLabel('🎨 Cor').setStyle(ButtonStyle.Primary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pp_banner').setLabel('🖼️ Banner/GIF').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('pp_thumbnail').setLabel('🖼️ Thumbnail').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('pp_rodape').setLabel('📝 Rodapé').setStyle(ButtonStyle.Secondary)
      );
    
    const botoes3 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pp_placeholder').setLabel('📋 Placeholder').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('pp_enviar_canal').setLabel('📤 Enviar Painel').setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes, botoes2, botoes3], ephemeral: true });
  }
  
  // ========== PAINEL INTERNO ==========
  if (customId === 'cfg_painel_interno') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('🎟️ PERSONALIZAR PAINEL DO TICKET')
      .setDescription('Personalize a mensagem que aparece dentro dos tickets:');
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pi_titulo').setLabel('📌 Título').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('pi_descricao').setLabel('📝 Descrição').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('pi_cor').setLabel('🎨 Cor').setStyle(ButtonStyle.Primary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pi_banner').setLabel('🖼️ Banner/GIF').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('pi_thumbnail').setLabel('🖼️ Thumbnail').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('pi_rodape').setLabel('📝 Rodapé').setStyle(ButtonStyle.Secondary)
      );
    
    const botoes3 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('pi_nome_ticket').setLabel('✏️ Nome do Canal').setStyle(ButtonStyle.Secondary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes, botoes2, botoes3], ephemeral: true });
  }
  
  // ========== CARGO DA EQUIPE ==========
  if (customId === 'cfg_equipe') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const cargos = interaction.guild.roles.cache.filter(r => !r.managed && r.id !== interaction.guild.id);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_equipe_role')
      .setPlaceholder('Selecione o cargo da equipe')
      .addOptions(cargos.first(25).map(r => ({
        label: r.name,
        value: r.id,
        emoji: '👥'
      })));
    
    await interaction.reply({ content: 'Selecione o cargo responsável pelos tickets:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== DESTINOS ==========
  if (customId === 'cfg_destinos') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const opcoes = getOpcoes();
    if (opcoes.length === 0) return interaction.reply({ content: '❌ Nenhuma opção cadastrada!', ephemeral: true });
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_destino_opcao')
      .setPlaceholder('Selecione a opção para configurar destino')
      .addOptions(opcoes.map(op => ({
        label: op.nome,
        value: op.id.toString(),
        emoji: op.emoji || '📄'
      })));
    
    await interaction.reply({ content: 'Selecione qual opção deseja configurar o destino:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== TRANSCRIPT ==========
  if (customId === 'cfg_transcript') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const transcriptAtivo = getConfig('transcriptAtivo', '1') === '1';
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('📜 CONFIGURAÇÃO DO TRANSCRIPT')
      .setDescription(`Transcript automático: **${transcriptAtivo ? '✅ Ativado' : '❌ Desativado'}**`);
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('transcript_toggle').setLabel(transcriptAtivo ? '❌ Desativar' : '✅ Ativar').setStyle(transcriptAtivo ? ButtonStyle.Danger : ButtonStyle.Success),
        new ButtonBuilder().setCustomId('transcript_editar').setLabel('✏️ Editar Mensagem').setStyle(ButtonStyle.Primary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== TOGGLE TRANSCRIPT ==========
  if (customId === 'transcript_toggle') {
    const atual = getConfig('transcriptAtivo', '1');
    const novo = atual === '1' ? '0' : '1';
    setConfig('transcriptAtivo', novo);
    await interaction.reply({ content: `✅ Transcript ${novo === '1' ? 'ativado' : 'desativado'}!`, ephemeral: true });
  }
  
  // ========== EDITAR MENSAGEM TRANSCRIPT ==========
  if (customId === 'transcript_editar') {
    const modal = new ModalBuilder()
      .setCustomId('modal_transcript_editar')
      .setTitle('📜 Editar Mensagem do Transcript');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tr_titulo').setLabel('Título').setStyle(TextInputStyle.Short).setRequired(true).setValue(getConfig('transcriptTitulo') || '📜 Transcript do seu atendimento')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tr_descricao').setLabel('Descrição (variáveis: {user}, {ticket}, {tipo})').setStyle(TextInputStyle.Paragraph).setRequired(true).setValue(getConfig('transcriptDescricao') || 'Olá {user}, seu atendimento foi encerrado. Abaixo está o registro completo da conversa.')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tr_cor').setLabel('Cor HEX').setStyle(TextInputStyle.Short).setRequired(false).setValue(getConfig('transcriptCor') || '#0099FF')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tr_banner').setLabel('URL Banner/GIF (opcional)').setStyle(TextInputStyle.Short).setRequired(false).setValue(getConfig('transcriptBanner') || ''))
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== CONFIGURAÇÕES GERAIS ==========
  if (customId === 'cfg_geral') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const limiteTickets = getConfig('limiteTickets', '1');
    const inatividade = getConfig('inatividadeMinutos', '0');
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('⚙️ CONFIGURAÇÕES GERAIS')
      .addFields(
        { name: '🔢 Limite de tickets por usuário', value: limiteTickets === '0' ? 'Ilimitado' : `${limiteTickets} ticket(s)`, inline: true },
        { name: '⏱️ Fechamento por inatividade', value: inatividade === '0' ? 'Desativado' : `${inatividade} minutos`, inline: true }
      );
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('cfg_limite_tickets').setLabel('🔢 Limite Tickets').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('cfg_inatividade').setLabel('⏱️ Inatividade').setStyle(ButtonStyle.Primary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== LIMITE TICKETS ==========
  if (customId === 'cfg_limite_tickets') {
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_limite_tickets')
      .setPlaceholder('Selecione o limite')
      .addOptions([
        { label: '1 ticket', value: '1', emoji: '1️⃣' },
        { label: '2 tickets', value: '2', emoji: '2️⃣' },
        { label: '3 tickets', value: '3', emoji: '3️⃣' },
        { label: 'Ilimitado', value: '0', emoji: '♾️' }
      ]);
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== INATIVIDADE ==========
  if (customId === 'cfg_inatividade') {
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_inatividade')
      .setPlaceholder('Selecione o tempo')
      .addOptions([
        { label: 'Desativado', value: '0', emoji: '🚫' },
        { label: '30 minutos', value: '30', emoji: '⏱️' },
        { label: '1 hora', value: '60', emoji: '⏱️' },
        { label: '6 horas', value: '360', emoji: '⏱️' },
        { label: '12 horas', value: '720', emoji: '⏱️' },
        { label: '24 horas', value: '1440', emoji: '⏱️' }
      ]);
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== ATUALIZAR PAINEL ==========
  if (customId === 'cfg_atualizar_painel') {
    if (!isAdmin(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    
    const painelCanalId = getConfig('painelCanalId');
    const painelMensagemId = getConfig('painelMensagemId');
    
    if (!painelCanalId || !painelMensagemId) {
      return interaction.reply({ content: '❌ Nenhum painel enviado ainda! Use "Enviar Painel" primeiro.', ephemeral: true });
    }
    
    try {
      const canal = await interaction.guild.channels.fetch(painelCanalId);
      const mensagem = await canal.messages.fetch(painelMensagemId);
      
      const { embed, row } = await construirPainelPrincipal(interaction.guild);
      await mensagem.edit({ embeds: [embed], components: [row] });
      
      await interaction.reply({ content: '✅ Painel atualizado com sucesso!', ephemeral: true });
    } catch (error) {
      await interaction.reply({ content: '❌ Erro ao atualizar painel!', ephemeral: true });
    }
  }
  
  // ========== BOTÕES PAINEL PRINCIPAL ==========
  ['pp_titulo', 'pp_descricao', 'pp_cor', 'pp_banner', 'pp_thumbnail', 'pp_rodape', 'pp_placeholder'].forEach(btn => {
    if (customId === btn) {
      const campos = {
        'pp_titulo': { chave: 'ppTitulo', label: 'Título do Painel', padrao: '🎫 Central de Atendimento', estilo: TextInputStyle.Short },
        'pp_descricao': { chave: 'ppDescricao', label: 'Descrição', padrao: 'Selecione abaixo o tipo de atendimento que deseja abrir.', estilo: TextInputStyle.Paragraph },
        'pp_cor': { chave: 'ppCor', label: 'Cor em HEX (ex: #0099FF)', padrao: '#0099FF', estilo: TextInputStyle.Short },
        'pp_banner': { chave: 'ppBanner', label: 'URL do Banner/GIF (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pp_thumbnail': { chave: 'ppThumbnail', label: 'URL da Thumbnail (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pp_rodape': { chave: 'ppRodape', label: 'Texto do Rodapé (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pp_placeholder': { chave: 'ppPlaceholder', label: 'Texto do Placeholder', padrao: 'Selecione o tipo de atendimento...', estilo: TextInputStyle.Short }
      };
      
      const cfg = campos[btn];
      const modal = new ModalBuilder().setCustomId(`modal_${btn}`).setTitle(cfg.label);
      const input = new TextInputBuilder().setCustomId('valor').setLabel(cfg.label).setStyle(cfg.estilo).setRequired(btn !== 'pp_banner' && btn !== 'pp_thumbnail' && btn !== 'pp_rodape').setValue(getConfig(cfg.chave, cfg.padrao));
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      interaction.showModal(modal);
    }
  });
  
  // ========== ENVIAR PAINEL PARA CANAL ==========
  if (customId === 'pp_enviar_canal') {
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_enviar_painel')
      .setPlaceholder('Selecione o canal para enviar o painel')
      .addOptions(canais.first(25).map(c => ({ label: c.name, value: c.id, emoji: '📤' })));
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== BOTÕES PAINEL INTERNO ==========
  ['pi_titulo', 'pi_descricao', 'pi_cor', 'pi_banner', 'pi_thumbnail', 'pi_rodape', 'pi_nome_ticket'].forEach(btn => {
    if (customId === btn) {
      const campos = {
        'pi_titulo': { chave: 'piTitulo', label: 'Título do Painel Interno', padrao: '🎫 Atendimento iniciado', estilo: TextInputStyle.Short },
        'pi_descricao': { chave: 'piDescricao', label: 'Descrição (variáveis: {user}, {username}, {ticket}, {tipo}, {server})', padrao: 'Olá {user}, seu atendimento foi criado com sucesso.\nAguarde um membro da equipe responder.', estilo: TextInputStyle.Paragraph },
        'pi_cor': { chave: 'piCor', label: 'Cor em HEX', padrao: '#00FF00', estilo: TextInputStyle.Short },
        'pi_banner': { chave: 'piBanner', label: 'URL Banner/GIF (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pi_thumbnail': { chave: 'piThumbnail', label: 'URL Thumbnail (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pi_rodape': { chave: 'piRodape', label: 'Rodapé (vazio = remover)', padrao: '', estilo: TextInputStyle.Short },
        'pi_nome_ticket': { chave: 'piNomeTicket', label: 'Formato: {username}, {userid}, {tipo}', padrao: '🎫・{tipo}-{username}', estilo: TextInputStyle.Short }
      };
      
      const cfg = campos[btn];
      const modal = new ModalBuilder().setCustomId(`modal_${btn}`).setTitle(cfg.label);
      const input = new TextInputBuilder().setCustomId('valor').setLabel(cfg.label).setStyle(cfg.estilo).setRequired(btn !== 'pi_banner' && btn !== 'pi_thumbnail' && btn !== 'pi_rodape').setValue(getConfig(cfg.chave, cfg.padrao));
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      interaction.showModal(modal);
    }
  });
  
  // ==================== BOTÕES DENTRO DO TICKET ====================
  
  // ========== FECHAR TICKET ==========
  if (customId === 'ticket_fechar') {
    const ticket = db.prepare('SELECT * FROM tickets WHERE canal_id = ? AND status = ?').get(interaction.channel.id, 'aberto');
    if (!ticket) return interaction.reply({ content: '❌ Ticket não encontrado!', ephemeral: true });
    
    if (!isEquipe(interaction.member) && ticket.usuario_id !== interaction.user.id) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#FF0000')
      .setTitle('⚠️ Confirmar Fechamento')
      .setDescription('Deseja realmente fechar este ticket?\nAo confirmar, o atendimento será encerrado e o transcript será gerado automaticamente.');
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('confirmar_fechar').setLabel('✅ Confirmar').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('cancelar_fechar').setLabel('❌ Cancelar').setStyle(ButtonStyle.Danger)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== CONFIRMAR FECHAR ==========
  if (customId === 'confirmar_fechar') {
    const ticket = db.prepare('SELECT * FROM tickets WHERE canal_id = ? AND status = ?').get(interaction.channel.id, 'aberto');
    if (!ticket) return;
    
    await fecharTicket(ticket, interaction.channel, interaction.user.username);
    await interaction.deferUpdate();
  }
  
  // ========== CANCELAR FECHAR ==========
  if (customId === 'cancelar_fechar') {
    await interaction.deferUpdate();
  }
  
  // ========== ASSUMIR TICKET ==========
  if (customId === 'ticket_assumir') {
    if (!isEquipe(interaction.member)) {
      return interaction.reply({ content: '❌ Apenas a equipe pode assumir tickets!', ephemeral: true });
    }
    
    const ticket = db.prepare('SELECT * FROM tickets WHERE canal_id = ?').get(interaction.channel.id);
    if (!ticket) return;
    
    db.prepare('UPDATE tickets SET atendente_id = ?, atendente_nome = ? WHERE id = ?').run(interaction.user.id, interaction.user.username, ticket.id);
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('👤 Atendimento Assumido')
      .setDescription(`Atendimento assumido por: ${interaction.user.toString()}`);
    
    await interaction.reply({ embeds: [embed] });
  }
  
  // ========== ADICIONAR USUÁRIO ==========
  if (customId === 'ticket_adicionar') {
    if (!isEquipe(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const membros = interaction.guild.members.cache.filter(m => !m.user.bot);
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_adicionar_usuario')
      .setPlaceholder('Selecione o usuário para adicionar')
      .addOptions(membros.first(25).map(m => ({
        label: m.user.username,
        value: m.id,
        emoji: '👤'
      })));
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== REMOVER USUÁRIO ==========
  if (customId === 'ticket_remover') {
    if (!isEquipe(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const permissoes = interaction.channel.permissionOverwrites.cache.filter(p => p.type === 1 && p.allow.has(PermissionsBitField.Flags.ViewChannel));
    const membrosComAcesso = [];
    
    for (const [id, perm] of permissoes) {
      const membro = await interaction.guild.members.fetch(id).catch(() => null);
      if (membro && !membro.user.bot) {
        membrosComAcesso.push({ label: membro.user.username, value: id, emoji: '👤' });
      }
    }
    
    if (membrosComAcesso.length === 0) {
      return interaction.reply({ content: '❌ Nenhum usuário para remover!', ephemeral: true });
    }
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_remover_usuario')
      .setPlaceholder('Selecione o usuário para remover')
      .addOptions(membrosComAcesso.slice(0, 25));
    
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== RENOMEAR TICKET ==========
  if (customId === 'ticket_renomear') {
    if (!isEquipe(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const modal = new ModalBuilder()
      .setCustomId('modal_renomear_ticket')
      .setTitle('✏️ Renomear Ticket');
    
    const nomeInput = new TextInputBuilder()
      .setCustomId('novo_nome')
      .setLabel('Novo nome do ticket')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue(interaction.channel.name);
    
    modal.addComponents(new ActionRowBuilder().addComponents(nomeInput));
    await interaction.showModal(modal);
  }
  
  // ========== NOTIFICAR EQUIPE ==========
  if (customId === 'ticket_notificar') {
    if (!isEquipe(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const equipeRoleId = getConfig('equipeRoleId');
    if (!equipeRoleId) {
      return interaction.reply({ content: '❌ Cargo da equipe não configurado!', ephemeral: true });
    }
    
    await interaction.reply({ content: `🔔 ${interaction.guild.roles.cache.get(equipeRoleId)} equipe notificada!` });
  }
});

// ==================== HANDLERS DE SELECT MENU ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;
  
  const customId = interaction.customId;
  
  // ========== SELECIONAR TIPO DE ATENDIMENTO (ABRIR TICKET) ==========
  if (customId === 'select_ticket_tipo') {
    const opcaoId = parseInt(interaction.values[0]);
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    
    if (!opcao) {
      return interaction.reply({ content: '❌ Opção inválida!', ephemeral: true });
    }
    
    // Verifica limite de tickets
    const limiteTickets = parseInt(getConfig('limiteTickets', '1'));
    if (limiteTickets > 0) {
      const ticketsAbertos = db.prepare('SELECT COUNT(*) as total FROM tickets WHERE usuario_id = ? AND status = ?').get(interaction.user.id, 'aberto');
      if (ticketsAbertos && ticketsAbertos.total >= limiteTickets) {
        return interaction.reply({ content: '⚠️ Você já possui um ticket aberto!', ephemeral: true });
      }
    }
    
    // Cria o ticket
    await criarTicket(interaction, opcao);
  }
  
  // ========== EDITAR OPÇÃO ==========
  if (customId === 'select_editar_opcao') {
    const opcaoId = interaction.values[0];
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    
    const modal = new ModalBuilder()
      .setCustomId(`modal_editar_opcao_${opcaoId}`)
      .setTitle('✏️ Editar Opção');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_nome').setLabel('Nome').setStyle(TextInputStyle.Short).setRequired(true).setValue(opcao.nome)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_emoji').setLabel('Emoji').setStyle(TextInputStyle.Short).setRequired(false).setValue(opcao.emoji || '')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_descricao').setLabel('Descrição').setStyle(TextInputStyle.Short).setRequired(true).setValue(opcao.descricao || '')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('op_mensagem').setLabel('Mensagem Inicial (opcional)').setStyle(TextInputStyle.Paragraph).setRequired(false).setValue(opcao.mensagem_inicial || ''))
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== EXCLUIR OPÇÃO ==========
  if (customId === 'select_excluir_opcao') {
    const opcaoId = interaction.values[0];
    db.prepare('DELETE FROM opcoes WHERE id = ?').run(opcaoId);
    await interaction.reply({ content: '✅ Opção excluída!', ephemeral: true });
  }
  
  // ========== SUBIR OPÇÃO ==========
  if (customId === 'select_subir_opcao') {
    const opcaoId = parseInt(interaction.values[0]);
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    const opcaoAnterior = db.prepare('SELECT * FROM opcoes WHERE ordem < ? ORDER BY ordem DESC LIMIT 1').get(opcao.ordem);
    
    if (opcaoAnterior) {
      db.prepare('UPDATE opcoes SET ordem = ? WHERE id = ?').run(opcao.ordem, opcaoAnterior.id);
      db.prepare('UPDATE opcoes SET ordem = ? WHERE id = ?').run(opcaoAnterior.ordem, opcaoId);
      await interaction.reply({ content: '✅ Opção movida para cima!', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Esta opção já é a primeira!', ephemeral: true });
    }
  }
  
  // ========== DESCER OPÇÃO ==========
  if (customId === 'select_descer_opcao') {
    const opcaoId = parseInt(interaction.values[0]);
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    const opcaoProxima = db.prepare('SELECT * FROM opcoes WHERE ordem > ? ORDER BY ordem ASC LIMIT 1').get(opcao.ordem);
    
    if (opcaoProxima) {
      db.prepare('UPDATE opcoes SET ordem = ? WHERE id = ?').run(opcao.ordem, opcaoProxima.id);
      db.prepare('UPDATE opcoes SET ordem = ? WHERE id = ?').run(opcaoProxima.ordem, opcaoId);
      await interaction.reply({ content: '✅ Opção movida para baixo!', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Esta opção já é a última!', ephemeral: true });
    }
  }
  
  // ========== SELECIONAR CARGO EQUIPE ==========
  if (customId === 'select_equipe_role') {
    const roleId = interaction.values[0];
    setConfig('equipeRoleId', roleId);
    const role = await interaction.guild.roles.fetch(roleId);
    await interaction.reply({ content: `✅ Cargo da equipe configurado: **${role.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR OPÇÃO PARA DESTINO ==========
  if (customId === 'select_destino_opcao') {
    const opcaoId = interaction.values[0];
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    
    const categorias = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildCategory);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId(`select_destino_categoria_${opcaoId}`)
      .setPlaceholder(`Selecione a categoria para: ${opcao.nome}`)
      .addOptions(categorias.first(25).map(c => ({
        label: c.name,
        value: c.id,
        emoji: '📁'
      })));
    
    await interaction.reply({ content: `Selecione a categoria de destino para **${opcao.nome}**:`, components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== SELECIONAR CATEGORIA DESTINO ==========
  if (customId.startsWith('select_destino_categoria_')) {
    const opcaoId = customId.split('_')[3];
    const categoriaId = interaction.values[0];
    
    db.prepare('UPDATE opcoes SET categoria_id = ? WHERE id = ?').run(categoriaId, opcaoId);
    const opcao = db.prepare('SELECT * FROM opcoes WHERE id = ?').get(opcaoId);
    const categoria = await interaction.guild.channels.fetch(categoriaId);
    
    await interaction.reply({ content: `✅ Destino de **${opcao.nome}** configurado para: **${categoria.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR LIMITE TICKETS ==========
  if (customId === 'select_limite_tickets') {
    setConfig('limiteTickets', interaction.values[0]);
    const texto = interaction.values[0] === '0' ? 'Ilimitado' : `${interaction.values[0]} ticket(s)`;
    await interaction.reply({ content: `✅ Limite configurado: **${texto}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR INATIVIDADE ==========
  if (customId === 'select_inatividade') {
    setConfig('inatividadeMinutos', interaction.values[0]);
    const texto = interaction.values[0] === '0' ? 'Desativado' : `${interaction.values[0]} minutos`;
    await interaction.reply({ content: `✅ Fechamento por inatividade: **${texto}**`, ephemeral: true });
  }
  
  // ========== ENVIAR PAINEL ==========
  if (customId === 'select_enviar_painel') {
    const canalId = interaction.values[0];
    const canal = await interaction.guild.channels.fetch(canalId);
    
    const { embed, row } = await construirPainelPrincipal(interaction.guild);
    const mensagem = await canal.send({ embeds: [embed], components: [row] });
    
    setConfig('painelCanalId', canalId);
    setConfig('painelMensagemId', mensagem.id);
    
    await interaction.reply({ content: `✅ Painel enviado para **${canal.name}**!`, ephemeral: true });
  }
  
  // ========== ADICIONAR USUÁRIO AO TICKET ==========
  if (customId === 'select_adicionar_usuario') {
    const usuarioId = interaction.values[0];
    const membro = await interaction.guild.members.fetch(usuarioId);
    
    await interaction.channel.permissionOverwrites.edit(usuarioId, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true
    });
    
    await interaction.reply({ content: `✅ ${membro.toString()} adicionado ao ticket!` });
  }
  
  // ========== REMOVER USUÁRIO DO TICKET ==========
  if (customId === 'select_remover_usuario') {
    const usuarioId = interaction.values[0];
    const ticket = db.prepare('SELECT * FROM tickets WHERE canal_id = ?').get(interaction.channel.id);
    
    if (ticket && ticket.usuario_id === usuarioId) {
      return interaction.reply({ content: '❌ Não pode remover o dono do ticket!', ephemeral: true });
    }
    
    const membro = await interaction.guild.members.fetch(usuarioId).catch(() => null);
    
    await interaction.channel.permissionOverwrites.delete(usuarioId);
    
    await interaction.reply({ content: `✅ ${membro ? membro.toString() : 'Usuário'} removido do ticket!` });
  }
});

// ==================== HANDLERS DE MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  
  const customId = interaction.customId;
  
  // ========== ADICIONAR OPÇÃO ==========
  if (customId === 'modal_opcao_adicionar') {
    const nome = interaction.fields.getTextInputValue('op_nome');
    const emoji = interaction.fields.getTextInputValue('op_emoji') || null;
    const descricao = interaction.fields.getTextInputValue('op_descricao');
    
    const maxOrdem = db.prepare('SELECT MAX(ordem) as max FROM opcoes').get().max || 0;
    
    db.prepare('INSERT INTO opcoes (nome, emoji, descricao, ordem) VALUES (?, ?, ?, ?)').run(nome, emoji, descricao, maxOrdem + 1);
    
    await interaction.reply({ content: `✅ Opção **${nome}** adicionada!`, ephemeral: true });
  }
  
  // ========== EDITAR OPÇÃO ==========
  if (customId.startsWith('modal_editar_opcao_')) {
    const opcaoId = customId.split('_')[3];
    const nome = interaction.fields.getTextInputValue('op_nome');
    const emoji = interaction.fields.getTextInputValue('op_emoji') || null;
    const descricao = interaction.fields.getTextInputValue('op_descricao');
    const mensagem = interaction.fields.getTextInputValue('op_mensagem') || null;
    
    db.prepare('UPDATE opcoes SET nome = ?, emoji = ?, descricao = ?, mensagem_inicial = ? WHERE id = ?').run(nome, emoji, descricao, mensagem, opcaoId);
    
    await interaction.reply({ content: `✅ Opção **${nome}** atualizada!`, ephemeral: true });
  }
  
  // ========== PAINEL PRINCIPAL ==========
  if (customId.startsWith('modal_pp_')) {
    const mapeamento = {
      'modal_pp_titulo': 'ppTitulo',
      'modal_pp_descricao': 'ppDescricao',
      'modal_pp_cor': 'ppCor',
      'modal_pp_banner': 'ppBanner',
      'modal_pp_thumbnail': 'ppThumbnail',
      'modal_pp_rodape': 'ppRodape',
      'modal_pp_placeholder': 'ppPlaceholder'
    };
    
    const chave = mapeamento[customId];
    const valor = interaction.fields.getTextInputValue('valor');
    
    if (valor.trim() === '' && (customId.includes('banner') || customId.includes('thumbnail') || customId.includes('rodape'))) {
      db.prepare('DELETE FROM config WHERE chave = ?').run(chave);
    } else {
      setConfig(chave, valor);
    }
    
    await interaction.reply({ content: '✅ Configuração atualizada!', ephemeral: true });
  }
  
  // ========== PAINEL INTERNO ==========
  if (customId.startsWith('modal_pi_')) {
    const mapeamento = {
      'modal_pi_titulo': 'piTitulo',
      'modal_pi_descricao': 'piDescricao',
      'modal_pi_cor': 'piCor',
      'modal_pi_banner': 'piBanner',
      'modal_pi_thumbnail': 'piThumbnail',
      'modal_pi_rodape': 'piRodape',
      'modal_pi_nome_ticket': 'piNomeTicket'
    };
    
    const chave = mapeamento[customId];
    const valor = interaction.fields.getTextInputValue('valor');
    
    if (valor.trim() === '' && (customId.includes('banner') || customId.includes('thumbnail') || customId.includes('rodape'))) {
      db.prepare('DELETE FROM config WHERE chave = ?').run(chave);
    } else {
      setConfig(chave, valor);
    }
    
    await interaction.reply({ content: '✅ Configuração atualizada!', ephemeral: true });
  }
  
  // ========== EDITAR TRANSCRIPT ==========
  if (customId === 'modal_transcript_editar') {
    setConfig('transcriptTitulo', interaction.fields.getTextInputValue('tr_titulo'));
    setConfig('transcriptDescricao', interaction.fields.getTextInputValue('tr_descricao'));
    setConfig('transcriptCor', interaction.fields.getTextInputValue('tr_cor') || '#0099FF');
    
    const banner = interaction.fields.getTextInputValue('tr_banner');
    if (banner.trim()) {
      setConfig('transcriptBanner', banner);
    } else {
      db.prepare('DELETE FROM config WHERE chave = ?').run('transcriptBanner');
    }
    
    await interaction.reply({ content: '✅ Mensagem do transcript atualizada!', ephemeral: true });
  }
  
  // ========== RENOMEAR TICKET ==========
  if (customId === 'modal_renomear_ticket') {
    const novoNome = interaction.fields.getTextInputValue('novo_nome');
    await interaction.channel.setName(novoNome);
    await interaction.reply({ content: `✅ Ticket renomeado para: **${novoNome}**` });
  }
});

// ==================== CONSTRUIR PAINEL PRINCIPAL ====================
async function construirPainelPrincipal(guild) {
  const opcoes = getOpcoes();
  
  const embed = new EmbedBuilder()
    .setColor(getConfig('ppCor', '#0099FF'))
    .setTitle(getConfig('ppTitulo', '🎫 Central de Atendimento'))
    .setDescription(getConfig('ppDescricao', 'Selecione abaixo o tipo de atendimento que deseja abrir.'));
  
  const banner = getConfig('ppBanner');
  if (banner) embed.setImage(banner);
  
  const thumbnail = getConfig('ppThumbnail');
  if (thumbnail) embed.setThumbnail(thumbnail);
  
  const rodape = getConfig('ppRodape');
  if (rodape) embed.setFooter({ text: rodape });
  
  const select = new StringSelectMenuBuilder()
    .setCustomId('select_ticket_tipo')
    .setPlaceholder(getConfig('ppPlaceholder', 'Selecione o tipo de atendimento...'))
    .addOptions(opcoes.map(op => ({
      label: op.nome,
      value: op.id.toString(),
      emoji: op.emoji || undefined,
      description: op.descricao?.substring(0, 100) || undefined
    })));
  
  const row = new ActionRowBuilder().addComponents(select);
  
  return { embed, row };
}

// ==================== CRIAR TICKET ====================
async function criarTicket(interaction, opcao) {
  await interaction.deferReply({ ephemeral: true });
  
  // Formata nome do canal
  let nomeCanal = getConfig('piNomeTicket', '🎫・{tipo}-{username}');
  nomeCanal = nomeCanal
    .replace(/{username}/g, interaction.user.username)
    .replace(/{userid}/g, interaction.user.id)
    .replace(/{tipo}/g, opcao.nome.toLowerCase())
    .substring(0, 100);
  
  // Permissões
  const permOverwrites = [
    {
      id: interaction.guild.id,
      deny: [PermissionsBitField.Flags.ViewChannel]
    },
    {
      id: interaction.user.id,
      allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory, PermissionsBitField.Flags.AttachFiles]
    }
  ];
  
  // Adiciona cargo da equipe
  const equipeRoleId = getConfig('equipeRoleId');
  if (equipeRoleId) {
    permOverwrites.push({
      id: equipeRoleId,
      allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory, PermissionsBitField.Flags.ManageChannels]
    });
  }
  
  // Cria canal
  const canal = await interaction.guild.channels.create({
    name: nomeCanal,
    type: ChannelType.GuildText,
    parent: opcao.categoria_id || null,
    permissionOverwrites: permOverwrites
  });
  
  // Salva ticket no banco
  const ticketResult = db.prepare(`
    INSERT INTO tickets (canal_id, usuario_id, usuario_nome, opcao_id, opcao_nome, status)
    VALUES (?, ?, ?, ?, ?, 'aberto')
  `).run(canal.id, interaction.user.id, interaction.user.username, opcao.id, opcao.nome);
  
  // Constrói embed do painel interno
  let descricao = getConfig('piDescricao', 'Olá {user}, seu atendimento foi criado com sucesso.\nAguarde um membro da equipe responder.');
  descricao = descricao
    .replace(/{user}/g, interaction.user.toString())
    .replace(/{username}/g, interaction.user.username)
    .replace(/{ticket}/g, canal.name)
    .replace(/{tipo}/g, opcao.nome)
    .replace(/{server}/g, interaction.guild.name);
  
  if (opcao.mensagem_inicial) {
    descricao += `\n\n**📌 ${opcao.mensagem_inicial}**`;
  }
  
  const embed = new EmbedBuilder()
    .setColor(getConfig('piCor', '#00FF00'))
    .setTitle(getConfig('piTitulo', '🎫 Atendimento iniciado'))
    .setDescription(descricao)
    .addFields(
      { name: '👤 Usuário', value: interaction.user.toString(), inline: true },
      { name: '📋 Tipo', value: `${opcao.emoji || ''} ${opcao.nome}`, inline: true },
      { name: '🆔 Ticket', value: `#${ticketResult.lastInsertRowid}`, inline: true }
    )
    .setTimestamp();
  
  const piBanner = getConfig('piBanner');
  if (piBanner) embed.setImage(piBanner);
  
  const piThumbnail = getConfig('piThumbnail');
  if (piThumbnail) embed.setThumbnail(piThumbnail);
  
  const piRodape = getConfig('piRodape');
  if (piRodape) embed.setFooter({ text: piRodape });
  
  const botoes = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder().setCustomId('ticket_fechar').setLabel('🔒 Fechar Ticket').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ticket_assumir').setLabel('👤 Assumir').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('ticket_adicionar').setLabel('➕ Adicionar').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ticket_remover').setLabel('➖ Remover').setStyle(ButtonStyle.Secondary)
    );
  
  const botoes2 = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder().setCustomId('ticket_renomear').setLabel('✏️ Renomear').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ticket_notificar').setLabel('🔔 Notificar Equipe').setStyle(ButtonStyle.Secondary)
    );
  
  await canal.send({
    content: `${interaction.user}`,
    embeds: [embed],
    components: [botoes, botoes2]
  });
  
  await interaction.editReply({ content: `✅ Ticket criado! Acesse: ${canal}` });
}

// ==================== FECHAR TICKET ====================
async function fecharTicket(ticket, canal, fechadoPor) {
  // Atualiza status
  db.prepare('UPDATE tickets SET status = ?, fechado_em = CURRENT_TIMESTAMP WHERE id = ?').run('fechado', ticket.id);
  
  // Gera transcript se ativado
  if (getConfig('transcriptAtivo', '1') === '1') {
    await gerarTranscript(ticket, canal);
  }
  
  // Avisa e fecha canal
  await canal.send({ content: `🔒 Ticket fechado por **${fechadoPor}**. Este canal será excluído em 10 segundos.` });
  
  setTimeout(async () => {
    await canal.delete().catch(() => {});
  }, 10000);
}

// ==================== GERAR TRANSCRIPT ====================
async function gerarTranscript(ticket, canal) {
  try {
    // Busca mensagens
    const mensagens = [];
    let mensagensFetch = await canal.messages.fetch({ limit: 100 });
    
    while (mensagensFetch.size > 0) {
      mensagensFetch.forEach(msg => {
        if (!msg.author.bot) {
          mensagens.push({
            autor: msg.author.username,
            autorId: msg.author.id,
            conteudo: msg.content || '[Anexo/Mídia]',
            data: msg.createdAt.toLocaleString('pt-BR')
          });
        }
      });
      
      if (mensagensFetch.size < 100) break;
      const lastId = mensagensFetch.last().id;
      mensagensFetch = await canal.messages.fetch({ limit: 100, before: lastId });
    }
    
    mensagens.reverse();
    
    // Busca atendente
    let atendenteNome = 'Nenhum';
    if (ticket.atendente_id) {
      const atendente = await client.users.fetch(ticket.atendente_id).catch(() => null);
      atendenteNome = atendente ? atendente.username : ticket.atendente_nome || 'Desconhecido';
    }
    
    // Cria conteúdo do transcript
    let conteudo = `═══════════════════════════════════════\n`;
    conteudo += `         TRANSCRIPT DO ATENDIMENTO\n`;
    conteudo += `═══════════════════════════════════════\n\n`;
    conteudo += `📋 Ticket: ${canal.name}\n`;
    conteudo += `👤 Usuário: ${ticket.usuario_nome} (ID: ${ticket.usuario_id})\n`;
    conteudo += `📌 Tipo: ${ticket.opcao_nome}\n`;
    conteudo += `👥 Atendente: ${atendenteNome}\n`;
    conteudo += `📅 Criado em: ${new Date(ticket.criado_em).toLocaleString('pt-BR')}\n`;
    conteudo += `🔒 Fechado em: ${new Date().toLocaleString('pt-BR')}\n\n`;
    conteudo += `═══════════════════════════════════════\n`;
    conteudo += `              CONVERSA\n`;
    conteudo += `═══════════════════════════════════════\n\n`;
    
    mensagens.forEach(msg => {
      conteudo += `[${msg.data}] ${msg.autor}:\n${msg.conteudo}\n\n`;
    });
    
    conteudo += `═══════════════════════════════════════\n`;
    conteudo += `         FIM DO ATENDIMENTO\n`;
    conteudo += `═══════════════════════════════════════\n`;
    
    // Cria arquivo
    const buffer = Buffer.from(conteudo, 'utf-8');
    const attachment = new AttachmentBuilder(buffer, { name: `transcript-ticket-${ticket.id}.txt` });
    
    // Envia para DM do usuário
    try {
      const usuario = await client.users.fetch(ticket.usuario_id);
      
      let descricaoTranscript = getConfig('transcriptDescricao', 'Olá {user}, seu atendimento foi encerrado. Abaixo está o registro completo da conversa.');
      descricaoTranscript = descricaoTranscript
        .replace(/{user}/g, usuario.toString())
        .replace(/{ticket}/g, canal.name)
        .replace(/{tipo}/g, ticket.opcao_nome);
      
      const embedTranscript = new EmbedBuilder()
        .setColor(getConfig('transcriptCor', '#0099FF'))
        .setTitle(getConfig('transcriptTitulo', '📜 Transcript do seu atendimento'))
        .setDescription(descricaoTranscript)
        .setTimestamp();
      
      const transcriptBanner = getConfig('transcriptBanner');
      if (transcriptBanner) embedTranscript.setImage(transcriptBanner);
      
      await usuario.send({ embeds: [embedTranscript], files: [attachment] });
    } catch (error) {
      console.log('Não foi possível enviar transcript por DM:', ticket.usuario_id);
    }
    
  } catch (error) {
    console.error('Erro ao gerar transcript:', error);
  }
}

// ==================== CAPTURAR MENSAGENS ====================
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  
  // Atualiza última atividade do ticket
  const ticket = db.prepare('SELECT * FROM tickets WHERE canal_id = ? AND status = ?').get(message.channel.id, 'aberto');
  if (ticket) {
    db.prepare('UPDATE tickets SET ultima_atividade = CURRENT_TIMESTAMP WHERE id = ?').run(ticket.id);
    
    // Salva mensagem para transcript
    db.prepare(`
      INSERT INTO mensagens_ticket (ticket_id, usuario_id, usuario_nome, conteudo)
      VALUES (?, ?, ?, ?)
    `).run(ticket.id, message.author.id, message.author.username, message.content || '[Anexo]');
  }
});

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
});
