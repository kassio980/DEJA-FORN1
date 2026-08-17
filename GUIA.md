# 📖 GUIA COMPLETO - DEJA FORN

## 📋 O que você recebe

4 bots Discord completos em uma única pasta:

| Bot | Pasta | Funcionalidades Principais |
|-----|-------|---------------------------|
| 🤖 Bot de Vendas | `bot-vendas/` | Pix real via Asaas, QR Code, produtos, estoque, cupons, carteira admin, logs |
| 👋 Boas Vindas + Invites | `bot-boasvindas/` | Mensagens personalizáveis, contagem de invites, detecção de fakes |
| 🎫 Tickets Premium V3 | `bot-tickets/` | Select menu, painéis personalizáveis, transcript por DM, fechamento automático |
| 📋 Bot de Clonagem | `bot-clonagem/` | Clona cargos, canais, categorias e permissões |

---

## 🚀 PASSO 1: Preparar no Termux

```bash
# Atualize o sistema
pkg update && pkg upgrade -y

# Instale Node.js, Git e ferramentas necessárias
pkg install nodejs git python build-essential -y

# Verifique as versões
node --version
npm --version
git --version
```

---

## � PASSO 2: Baixar o pacote

### Opção A: Clonar do GitHub (depois que você subir)
```bash
git clone https://github.com/kassio980/DEJA-FORN1.git
cd DEJA-FORN1
```

### Opção B: Se você já tem os arquivos
Coloque a pasta `DEJA-FORN1` dentro do armazenamento do Termux.

---

## ⚙️ PASSO 3: Configurar cada bot

Para cada bot, você precisa criar um arquivo `config.json` baseado no `config.example.json`.

### 3.1 Bot de Vendas
```bash
cd bot-vendas
cp config.example.json config.json
nano config.json
```

Preencha:
```json
{
  "token": "TOKEN_DO_BOT_DE_VENDAS",
  "clientId": "ID_DO_BOT_DE_VENDAS",
  "prefix": "/",
  "asaasApiKey": "SUA_API_KEY_DA_ASAAS",
  "asaasBaseUrl": "https://www.asaas.com/api/v3",
  "webhookPort": 3000,
  "webhookSecret": "UM_SEGREDO_QUALQUER",
  "ownerIds": [
    "1495523007798706197",
    "1504181533353705675"
  ]
}
```

### 3.2 Bot de Boas Vindas
```bash
cd ../bot-boasvindas
cp config.example.json config.json
nano config.json
```

### 3.3 Bot de Tickets
```bash
cd ../bot-tickets
cp config.example.json config.json
nano config.json
```

### 3.4 Bot de Clonagem
```bash
cd ../bot-clonagem
cp config.example.json config.json
nano config.json
```

**Dica:** Cada bot precisa do seu próprio token. Crie 4 aplicações diferentes no Discord Developers.

---

## 📦 PASSO 4: Instalar dependências

```bash
cd /home/SEU_USUARIO/DEJA-FORN1
bash install.sh
```

Ou instale individualmente:
```bash
cd bot-vendas && npm install && cd ..
cd bot-boasvindas && npm install && cd ..
cd bot-tickets && npm install && cd ..
cd bot-clonagem && npm install && cd ..
```

---

## ▶️ PASSO 5: Iniciar os bots

### Opção A: Iniciar todos de uma vez
```bash
bash start-all.sh
```

### Opção B: Iniciar individualmente (recomendado para testar)
Abra 4 sessões diferentes do Termux ou use `screen`:

```bash
# Sessão 1
cd bot-vendas && node index.js

# Sessão 2
cd bot-boasvindas && node index.js

# Sessão 3
cd bot-tickets && node index.js

# Sessão 4
cd bot-clonagem && node index.js
```

### Opção C: Usar PM2 para manter rodando em segundo plano
```bash
npm install -g pm2

cd DEJA-FORN1
pm2 start bot-vendas/index.js --name "vendas"
pm2 start bot-boasvindas/index.js --name "boasvindas"
pm2 start bot-tickets/index.js --name "tickets"
pm2 start bot-clonagem/index.js --name "clonagem"

# Ver status
pm2 list

# Ver logs
pm2 logs vendas

# Iniciar automaticamente no boot
pm2 startup
pm2 save
```

---

## 📤 PASSO 6: Subir para o GitHub

