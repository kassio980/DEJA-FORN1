const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionsBitField,
  REST,
  Routes
} = require('discord.js');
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
      bot: 'Bot de Clonagem - DEJA FORN',
      timestamp: new Date().toISOString()
    }));
  });
  
  healthServer.listen(healthPort, () => {
    console.log(`🩺 Health check rodando na porta ${healthPort}`);
  });
}

// ==================== CLIENTE DISCORD ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

// Cache de clonagem em andamento
const clonagemCache = new Map();

// ==================== REGISTRAR COMANDOS ====================
async function registrarComandos() {
  const rest = new REST({ version: '10' }).setToken(config.token);
  
  const comandos = [
    {
      name: 'clonar',
      description: 'Painel de clonagem de servidor',
      options: [
        {
          name: 'servidor',
          type: 1,
          description: 'Iniciar clonagem de estrutura de servidor'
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
  console.log(`✅ Bot de Clonagem conectado como ${client.user.tag}`);
  console.log(`📍 Servidores: ${client.guilds.cache.map(g => g.name).join(', ')}`);
  await registrarComandos();
});

// ==================== COMANDO /CLONAR SERVIDOR ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  if (interaction.commandName === 'clonar' && interaction.options.getSubcommand() === 'servidor') {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return interaction.reply({ content: '❌ Você precisa ser administrador!', ephemeral: true });
    }
    
    // Verifica servidores disponíveis
    const servidores = client.guilds.cache.filter(g => g.id !== interaction.guild.id);
    
    if (servidores.size === 0) {
      return interaction.reply({ 
        content: '❌ O bot não está em nenhum outro servidor para clonar!\n\n' +
                 '⚠️ **Importante:** Este bot funciona **apenas no servidor de destino** (este servidor).\n' +
                 'Você precisa adicionar o bot também no servidor de ORIGEM (aquele que quer copiar) para que ele possa ler a estrutura.\n\n' +
                 'Adicione o bot no servidor de origem e use este comando novamente.',
        ephemeral: true 
      });
    }
    
    const embed = new EmbedBuilder()
      .setColor('#000000')
      .setTitle('📋 CLONAGEM DE SERVIDOR')
      .setDescription('Selecione o servidor de ORIGEM para clonar a estrutura para este servidor (DESTINO):\n\n' +
                     '⚠️ **Aviso:** O bot só precisa estar no servidor de origem para ler a estrutura. ' +
                     'A clonagem acontece **apenas aqui** no servidor de destino.')
      .setFooter({ text: 'Bot de Clonagem - DEJA FORN' });
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('iniciar_clonagem_modal')
          .setLabel('🔗 Inserir ID do Servidor')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('listar_servidores')
          .setLabel('📋 Servidores Disponíveis')
          .setStyle(ButtonStyle.Secondary)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
});

