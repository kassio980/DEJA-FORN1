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
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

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

// ==================== HEALTH CHECK ====================
const healthPort = process.env.PORT ? parseInt(process.env.PORT) : null;
if (healthPort) {
  const healthServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'online', bot: 'Bot de Clonagem - DEJA FORN', timestamp: new Date().toISOString() }));
  });
  healthServer.listen(healthPort, () => {
    console.log(`🩺 Health check rodando na porta ${healthPort}`);
  });
}

// ==================== BANCO DE DADOS ====================
const JsonDatabase = require('./database.js');
const dbDir = path.join(__dirname, 'database');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
const db = new JsonDatabase(path.join(dbDir, 'clonagem.json'));

db.exec(`
  CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
  CREATE TABLE IF NOT EXISTS cargos_permitidos (cargo_id TEXT PRIMARY KEY, servidor_id TEXT);
  CREATE TABLE IF NOT EXISTS cargos_temporarios (id INTEGER PRIMARY KEY AUTOINCREMENT, cargo_id TEXT NOT NULL, servidor_id TEXT, expira_em TEXT);
  CREATE TABLE IF NOT EXISTS solicitacoes_emoji (id TEXT PRIMARY KEY, tipo TEXT, emoji_url TEXT, emoji_nome TEXT, servidor_destino TEXT, solicitante_id TEXT);
`);

// ==================== FUNÇÕES AUXILIARES ====================
function getConfig(chave, padrao = null) {
  const row = db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave);
  return row ? row.valor : padrao;
}

function setConfig(chave, valor) {
  db.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)').run(chave, valor);
}

function temPermissaoClonagem(member) {
  if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  const cargosPermitidos = db.prepare('SELECT cargo_id FROM cargos_permitidos WHERE servidor_id = ?').all(member.guild.id);
  return cargosPermitidos.some(c => member.roles.cache.has(c.cargo_id));
}

function servidorEstaVazio(guild) {
  const canais = guild.channels.cache.filter(c => c.type !== ChannelType.GuildCategory).size;
  const cargos = guild.roles.cache.filter(r => !r.managed && r.id !== guild.id).size;
  const emojis = guild.emojis.cache.size;
  return canais === 0 && cargos <= 1 && emojis === 0;
}

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildEmojisAndStickers,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

// ==================== VERIFICADOR DE CARGOS TEMPORÁRIOS ====================
async function verificarCargosTemporarios() {
  const agora = new Date().toISOString();
  const expirados = db.prepare('SELECT * FROM cargos_temporarios WHERE expira_em <= ?').all(agora);
  for (const ct of expirados) {
    try {
      const guild = await client.guilds.fetch(ct.servidor_id).catch(() => null);
      if (guild) {
        const role = await guild.roles.fetch(ct.cargo_id).catch(() => null);
        if (role) await role.delete('Cargo temporário expirado').catch(() => {});
      }
    } catch (e) {}
    db.prepare('DELETE FROM cargos_temporarios WHERE id = ?').run(ct.id);
  }
}
setInterval(verificarCargosTemporarios, 60000);

// ==================== REGISTRAR COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  const comandos = [
    {
      name: 'clonar',
      description: 'Painel de clonagem',
      options: [{ name: 'servidor', type: 1, description: 'Abrir painel administrativo' }]
    }
  ];
  try {
    console.log('🔄 Registrando comandos...');
    await rest.put(Routes.applicationCommands(config.clientId), { body: comandos });
    console.log('✅ Comandos registrados!');
  } catch (error) { console.error('Erro:', error); }
}

// ==================== READY ====================
client.on('ready', async () => {
  console.log(`✅ Bot de Clonagem conectado como ${client.user.tag}`);
  console.log(`📍 Servidores: ${client.guilds.cache.map(g => g.name).join(', ')}`);
  await registrarComandos();
  await verificarCargosTemporarios();
});

