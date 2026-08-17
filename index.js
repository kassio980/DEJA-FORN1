/**
 * DEJA FORN - Serviço Único para Render
 * Inicia os 4 bots simultaneamente em processos separados
 * + Servidor HTTP de health check
 */

const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const bots = [
  { 
    name: '🤖 Bot de Vendas', 
    dir: 'bot-vendas', 
    process: null,
    envPrefix: 'VENDAS_',
    extraEnv: {
      'PORT': '4001', // Porta interna para o webhook da Asaas
      'WEBHOOK_PORT': '4001'
    }
  },
  { 
    name: '👋 Bot de Boas Vindas', 
    dir: 'bot-boasvindas', 
    process: null,
    envPrefix: 'BOAS_',
    extraEnv: {
      'PORT': null // Remove a porta para não conflitar
    }
  },
  { 
    name: '🎫 Bot de Tickets', 
    dir: 'bot-tickets', 
    process: null,
    envPrefix: 'TICKETS_',
    extraEnv: {
      'PORT': null // Remove a porta para não conflitar
    }
  },
  { 
    name: '📋 Bot de Clonagem', 
    dir: 'bot-clonagem', 
    process: null,
    envPrefix: 'CLONAGEM_',
    extraEnv: {
      'PORT': null // Remove a porta para não conflitar
    }
  }
];

// Status de cada bot
const botStatus = {};
bots.forEach(bot => {
  botStatus[bot.dir] = { status: 'iniciando', startedAt: null, lastLog: null };
});

// Função para iniciar um bot
function startBot(botInfo) {
  console.log(`\n🚀 Iniciando ${botInfo.name}...`);
  
  const botPath = path.join(__dirname, botInfo.dir, 'index.js');
  
  // Mapeia variáveis de ambiente: VENDAS_BOT_TOKEN -> BOT_TOKEN para o processo filho
  const envFilho = { ...process.env };
  
  // Remove PORT dos filhos (o processo pai já cuida do health check)
  delete envFilho.PORT;
  
  // Mapeia variáveis com prefixo para sem prefixo
  Object.keys(process.env).forEach(key => {
    if (key.startsWith(botInfo.envPrefix)) {
      const novaKey = key.substring(botInfo.envPrefix.length);
      envFilho[novaKey] = process.env[key];
    }
  });
  
  // Aplica variáveis extras
  if (botInfo.extraEnv) {
    Object.keys(botInfo.extraEnv).forEach(key => {
      if (botInfo.extraEnv[key] === null) {
        delete envFilho[key];
      } else {
        envFilho[key] = botInfo.extraEnv[key];
      }
    });
  }
  
  const processo = spawn('node', [botPath], {
    env: envFilho,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  
  botInfo.process = processo;
  botStatus[botInfo.dir].status = 'iniciando';
  botStatus[botInfo.dir].startedAt = new Date().toISOString();
  
  processo.stdout.on('data', (data) => {
    const output = data.toString().trim();
    console.log(`[${botInfo.name}] ${output}`);
    botStatus[botInfo.dir].lastLog = output.substring(0, 200);
    
    // Detecta quando o bot conectou
    if (output.includes('conectado') || output.includes('✅ Bot')) {
      botStatus[botInfo.dir].status = 'online';
    }
  });
  
  processo.stderr.on('data', (data) => {
    const output = data.toString().trim();
    console.error(`[${botInfo.name} ERRO] ${output}`);
    botStatus[botInfo.dir].lastLog = `ERRO: ${output.substring(0, 200)}`;
  });
  
  processo.on('close', (code) => {
    console.log(`\n⚠️  ${botInfo.name} encerrou com código ${code}`);
    botStatus[botInfo.dir].status = 'parado';
    
    // Reinicia automaticamente após 5 segundos
    console.log(`🔄 Reiniciando ${botInfo.name} em 5 segundos...`);
    setTimeout(() => startBot(botInfo), 5000);
  });
  
  processo.on('error', (err) => {
    console.error(`[${botInfo.name}] Erro ao iniciar: ${err.message}`);
    botStatus[botInfo.dir].status = 'erro';
    botStatus[botInfo.dir].lastLog = err.message;
  });
}

// Servidor HTTP de health check para o Render + Proxy para webhook da Asaas
const PORT = process.env.PORT || 3000;
const http = require('http');

const healthServer = http.createServer((req, res) => {
  // Proxy para o webhook do bot de vendas
  if (req.url === '/webhook/asaas' && req.method === 'POST') {
    const opcoesProxy = {
      hostname: 'localhost',
      port: 4001,
      path: '/webhook/asaas',
      method: 'POST',
      headers: req.headers
    };
    
    const requisicaoProxy = http.request(opcoesProxy, (respostaProxy) => {
      res.writeHead(respostaProxy.statusCode, respostaProxy.headers);
      respostaProxy.pipe(res);
    });
    
    requisicaoProxy.on('error', (err) => {
      console.error('[PROXY] Erro ao encaminhar webhook:', err.message);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bot de vendas não disponível' }));
    });
    
    req.pipe(requisicaoProxy);
    return;
  }
  
  // Health check padrão
  res.writeHead(200, { 'Content-Type': 'application/json' });
  
  const todosOnline = Object.values(botStatus).every(b => b.status === 'online');
  const peloMenosUmOnline = Object.values(botStatus).some(b => b.status === 'online');
  
  const response = {
    status: todosOnline ? 'online' : (peloMenosUmOnline ? 'parcial' : 'iniciando'),
    service: 'DEJA FORN - 4 Bots em 1',
    timestamp: new Date().toISOString(),
    bots: {}
  };
  
  bots.forEach(bot => {
    response.bots[bot.dir] = {
      nome: bot.name,
      status: botStatus[bot.dir].status,
      iniciado_em: botStatus[bot.dir].startedAt,
      ultimo_log: botStatus[bot.dir].lastLog
    };
  });
  
  res.end(JSON.stringify(response, null, 2));
});

healthServer.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════════════════════╗`);
  console.log(`║        🚀 DEJA FORN - SERVIÇO ÚNICO INICIADO        ║`);
  console.log(`╠══════════════════════════════════════════════════════╣`);
  console.log(`║  🩺 Health check: http://localhost:${PORT}            ║`);
  console.log(`║  🤖 Iniciando os 4 bots...                           ║`);
  console.log(`╚══════════════════════════════════════════════════════╝\n`);
  
  // Inicia todos os bots com pequeno intervalo
  bots.forEach((bot, index) => {
    setTimeout(() => startBot(bot), index * 2000);
  });
});

// Tratamento de encerramento gracioso
process.on('SIGTERM', () => {
  console.log('\n⚠️  SIGTERM recebido. Encerrando todos os bots...');
  bots.forEach(bot => {
    if (bot.process) {
      bot.process.kill('SIGTERM');
    }
  });
  setTimeout(() => process.exit(0), 3000);
});

process.on('SIGINT', () => {
  console.log('\n⚠️  SIGINT recebido. Encerrando todos os bots...');
  bots.forEach(bot => {
    if (bot.process) {
      bot.process.kill('SIGINT');
    }
  });
  setTimeout(() => process.exit(0), 3000);
});