// ==================== HANDLERS DE BOTÕES ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  
  if (!interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
    return interaction.reply({ content: '❌ Sem permissão!', ephemeral: true });
  }
  
  const customId = interaction.customId;
  
  // ========== MODAL PARA INSERIR ID ==========
  if (customId === 'iniciar_clonagem_modal') {
    const modal = new ModalBuilder()
      .setCustomId('modal_id_servidor')
      .setTitle('🔗 ID do Servidor de Origem');
    
    const idInput = new TextInputBuilder()
      .setCustomId('servidor_id')
      .setLabel('ID do Servidor de Origem')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setPlaceholder('Cole o ID do servidor que quer clonar');
    
    modal.addComponents(new ActionRowBuilder().addComponents(idInput));
    await interaction.showModal(modal);
  }
  
  // ========== LISTAR SERVIDORES DISPONÍVEIS ==========
  if (customId === 'listar_servidores') {
    const servidores = client.guilds.cache.filter(g => g.id !== interaction.guild.id);
    
    if (servidores.size === 0) {
      return interaction.reply({ content: '❌ Nenhum outro servidor disponível!', ephemeral: true });
    }
    
    let lista = '';
    servidores.forEach(g => {
      lista += `• **${g.name}**\n  🆔 ID: \`${g.id}\`\n  👥 Membros: ${g.memberCount}\n\n`;
    });
    
    const embed = new EmbedBuilder()
      .setColor('#0099FF')
      .setTitle('📋 Servidores Disponíveis para Clonagem')
      .setDescription(lista)
      .setFooter({ text: 'Use o ID para iniciar a clonagem' });
    
    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
  
  // ========== CONFIRMAR CLONAGEM ==========
  if (customId === 'confirmar_clonagem') {
    const dados = clonagemCache.get(interaction.user.id);
    if (!dados) {
      return interaction.reply({ content: '❌ Sessão expirada! Tente novamente.', ephemeral: true });
    }
    
    await interaction.deferReply({ ephemeral: true });
    
    try {
      const resultado = await clonarServidor(dados.origem, interaction.guild, interaction);
      
      clonagemCache.delete(interaction.user.id);
      
      const embed = new EmbedBuilder()
        .setColor('#00FF00')
        .setTitle('✅ CLONAGEM CONCLUÍDA!')
        .addFields(
          { name: '📁 Categorias criadas', value: `${resultado.categorias}`, inline: true },
          { name: '📄 Canais criados', value: `${resultado.canais}`, inline: true },
          { name: '👥 Cargos criados', value: `${resultado.cargos}`, inline: true }
        )
        .setFooter({ text: 'Estrutura clonada com sucesso!' });
      
      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      console.error('Erro na clonagem:', error);
      await interaction.editReply({ content: `❌ Erro durante a clonagem: ${error.message}` });
    }
  }
  
  // ========== CANCELAR CLONAGEM ==========
  if (customId === 'cancelar_clonagem') {
    clonagemCache.delete(interaction.user.id);
    await interaction.reply({ content: '❌ Clonagem cancelada!', ephemeral: true });
  }
  
  // ========== CLONAR SÓ CARGOS ==========
  if (customId === 'clonar_cargos') {
    const dados = clonagemCache.get(interaction.user.id);
    if (!dados) return interaction.reply({ content: '❌ Sessão expirada!', ephemeral: true });
    
    await interaction.deferReply({ ephemeral: true });
    const qtd = await clonarCargos(dados.origem, interaction.guild);
    await interaction.editReply({ content: `✅ ${qtd} cargos clonados!` });
  }
  
  // ========== CLONAR SÓ CANAIS ==========
  if (customId === 'clonar_canais') {
    const dados = clonagemCache.get(interaction.user.id);
    if (!dados) return interaction.reply({ content: '❌ Sessão expirada!', ephemeral: true });
    
    await interaction.deferReply({ ephemeral: true });
    const resultado = await clonarCanais(dados.origem, interaction.guild);
    await interaction.editReply({ content: `✅ ${resultado.categorias} categorias e ${resultado.canais} canais clonados!` });
  }
});

// ==================== HANDLERS DE MODAIS ====================
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isModalSubmit()) return;
  
  if (interaction.customId === 'modal_id_servidor') {
    const servidorId = interaction.fields.getTextInputValue('servidor_id').trim();
    
    const servidorOrigem = client.guilds.cache.get(servidorId);
    
    if (!servidorOrigem) {
      return interaction.reply({ 
        content: '❌ Servidor não encontrado!\n\n' +
                 'Verifique se:\n' +
                 '1. O ID está correto\n' +
                 '2. O bot foi adicionado no servidor de origem\n\n' +
                 '⚠️ Lembre-se: o bot só precisa estar no servidor de origem para ler a estrutura. ' +
                 'Ele NÃO precisa ficar lá permanentemente.',
        ephemeral: true 
      });
    }
    
    if (servidorOrigem.id === interaction.guild.id) {
      return interaction.reply({ content: '❌ Você não pode clonar o mesmo servidor!', ephemeral: true });
    }
    
    // Cacheia os dados
    clonagemCache.set(interaction.user.id, {
      origem: servidorOrigem,
      timestamp: Date.now()
    });
    
    // Conta itens
    const qtdCategorias = servidorOrigem.channels.cache.filter(c => c.type === ChannelType.GuildCategory).size;
    const qtdCanaisTexto = servidorOrigem.channels.cache.filter(c => c.type === ChannelType.GuildText).size;
    const qtdCanaisVoz = servidorOrigem.channels.cache.filter(c => c.type === ChannelType.GuildVoice).size;
    const qtdCargos = servidorOrigem.roles.cache.filter(r => !r.managed && r.id !== servidorOrigem.id).size;
    
    const embed = new EmbedBuilder()
      .setColor('#FFD700')
      .setTitle('⚠️ CONFIRMAR CLONAGEM')
      .setDescription(`**Servidor de Origem:** ${servidorOrigem.name}\n**Servidor de Destino:** ${interaction.guild.name}\n\n` +
                     `**O que será clonado:**\n` +
                     `📁 Categorias: ${qtdCategorias}\n` +
                     `💬 Canais de Texto: ${qtdCanaisTexto}\n` +
                     `🔊 Canais de Voz: ${qtdCanaisVoz}\n` +
                     `👥 Cargos: ${qtdCargos}\n\n` +
                     `**Permissões e configurações de canal também serão copiadas!**\n\n` +
                     `⚠️ **Atenção:** Nada será excluído do servidor de destino. Apenas novos itens serão criados.`)
      .setThumbnail(servidorOrigem.iconURL({ dynamic: true }));
    
    const botoes = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('confirmar_clonagem')
          .setLabel('✅ Clonar Tudo')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('clonar_cargos')
          .setLabel('👥 Só Cargos')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('clonar_canais')
          .setLabel('📄 Só Canais')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('cancelar_clonagem')
          .setLabel('❌ Cancelar')
          .setStyle(ButtonStyle.Danger)
      );
    
    await interaction.reply({ embeds: [embed], components: [botoes], ephemeral: true });
  }
});

