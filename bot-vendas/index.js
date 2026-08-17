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
const axios = require('axios');
const QRCode = require('qrcode');
const express = require('express');
const bodyParser = require('body-parser');
const fs = require('fs');
const path = require('path');

// ==================== CONFIGURAÇÃO ====================
// Suporta tanto variáveis de ambiente (Render) quanto arquivo config.json (local)
let config = {};

// Tenta carregar do ambiente primeiro (Render)
if (process.env.BOT_TOKEN) {
  config = {
    token: process.env.BOT_TOKEN,
    clientId: process.env.CLIENT_ID || '',
    prefix: process.env.PREFIX || '/',
    asaasApiKey: process.env.ASAAS_API_KEY || '',
    asaasBaseUrl: process.env.ASAAS_BASE_URL || 'https://www.asaas.com/api/v3',
    webhookPort: process.env.PORT ? parseInt(process.env.PORT) : (process.env.WEBHOOK_PORT ? parseInt(process.env.WEBHOOK_PORT) : 3000),
    webhookSecret: process.env.WEBHOOK_SECRET || '',
    ownerIds: process.env.OWNER_IDS ? process.env.OWNER_IDS.split(',') : ['1495523007798706197', '1504181533353705675']
  };
} else {
  // Fallback para arquivo local
  const configPath = path.join(__dirname, 'config.json');
  if (!fs.existsSync(configPath)) {
    console.error('❌ Nenhuma configuração encontrada!');
    console.error('   - No Render: Configure as variáveis de ambiente');
    console.error('   - Local: Crie um config.json baseado no config.example.json');
    process.exit(1);
  }
  config = require(configPath);
}


// ==================== BANCO DE DADOS ====================
const dbDir = path.join(__dirname, 'database');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir);
const db = new JsonDatabase(path.join(dbDir, 'vendas.json'));

db.exec(`
  CREATE TABLE IF NOT EXISTS produtos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT NOT NULL,
    descricao TEXT,
    valor REAL NOT NULL,
    entrega TEXT,
    estoque INTEGER DEFAULT 0,
    criado_por TEXT,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  
  CREATE TABLE IF NOT EXISTS vendas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id INTEGER,
    usuario_id TEXT,
    usuario_nome TEXT,
    quantidade INTEGER DEFAULT 1,
    valor_total REAL,
    canal_id TEXT,
    status TEXT DEFAULT 'pendente',
    pagamento_id TEXT,
    pix_codigo TEXT,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    pago_em DATETIME,
    FOREIGN KEY (produto_id) REFERENCES produtos(id)
  );
  
  CREATE TABLE IF NOT EXISTS cupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT UNIQUE NOT NULL,
    tipo TEXT NOT NULL,
    valor REAL NOT NULL,
    usos INTEGER DEFAULT 0,
    max_usos INTEGER DEFAULT 0,
    ativo INTEGER DEFAULT 1
  );
  
  CREATE TABLE IF NOT EXISTS config (
    chave TEXT PRIMARY KEY,
    valor TEXT
  );
  
  CREATE TABLE IF NOT EXISTS carteira (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    saldo REAL DEFAULT 0,
    total_vendas REAL DEFAULT 0,
    ultima_venda REAL DEFAULT 0
  );
  
  CREATE TABLE IF NOT EXISTS notificacoes_estoque (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    produto_id INTEGER,
    usuario_id TEXT,
    notificado INTEGER DEFAULT 0,
    FOREIGN KEY (produto_id) REFERENCES produtos(id)
  );
  
  CREATE TABLE IF NOT EXISTS canais_compra (
    canal_id TEXT PRIMARY KEY,
    usuario_id TEXT,
    produto_id INTEGER,
    quantidade INTEGER DEFAULT 1,
    cupom_aplicado TEXT,
    valor_final REAL
  );
`);

// Inicializa carteira se não existir
const carteiraCheck = db.prepare('SELECT COUNT(*) as total FROM carteira').get();
if (!carteiraCheck || carteiraCheck.total === 0) {
  db.prepare('INSERT INTO carteira (saldo, total_vendas, ultima_venda) VALUES (0, 0, 0)').run();
}

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

// ==================== FUNÇÕES AUXILIARES ====================
function getConfig(chave) {
  const row = db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave);
  return row ? row.valor : null;
}

function setConfig(chave, valor) {
  db.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)').run(chave, valor);
}

function formatarValor(valor) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function isOwner(userId) {
  return config.ownerIds.includes(userId);
}

function isAdmin(member) {
  const adminRoleId = getConfig('adminRoleId');
  if (!adminRoleId) return isOwner(member.id);
  return member.roles.cache.has(adminRoleId) || isOwner(member.id);
}

// ==================== API ASAAS ====================
const asaas = axios.create({
  baseURL: config.asaasBaseUrl,
  headers: {
    'access_token': config.asaasApiKey,
    'Content-Type': 'application/json'
  }
});

async function criarCobrancaPix(valor, descricao, clienteNome, clienteEmail) {
  try {
    const response = await asaas.post('/payments', {
      billingType: 'PIX',
      value: valor,
      description: descricao,
      customer: {
        name: clienteNome,
        email: clienteEmail || 'cliente@exemplo.com'
      },
      dueDate: new Date(Date.now() + 3600000).toISOString().split('T')[0]
    });
    return response.data;
  } catch (error) {
    console.error('Erro ao criar cobrança:', error.response?.data || error.message);
    throw error;
  }
}

async function getQrCode(paymentId) {
  try {
    const response = await asaas.get(`/payments/${paymentId}/pixQrCode`);
    return response.data;
  } catch (error) {
    console.error('Erro ao obter QR Code:', error.response?.data || error.message);
    throw error;
  }
}

// ==================== WEBHOOK EXPRESS ====================
const app = express();
app.use(bodyParser.json());

