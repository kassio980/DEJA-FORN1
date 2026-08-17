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
  Routes
} = require('discord.js');
const JsonDatabase = require('./database.js');
const fs = require('fs');
const path = require('path');

// ==================== CONFIGURAÇÃO ====================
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
      bot: 'Bot de Boas Vindas - DEJA FORN',
      timestamp: new Date().toISOString()
    }));
  });
  
  healthServer.listen(healthPort, () => {
    console.log(`🩺 Health check rodando na porta ${healthPort}`);
  });
}

// ==================== BANCO DE DADOS ====================
const dbDir = path.join(__dirname, 'database');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
const db = new JsonDatabase(path.join(dbDir, 'boasvindas.json'));

db.exec(`
  CREATE TABLE IF NOT EXISTS invites (
    codigo TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    usuario_nome TEXT,
    usos INTEGER DEFAULT 0
  );
  
  CREATE TABLE IF NOT EXISTS membros (
    usuario_id TEXT PRIMARY KEY,
    usuario_nome TEXT,
    convidado_por TEXT,
    codigo_usado TEXT,
    entrou_em TEXT,
    saiu INTEGER DEFAULT 0,
    fake INTEGER DEFAULT 0
  );
  
  CREATE TABLE IF NOT EXISTS contagem_invites (
    usuario_id TEXT PRIMARY KEY,
    usuario_nome TEXT,
    total INTEGER DEFAULT 0,
    saidos INTEGER DEFAULT 0,
    fakes INTEGER DEFAULT 0
  );
  
  CREATE TABLE IF NOT EXISTS config (
    chave TEXT PRIMARY KEY,
    valor TEXT
  );
  
  CREATE TABLE IF NOT EXISTS cargos_temporarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cargo_id TEXT NOT NULL,
    usuario_id TEXT,
    servidor_id TEXT,
    expira_em TEXT
  );
`);

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildModeration
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User, Partials.GuildMember]
});

// Cache de invites
const invitesCache = new Map();

// ==================== FUNÇÕES AUXILIARES ====================
function getConfig(chave, padrao = null) {
  const row = db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave);
  return row ? row.valor : padrao;
}

function setConfig(chave, valor) {
  db.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)').run(chave, valor);
}

function adicionarInvite(usuarioId, usuarioNome, quantidade = 1) {
  const existente = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuarioId);
  if (existente) {
    db.prepare('UPDATE contagem_invites SET total = total + ?, usuario_nome = ? WHERE usuario_id = ?').run(quantidade, usuarioNome, usuarioId);
  } else {
    db.prepare('INSERT INTO contagem_invites (usuario_id, usuario_nome, total, saidos, fakes) VALUES (?, ?, ?, 0, 0)').run(usuarioId, usuarioNome, quantidade);
  }
}

function adicionarSaido(usuarioId, quantidade = 1) {
  const existente = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuarioId);
  if (existente) {
    db.prepare('UPDATE contagem_invites SET saidos = saidos + ? WHERE usuario_id = ?').run(quantidade, usuarioId);
  } else {
    db.prepare('INSERT INTO contagem_invites (usuario_id, usuario_nome, total, saidos, fakes) VALUES (?, ?, 0, ?, 0)').run(usuarioId, 'Desconhecido', quantidade);
  }
}

function adicionarFake(usuarioId, quantidade = 1) {
  const existente = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuarioId);
  if (existente) {
    db.prepare('UPDATE contagem_invites SET fakes = fakes + ? WHERE usuario_id = ?').run(quantidade, usuarioId);
  } else {
    db.prepare('INSERT INTO contagem_invites (usuario_id, usuario_nome, total, saidos, fakes) VALUES (?, ?, 0, 0, ?)').run(usuarioId, 'Desconhecido', quantidade);
  }
}

function resetarInvites(usuarioId) {
  db.prepare('UPDATE contagem_invites SET total = 0, saidos = 0, fakes = 0 WHERE usuario_id = ?').run(usuarioId);
}