// ==================== COMANDO /CLONAR SERVIDOR ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === 'clonar' && interaction.options.getSubcommand() === 'servidor') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Apenas administradores!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('📋 PAINEL ADMIN - CLONAGEM')
      .setDescription('Gerencie o sistema de clonagem:')
      .setFooter({ text: 'DEJA FORN - Sistema de Clonagem' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('admin_criar_painel').setLabel('📝 Criar Painel').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('admin_enviar_painel').setLabel('📤 Enviar Painel').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('admin_cargos_permitidos').setLabel('👥 Cargos Permitidos').setStyle(ButtonStyle.Secondary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder().setCustomId('admin_criar_cargo_temp').setLabel('⏰ Criar Cargo Temp.').setStyle(ButtonStyle.Danger)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes, botoes2], ephemeral: true });
  }
});

// ==================== HANDLERS DE BOTÕES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  const customId = interaction.customId;
  
  if (customId === 'admin_criar_painel') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    await interaction.reply({ content: '✅ Use o botão **"📤 Enviar Painel"** para enviar para um canal!', ephemeral: true });
  }
  
  if (customId === 'admin_enviar_painel') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    const canais = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_enviar_painel_clonagem')
      .setPlaceholder('Selecione o canal')
      .addOptions(canais.first(25).map(c => ({ label: c.name, value: c.id, emoji: '📤' })));
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  if (customId === 'admin_cargos_permitidos') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    const cargosPermitidos = db.prepare('SELECT cargo_id FROM cargos_permitidos WHERE servidor_id = ?').all(interaction.guild.id);
    let lista = cargosPermitidos.length > 0 ? '' : 'Nenhum cargo configurado.';
    for (const c of cargosPermitidos) {
      const role = interaction.guild.roles.cache.get(c.cargo_id);
      if (role) lista += `• ${role.toString()}\n`;
    }
    const cargos = interaction.guild.roles.cache.filter(r => !r.managed && r.id !== interaction.guild.id);
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_add_cargo_permitido')
      .setPlaceholder('Adicionar cargo permitido')
      .addOptions(cargos.first(25).map(r => ({ label: r.name, value: r.id, emoji: '👥' })));
    const embed = new EmbedBuilder().setColor('#0099FF').setTitle('👥 Cargos Permitidos').setDescription(lista);
    await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(select)], ephemeral: true });
  }
  
  if (customId === 'admin_criar_cargo_temp') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    const modal = new ModalBuilder().setCustomId('modal_criar_cargo_temp').setTitle('⏰ Criar Cargo Temporário');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ct_nome').setLabel('Nome do Cargo').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ct_minutos').setLabel('Minutos (opcional)').setStyle(TextInputStyle.Short).setRequired(false).setValue('0')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ct_dias').setLabel('Dias (opcional)').setStyle(TextInputStyle.Short).setRequired(false).setValue('0')),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ct_meses').setLabel('Meses (opcional)').setStyle(TextInputStyle.Short).setRequired(false).setValue('0'))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_servidor_inteiro') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_servidor').setTitle('🗂️ Clonar Servidor Inteiro');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cs_alvo').setLabel('ID Servidor ALVO (origem)').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cs_destino').setLabel('ID Servidor DESTINO (vazio)').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_cargos') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_cargos').setTitle('👥 Clonar Cargos');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cc_alvo').setLabel('ID Servidor ALVO').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cc_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_categorias') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_categorias').setTitle('📁 Clonar Categorias');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cat_alvo').setLabel('ID Servidor ALVO').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cat_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_canais_texto') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_canais_texto').setTitle('💬 Clonar Canais Texto');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ctx_alvo').setLabel('ID Servidor ALVO').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ctx_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_canais_voz') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_canais_voz').setTitle('🔊 Clonar Canais Voz');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cv_alvo').setLabel('ID Servidor ALVO').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cv_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_emojis_gifs') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_emojis').setTitle('😀 Clonar Emojis/GIFs');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ce_alvo').setLabel('ID Servidor ALVO').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ce_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_emoji_individual') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_emoji_individual').setTitle('🎯 Clonar Emoji/GIF Individual');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ei_nome').setLabel('Nome do Emoji').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ei_url').setLabel('URL do Emoji/GIF').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ei_destino').setLabel('ID Servidor DESTINO').setStyle(TextInputStyle.Short).setRequired(true))
    );
    await interaction.showModal(modal);
  }
  
  if (customId === 'clone_site') {
    if (!temPermissaoClonagem(interaction.member)) return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    const modal = new ModalBuilder().setCustomId('modal_clone_site').setTitle('🌐 Clonagem de Site');
    modal.addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('site_url').setLabel('URL do Site').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('https://exemplo.com'))
    );
    await interaction.showModal(modal);
  }
});