// Health check para o Render
app.get('/', (req, res) => {
  res.json({ 
    status: 'online', 
    bot: 'Bot de Vendas - DEJA FORN',
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.post('/webhook/asaas', async (req, res) => {
  try {
    const evento = req.body;
    
    if (evento.event === 'PAYMENT_RECEIVED' || evento.event === 'PAYMENT_CONFIRMED') {
      const pagamentoId = evento.payment?.id;
      if (!pagamentoId) return res.sendStatus(200);
      
      const venda = db.prepare('SELECT * FROM vendas WHERE pagamento_id = ?').get(pagamentoId);
      if (!venda || venda.status === 'pago') return res.sendStatus(200);
      
      await processarPagamentoConfirmado(venda);
    }
    
    res.sendStatus(200);
  } catch (error) {
    console.error('Erro no webhook:', error);
    res.sendStatus(500);
  }
});

async function processarPagamentoConfirmado(venda) {
  db.prepare('UPDATE vendas SET status = ?, pago_em = CURRENT_TIMESTAMP WHERE id = ?').run('pago', venda.id);
  
  const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(venda.produto_id);
  if (!produto) return;
  
  // Atualiza estoque
  if (produto.estoque > 0) {
    const novoEstoque = Math.max(0, produto.estoque - venda.quantidade);
    db.prepare('UPDATE produtos SET estoque = ? WHERE id = ?').run(novoEstoque, produto.id);
    
    // Verifica se esgotou
    if (novoEstoque === 0 && produto.estoque > 0) {
      // Produto esgotou
    }
  }
  
  // Atualiza carteira
  db.prepare('UPDATE carteira SET saldo = saldo + ?, total_vendas = total_vendas + ?, ultima_venda = ?').run(
    venda.valor_total, venda.valor_total, venda.valor_total
  );
  
  // Entrega do produto na DM
  try {
    const usuario = await client.users.fetch(venda.usuario_id);
    if (usuario) {
      const embedEntrega = new EmbedBuilder()
        .setColor('#00FF00')
        .setTitle('✅ PRODUTO ENTREGUE - DEJA FORN')
        .setDescription(`Obrigado pela sua compra! Aqui está o seu produto:`)
        .addFields(
          { name: '📦 Produto', value: produto.titulo, inline: true },
          { name: '💰 Valor Pago', value: formatarValor(venda.valor_total), inline: true },
          { name: '📊 Quantidade', value: `${venda.quantidade}x`, inline: true }
        )
        .setImage('https://i.imgur.com/placeholder.png')
        .setFooter({ text: 'DEJA FORN' });
      
      const botoesEntrega = new ActionRowBuilder()
        .addComponents(
          new ButtonBuilder()
            .setCustomId(`comprar_novamente_${produto.id}`)
            .setLabel('🛒 Comprar Novamente')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`copiar_produto_${venda.id}`)
            .setLabel('📋 Copiar Produto')
            .setStyle(ButtonStyle.Secondary)
        );
      
      await usuario.send({
        embeds: [embedEntrega],
        components: [botoesEntrega]
      });
      
      // Envia a entrega automática
      if (produto.entrega) {
        await usuario.send({
          content: `**📥 Conteúdo da Entrega:**\n${produto.entrega}`
        });
      }
    }
  } catch (error) {
    console.error('Erro ao enviar DM:', error);
  }
  
  // Dá cargo de cliente
  const clienteRoleId = getConfig('clienteRoleId');
  if (clienteRoleId) {
    try {
      const guildId = getConfig('guildId');
      if (guildId) {
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(venda.usuario_id).catch(() => null);
        if (member) {
          await member.roles.add(clienteRoleId).catch(() => {});
        }
      }
    } catch (error) {
      console.error('Erro ao dar cargo:', error);
    }
  }
  
  // Renomeia canal e fecha
  if (venda.canal_id) {
    try {
      const canal = await client.channels.fetch(venda.canal_id).catch(() => null);
      if (canal) {
        await canal.setName(`✔️-${canal.name.replace(/^compra-/, '')}`).catch(() => {});
        
        setTimeout(async () => {
          await canal.delete().catch(() => {});
        }, 120000);
      }
    } catch (error) {
      console.error('Erro ao fechar canal:', error);
    }
  }
  
  // Limpa registro de canal de compra
  db.prepare('DELETE FROM canais_compra WHERE canal_id = ?').run(venda.canal_id);
  
  // Envia log de vendas
  await enviarLogVenda(venda, produto);
}

async function enviarLogVenda(venda, produto) {
  const logCanalId = getConfig('logCanalId');
  if (!logCanalId) return;
  
  try {
    const canal = await client.channels.fetch(logCanalId);
    if (!canal) return;
    
    const usuario = await client.users.fetch(venda.usuario_id).catch(() => null);
    
    // Cria imagem de log simples
    const embedLog = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('DEJA FORN')
      .setDescription('**NOVA VENDA REALIZADA!**')
      .addFields(
        { name: '📦 Produto', value: produto.titulo, inline: true },
        { name: '💰 Valor', value: formatarValor(venda.valor_total), inline: true },
        { name: '👤 Comprador', value: usuario ? usuario.username : 'Desconhecido', inline: true }
      )
      .setThumbnail(usuario ? usuario.displayAvatarURL({ dynamic: true }) : null)
      .setFooter({ text: 'DEJA FORN - Vendas' })
      .setTimestamp();
    
    const botaoCompra = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId(`log_comprar_${produto.id}`)
          .setLabel('🛒 Comprar')
          .setStyle(ButtonStyle.Primary)
      );
    
    await canal.send({
      content: `+ 1 vendas pessoal corre e compre antes que acabe @everyone @here`,
      embeds: [embedLog],
      components: [botaoCompra]
    });
  } catch (error) {
    console.error('Erro ao enviar log:', error);
  }
}

// ==================== REGISTRO DE COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  
  const comandos = [
    {
      name: 'painel',
      description: 'Painel administrativo de vendas',
      options: [
        {
          name: 'vendas',
          type: 1,
          description: 'Abrir painel de vendas'
        }
      ]
    }
  ];
  
  try {
    console.log('🔄 Registrando comandos slash...');
    await rest.put(
      Routes.applicationCommands(config.clientId),
      { body: comandos }
    );
    console.log('✅ Comandos registrados!');
  } catch (error) {
    console.error('Erro ao registrar comandos:', error);
  }
}

// ==================== EVENTOS DISCORD ====================
client.on('ready', async () => {
  console.log(`✅ Bot de Vendas conectado como ${client.user.tag}`);
  await registrarComandos();
  
  // Tenta reconectar ao canal de voz
  const voiceChannelId = getConfig('voiceChannelId');
  const guildId = getConfig('guildId');
  if (voiceChannelId && guildId) {
    try {
      const guild = await client.guilds.fetch(guildId);
      const channel = await guild.channels.fetch(voiceChannelId);
      if (channel && channel.type === ChannelType.GuildVoice) {
        await channel.join().catch(() => {});
        console.log('🔊 Conectado ao canal de voz permanente');
      }
    } catch (error) {
      console.error('Erro ao conectar voz:', error);
    }
  }
  
  // Verificador de reconexão de voz a cada 60 segundos
  setInterval(async () => {
    const vChannelId = getConfig('voiceChannelId');
    const vGuildId = getConfig('guildId');
    if (vChannelId && vGuildId) {
      try {
        const guild = await client.guilds.fetch(vGuildId);
        const me = guild.members.me;
        if (!me.voice.channel || me.voice.channel.id !== vChannelId) {
          const channel = await guild.channels.fetch(vChannelId);
          if (channel && channel.type === ChannelType.GuildVoice) {
            await channel.join().catch(() => {});
          }
        }
      } catch (e) {}
    }
  }, 60000);
  
  // Inicia webhook
  if (config.webhookPort) {
    app.listen(config.webhookPort, () => {
      console.log(`🔗 Webhook rodando na porta ${config.webhookPort}`);
    });
  }
});

// ==================== COMANDO /PAINEL VENDAS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  if (interaction.commandName === 'painel' && interaction.options.getSubcommand() === 'vendas') {
    if (!isOwner(interaction.user.id) && !isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Você não tem permissão para usar este comando!', ephemeral: true });
    }
    
    setConfig('guildId', interaction.guild.id);
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('⚙️ PAINEL ADMINISTRATIVO - DEJA FORN')
      .setDescription('Gerencie todas as configurações do sistema de vendas:')
      .setFooter({ text: 'DEJA FORN - Painel Admin' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('criar_painel')
          .setLabel('📦 Criar Painel')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('conectar_voz')
          .setLabel('🔊 Conectar Voz')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('canal_logs')
          .setLabel('📋 Canal Logs')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('cargo_cliente')
          .setLabel('👤 Cargo Cliente')
          .setStyle(ButtonStyle.Secondary)
      );
    
    const botoes2 = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('config_api')
          .setLabel('🔑 API Pagamento')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('cargo_admin')
          .setLabel('🛡️ Cargo Admin')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('carteira_admin')
          .setLabel('💰 Carteira Admin')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('gerenciar_cupons')
          .setLabel('🎟️ Cupons')
          .setStyle(ButtonStyle.Primary)
      );
    
    await interaction.reply({
      embeds: [embed],
      components: [botoes, botoes2],
      ephemeral: true
    });
  }
});