function getInvitesValidos(usuarioId) {
  const stats = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuarioId);
  if (!stats) return 0;
  return Math.max(0, stats.total - stats.saidos - stats.fakes);
}

// ==================== CACHE DE INVITES ====================
async function carregarInvites(guild) {
  try {
    const invites = await guild.invites.fetch();
    const guildInvites = new Map();
    invites.forEach(invite => {
      guildInvites.set(invite.code, {
        uses: invite.uses,
        inviterId: invite.inviter?.id,
        inviterName: invite.inviter?.username
      });
    });
    invitesCache.set(guild.id, guildInvites);
  } catch (error) {
    console.error('Erro ao carregar invites:', error);
  }
}

// ==================== VERIFICADOR DE CARGOS TEMPORÁRIOS ====================
async function verificarCargosTemporarios() {
  const agora = new Date().toISOString();
  const cargosExpirados = db.prepare('SELECT * FROM cargos_temporarios WHERE expira_em <= ?').all(agora);
  
  for (const cargoTemp of cargosExpirados) {
    try {
      const guild = await client.guilds.fetch(cargoTemp.servidor_id).catch(() => null);
      if (guild) {
        const role = await guild.roles.fetch(cargoTemp.cargo_id).catch(() => null);
        if (role) {
          await role.delete('Cargo temporário expirado').catch(() => {});
          console.log(`🗑️ Cargo temporário expirado e excluído: ${role.name}`);
        }
      }
    } catch (e) {}
    db.prepare('DELETE FROM cargos_temporarios WHERE id = ?').run(cargoTemp.id);
  }
}

setInterval(verificarCargosTemporarios, 60000);

// ==================== REGISTRAR COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  
  const comandos = [
    {
      name: 'invites',
      description: 'Ver invites de um usuário',
      options: [
        { name: 'usuario', type: 6, description: 'Usuário para ver os invites', required: false }
      ]
    },
    {
      name: 'reseta',
      description: 'Resetar invites de um usuário (apenas admins)',
      options: [
        { name: 'usuario', type: 6, description: 'Usuário para resetar', required: true }
      ]
    },
    {
      name: 'config',
      description: 'Abrir painel de configurações',
      options: [
        { name: 'boasvindas', type: 1, description: 'Configurar boas vindas e invites' }
      ]
    },
    {
      name: 'lock',
      description: 'Bloquear o canal atual (apenas mods)'
    },
    {
      name: 'unlock',
      description: 'Desbloquear o canal atual (apenas mods)'
    },
    {
      name: 'mute',
      description: 'Silenciar um membro (apenas mods)',
      options: [
        { name: 'usuario', type: 6, description: 'Usuário para silenciar', required: true },
        { name: 'tempo', type: 4, description: 'Tempo em minutos (opcional)', required: false },
        { name: 'motivo', type: 3, description: 'Motivo do silenciamento', required: false }
      ]
    },
    {
      name: 'desmute',
      description: 'Remover silenciamento de um membro (apenas mods)',
      options: [
        { name: 'usuario', type: 6, description: 'Usuário para dessilenciar', required: true }
      ]
    }
  ];
  
  try {
    console.log('🔄 Registrando comandos...');
    await rest.put(Routes.applicationCommands(config.clientId), { body: comandos });
    console.log('✅ Comandos registrados!');
  } catch (error) {
    console.error('Erro ao registrar comandos:', error);
  }
}

// ==================== EVENTO READY ====================
client.on('ready', async () => {
  console.log(`✅ Bot de Boas Vindas conectado como ${client.user.tag}`);
  
  client.guilds.cache.forEach(guild => {
    carregarInvites(guild);
  });
  
  await registrarComandos();
  await verificarCargosTemporarios();
});