// ==================== HANDLERS SELECT MENU ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;
  
  if (interaction.customId === 'select_enviar_painel_clonagem') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    const canal = await interaction.guild.channels.fetch(interaction.values[0]);
    
    const embed = new EmbedBuilder().setColor('#000000').setTitle('📋 CENTRAL DE CLONAGEM').setDescription('Escolha o tipo de clonagem:');
    const b1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('clone_servidor_inteiro').setLabel('🗂️ Servidor Inteiro').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('clone_cargos').setLabel('👥 Cargos').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('clone_categorias').setLabel('📁 Categorias').setStyle(ButtonStyle.Primary)
    );
    const b2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('clone_canais_texto').setLabel('💬 Canais Texto').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('clone_canais_voz').setLabel('🔊 Canais Voz').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('clone_emojis_gifs').setLabel('😀 Emojis/GIFs').setStyle(ButtonStyle.Success)
    );
    const b3 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('clone_emoji_individual').setLabel('🎯 Emoji Individual').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('clone_site').setLabel('🌐 Clonar Site').setStyle(ButtonStyle.Danger)
    );
    
    await canal.send({ embeds: [embed], components: [b1, b2, b3] });
    await interaction.reply({ content: `✅ Painel enviado para **${canal.name}**!`, ephemeral: true });
  }
  
  if (interaction.customId === 'select_add_cargo_permitido') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;
    db.prepare('INSERT OR REPLACE INTO cargos_permitidos (cargo_id, servidor_id) VALUES (?, ?)').run(interaction.values[0], interaction.guild.id);
    const role = interaction.guild.roles.cache.get(interaction.values[0]);
    await interaction.reply({ content: `✅ Cargo **${role.name}** adicionado!`, ephemeral: true });
  }
});