// ==================== HANDLERS DE BOTÕES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  
  const customId = interaction.customId;
  
  // ========== CRIAR PAINEL (ADMIN) ==========
  if (customId === 'criar_painel') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('📦 GERENCIAMENTO DE PRODUTOS')
      .setDescription('Crie produtos e envie painéis de vendas');
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('criar_produto')
          .setLabel('➕ Criar Produto')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('enviar_painel')
          .setLabel('📤 Enviar Painel')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('lista_produtos')
          .setLabel('📋 Lista Produtos')
          .setStyle(ButtonStyle.Secondary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== CRIAR PRODUTO - MODAL ==========
  if (customId === 'criar_produto') {
    const modal = new ModalBuilder()
      .setCustomId('modal_criar_produto')
      .setTitle('➕ Criar Novo Produto');
    
    const tituloInput = new TextInputBuilder()
      .setCustomId('produto_titulo')
      .setLabel('Título do Produto')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const descricaoInput = new TextInputBuilder()
      .setCustomId('produto_descricao')
      .setLabel('Descrição')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true);
    
    const valorInput = new TextInputBuilder()
      .setCustomId('produto_valor')
      .setLabel('Valor (ex: 29.90)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const entregaInput = new TextInputBuilder()
      .setCustomId('produto_entrega')
      .setLabel('Entrega Automática (link/ZIP/texto)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true);
    
    const estoqueInput = new TextInputBuilder()
      .setCustomId('produto_estoque')
      .setLabel('Quantidade em Estoque (0 = ilimitado)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(tituloInput),
      new ActionRowBuilder().addComponents(descricaoInput),
      new ActionRowBuilder().addComponents(valorInput),
      new ActionRowBuilder().addComponents(entregaInput),
      new ActionRowBuilder().addComponents(estoqueInput)
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== ENVIAR PAINEL - MODAL ==========
  if (customId === 'enviar_painel') {
    const modal = new ModalBuilder()
      .setCustomId('modal_enviar_painel')
      .setTitle('📤 Enviar Painel de Vendas');
    
    const tituloInput = new TextInputBuilder()
      .setCustomId('painel_titulo')
      .setLabel('Título do Painel')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('DEJA FORN - LOJA');
    
    const descricaoInput = new TextInputBuilder()
      .setCustomId('painel_descricao')
      .setLabel('Descrição')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setValue('Bem-vindo à nossa loja! Clique abaixo para ver os produtos disponíveis.');
    
    const bannerInput = new TextInputBuilder()
      .setCustomId('painel_banner')
      .setLabel('URL do Banner (opcional)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false);
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(tituloInput),
      new ActionRowBuilder().addComponents(descricaoInput),
      new ActionRowBuilder().addComponents(bannerInput)
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== LISTA PRODUTOS ==========
  if (customId === 'lista_produtos') {
    const produtos = db.prepare('SELECT * FROM produtos ORDER BY id DESC').all();
    
    if (produtos.length === 0) {
      return interaction.reply({ content: '❌ Nenhum produto cadastrado!', ephemeral: true });
    }
    
    let descricao = '';
    produtos.forEach(p => {
      descricao += `**ID: ${p.id}** | ${p.titulo} | ${formatarValor(p.valor)} | Estoque: ${p.estoque === 0 ? '∞' : p.estoque}\n`;
    });
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('📋 Lista de Produtos')
      .setDescription(descricao);
    
    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
  
  // ========== CONECTAR VOZ ==========
  if (customId === 'conectar_voz') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const canaisVoz = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildVoice);
    
    if (canaisVoz.size === 0) {
      return interaction.reply({ content: '❌ Nenhum canal de voz encontrado!', ephemeral: true });
    }
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_voice_channel')
      .setPlaceholder('Selecione um canal de voz')
      .addOptions(
        canaisVoz.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '🔊'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o canal de voz para conexão permanente:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== CANAL LOGS ==========
  if (customId === 'canal_logs') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const canaisTexto = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_log_channel')
      .setPlaceholder('Selecione o canal de logs')
      .addOptions(
        canaisTexto.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '📋'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o canal para logs de vendas:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== CARGO CLIENTE ==========
  if (customId === 'cargo_cliente') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const cargos = interaction.guild.roles.cache.filter(r => !r.managed && r.id !== interaction.guild.id);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_cliente_role')
      .setPlaceholder('Selecione o cargo de cliente')
      .addOptions(
        cargos.first(25).map(r => ({
          label: r.name,
          value: r.id,
          emoji: '👤'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o cargo que clientes recebem após comprar:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== CONFIG API ==========
  if (customId === 'config_api') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const modal = new ModalBuilder()
      .setCustomId('modal_config_api')
      .setTitle('🔑 Configurar API Asaas');
    
    const apiKeyInput = new TextInputBuilder()
      .setCustomId('api_key')
      .setLabel('API Key Asaas')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const webhookInput = new TextInputBuilder()
      .setCustomId('webhook_secret')
      .setLabel('Segredo do Webhook')
      .setStyle(TextInputStyle.Short)
      .setRequired(false);
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(apiKeyInput),
      new ActionRowBuilder().addComponents(webhookInput)
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== CARGO ADMIN ==========
  if (customId === 'cargo_admin') {
    if (!isOwner(interaction.user.id)) {
      return interaction.reply({ content: '❌ Apenas os proprietários podem configurar o cargo admin!', ephemeral: true });
    }
    
    const cargos = interaction.guild.roles.cache.filter(r => !r.managed && r.id !== interaction.guild.id);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_admin_role')
      .setPlaceholder('Selecione o cargo de administrador')
      .addOptions(
        cargos.first(25).map(r => ({
          label: r.name,
          value: r.id,
          emoji: '🛡️'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o cargo de administrador:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== CARTEIRA ADMIN ==========
  if (customId === 'carteira_admin') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const carteira = db.prepare('SELECT * FROM carteira LIMIT 1').get();
    
    const embed = new EmbedBuilder()
      .setColor('#00FF00')
      .setTitle('💰 CARTEIRA ADMINISTRATIVA')
      .addFields(
        { name: '💵 Saldo Disponível', value: formatarValor(carteira.saldo), inline: true },
        { name: '📊 Total de Vendas', value: formatarValor(carteira.total_vendas), inline: true },
        { name: '💸 Última Venda', value: formatarValor(carteira.ultima_venda), inline: true }
      )
      .setFooter({ text: 'DEJA FORN - Carteira' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('sacar_carteira')
          .setLabel('💸 Sacar')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('enviar_carteira_canal')
          .setLabel('📤 Enviar para Canal')
          .setStyle(ButtonStyle.Primary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== SACAR CARTEIRA ==========
  if (customId === 'sacar_carteira') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const modal = new ModalBuilder()
      .setCustomId('modal_sacar')
      .setTitle('💸 Sacar da Carteira');
    
    const pixInput = new TextInputBuilder()
      .setCustomId('pix_chave')
      .setLabel('Chave Pix')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const nomeInput = new TextInputBuilder()
      .setCustomId('pix_nome')
      .setLabel('Nome do Titular')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const valorInput = new TextInputBuilder()
      .setCustomId('pix_valor')
      .setLabel('Valor para Sacar')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(pixInput),
      new ActionRowBuilder().addComponents(nomeInput),
      new ActionRowBuilder().addComponents(valorInput)
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== ENVIAR CARTEIRA PARA CANAL ==========
  if (customId === 'enviar_carteira_canal') {
    if (!isOwner(interaction.user.id)) {
      return interaction.reply({ content: '❌ Apenas proprietários!', ephemeral: true });
    }
    
    const canaisTexto = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_carteira_canal')
      .setPlaceholder('Selecione o canal')
      .addOptions(
        canaisTexto.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '💰'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o canal para enviar o painel da carteira:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== GERENCIAR CUPONS ==========
  if (customId === 'gerenciar_cupons') {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    const cupons = db.prepare('SELECT * FROM cupons').all();
    
    let descricao = cupons.length > 0 ? '' : 'Nenhum cupom cadastrado.';
    cupons.forEach(c => {
      descricao += `**${c.codigo}** | ${c.tipo === 'porcentagem' ? `${c.valor}%` : formatarValor(c.valor)} | ${c.ativo ? '✅ Ativo' : '❌ Inativo'}\n`;
    });
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('🎟️ GERENCIAR CUPONS')
      .setDescription(descricao);
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('criar_cupom')
          .setLabel('➕ Criar Cupom')
          .setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== CRIAR CUPOM ==========
  if (customId === 'criar_cupom') {
    const modal = new ModalBuilder()
      .setCustomId('modal_criar_cupom')
      .setTitle('🎟️ Criar Cupom');
    
    const codigoInput = new TextInputBuilder()
      .setCustomId('cupom_codigo')
      .setLabel('Código do Cupom')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const tipoInput = new TextInputBuilder()
      .setCustomId('cupom_tipo')
      .setLabel('Tipo: fixo ou porcentagem')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('fixo');
    
    const valorInput = new TextInputBuilder()
      .setCustomId('cupom_valor')
      .setLabel('Valor (ex: 10 ou 5 para 5%)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    const usosInput = new TextInputBuilder()
      .setCustomId('cupom_usos')
      .setLabel('Máximo de usos (0 = ilimitado)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('0');
    
    modal.addComponents(
      new ActionRowBuilder().addComponents(codigoInput),
      new ActionRowBuilder().addComponents(tipoInput),
      new ActionRowBuilder().addComponents(valorInput),
      new ActionRowBuilder().addComponents(usosInput)
    );
    
    await interaction.showModal(modal);
  }
  
  // ========== VER OPÇÕES (PAINEL PÚBLICO) ==========
  if (customId === 'ver_opcoes') {
    const produtos = db.prepare('SELECT * FROM produtos').all();
    
    if (produtos.length === 0) {
      return interaction.reply({ content: '❌ Nenhum produto disponível no momento!', ephemeral: true });
    }
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_produto_compra')
      .setPlaceholder('Selecione um produto')
      .addOptions(
        produtos.map(p => ({
          label: p.titulo,
          description: `${formatarValor(p.valor)} | Estoque: ${p.estoque === 0 ? '∞' : p.estoque}`,
          value: p.id.toString(),
          emoji: '📦'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: '**Selecione um produto abaixo para ver detalhes e comprar:**',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== BOTÕES DENTRO DO CANAL DE COMPRA ==========
  if (customId === 'btn_comprar') {
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(canalRegistro.produto_id);
    if (!produto) return;
    
    let valorFinal = produto.valor * canalRegistro.quantidade;
    let cupomInfo = '';
    
    if (canalRegistro.cupom_aplicado) {
      const cupom = db.prepare('SELECT * FROM cupons WHERE codigo = ?').get(canalRegistro.cupom_aplicado);
      if (cupom) {
        if (cupom.tipo === 'fixo') {
          valorFinal = Math.max(0, valorFinal - cupom.valor);
        } else {
          valorFinal = valorFinal * (1 - cupom.valor / 100);
        }
        cupomInfo = `\n🎟️ Cupom aplicado: **${cupom.codigo}**`;
      }
    }
    
    db.prepare('UPDATE canais_compra SET valor_final = ? WHERE canal_id = ?').run(valorFinal, interaction.channel.id);
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('🛒 FINALIZAR COMPRA')
      .setDescription(`Produto: **${produto.titulo}**\nQuantidade: **${canalRegistro.quantidade}x**\nValor Total: **${formatarValor(valorFinal)}**${cupomInfo}`);
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('alterar_quantidade')
          .setLabel('🔢 Alterar Quantidade')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('aplicar_cupom')
          .setLabel('🎟️ Aplicar Cupom')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('btn_pagar')
          .setLabel('💳 Pagar')
          .setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== ALTERAR QUANTIDADE ==========
  if (customId === 'alterar_quantidade') {
    const modal = new ModalBuilder()
      .setCustomId('modal_quantidade')
      .setTitle('🔢 Alterar Quantidade');
    
    const qtdInput = new TextInputBuilder()
      .setCustomId('quantidade_valor')
      .setLabel('Quantidade (1 a 100)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue('1');
    
    modal.addComponents(new ActionRowBuilder().addComponents(qtdInput));
    
    await interaction.showModal(modal);
  }
  
  // ========== APLICAR CUPOM ==========
  if (customId === 'aplicar_cupom') {
    const modal = new ModalBuilder()
      .setCustomId('modal_cupom')
      .setTitle('🎟️ Aplicar Cupom');
    
    const cupomInput = new TextInputBuilder()
      .setCustomId('cupom_codigo_aplicar')
      .setLabel('Código do Cupom')
      .setStyle(TextInputStyle.Short)
      .setRequired(true);
    
    modal.addComponents(new ActionRowBuilder().addComponents(cupomInput));
    
    await interaction.showModal(modal);
  }
  
  // ========== BOTÃO PAGAR ==========
  if (customId === 'btn_pagar') {
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(canalRegistro.produto_id);
    if (!produto) return;
    
    // Verifica estoque
    if (produto.estoque > 0 && produto.estoque < canalRegistro.quantidade) {
      return interaction.reply({ content: `❌ Estoque insuficiente! Apenas ${produto.estoque} unidades disponíveis.`, ephemeral: true });
    }
    
    const valorFinal = canalRegistro.valor_final || (produto.valor * canalRegistro.quantidade);
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('💳 RESUMO DA COMPRA')
      .addFields(
        { name: '📦 Produto', value: produto.titulo, inline: true },
        { name: '📊 Quantidade', value: `${canalRegistro.quantidade}x`, inline: true },
        { name: '💰 Valor Total', value: formatarValor(valorFinal), inline: true }
      )
      .setFooter({ text: 'Clique em confirmar para gerar o Pix' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('confirmar_gerar_pix')
          .setLabel('✅ Confirmar e Gerar Pix')
          .setStyle(ButtonStyle.Success)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
  
  // ========== CONFIRMAR E GERAR PIX ==========
  if (customId === 'confirmar_gerar_pix') {
    await interaction.deferReply({ ephemeral: true });
    
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(canalRegistro.produto_id);
    if (!produto) return;
    
    const valorFinal = canalRegistro.valor_final || (produto.valor * canalRegistro.quantidade);
    
    try {
      // Cria cobrança na Asaas
      const cobranca = await criarCobrancaPix(
        valorFinal,
        `Compra: ${produto.titulo} - ${interaction.user.username}`,
        interaction.user.username,
        `${interaction.user.id}@discord.com`
      );
      
      // Obtém QR Code
      const qrData = await getQrCode(cobranca.id);
      
      // Salva venda
      const vendaResult = db.prepare(`
        INSERT INTO vendas (produto_id, usuario_id, usuario_nome, quantidade, valor_total, canal_id, pagamento_id, pix_codigo, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendente')
      `).run(
        produto.id,
        interaction.user.id,
        interaction.user.username,
        canalRegistro.quantidade,
        valorFinal,
        interaction.channel.id,
        cobranca.id,
        qrData.payload
      );
      
      // Gera imagem QR Code
      const qrBuffer = await QRCode.toBuffer(qrData.payload, {
        width: 300,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' }
      });
      
      const attachment = new AttachmentBuilder(qrBuffer, { name: 'qrcode.png' });
      
      const embed = new EmbedBuilder()
        .setColor('#00FF00')
        .setTitle('💳 PAGAMENTO PIX')
        .setDescription(`Escaneie o QR Code ou copie o código Pix abaixo.`)
        .addFields(
          { name: '💰 Valor', value: formatarValor(valorFinal), inline: true },
          { name: '📦 Produto', value: produto.titulo, inline: true },
          { name: '⏱️ Válido por', value: '1 hora', inline: true }
        )
        .setImage('attachment://qrcode.png')
        .setFooter({ text: 'Após o pagamento, o produto será entregue automaticamente' });
      
      const botoes = new ActionRowBuilder()
        .addComponents(
          new ButtonBuilder()
            .setCustomId(`copiar_pix_${vendaResult.lastInsertRowid}`)
            .setLabel('📋 Copiar Pix')
            .setStyle(ButtonStyle.Primary)
        );
      
      await interaction.editReply({
        embeds: [embed],
        files: [attachment],
        components: [botoes]
      });
      
    } catch (error) {
      console.error('Erro ao gerar Pix:', error);
      await interaction.editReply({ content: '❌ Erro ao gerar pagamento. Verifique a configuração da API Asaas.' });
    }
  }
  
  // ========== COPIAR PIX ==========
  if (customId.startsWith('copiar_pix_')) {
    const vendaId = customId.split('_')[2];
    const venda = db.prepare('SELECT * FROM vendas WHERE id = ?').get(vendaId);
    
    if (!venda) {
      return interaction.reply({ content: '❌ Venda não encontrada!', ephemeral: true });
    }
    
    await interaction.reply({
      content: `\`\`\`${venda.pix_codigo}\`\`\``,
      ephemeral: true
    });
  }
  
  // ========== CONFIRMAR PAGAMENTO (EQUIPE) ==========
  if (customId === 'btn_confirmar_pagamento') {
    const adminRoleId = getConfig('adminRoleId');
    if (!adminRoleId || !interaction.member.roles.cache.has(adminRoleId)) {
      return interaction.reply({ content: '❌ Apenas a equipe pode confirmar pagamentos!', ephemeral: true });
    }
    
    const venda = db.prepare('SELECT * FROM vendas WHERE canal_id = ? AND status = ?').get(interaction.channel.id, 'pendente');
    
    if (!venda) {
      return interaction.reply({ content: '❌ Nenhuma venda pendente neste canal!', ephemeral: true });
    }
    
    await processarPagamentoConfirmado(venda);
    await interaction.reply({ content: '✅ Pagamento confirmado manualmente! Produto será entregue.' });
  }
  
  // ========== CANCELAR COMPRA ==========
  if (customId === 'btn_cancelar') {
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    if (canalRegistro.usuario_id !== interaction.user.id && !isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
    }
    
    db.prepare('DELETE FROM canais_compra WHERE canal_id = ?').run(interaction.channel.id);
    
    await interaction.reply({ content: '❌ Compra cancelada! Este canal será fechado em 30 segundos.' });
    
    setTimeout(async () => {
      await interaction.channel.delete().catch(() => {});
    }, 30000);
  }
  
  // ========== COMPRAR NOVAMENTE (DM) ==========
  if (customId.startsWith('comprar_novamente_')) {
    const produtoId = customId.split('_')[2];
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(produtoId);
    
    if (!produto) {
      return interaction.reply({ content: '❌ Produto não encontrado!', ephemeral: true });
    }
    
    await interaction.reply({ content: '✅ Redirecionando... Use o painel de vendas no servidor para comprar novamente!', ephemeral: true });
  }
  
  // ========== COPIAR PRODUTO (DM) ==========
  if (customId.startsWith('copiar_produto_')) {
    const vendaId = customId.split('_')[2];
    const venda = db.prepare('SELECT * FROM vendas WHERE id = ?').get(vendaId);
    
    if (!venda) {
      return interaction.reply({ content: '❌ Venda não encontrada!', ephemeral: true });
    }
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(venda.produto_id);
    
    if (!produto || !produto.entrega) {
      return interaction.reply({ content: '❌ Produto não encontrado!', ephemeral: true });
    }
    
    await interaction.reply({
      content: `**📦 Conteúdo do Produto:**\n${produto.entrega}`,
      ephemeral: true
    });
  }
  
  // ========== LOG COMPRAR ==========
  if (customId.startsWith('log_comprar_')) {
    const produtoId = customId.split('_')[2];
    await criarCanalCompra(interaction, produtoId);
  }
});

// ==================== HANDLERS DE SELECT MENU ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;
  
  const customId = interaction.customId;
  
  // ========== SELECIONAR CANAL DE VOZ ==========
  if (customId === 'select_voice_channel') {
    const channelId = interaction.values[0];
    setConfig('voiceChannelId', channelId);
    setConfig('guildId', interaction.guild.id);
    
    try {
      const channel = await interaction.guild.channels.fetch(channelId);
      if (channel && channel.type === ChannelType.GuildVoice) {
        await channel.join();
        await interaction.reply({ content: `✅ Conectado permanentemente ao canal: **${channel.name}**\n\nO bot permanecerá conectado e reconectará automaticamente se cair!`, ephemeral: true });
      }
    } catch (error) {
      await interaction.reply({ content: '❌ Erro ao conectar ao canal de voz!', ephemeral: true });
    }
  }
  
  // ========== SELECIONAR CANAL DE LOGS ==========
  if (customId === 'select_log_channel') {
    const channelId = interaction.values[0];
    setConfig('logCanalId', channelId);
    
    const channel = await interaction.guild.channels.fetch(channelId);
    await interaction.reply({ content: `✅ Canal de logs configurado: **${channel.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR CARGO CLIENTE ==========
  if (customId === 'select_cliente_role') {
    const roleId = interaction.values[0];
    setConfig('clienteRoleId', roleId);
    
    const role = await interaction.guild.roles.fetch(roleId);
    await interaction.reply({ content: `✅ Cargo de cliente configurado: **${role.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR CARGO ADMIN ==========
  if (customId === 'select_admin_role') {
    const roleId = interaction.values[0];
    setConfig('adminRoleId', roleId);
    
    const role = await interaction.guild.roles.fetch(roleId);
    await interaction.reply({ content: `✅ Cargo de administrador configurado: **${role.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR CANAL CARTEIRA ==========
  if (customId === 'select_carteira_canal') {
    const channelId = interaction.values[0];
    const carteira = db.prepare('SELECT * FROM carteira LIMIT 1').get();
    
    const embed = new EmbedBuilder()
      .setColor('#00FF00')
      .setTitle('💰 CARTEIRA ADMINISTRATIVA')
      .addFields(
        { name: '💵 Saldo Disponível', value: formatarValor(carteira.saldo), inline: true },
        { name: '📊 Total de Vendas', value: formatarValor(carteira.total_vendas), inline: true },
        { name: '💸 Última Venda', value: formatarValor(carteira.ultima_venda), inline: true }
      )
      .setFooter({ text: 'DEJA FORN - Carteira' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('sacar_carteira')
          .setLabel('💸 Sacar')
          .setStyle(ButtonStyle.Danger)
      );
    
    const canal = await interaction.guild.channels.fetch(channelId);
    await canal.send({ embeds: [embed], components: [botoes] });
    
    await interaction.reply({ content: `✅ Painel da carteira enviado para **${canal.name}**`, ephemeral: true });
  }
  
  // ========== SELECIONAR PRODUTO PARA COMPRA ==========
  if (customId === 'select_produto_compra') {
    const produtoId = interaction.values[0];
    await criarCanalCompra(interaction, produtoId);
  }
  
  // ========== SELECIONAR CANAL PARA ENVIAR PAINEL ==========
  if (customId === 'select_painel_canal') {
    const channelId = interaction.values[0];
    const painelData = getConfig('temp_painel_data');
    
    if (!painelData) {
      return interaction.reply({ content: '❌ Dados do painel não encontrados!', ephemeral: true });
    }
    
    const dados = JSON.parse(painelData);
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle(dados.titulo)
      .setDescription(dados.descricao)
      .setFooter({ text: 'DEJA FORN' });
    
    if (dados.banner) {
      embed.setImage(dados.banner);
    }
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('ver_opcoes')
          .setLabel('🛒 Ver Opções')
          .setStyle(ButtonStyle.Primary)
      );
    
    const canal = await interaction.guild.channels.fetch(channelId);
    await canal.send({ embeds: [embed], components: [botoes] });
    
    db.prepare('DELETE FROM config WHERE chave = ?').run('temp_painel_data');
    
    await interaction.reply({ content: `✅ Painel enviado para **${canal.name}**`, ephemeral: true });
  }
});

// ==================== FUNÇÃO CRIAR CANAL DE COMPRA ====================
async function criarCanalCompra(interaction, produtoId) {
  const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(produtoId);
  
  if (!produto) {
    return interaction.reply({ content: '❌ Produto não encontrado!', ephemeral: true });
  }
  
  if (produto.estoque === 0 && produto.estoque !== 0) {
    // Produto esgotado - registrar para notificação
    db.prepare('INSERT OR IGNORE INTO notificacoes_estoque (produto_id, usuario_id) VALUES (?, ?)').run(produtoId, interaction.user.id);
    return interaction.reply({ content: '❌ Produto esgotado! Você será notificado quando for reabastecido.', ephemeral: true });
  }
  
  // Cria canal privado
  const canal = await interaction.guild.channels.create({
    name: `compra-${interaction.user.username}`,
    type: ChannelType.GuildText,
    parent: interaction.channel.parentId || null,
    permissionOverwrites: [
      {
        id: interaction.guild.id,
        deny: [PermissionsBitField.Flags.ViewChannel]
      },
      {
        id: interaction.user.id,
        allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory]
      }
    ]
  });
  
  // Adiciona cargo admin se configurado
  const adminRoleId = getConfig('adminRoleId');
  if (adminRoleId) {
    await canal.permissionOverwrites.edit(adminRoleId, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true
    });
  }
  
  // Registra canal
  db.prepare(`
    INSERT OR REPLACE INTO canais_compra (canal_id, usuario_id, produto_id, quantidade, valor_final)
    VALUES (?, ?, ?, 1, ?)
  `).run(canal.id, interaction.user.id, produto.id, produto.valor);
  
  const embed = new EmbedBuilder()
    .setColor('#000000')
    .setTitle(`📦 ${produto.titulo}`)
    .setDescription(produto.descricao || 'Sem descrição')
    .addFields(
      { name: '💰 Valor Unitário', value: formatarValor(produto.valor), inline: true },
      { name: '📦 Estoque', value: produto.estoque === 0 ? '∞ Ilimitado' : `${produto.estoque} unidades`, inline: true },
      { name: '👤 Comprador', value: `${interaction.user}`, inline: true }
    )
    .setFooter({ text: 'DEJA FORN - Compras' });
  
  const botoes = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder()
        .setCustomId('btn_comprar')
        .setLabel('🛒 Comprar')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('btn_confirmar_pagamento')
        .setLabel('✅ Confirmar Pagamento')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('btn_cancelar')
        .setLabel('❌ Cancelar')
        .setStyle(ButtonStyle.Danger)
    );
  
  await canal.send({
    content: `${interaction.user} bem-vindo ao seu canal de compra!`,
    embeds: [embed],
    components: [botoes]
  });
  
  await interaction.reply({ content: `✅ Canal de compra criado! Acesse: ${canal}`, ephemeral: true });
}

// ==================== HANDLERS DE MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  
  const customId = interaction.customId;
  
  // ========== MODAL CRIAR PRODUTO ==========
  if (customId === 'modal_criar_produto') {
    const titulo = interaction.fields.getTextInputValue('produto_titulo');
    const descricao = interaction.fields.getTextInputValue('produto_descricao');
    const valor = parseFloat(interaction.fields.getTextInputValue('produto_valor').replace(',', '.'));
    const entrega = interaction.fields.getTextInputValue('produto_entrega');
    const estoque = parseInt(interaction.fields.getTextInputValue('produto_estoque')) || 0;
    
    if (isNaN(valor) || valor <= 0) {
      return interaction.reply({ content: '❌ Valor inválido!', ephemeral: true });
    }
    
    db.prepare(`
      INSERT INTO produtos (titulo, descricao, valor, entrega, estoque, criado_por)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(titulo, descricao, valor, entrega, estoque, interaction.user.id);
    
    // Verifica se há pessoas esperando notificação e estoque > 0
    if (estoque > 0) {
      const notificacoes = db.prepare('SELECT * FROM notificacoes_estoque WHERE produto_id = ? AND notificado = 0').all();
      notificacoes.forEach(async (n) => {
        try {
          const user = await client.users.fetch(n.usuario_id);
          if (user) {
            await user.send(`🔔 **Produto Reabastecido!**\nO produto **${titulo}** está disponível novamente!\nEstoque: ${estoque} unidades`);
          }
          db.prepare('UPDATE notificacoes_estoque SET notificado = 1 WHERE id = ?').run(n.id);
        } catch (e) {}
      });
    }
    
    await interaction.reply({ content: `✅ Produto **${titulo}** criado com sucesso! Valor: ${formatarValor(valor)}`, ephemeral: true });
  }
  
  // ========== MODAL ENVIAR PAINEL ==========
  if (customId === 'modal_enviar_painel') {
    const titulo = interaction.fields.getTextInputValue('painel_titulo');
    const descricao = interaction.fields.getTextInputValue('painel_descricao');
    const banner = interaction.fields.getTextInputValue('painel_banner') || '';
    
    setConfig('temp_painel_data', JSON.stringify({ titulo, descricao, banner }));
    
    const canaisTexto = interaction.guild.channels.cache.filter(c => c.type === ChannelType.GuildText);
    
    const select = new StringSelectMenuBuilder()
      .setCustomId('select_painel_canal')
      .setPlaceholder('Selecione o canal para enviar o painel')
      .addOptions(
        canaisTexto.first(25).map(c => ({
          label: c.name,
          value: c.id,
          emoji: '📤'
        }))
      );
    
    const row = new ActionRowBuilder().addComponents(select);
    
    await interaction.reply({
      content: 'Selecione o canal para enviar o painel de vendas:',
      components: [row],
      ephemeral: true
    });
  }
  
  // ========== MODAL CONFIG API ==========
  if (customId === 'modal_config_api') {
    const apiKey = interaction.fields.getTextInputValue('api_key');
    const webhookSecret = interaction.fields.getTextInputValue('webhook_secret') || '';
    
    config.asaasApiKey = apiKey;
    if (webhookSecret) config.webhookSecret = webhookSecret;
    
    // Atualiza arquivo config
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    
    // Atualiza instância axios
    asaas.defaults.headers['access_token'] = apiKey;
    
    await interaction.reply({ content: '✅ API Asaas configurada com sucesso!', ephemeral: true });
  }
  
  // ========== MODAL SACAR ==========
  if (customId === 'modal_sacar') {
    const pixChave = interaction.fields.getTextInputValue('pix_chave');
    const pixNome = interaction.fields.getTextInputValue('pix_nome');
    const valorSaque = parseFloat(interaction.fields.getTextInputValue('pix_valor').replace(',', '.'));
    
    if (isNaN(valorSaque) || valorSaque <= 0) {
      return interaction.reply({ content: '❌ Valor inválido!', ephemeral: true });
    }
    
    const carteira = db.prepare('SELECT * FROM carteira LIMIT 1').get();
    
    if (valorSaque > carteira.saldo) {
      return interaction.reply({ content: `❌ Saldo insuficiente! Saldo disponível: ${formatarValor(carteira.saldo)}`, ephemeral: true });
    }
    
    // Deduz saldo
    db.prepare('UPDATE carteira SET saldo = saldo - ?').run(valorSaque);
    
    await interaction.reply({
      content: `✅ Saque solicitado!\n\n📋 Chave Pix: ${pixChave}\n👤 Nome: ${pixNome}\n💰 Valor: ${formatarValor(valorSaque)}\n\nO valor será transferido em breve.`,
      ephemeral: true
    });
  }
  
  // ========== MODAL CRIAR CUPOM ==========
  if (customId === 'modal_criar_cupom') {
    const codigo = interaction.fields.getTextInputValue('cupom_codigo').toUpperCase();
    const tipo = interaction.fields.getTextInputValue('cupom_tipo').toLowerCase();
    const valor = parseFloat(interaction.fields.getTextInputValue('cupom_valor').replace(',', '.'));
    const maxUsos = parseInt(interaction.fields.getTextInputValue('cupom_usos')) || 0;
    
    if (!['fixo', 'porcentagem'].includes(tipo)) {
      return interaction.reply({ content: '❌ Tipo inválido! Use "fixo" ou "porcentagem"', ephemeral: true });
    }
    
    if (isNaN(valor) || valor <= 0) {
      return interaction.reply({ content: '❌ Valor inválido!', ephemeral: true });
    }
    
    try {
      db.prepare(`
        INSERT INTO cupons (codigo, tipo, valor, max_usos)
        VALUES (?, ?, ?, ?)
      `).run(codigo, tipo, valor, maxUsos);
      
      await interaction.reply({ content: `✅ Cupom **${codigo}** criado com sucesso!`, ephemeral: true });
    } catch (e) {
      await interaction.reply({ content: '❌ Este código de cupom já existe!', ephemeral: true });
    }
  }
  
  // ========== MODAL QUANTIDADE ==========
  if (customId === 'modal_quantidade') {
    const quantidade = parseInt(interaction.fields.getTextInputValue('quantidade_valor'));
    
    if (isNaN(quantidade) || quantidade < 1 || quantidade > 100) {
      return interaction.reply({ content: '❌ Quantidade inválida! Use entre 1 e 100.', ephemeral: true });
    }
    
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(canalRegistro.produto_id);
    if (!produto) return;
    
    // Verifica estoque
    if (produto.estoque > 0 && produto.estoque < quantidade) {
      return interaction.reply({ content: `❌ Estoque insuficiente! Apenas ${produto.estoque} unidades disponíveis.`, ephemeral: true });
    }
    
    const valorTotal = produto.valor * quantidade;
    
    db.prepare('UPDATE canais_compra SET quantidade = ?, valor_final = ? WHERE canal_id = ?').run(quantidade, valorTotal, interaction.channel.id);
    
    await interaction.reply({
      content: `✅ Quantidade atualizada para **${quantidade}x**\n💰 Novo valor total: **${formatarValor(valorTotal)}**`,
      ephemeral: true
    });
  }
  
  // ========== MODAL APLICAR CUPOM ==========
  if (customId === 'modal_cupom') {
    const codigo = interaction.fields.getTextInputValue('cupom_codigo_aplicar').toUpperCase();
    
    const cupom = db.prepare('SELECT * FROM cupons WHERE codigo = ? AND ativo = 1').get(codigo);
    
    if (!cupom) {
      return interaction.reply({ content: '❌ Cupom inválido ou inativo!', ephemeral: true });
    }
    
    if (cupom.max_usos > 0 && cupom.usos >= cupom.max_usos) {
      return interaction.reply({ content: '❌ Este cupom já atingiu o limite de usos!', ephemeral: true });
    }
    
    const canalRegistro = db.prepare('SELECT * FROM canais_compra WHERE canal_id = ?').get(interaction.channel.id);
    if (!canalRegistro) return;
    
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(canalRegistro.produto_id);
    if (!produto) return;
    
    let valorBase = produto.valor * canalRegistro.quantidade;
    let valorFinal;
    
    if (cupom.tipo === 'fixo') {
      valorFinal = Math.max(0, valorBase - cupom.valor);
    } else {
      valorFinal = valorBase * (1 - cupom.valor / 100);
    }
    
    db.prepare('UPDATE canais_compra SET cupom_aplicado = ?, valor_final = ? WHERE canal_id = ?').run(codigo, valorFinal, interaction.channel.id);
    db.prepare('UPDATE cupons SET usos = usos + 1 WHERE id = ?').run(cupom.id);
    
    await interaction.reply({
      content: `✅ Cupom **${codigo}** aplicado!\n💰 Valor original: ${formatarValor(valorBase)}\n💸 Valor com desconto: **${formatarValor(valorFinal)}**`,
      ephemeral: true
    });
  }
});

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
  console.log('Verifique se o token no config.json está correto.');
});