// ==================== GUILD MEMBER ADD ====================
client.on('guildMemberAdd', async (member) => {
  if (member.user.bot) return;
  
  const guild = member.guild;
  const novosInvites = await guild.invites.fetch().catch(() => null);
  const invitesAntigos = invitesCache.get(guild.id);
  
  let inviteUsado = null;
  let convidante = null;
  
  if (novosInvites && invitesAntigos) {
    for (const [codigo, invite] of novosInvites) {
      const inviteAntigo = invitesAntigos.get(codigo);
      if (inviteAntigo && invite.uses > inviteAntigo.uses) {
        inviteUsado = { codigo, inviterId: invite.inviter?.id, inviterName: invite.inviter?.username };
        convidante = invite.inviter;
        break;
      }
    }
  }
  
  if (novosInvites) {
    const guildInvites = new Map();
    novosInvites.forEach(invite => {
      guildInvites.set(invite.code, { uses: invite.uses, inviterId: invite.inviter?.id, inviterName: invite.inviter?.username });
    });
    invitesCache.set(guild.id, guildInvites);
  }
  
  const contaCriada = member.user.createdAt;
  const diasConta = (Date.now() - contaCriada.getTime()) / (1000 * 60 * 60 * 24);
  const ehFake = diasConta < 7;
  
  const membroAnterior = db.prepare('SELECT * FROM membros WHERE usuario_id = ?').get(member.id);
  let jaEntrouAntes = !!membroAnterior;
  
  if (membroAnterior) {
    db.prepare('UPDATE membros SET saiu = 0, entrou_em = ? WHERE usuario_id = ?').run(new Date().toISOString(), member.id);
  } else {
    db.prepare('INSERT INTO membros (usuario_id, usuario_nome, convidado_por, codigo_usado, entrou_em, saiu, fake) VALUES (?, ?, ?, ?, ?, 0, ?)').run(
      member.id, member.user.username, convidante?.id || null, inviteUsado?.codigo || null, new Date().toISOString(), ehFake ? 1 : 0
    );
  }
  
  if (convidante && !jaEntrouAntes) {
    if (ehFake) adicionarFake(convidante.id, 1);
    else adicionarInvite(convidante.id, convidante.username, 1);
  }
  
  await enviarMensagemBoasVindas(member, convidante, inviteUsado, ehFake, jaEntrouAntes);
});

async function enviarMensagemBoasVindas(member, convidante, inviteUsado, ehFake, jaEntrouAntes) {
  const canalId = getConfig('boasvindasCanalId');
  if (!canalId) return;
  
  try {
    const canal = await member.guild.channels.fetch(canalId);
    if (!canal) return;
    
    const titulo = getConfig('boasvindasTitulo') || '🎉 Bem-vindo ao Servidor!';
    let descricao = getConfig('boasvindasMensagem') || 
      `Olá {user}, seja bem-vindo(a) ao **{server}**!\n\nVocê foi convidado por: {inviter}\nTotal de membros: **{membercount}**`;
    
    descricao = descricao
      .replace(/{user}/g, member.toString())
      .replace(/{username}/g, member.user.username)
      .replace(/{userid}/g, member.id)
      .replace(/{server}/g, member.guild.name)
      .replace(/{membercount}/g, member.guild.memberCount)
      .replace(/{inviter}/g, convidante ? convidante.toString() : 'Desconhecido')
      .replace(/{invites}/g, convidante ? getInvitesValidos(convidante.id) : '0');
    
    if (jaEntrouAntes) descricao += `\n\n⚠️ *Este usuário já entrou anteriormente. Convite não contabilizado.*`;
    if (ehFake) descricao += `\n\n🚨 *Conta considerada suspeita (criada há menos de 7 dias)*`;
    
    const embed = new EmbedBuilder()
      .setColor(getConfig('boasvindasCor') || '#00FF00')
      .setTitle(titulo)
      .setDescription(descricao)
      .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
      .setTimestamp();
    
    const banner = getConfig('boasvindasBanner');
    if (banner) embed.setImage(banner);
    
    const rodape = getConfig('boasvindasRodape');
    if (rodape) embed.setFooter({ text: rodape });
    
    await canal.send({ embeds: [embed] });
  } catch (error) {
    console.error('Erro ao enviar boas vindas:', error);
  }
}