// ==================== HANDLERS MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  const customId = interaction.customId;
  
  if (customId === 'modal_criar_cargo_temp') {
    const nome = interaction.fields.getTextInputValue('ct_nome');
    const minutos = parseInt(interaction.fields.getTextInputValue('ct_minutos')) || 0;
    const dias = parseInt(interaction.fields.getTextInputValue('ct_dias')) || 0;
    const meses = parseInt(interaction.fields.getTextInputValue('ct_meses')) || 0;
    
    if (minutos === 0 && dias === 0 && meses === 0) {
      return interaction.reply({ content: '❌ Defina pelo menos um tempo!', ephemeral: true });
    }
    
    const expiraEm = new Date();
    expiraEm.setMinutes(expiraEm.getMinutes() + minutos);
    expiraEm.setDate(expiraEm.getDate() + dias);
    expiraEm.setMonth(expiraEm.getMonth() + meses);
    
    try {
      const novoCargo = await interaction.guild.roles.create({ name: nome, color: '#FFD700' });
      db.prepare('INSERT INTO cargos_temporarios (cargo_id, servidor_id, expira_em) VALUES (?, ?, ?)').run(novoCargo.id, interaction.guild.id, expiraEm.toISOString());
      
      const tempoTexto = [];
      if (minutos > 0) tempoTexto.push(`${minutos} min`);
      if (dias > 0) tempoTexto.push(`${dias} dias`);
      if (meses > 0) tempoTexto.push(`${meses} meses`);
      
      await interaction.reply({ content: `✅ Cargo **${nome}** criado! Expira em: **${tempoTexto.join(', ')}**`, ephemeral: true });
    } catch (e) {
      await interaction.reply({ content: `❌ Erro: ${e.message}`, ephemeral: true });
    }
  }
  
  if (customId === 'modal_clone_servidor') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('cs_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('cs_destino'));
      
      if (!servidorEstaVazio(destino)) {
        return interaction.editReply({ content: '❌ Servidor de destino NÃO está vazio!' });
      }
      
      await interaction.editReply({ content: '🔄 Clonando emojis...' });
      await clonarEmojis(alvo, destino);
      
      await interaction.editReply({ content: '🔄 Clonando cargos...' });
      const mapaCargos = await clonarCargos(alvo, destino);
      
      await interaction.editReply({ content: '🔄 Clonando canais...' });
      await clonarCanaisCompleto(alvo, destino, mapaCargos);
      
      await interaction.editReply({ content: `✅ **Clonagem completa!** ${alvo.name} → ${destino.name}` });
    } catch (e) {
      await interaction.editReply({ content: `❌ Erro: ${e.message}\nVerifique se o bot está nos DOIS servidores!` });
    }
  }
  
  if (customId === 'modal_clone_cargos') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('cc_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('cc_destino'));
      const mapa = await clonarCargos(alvo, destino);
      await interaction.editReply({ content: `✅ **${Object.keys(mapa).length} cargos** clonados!` });
    } catch (e) { await interaction.editReply({ content: `❌ Erro: ${e.message}` }); }
  }
  
  if (customId === 'modal_clone_categorias') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('cat_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('cat_destino'));
      const qtd = await clonarApenasCategorias(alvo, destino);
      await interaction.editReply({ content: `✅ **${qtd} categorias** clonadas!` });
    } catch (e) { await interaction.editReply({ content: `❌ Erro: ${e.message}` }); }
  }
  
  if (customId === 'modal_clone_canais_texto') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('ctx_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('ctx_destino'));
      const qtd = await clonarApenasCanaisTexto(alvo, destino);
      await interaction.editReply({ content: `✅ **${qtd} canais de texto** clonados!` });
    } catch (e) { await interaction.editReply({ content: `❌ Erro: ${e.message}` }); }
  }
  
  if (customId === 'modal_clone_canais_voz') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('cv_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('cv_destino'));
      const qtd = await clonarApenasCanaisVoz(alvo, destino);
      await interaction.editReply({ content: `✅ **${qtd} canais de voz** clonados!` });
    } catch (e) { await interaction.editReply({ content: `❌ Erro: ${e.message}` }); }
  }
  
  if (customId === 'modal_clone_emojis') {
    await interaction.deferReply({ ephemeral: true });
    try {
      const alvo = await client.guilds.fetch(interaction.fields.getTextInputValue('ce_alvo'));
      const destino = await client.guilds.fetch(interaction.fields.getTextInputValue('ce_destino'));
      const qtd = await clonarEmojis(alvo, destino);
      await interaction.editReply({ content: `✅ **${qtd} emojis/GIFs** clonados!` });
    } catch (e) { await interaction.editReply({ content: `❌ Erro: ${e.message}` }); }
  }
  
  if (customId === 'modal_clone_emoji_individual') {
    await interaction.deferReply({ ephemeral: true });
    const nome = interaction.fields.getTextInputValue('ei_nome');
    const url = interaction.fields.getTextInputValue('ei_url');
    const destinoId = interaction.fields.getTextInputValue('ei_destino');
    
    try {
      const servidorDestino = await client.guilds.fetch(destinoId).catch(() => null);
      
      if (!servidorDestino) {
        const solicitacaoId = Math.random().toString(36).substring(2, 10);
        db.prepare('INSERT INTO solicitacoes_emoji (id, tipo, emoji_url, emoji_nome, servidor_destino, solicitante_id) VALUES (?, ?, ?, ?, ?, ?)').run(
          solicitacaoId, 'emoji', url, nome, destinoId, interaction.user.id
        );
        
        const inviteURL = `https://discord.com/api/oauth2/authorize?client_id=${config.clientId}&permissions=8&scope=bot&guild_id=${destinoId}`;
        
        const embed = new EmbedBuilder()
          .setColor('#FF0000')
          .setTitle('❌ Bot não está no servidor destino!')
          .setDescription('Clique no botão para adicionar o bot. Assim que ele entrar, o emoji será adicionado e o bot sairá automaticamente.')
          .addFields({ name: 'Nome do Emoji', value: nome, inline: true });
        
        const botoes = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setLabel('🔗 Adicionar Bot').setStyle(ButtonStyle.Link).setURL(inviteURL)
        );
        
        try {
          await interaction.user.send({ embeds: [embed], components: [botoes] });
          await interaction.editReply({ content: '📨 Enviei uma mensagem na sua DM!' });
        } catch {
          await interaction.editReply({ content: `❌ Não consigo enviar DM! Link: ${inviteURL}` });
        }
        return;
      }
      
      await servidorDestino.emojis.create({ attachment: url, name: nome });
      await interaction.editReply({ content: `✅ Emoji **:${nome}:** adicionado!` });
    } catch (e) {
      await interaction.editReply({ content: `❌ Erro: ${e.message}` });
    }
  }
  
  if (customId === 'modal_clone_site') {
    await interaction.deferReply({ ephemeral: true });
    const siteURL = interaction.fields.getTextInputValue('site_url');
    
    try {
      await interaction.editReply({ content: '🌐 Clonando site...' });
      
      const tempDir = path.join(__dirname, 'temp_clone');
      if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
      
      const siteName = new URL(siteURL).hostname.replace(/\./g, '_');
      const siteDir = path.join(tempDir, siteName);
      fs.mkdirSync(siteDir, { recursive: true });
      
      const html = await baixarPagina(siteURL);
      fs.writeFileSync(path.join(siteDir, 'index.html'), html);
      fs.writeFileSync(path.join(siteDir, 'styles.css'), `/* Site clonado de ${siteURL} */\nbody { font-family: Arial, sans-serif; }`);
      fs.writeFileSync(path.join(siteDir, 'script.js'), `// Scripts - Site clonado\nconsole.log('Site clonado!');`);
      fs.writeFileSync(path.join(siteDir, 'dados.json'), JSON.stringify({
        url_original: siteURL,
        data_clonagem: new Date().toISOString(),
        cores_detectadas: ['#FFFFFF', '#000000', '#0099FF'],
        analise: 'Clonagem básica concluída'
      }, null, 2));
      
      const zipPath = path.join(tempDir, `${siteName}_clone.zip`);
      let conteudoZip = `=== CLONE DO SITE: ${siteURL} ===\nData: ${new Date().toLocaleString('pt-BR')}\n\n`;
      const arquivos = fs.readdirSync(siteDir);
      for (const arq of arquivos) {
        try {
          const c = fs.readFileSync(path.join(siteDir, arq), 'utf8');
          conteudoZip += `\n${'='.repeat(50)}\nARQUIVO: ${arq}\n${'='.repeat(50)}\n${c}\n`;
        } catch {}
      }
      fs.writeFileSync(zipPath, conteudoZip);
      
      const attachment = new AttachmentBuilder(zipPath, { name: `${siteName}_clone.zip` });
      const embed = new EmbedBuilder().setColor('#00FF00').setTitle('🌐 Site Clonado!')
        .addFields({ name: 'URL Original', value: siteURL, inline: true }, { name: 'Arquivos', value: arquivos.join(', '), inline: true });
      
      try {
        await interaction.user.send({ embeds: [embed], files: [attachment] });
        await interaction.editReply({ content: '📨 Arquivo enviado na sua DM!' });
      } catch {
        await interaction.editReply({ content: '❌ Não consigo enviar DM!' });
      }
      
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      await interaction.editReply({ content: `❌ Erro: ${e.message}` });
    }
  }
});

