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
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir);
const db = new JsonDatabase(path.join(dbDir, 'boasvindas.json'));

db.exec(`
  CREATE TABLE IF NOT EXISTS invites (
    codigo TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    usuario_nome TEXT,
    usos INTEGER DEFAULT 0,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  
  CREATE TABLE IF NOT EXISTS membros (
    usuario_id TEXT PRIMARY KEY,
    usuario_nome TEXT,
    convidado_por TEXT,
    codigo_usado TEXT,
    entrou_em DATETIME,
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
`);

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildInvites
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User, Partials.GuildMember]
});

// Cache de invites
const invitesCache = new Map();

// ==================== FUNÇÕES AUXILIARES ====================
function getConfig(chave) {
  const row = db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave);
  return row ? row.valor : null;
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

// ==================== REGISTRAR COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  
  const comandos = [
    {
      name: 'invites',
      description: 'Ver invites de um usuário',
      options: [
        {
          name: 'usuario',
          type: 6,
          description: 'Usuário para ver os invites',
          required: false
        }
      ]
    },
    {
      name: 'reseta',
      description: 'Resetar invites de um usuário (apenas admins)',
      options: [
        {
          name: 'usuario',
          type: 6,
          description: 'Usuário para resetar os invites',
          required: true
        }
      ]
    },
    {
      name: 'config',
      description: 'Abrir painel de configurações (apenas admins)',
      options: [
        {
          name: 'boasvindas',
          type: 1,
          description: 'Configurar sistema de boas vindas e invites'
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
  console.log(`✅ Bot de Boas Vindas conectado como ${client.user.tag}`);
  
  // Carrega invites de todos os servidores
  client.guilds.cache.forEach(guild => {
    carregarInvites(guild);
  });
  
  await registrarComandos();
});

// ==================== EVENTO GUILD MEMBER ADD ====================
client.on('guildMemberAdd', async (member) => {
  if (member.user.bot) return;
  
  const guild = member.guild;
  
  // Carrega invites atuais
  const novosInvites = await guild.invites.fetch().catch(() => null);
  const invitesAntigos = invitesCache.get(guild.id);
  
  let inviteUsado = null;
  let convidante = null;
  
  if (novosInvites && invitesAntigos) {
    for (const [codigo, invite] of novosInvites) {
      const inviteAntigo = invitesAntigos.get(codigo);
      if (inviteAntigo && invite.uses > inviteAntigo.uses) {
        inviteUsado = {
          codigo,
          inviterId: invite.inviter?.id,
          inviterName: invite.inviter?.username,
          uses: invite.uses
        };
        convidante = invite.inviter;
        break;
      }
    }
  }
  
  // Atualiza cache
  if (novosInvites) {
    const guildInvites = new Map();
    novosInvites.forEach(invite => {
      guildInvites.set(invite.code, {
        uses: invite.uses,
        inviterId: invite.inviter?.id,
        inviterName: invite.inviter?.username
      });
    });
    invitesCache.set(guild.id, guildInvites);
  }
  
  // Verifica se é uma conta nova (menos de 7 dias = fake)
  const contaCriada = member.user.createdAt;
  const diasConta = (Date.now() - contaCriada.getTime()) / (1000 * 60 * 60 * 24);
  const ehFake = diasConta < 7;
  
  // Verifica se já entrou antes
  const membroAnterior = db.prepare('SELECT * FROM membros WHERE usuario_id = ?').get(member.id);
  let jaEntrouAntes = false;
  
  if (membroAnterior) {
    jaEntrouAntes = true;
    // Atualiza registro
    db.prepare('UPDATE membros SET saiu = 0, entrou_em = CURRENT_TIMESTAMP WHERE usuario_id = ?').run(member.id);
  } else {
    // Registra novo membro
    db.prepare(`
      INSERT INTO membros (usuario_id, usuario_nome, convidado_por, codigo_usado, entrou_em, saiu, fake)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, 0, ?)
    `).run(member.id, member.user.username, convidante?.id || null, inviteUsado?.codigo || null, ehFake ? 1 : 0);
  }
  
  // Contabiliza invite (apenas se for a primeira vez e tiver convidante)
  if (convidante && !jaEntrouAntes) {
    if (ehFake) {
      adicionarFake(convidante.id, 1);
    } else {
      adicionarInvite(convidante.id, convidante.username, 1);
    }
  }
  
  // Envia mensagem de boas vindas
  await enviarMensagemBoasVindas(member, convidante, inviteUsado, ehFake, jaEntrouAntes);
});

// ==================== ENVIAR MENSAGEM DE BOAS VINDAS ====================
async function enviarMensagemBoasVindas(member, convidante, inviteUsado, ehFake, jaEntrouAntes) {
  const canalId = getConfig('boasvindasCanalId');
  if (!canalId) return;
  
  try {
    const canal = await member.guild.channels.fetch(canalId);
    if (!canal) return;
    
    const titulo = getConfig('boasvindasTitulo') || '🎉 Bem-vindo ao Servidor!';
    let descricao = getConfig('boasvindasMensagem') || 
      `Olá {user}, seja bem-vindo(a) ao **{server}**!\n\n` +
      `Você foi convidado por: {inviter}\n` +
      `Total de membros: **{membercount}**`;
    
    // Substitui variáveis
    descricao = descricao
      .replace(/{user}/g, member.toString())
      .replace(/{username}/g, member.user.username)
      .replace(/{userid}/g, member.id)
      .replace(/{server}/g, member.guild.name)
      .replace(/{membercount}/g, member.guild.memberCount)
      .replace(/{inviter}/g, convidante ? convidante.toString() : 'Desconhecido')
      .replace(/{invites}/g, convidante ? getInvitesValidos(convidante.id) : '0');
    
    if (jaEntrouAntes) {
      descricao += `\n\n⚠️ *Este usuário já entrou no servidor anteriormente. Convite não contabilizado.*`;
    }
    
    if (ehFake) {
      descricao += `\n\n🚨 *Conta considerada suspeita (criada há menos de 7 dias)*`;
    }
    
    const embed = new EmbedBuilder()
      .setColor(getConfig('boasvindasCor') || '#00FF00')
      .setTitle(titulo)
      .setDescription(descricao)
      .setThumbnail(member.user.displayAvatarURL({ dynamic: true, size: 256 }))
      .setTimestamp();
    
    const banner = getConfig('boasvindasBanner');
    if (banner) {
      embed.setImage(banner);
    }
    
    const rodape = getConfig('boasvindasRodape');
    if (rodape) {
      embed.setFooter({ text: rodape });
    }
    
    await canal.send({ embeds: [embed] });
  } catch (error) {
    console.error('Erro ao enviar boas vindas:', error);
  }
}

function getInvitesValidos(usuarioId) {
  const stats = db.prepare('SELECT * FROM contagem_invites WHERE usuario_id = ?').get(usuarioId);
  if (!stats) return 0;
  return Math.max(0, stats.total - stats.saidos - stats.fakes);
}

// ==================== EVENTO GUILD MEMBER REMOVE ====================
client.on('guildMemberRemove', async (member) => {
  if (member.user.bot) return;
  
  // Marca como saiu
  db.prepare('UPDATE membros SET saiu = 1 WHERE usuario_id = ?').run(member.id);
  
  // Verifica quem convidou
  const membroRegistro = db.prepare('SELECT * FROM membros WHERE usuario_id = ?').get(member.id);
  
  if (membroRegistro && membroRegistro.convidado_por && !membroRegistro.fake) {
    adicionarSaido(membroRegistro.convidado_por, 1);
  }
  
  // Envia mensagem de saída
  await enviarMensagemSaida(member);
});

// ==================== ENVIAR MENSAGEM DE SAÍDA ====================
async function enviarMensagemSaida(member) {
  const canalId = getConfig('saidaCanalId');
  if (!canalId) return;
  
  try {
    const canal = await member.guild.channels.fetch(canalId);
    if (!canal) return;
    
    const titulo = getConfig('saidaTitulo') || '👋 Um membro saiu';
    let descricao = getConfig('saidaMensagem') || 
      `**{username}** saiu do servidor.\nTotal de membros: **{membercount}**`;
    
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
    console.error('Erro ao enviar mensagem de saída:', error);
  }
}

// ==================== COMANDO /INVITES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  if (interaction.commandName === 'invites') {
    const usuario = interaction.options.getUser('usuario') || interaction.user;
    const membro = interaction.guild.members.cache.get(usuario.id);
    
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
  
  // ==================== COMANDO /RESETA ====================
  if (interaction.commandName === 'reseta') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Você não tem permissão para usar este comando!', ephemeral: true });
    }
    
    const usuario = interaction.options.getUser('usuario');
    
    resetarInvites(usuario.id);
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('🔄 Invites Resetados')
      .setDescription(`Os invites de **${usuario.username}** foram resetados com sucesso!`)
      .setThumbnail(usuario.displayAvatarURL({ dynamic: true }));
    
    await interaction.reply({ embeds: [embed] });
  }
  
  // ==================== COMANDO /CONFIG BOASVINDAS ====================
  if (interaction.commandName === 'config' && interaction.options.getSubcommand() === 'boasvindas') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Você não tem permissão para usar este comando!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('⚙️ CONFIGURAÇÕES - BOAS VINDAS & INVITES')
      .setDescription('Configure todas as opções do sistema de boas vindas e invites:')
      .setFooter({ text: 'Painel Administrativo' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_canal')
          .setLabel('📥 Canal Boas Vindas')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_mensagem')
          .setLabel('✏️ Mensagem Boas Vindas')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_banner')
          .setLabel('🖼️ Banner/Imagem')
          .setStyle(ButtonStyle.Primary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_saida_canal')
          .setLabel('📤 Canal Saída')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_saida_mensagem')
          .setLabel('✏️ Mensagem Saída')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_cor')
          .setLabel('🎨 Cor do Embed')
          .setStyle(ButtonStyle.Secondary)
      );
    
    const botoes3 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_rodape')
          .setLabel('📝 Rodapé')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cfg_boasvindas_titulo')
          .setLabel('📌 Título')
          .setStyle(ButtonStyle.Secondary)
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
  
  if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
    return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
  }
  
  // ========== CANAL BOAS VINDAS ==========
  if (customId === 'cfg_boasvindas_canal') {
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_boasvindas_canal')
      .setPlaceholder('Selecione o canal de boas vindas')
      .addOptions(
        canais.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '📥'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    await interaction.reply({ content: 'Selecione o canal para mensagens de boas vindas:', components: [row], ephemeral: true });
  }
  
  // ========== CANAL SAÍDA ==========
  if (customId === 'cfg_saida_canal') {
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_saida_canal')
      .setPlaceholder('Selecione o canal de saída')
      .addOptions(
        canais.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '📤'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    await interaction.reply({ content: 'Selecione o canal para mensagens de saída:', components: [row], ephemeral: true });
  }
  
  // ========== MENSAGEM BOAS VINDAS ==========
  if (customId === 'cfg_boasvindas_mensagem') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_mensagem')
      .setTitle('✏️ Mensagem de Boas Vindas');
    
    const mensagemInput = new TextInputBuilder()
      .setCustomId('mensagem_texto')
      .setLabel('Mensagem (variáveis: {user}, {server}, {inviter}, {membercount}, {invites})')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setValue(getConfig('boasvindasMensagem') || 'Olá {user}, seja bem-vindo(a) ao {server}!\nConvidado por: {inviter}');
    
    modal.addComponents(new ActionRowBuilder().addComponents(mensagemInput));
    await interaction.showModal(modal);
  }
  
  // ========== MENSAGEM SAÍDA ==========
  if (customId === 'cfg_saida_mensagem') {
    const modal = new ModalBuilder()
      .setCustomId('modal_saida_mensagem')
      .setTitle('✏️ Mensagem de Saída');
    
    const mensagemInput = new TextInputBuilder()
      .setCustomId('mensagem_texto')
      .setLabel('Mensagem (variáveis: {username}, {server}, {membercount})')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setValue(getConfig('saidaMensagem') || '{username} saiu do servidor.');
    
    modal.addComponents(new ActionRowBuilder().addComponents(mensagemInput));
    await interaction.showModal(modal);
  }
  
  // ========== BANNER ==========
  if (customId === 'cfg_boasvindas_banner') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_banner')
      .setTitle('🖼️ Banner/Imagem de Boas Vindas');
    
    const bannerInput = new TextInputBuilder()
      .setCustomId('banner_url')
      .setLabel('URL da Imagem/GIF (deixe vazio para remover)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(getConfig('boasvindasBanner') || '');
    
    modal.addComponents(new ActionRowBuilder().addComponents(bannerInput));
    await interaction.showModal(modal);
  }
  
  // ========== COR ==========
  if (customId === 'cfg_boasvindas_cor') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_cor')
      .setTitle('🎨 Cor do Embed');
    
    const corInput = new TextInputBuilder()
      .setCustomId('cor_hex')
      .setLabel('Cor em HEX (ex: #00FF00)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue(getConfig('boasvindasCor') || '#00FF00');
    
    modal.addComponents(new ActionRowBuilder().addComponents(corInput));
    await interaction.showModal(modal);
  }
  
  // ========== RODAPÉ ==========
  if (customId === 'cfg_boasvindas_rodape') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_rodape')
      .setTitle('📝 Rodapé do Embed');
    
    const rodapeInput = new TextInputBuilder()
      .setCustomId('rodape_texto')
      .setLabel('Texto do rodapé (deixe vazio para remover)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(getConfig('boasvindasRodape') || '');
    
    modal.addComponents(new ActionRowBuilder().addComponents(rodapeInput));
    await interaction.showModal(modal);
  }
  
  // ========== TÍTULO ==========
  if (customId === 'cfg_boasvindas_titulo') {
    const modal = new ModalBuilder()
      .setCustomId('modal_boasvindas_titulo')
      .setTitle('📌 Título do Embed');
    
    const tituloInput = new TextInputBuilder()
      .setCustomId('titulo_texto')
      .setLabel('Título da mensagem de boas vindas')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue(getConfig('boasvindasTitulo') || '🎉 Bem-vindo ao Servidor!');
    
    modal.addComponents(new ActionRowBuilder().addComponents(tituloInput));
    await interaction.showModal(modal);
  }
});