// ==================== GUILD MEMBER REMOVE ====================
client.on('guildMemberRemove', async (member) => {
  if (member.user.bot) return;
  
  db.prepare('UPDATE membros SET saiu = 1 WHERE usuario_id = ?').run(member.id);
  
  const membroRegistro = db.prepare('SELECT * FROM membros WHERE usuario_id = ?').get(member.id);
  if (membroRegistro && membroRegistro.convidado_por && !membroRegistro.fake) {
    adicionarSaido(membroRegistro.convidado_por, 1);
  }
  
  await enviarMensagemSaida(member);
});

async function enviarMensagemSaida(member) {
  const canalId = getConfig('saidaCanalId');
  if (!canalId) return;
  
  try {
    const canal = await member.guild.channels.fetch(canalId);
    if (!canal) return;
    
    const titulo = getConfig('saidaTitulo') || '👋 Um membro saiu';
    let descricao = getConfig('saidaMensagem') || `**{username}** saiu do servidor.\nTotal de membros: **{membercount}**`;
    
    descricao = descricao
      .replace(/{username}/g, member.user.username)
      .replace(/{user}/g, member.toString())
      .replace(/{server}/g, member.guild.name)
      .replace(/{membercount}/g, member.guild.memberCount);
    
    const embed = new EmbedBuilder()
      .setColor(getConfig('saidaCor') || '#FF0000')
      .setTitle(titulo)
      .setDescription(descricao)
      .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
      .setTimestamp();
    
    await canal.send({ embeds: [embed] });
  } catch (error) {
    console.error('Erro ao enviar saída:', error);
  }
}