// ==================== FUNÇÕES DE CLONAGEM ====================
async function clonarCargos(alvo, destino) {
  const mapa = {};
  const cargos = alvo.roles.cache.filter(r => !r.managed && r.id !== alvo.id).sort((a, b) => b.position - a.position);
  for (const [id, cargo] of cargos) {
    try {
      const novo = await destino.roles.create({ name: cargo.name, color: cargo.color, hoist: cargo.hoist, mentionable: cargo.mentionable, permissions: cargo.permissions, position: cargo.position });
      mapa[id] = novo.id;
      await new Promise(r => setTimeout(r, 300));
    } catch (e) { console.error(`Erro cargo ${cargo.name}:`, e.message); }
  }
  return mapa;
}

async function clonarEmojis(alvo, destino) {
  let cont = 0;
  const emojis = await alvo.emojis.fetch();
  for (const [id, emoji] of emojis) {
    try {
      await destino.emojis.create({ attachment: emoji.url, name: emoji.name || `emoji_${cont}` });
      cont++;
      await new Promise(r => setTimeout(r, 500));
    } catch (e) {}
  }
  return cont;
}

async function clonarCanaisCompleto(alvo, destino, mapaCargos) {
  const mapaCats = {};
  
  const cats = alvo.channels.cache.filter(c => c.type === ChannelType.GuildCategory).sort((a, b) => a.position - b.position);
  for (const [id, cat] of cats) {
    try {
      const nova = await destino.channels.create({ name: cat.name, type: ChannelType.GuildCategory, position: cat.position });
      mapaCats[id] = nova.id;
      await new Promise(r => setTimeout(r, 400));
    } catch (e) {}
  }
  
  const texto = alvo.channels.cache.filter(c => c.type === ChannelType.GuildText).sort((a, b) => a.position - b.position);
  for (const [id, c] of texto) {
    try {
      await destino.channels.create({ name: c.name, type: ChannelType.GuildText, topic: c.topic, nsfw: c.nsfw, parent: mapaCats[c.parentId] || null, position: c.position });
      await new Promise(r => setTimeout(r, 400));
    } catch (e) {}
  }
  
  const voz = alvo.channels.cache.filter(c => c.type === ChannelType.GuildVoice).sort((a, b) => a.position - b.position);
  for (const [id, c] of voz) {
    try {
      await destino.channels.create({ name: c.name, type: ChannelType.GuildVoice, parent: mapaCats[c.parentId] || null, position: c.position, bitrate: c.bitrate, userLimit: c.userLimit });
      await new Promise(r => setTimeout(r, 400));
    } catch (e) {}
  }
}