```bash
cd DEJA-FORN1

# Inicialize o Git (se não clonou)
git init
git branch -M main

# Adicione todos os arquivos
git add .

# Faça o commit
git commit -m "Primeiro commit - Pacote DEJA FORN completo"

# Conecte ao seu repositório
git remote add origin https://github.com/kassio980/DEJA-FORN1.git

# Suba para o GitHub
git push -u origin main
```

**Importante:** O arquivo `.gitignore` já está configurado para NÃO enviar os arquivos `config.json` com seus tokens e dados sensíveis.

---

## 🔧 CONFIGURAÇÃO DA ASAAS (Bot de Vendas)

### 1. Crie uma conta na Asaas
Acesse: https://www.asaas.com e crie sua conta.

### 2. Obtenha sua API Key
- No menu lateral, clique em **Configurações** → **Integrações**
- Copie sua **Chave de API**

### 3. Configure o Webhook
- No menu **Configurações** → **Webhooks**
- Clique em **Novo Webhook**
- URL: `https://SEU_DOMINIO:3000/webhook/asaas`
- Selecione os eventos: **Pagamento recebido** e **Pagamento confirmado**

**Para Termux sem domínio:** Use um serviço como o `ngrok` para expor a porta:
```bash
pkg install ngrok
ngrok http 3000
```
Use a URL que o ngrok fornecer no webhook da Asaas.

---

## 🎮 COMO USAR CADA BOT

### 🤖 Bot de Vendas
1. Use `/painel vendas` no servidor
2. Configure: API Asaas, canais, cargos
3. Clique em "Criar Painel" → "Criar Produto"
4. Clique em "Enviar Painel" para publicar a loja
5. Usuários clicam em "Ver Opções" e compram via Pix

### 👋 Bot de Boas Vindas
1. Use `/config boasvindas`
2. Configure canal, mensagem, banner
3. Use `/invites @pessoa` para ver invites
4. Use `/reseta @pessoa` para resetar invites

### 🎫 Bot de Tickets
1. Use `/tickets config`
2. Configure cargo da equipe, destinos, personalizações
3. Envie o painel para um canal
4. Usuários usam o Select Menu para abrir atendimentos

### 📋 Bot de Clonagem
1. Adicione o bot nos DOIS servidores (origem e destino)
2. No servidor de DESTINO, use `/clonar servidor`
3. Insira o ID do servidor de ORIGEM
4. Confirme a clonagem

---

## 🛠️ HOSPEDAGEM (Mantendo os bots online 24/7)

### Opção 1: Termux com Wake Lock
```bash
# Instale o termux-wake-lock
pkg install termux-api

# Mantenha o celular acordado
termux-wake-lock

# Inicie os bots com PM2
pm2 start all
```

### Opção 2: Hospedagem VPS (Recomendado)
Use serviços como:
- **Contabo** (Econômico)
- **Hetzner** (Bom desempenho)
- **DigitalOcean** (Fácil de usar)
- **Oracle Cloud** (Free tier)

### Opção 3: Render.com
1. Crie conta no https://render.com
2. Conecte seu repositório GitHub
3. Crie 4 "Web Services" (um para cada bot)
4. Build Command: `npm install`
5. Start Command: `node index.js`
6. Adicione as variáveis de ambiente (em vez de config.json)

---

## ❓ SOLUÇÃO DE PROBLEMAS

### Erro: `better-sqlite3` não instala
```bash
pkg install python build-essential -y
npm rebuild better-sqlite3
```

### Erro: Bot não conecta
- Verifique se o token está correto
- Verifique se o bot tem as permissões necessárias no servidor
- Verifique se ativou os "Intents" no Discord Developers

### Erro: Pagamento não confirma
- Verifique se o webhook da Asaas está configurado corretamente
- Verifique se a porta 3000 está acessível
- Use `ngrok` para testar localmente

### Comandos Slash não aparecem
- Espere até 1 hora para o Discord propagar
- Ou expulse e readicione o bot no servidor

---

## 📞 SUPORTE

Se precisar de ajuda:
1. Verifique os logs do console
2. Confira se todos os arquivos `config.json` estão preenchidos
3. Verifique se as dependências foram instaladas corretamente

---

**⚠️ Lembre-se:** Nunca compartilhe seus tokens ou API Keys publicamente!