// ==================== HANDLERS DE COMANDOS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  // ========== /INVITES ==========
  if (interaction.commandName === 'invites') {
    const usuario = interaction.options.getUser('usuario') || interaction.user;
    const stats = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuario.id);
    
    const total = stats?.total || 0;
    const saidos = stats?.saidos || 0;
    const fakes = stats?.fakes || 0;
    const validos = Math.max(0, total - saidos - fakes);
    
    const embed = new EmbedBuilder()
      .setColor('#0099FF')
      .setTitle(`📊 Invites de ${usuario.username}`)
      .setThumbnail(usuario.displayAvatarURL({ dynamic: true, size: 256 }))
      .addFields(
        { name: '✅ Válidos', value: `${validos}`, inline: true },
        { name: '👥 Total', value: `${total}`, inline: true },
        { name: '🚪 Saíram', value: `${saidos}`, inline: true },
        { name: '🚫 Fakes', value: `${fakes}`, inline: true }
      )
      .setFooter({ text: `Solicitado por ${interaction.user.username}` })
      .setTimestamp();
    
    await interaction.reply({ embeds: [embed] });
  }
  
  // ========== /RESETA ==========
  if (interaction.commandName === 'reseta') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const usuario = interaction.options.getUser('usuario');
    resetarInvites(usuario.id);
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('🔄 Invites Resetados')
      .setDescription(`Os invites de **${usuario.username}** foram resetados!`)
      .setThumbnail(usuario.displayAvatarURL({ dynamic: true }));
    
    await interaction.reply({ embeds: [embed] });
  }
  
  // ========== /CONFIG BOASVINDAS ==========
  if (interaction.commandName === 'config' && interaction.options.getSubcommand() === 'boasvindas') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('⚙️ CONFIGURAÇÕES - BOAS VINDAS & INVITES')
      .setDescription('Configure o sistema de boas vindas e saída:')
      .setFooter({ text: 'Painel Administrativo' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_completa')
          .setLabel('✏️ Configurar Boas Vindas')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_canal')
          .setLabel('📥 Canal Boas Vindas')
          .setStyle(ButtonStyle.Success)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_saida_completa')
          .setLabel('✏️ Configurar Saída')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_saida_canal')
          .setLabel('📤 Canal Saída')
          .setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes, botoes2], ephemeral: true });
  }
  
  // ========== /LOCK ==========
  if (interaction.commandName === 'lock') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return interaction.reply({ content: '❌ Você precisa da permissão Gerenciar Canais!', ephemeral: true });
    }
    
    await interaction.channel.permissionOverwrites.edit(interaction.guild.id, {
      SendMessages: false
    });
    
    await interaction.reply({ content: '🔒 Canal bloqueado! Apenas membros com permissão podem falar.' });
  }
  
  // ========== /UNLOCK ==========
  if (interaction.commandName === 'unlock') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
      return interaction.reply({ content: '❌ Você precisa da permissão Gerenciar Canais!', ephemeral: true });
    }
    
    await interaction.channel.permissionOverwrites.edit(interaction.guild.id, {
      SendMessages: null
    });
    
    await interaction.reply({ content: '🔓 Canal desbloqueado!' });
  }
  
  // ========== /MUTE ==========
  if (interaction.commandName === 'mute') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({ content: '❌ Você precisa da permissão Moderar Membros!', ephemeral: true });
    }
    
    const usuario = interaction.options.getMember('usuario');
    const tempoMinutos = interaction.options.getInteger('tempo') || 0;
    const motivo = interaction.options.getString('motivo') || 'Não informado';
    
    if (!usuario) {
      return interaction.reply({ content: '❌ Usuário não encontrado!', ephemeral: true });
    }
    
    if (usuario.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Você não pode silenciar um administrador!', ephemeral: true });
    }
    
    const duracaoMs = tempoMinutos > 0 ? tempoMinutos * 60 * 1000 : null;
    
    try {
      await usuario.timeout(duracaoMs, motivo);
      
      const embed = new EmbedBuilder()
        .setColor('#FF0000')
        .setTitle('🔇 Membro Silenciado')
        .addFields(
          { name: '👤 Usuário', value: usuario.toString(), inline: true },
          { name: '⏱️ Tempo', value: tempoMinutos > 0 ? `${tempoMinutos} minuto(s)` : 'Permanente', inline: true },
          { name: '📝 Motivo', value: motivo, inline: true },
          { name: '🛡️ Moderador', value: interaction.user.toString(), inline: true }
        );
      
      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      await interaction.reply({ content: '❌ Erro ao silenciar! Verifique minhas permissões.', ephemeral: true });
    }
  }
  
  // ========== /DESMUTE ==========
  if (interaction.commandName === 'desmute') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({ content: '❌ Você precisa da permissão Moderar Membros!', ephemeral: true });
    }
    
    const usuario = interaction.options.getMember('usuario');
    
    if (!usuario) {
      return interaction.reply({ content: '❌ Usuário não encontrado!', ephemeral: true });
    }
    
    try {
      await usuario.timeout(null);
      
      const embed = new EmbedBuilder()
        .setColor('#00FF00')
        .setTitle('🔊 Silenciamento Removido')
        .addFields(
          { name: '👤 Usuário', value: usuario.toString(), inline: true },
          { name: '🛡️ Moderador', value: interaction.user.toString(), inline: true }
        );
      
      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      await interaction.reply({ content: '❌ Erro ao remover silenciamento!', ephemeral: true });
    }
  }
});