// ==================== FUNÇÃO PRINCIPAL DE CLONAGEM ====================
async function clonarServidor(origem, destino, interaction) {
  let totalCargos = 0;
  let totalCategorias = 0;
  let totalCanais = 0;
  
  // Atualiza progresso
  const atualizarProgresso = async (msg) => {
    try {
      await interaction.editReply({ content: msg });
    } catch (e) {}
  };
  
  // 1. Clonar cargos
  await atualizarProgresso('🔄 Clonando cargos...');
  totalCargos = await clonarCargos(origem, destino);
  
  // 2. Clonar canais
  await atualizarProgresso('🔄 Clonando categorias e canais...');
  const resultadoCanais = await clonarCanais(origem, destino);
  totalCategorias = resultadoCanais.categorias;
  totalCanais = resultadoCanais.canais;
  
  return {
    cargos: totalCargos,
    categorias: totalCategorias,
    canais: totalCanais
  };
}

// ==================== CLONAR CARGOS ====================
async function clonarCargos(origem, destino) {
  let criados = 0;
  
  // Mapeamento de cargos antigos -> novos
  const mapaCargos = new Map();
  
  // Pega cargos da origem (exclui @everyone e bots)
  const cargosOrigem = origem.roles.cache
    .filter(r => !r.managed && r.id !== origem.id)
    .sort((a, b) => b.position - a.position);
  
  for (const [id, cargo] of cargosOrigem) {
    try {
      // Verifica se já existe cargo com mesmo nome
      const cargoExistente = destino.roles.cache.find(r => r.name === cargo.name);
      
      if (cargoExistente) {
        mapaCargos.set(id, cargoExistente.id);
        continue;
      }
      
      const novoCargo = await destino.roles.create({
        name: cargo.name,
        color: cargo.color,
        hoist: cargo.hoist,
        mentionable: cargo.mentionable,
        permissions: cargo.permissions,
        position: cargo.position,
        reason: 'Clonagem de servidor'
      });
      
      mapaCargos.set(id, novoCargo.id);
      criados++;
      
      // Espera um pouco para não dar rate limit
      await new Promise(resolve => setTimeout(resolve, 300));
    } catch (error) {
      console.error(`Erro ao criar cargo ${cargo.name}:`, error.message);
    }
  }
  
  // Armazena mapa para uso posterior
  destino.mapaCargosClonagem = mapaCargos;
  
  return criados;
}