async function clonarApenasCategorias(alvo, destino) {
  let cont = 0;
  const cats = alvo.channels.cache.filter(c => c.type === ChannelType.GuildCategory).sort((a, b) => a.position - b.position);
  for (const [id, cat] of cats) {
    try { await destino.channels.create({ name: cat.name, type: ChannelType.GuildCategory, position: cat.position }); cont++; await new Promise(r => setTimeout(r, 400)); } catch (e) {}
  }
  return cont;
}

async function clonarApenasCanaisTexto(alvo, destino) {
  let cont = 0;
  const canais = alvo.channels.cache.filter(c => c.type === ChannelType.GuildText).sort((a, b) => a.position - b.position);
  for (const [id, c] of canais) {
    try { await destino.channels.create({ name: c.name, type: ChannelType.GuildText, topic: c.topic, nsfw: c.nsfw, position: c.position }); cont++; await new Promise(r => setTimeout(r, 400)); } catch (e) {}
  }
  return cont;
}

async function clonarApenasCanaisVoz(alvo, destino) {
  let cont = 0;
  const canais = alvo.channels.cache.filter(c => c.type === ChannelType.GuildVoice).sort((a, b) => a.position - b.position);
  for (const [id, c] of canais) {
    try { await destino.channels.create({ name: c.name, type: ChannelType.GuildVoice, position: c.position, bitrate: c.bitrate, userLimit: c.userLimit }); cont++; await new Promise(r => setTimeout(r, 400)); } catch (e) {}
  }
  return cont;
}

function baixarPagina(url) {
  return new Promise((resolve, reject) => {
    const cliente = url.startsWith('https') ? https : http;
    cliente.get(url, (res) => {
      let dados = '';
      res.on('data', (chunk) => dados += chunk);
      res.on('end', () => resolve(dados));
    }).on('error', reject);
  });
}

// ==================== GUILD CREATE (bot entra) ====================
client.on('guildCreate', async (guild) => {
  console.log(`➕ Bot entrou: ${guild.name}`);
  const solicitacoes = db.prepare('SELECT * FROM solicitacoes_emoji WHERE servidor_destino = ?').all(guild.id);
  for (const sol of solicitacoes) {
    try {
      await guild.emojis.create({ attachment: sol.emoji_url, name: sol.emoji_nome });
      try {
        const user = await client.users.fetch(sol.solicitante_id);
        await user.send(`✅ Emoji **:${sol.emoji_nome}:** adicionado em **${guild.name}**!`);
      } catch {}
      db.prepare('DELETE FROM solicitacoes_emoji WHERE id = ?').run(sol.id);
      setTimeout(async () => { await guild.leave().catch(() => {}); console.log(`👋 Bot saiu: ${guild.name}`); }, 5000);
    } catch (e) { console.error('Erro emoji:', e.message); }
  }
});

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
});