// ==================== HANDLERS DE BOTÕES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  
  if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
    return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
  }
  
  const customId = interaction.customId;
  
  // ========== CONFIGURAR BOAS VINDAS COMPLETO ==========
  if (customId === 'cfg_boasvindas_completa') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_completa')
      .setTitle('✏️ Configurar Boas Vindas');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('bv_titulo').setLabel('Título').setStyle(TextInputStyle.Short)
        .setRequired(true).setValue(getConfig('boasvindasTitulo') || '🎉 Bem-vindo ao Servidor!')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('bv_descricao').setLabel('Descrição (variáveis: {user}, {server}, {inviter}, {membercount})')
        .setStyle(TextInputStyle.Paragraph).setRequired(true)
        .setValue(getConfig('boasvindasMensagem') || 'Olá {user}, seja bem-vindo(a) ao {server}!')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('bv_banner').setLabel('URL do Banner/GIF (opcional)')
        .setStyle(TextInputStyle.Short).setRequired(false).setValue(getConfig('boasvindasBanner') || '')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('bv_cor').setLabel('Cor HEX (opcional)')
        .setStyle(TextInputStyle.Short).setRequired(false).setValue(getConfig('boasvindasCor') || '#00FF00'))
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== CANAL BOAS VINDAS ==========
  if (customId === 'cfg_boasvindas_canal') {
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_boasvindas_canal')
      .setPlaceholder('Selecione o canal de boas vindas')
      .addOptions(canais.first(25).map(c => ({ label: c.name, value: c.id, emoji: '📥' })));
    
    await interaction.reply({ content: 'Selecione o canal:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  // ========== CONFIGURAR SAÍDA COMPLETA ==========
  if (customId === 'cfg_saida_completa') {
    const modal = new ModalBuilder()
      .setCustomId('modal_saida_completa')
      .setTitle('✏️ Configurar Mensagem de Saída');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('sd_titulo').setLabel('Título').setStyle(TextInputStyle.Short)
        .setRequired(true).setValue(getConfig('saidaTitulo') || '👋 Um membro saiu')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('sd_descricao').setLabel('Descrição (variáveis: {username}, {server}, {membercount})')
        .setStyle(TextInputStyle.Paragraph).setRequired(true)
        .setValue(getConfig('saidaMensagem') || '**{username}** saiu do servidor.')),
      new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId('sd_cor').setLabel('Cor HEX (opcional)')
        .setStyle(TextInputStyle.Short).setRequired(false).setValue(getConfig('saidaCor') || '#FF0000'))
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== CANAL SAÍDA ==========
  if (customId === 'cfg_saida_canal') {
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_saida_canal')
      .setPlaceholder('Selecione o canal de saída')
      .addOptions(canais.first(25).map(c => ({ label: c.name, value: c.id, emoji: '📤' })));
    
    await interaction.reply({ content: 'Selecione o canal:', components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
});

// ==================== HANDLERS DE SELECT MENU ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;
  
  if (interaction.customId === 'select_boasvindas_canal') {
    setConfig('boasvindasCanalId', interaction.values[0]);
    const canal = await interaction.guild.channels.fetch(interaction.values[0]);
    await interaction.reply({ content: `✅ Canal de boas vindas: **${canal.name}**`, ephemeral: true });
  }
  
  if (interaction.customId === 'select_saida_canal') {
    setConfig('saidaCanalId', interaction.values[0]);
    const canal = await interaction.guild.channels.fetch(interaction.values[0]);
    await interaction.reply({ content: `✅ Canal de saída: **${canal.name}**`, ephemeral: true });
  }
});

// ==================== HANDLERS DE MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  
  if (interaction.customId === 'modal_boasvindas_completa') {
    setConfig('boasvindasTitulo', interaction.fields.getTextInputValue('bv_titulo'));
    setConfig('boasvindasMensagem', interaction.fields.getTextInputValue('bv_descricao'));
    
    const banner = interaction.fields.getTextInputValue('bv_banner');
    if (banner.trim()) setConfig('boasvindasBanner', banner);
    else db.prepare('DELETE FROM config WHERE chave = ?').run('boasvindasBanner');
    
    const cor = interaction.fields.getTextInputValue('bv_cor');
    if (cor.trim()) setConfig('boasvindasCor', cor);
    
    await interaction.reply({ content: '✅ Configurações de boas vindas salvas!', ephemeral: true });
  }
  
  if (interaction.customId === 'modal_saida_completa') {
    setConfig('saidaTitulo', interaction.fields.getTextInputValue('sd_titulo'));
    setConfig('saidaMensagem', interaction.fields.getTextInputValue('sd_descricao'));
    
    const cor = interaction.fields.getTextInputValue('sd_cor');
    if (cor.trim()) setConfig('saidaCor', cor);
    
    await interaction.reply({ content: '✅ Configurações de saída salvas!', ephemeral: true });
  }
});

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
});