// ==================== CLONAR CANAIS ====================
async function clonarCanais(origem, destino) {
  let categoriasCriadas = 0;
  let canaisCriados = 0;
  
  const mapaCategorias = new Map();
  const mapaCargos = destino.mapaCargosClonagem || new Map();
  
  // Função para converter permissões
  const converterPermissoes = (perms) => {
    const novasPerms = [];
    
    perms.forEach((perm, id) => {
      // Se for @everyone
      if (id === origem.id) {
        novasPerms.push({
          id: destino.id,
          allow: perm.allow,
          deny: perm.deny
        });
      }
      // Se for um cargo mapeado
      else if (mapaCargos.has(id)) {
        novasPerms.push({
          id: mapaCargos.get(id),
          allow: perm.allow,
          deny: perm.deny
        });
      }
    });
    
    return novasPerms;
  };
  
  // 1. Primeiro clona as categorias
  const categoriasOrigem = origem.channels.cache
    .filter(c => c.type === ChannelType.GuildCategory)
    .sort((a, b) => a.position - b.position);
  
  for (const [id, categoria] of categoriasOrigem) {
    try {
      const permOverwrites = converterPermissoes(categoria.permissionOverwrites.cache);
      
      const novaCategoria = await destino.channels.create({
        name: categoria.name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: permOverwrites.length > 0 ? permOverwrites : undefined,
        position: categoria.position,
        reason: 'Clonagem de servidor'
      });
      
      mapaCategorias.set(id, novaCategoria.id);
      categoriasCriadas++;
      
      await new Promise(resolve => setTimeout(resolve, 500));
    } catch (error) {
      console.error(`Erro ao criar categoria ${categoria.name}:`, error.message);
    }
  }
  
  // 2. Depois clona os canais de texto
  const canaisTexto = origem.channels.cache
    .filter(c => c.type === ChannelType.GuildText)
    .sort((a, b) => a.position - b.position);
  
  for (const [id, canal] of canaisTexto) {
    try {
      const permOverwrites = converterPermissoes(canal.permissionOverwrites.cache);
      const parentId = canal.parentId ? mapaCategorias.get(canal.parentId) : null;
      
      await destino.channels.create({
        name: canal.name,
        type: ChannelType.GuildText,
        topic: canal.topic,
        nsfw: canal.nsfw,
        parent: parentId,
        permissionOverwrites: permOverwrites.length > 0 ? permOverwrites : undefined,
        position: canal.position,
        rateLimitPerUser: canal.rateLimitPerUser,
        reason: 'Clonagem de servidor'
      });
      
      canaisCriados++;
      await new Promise(resolve => setTimeout(resolve, 400));
    } catch (error) {
      console.error(`Erro ao criar canal ${canal.name}:`, error.message);
    }
  }
  
  // 3. Depois clona os canais de voz
  const canaisVoz = origem.channels.cache
    .filter(c => c.type === ChannelType.GuildVoice)
    .sort((a, b) => a.position - b.position);
  
  for (const [id, canal] of canaisVoz) {
    try {
      const permOverwrites = converterPermissoes(canal.permissionOverwrites.cache);
      const parentId = canal.parentId ? mapaCategorias.get(canal.parentId) : null;
      
      await destino.channels.create({
        name: canal.name,
        type: ChannelType.GuildVoice,
        parent: parentId,
        permissionOverwrites: permOverwrites.length > 0 ? permOverwrites : undefined,
        position: canal.position,
        bitrate: canal.bitrate,
        userLimit: canal.userLimit,
        reason: 'Clonagem de servidor'
      });
      
      canaisCriados++;
      await new Promise(resolve => setTimeout(resolve, 400));
    } catch (error) {
      console.error(`Erro ao criar canal de voz ${canal.name}:`, error.message);
    }
  }
  
  // 4. Clona fórum (se existir)
  const canaisForum = origem.channels.cache.filter(c => c.type === ChannelType.GuildForum);
  for (const [id, canal] of canaisForum) {
    try {
      const permOverwrites = converterPermissoes(canal.permissionOverwrites.cache);
      const parentId = canal.parentId ? mapaCategorias.get(canal.parentId) : null;
      
      await destino.channels.create({
        name: canal.name,
        type: ChannelType.GuildForum,
        topic: canal.topic,
        parent: parentId,
        permissionOverwrites: permOverwrites.length > 0 ? permOverwrites : undefined,
        position: canal.position,
        reason: 'Clonagem de servidor'
      });
      
      canaisCriados++;
      await new Promise(resolve => setTimeout(resolve, 400));
    } catch (error) {
      console.error(`Erro ao criar fórum ${canal.name}:`, error.message);
    }
  }
  
  // 5. Clona canais de anúncio
  const canaisAnuncio = origem.channels.cache.filter(c => c.type === ChannelType.GuildAnnouncement);
  for (const [id, canal] of canaisAnuncio) {
    try {
      const permOverwrites = converterPermissoes(canal.permissionOverwrites.cache);
      const parentId = canal.parentId ? mapaCategorias.get(canal.parentId) : null;
      
      await destino.channels.create({
        name: canal.name,
        type: ChannelType.GuildAnnouncement,
        topic: canal.topic,
        parent: parentId,
        permissionOverwrites: permOverwrites.length > 0 ? permOverwrites : undefined,
        position: canal.position,
        reason: 'Clonagem de servidor'
      });
      
      canaisCriados++;
      await new Promise(resolve => setTimeout(resolve, 400));
    } catch (error) {
      console.error(`Erro ao criar anúncio ${canal.name}:`, error.message);
    }
  }
  
  // Limpa cache
  delete destino.mapaCargosClonagem;
  
  return {
    categorias: categoriasCriadas,
    canais: canaisCriados
  };
}

// ==================== LOGIN ====================
client.login(config.token).catch(err => {
  console.error('❌ Erro ao fazer login:', err.message);
  console.log('Verifique se o token no config.json está correto.');
});