// ==================== HANDLERS DE SELECT MENU ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;
  
  const customId = interaction.customId;
  
  if (customId === 'select_boasvindas_canal') {
    const canalId = interaction.values[0];
    setConfig('boasvindasCanalId', canalId);
    const canal = await interaction.guild.channels.fetch(canalId);
    await interaction.reply({ content: `✅ Canal de boas vindas configurado: **${canal.name}**`, ephemeral: true });
  }
  
  if (customId === 'select_saida_canal') {
    const canalId = interaction.values[0];
    setConfig('saidaCanalId', canalId);
    const canal = await interaction.guild.channels.fetch(canalId);
    await interaction.reply({ content: `✅ Canal de saída configurado: **${canal.name}**`, ephemeral: true });
  }
});

// ==================== HANDLERS DE MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  
  const customId = interaction.customId;
  
  if (customId === 'modal_boasvindas_mensagem') {
    const mensagem = interaction.fields.getTextInputValue('mensagem_texto');
    setConfig('boasvindasMensagem', mensagem);
    await interaction.reply({ content: '✅ Mensagem de boas vindas atualizada!', ephemeral: true });
  }
  
  if (customId === 'modal_saida_mensagem') {
    const mensagem = interaction.fields.getTextInputValue('mensagem_texto');
    setConfig('saidaMensagem', mensagem);
    await interaction.reply({ content: '✅ Mensagem de saída atualizada!', ephemeral: true });
  }
  
  if (customId === 'modal_boasvindas_banner') {
    const banner = interaction.fields.getTextInputValue('banner_url');
    if (banner) {
      setConfig('boasvindasBanner', banner);
      await interaction.reply({ content: '✅ Banner/imagem configurado!', ephemeral: true });
    } else {
      db.prepare('DELETE FROM config WHERE chave = ?').run('boasvindasBanner');
      await interaction.reply({ content: '✅ Banner removido!', ephemeral: true });
    }
  }
  
  if (customId === 'modal_boasvindas_cor') {
    const cor = interaction.fields.getTextInputValue('cor_hex');
    setConfig('boasvindasCor', cor);
    await interaction.reply({ content: `✅ Cor configurada: **${cor}**`, ephemeral: true });
  }
  
  if (customId === 'modal_boasvindas_rodape') {
    const rodape = interaction.fields.getTextInputValue('rodape_texto');
    if (rodape) {
      setConfig('boasvindasRodape', rodape);
      await interaction.reply({ content: '✅ Rodapé configurado!', ephemeral: true });
    } else {
      db.prepare('DELETE FROM config WHERE chave = ?').run('boasvindasRodape');
      await interaction.reply({ content: '✅ Rodapé removido!', ephemeral: true });
    }
  }
  
  if (customId === 'modal_boasvindas_titulo') {
    const titulo = interaction.fields.getTextInputValue('titulo_texto');
    setConfig('boasvindasTitulo', titulo);
    await interaction.reply({ content: '✅ Título atualizado!', ephemeral: true });
  }
});

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
});
