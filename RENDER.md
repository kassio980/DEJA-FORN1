# 🚀 GUIA COMPLETO - RENDER (SERVIÇO ÚNICO)

Hospede os **4 bots do DEJA FORN em um ÚNICO serviço** no Render. Mais barato, mais simples, tudo em um lugar só!

---

## 📋 PRÉ-REQUISITOS

✅ Conta no GitHub com o repositório DEJA-FORN1
✅ Conta no Render (https://render.com)
✅ 4 bots criados no Discord Developers com seus tokens

---

## 🎯 PASSO 1: Suba o código para o GitHub

```bash
cd ~/DEJA-FORN1
git add .
git commit -m "🚀 Serviço único para Render - 4 bots em 1"
git push
```

---

## 🎯 PASSO 2: Deploy no Render

### Opção A: Blueprint (Recomendado)

1. Acesse: **https://dashboard.render.com/blueprints**
2. Clique em **"New Blueprint Instance"**
3. Conecte o repositório **DEJA-FORN1**
4. Preencha as variáveis de ambiente:

| Variável | Valor | Bot |
|----------|-------|-----|
| `VENDAS_BOT_TOKEN` | Token do bot de vendas | 🤖 Vendas |
| `VENDAS_CLIENT_ID` | ID do bot de vendas | 🤖 Vendas |
| `VENDAS_ASAAS_API_KEY` | Sua chave API da Asaas | 🤖 Vendas |
| `VENDAS_WEBHOOK_SECRET` | Segredo qualquer (ex: `deja123`) | 🤖 Vendas |
| `BOAS_BOT_TOKEN` | Token do bot de boas vindas | 👋 Boas Vindas |
| `BOAS_CLIENT_ID` | ID do bot de boas vindas | 👋 Boas Vindas |
| `TICKETS_BOT_TOKEN` | Token do bot de tickets | 🎫 Tickets |
| `TICKETS_CLIENT_ID` | ID do bot de tickets | 🎫 Tickets |
| `CLONAGEM_BOT_TOKEN` | Token do bot de clonagem | 📋 Clonagem |
| `CLONAGEM_CLIENT_ID` | ID do bot de clonagem | 📋 Clonagem |

5. Clique em **Apply**

### Opção B: Manual

1. Acesse: **https://dashboard.render.com**
2. **New +** → **Web Service**
3. Selecione o repositório **DEJA-FORN1**
4. Preencha:

| Campo | Valor |
|-------|-------|
| **Name** | `deja-forn-completo` |
| **Root Directory** | (deixe em branco - raiz) |
| **Build Command** | `npm install` |
| **Start Command** | `node index.js` |
| **Plan** | Free |

5. Clique em **Advanced** → **Add Environment Variable** e adicione todas as variáveis da tabela acima.

6. Clique em **Create Web Service**

---

## 🔗 PASSO 3: WEBHOOK DA ASAAS (Bot de Vendas)

Após o deploy, o Render dará uma URL como:
```
https://deja-forn-completo.onrender.com
```

Configure o webhook na Asaas:

1. Acesse sua conta na Asaas
2. **Configurações** → **Webhooks** → **Novo Webhook**
3. URL: `https://deja-forn-completo.onrender.com/webhook/asaas`
4. Eventos: **Pagamento recebido** e **Pagamento confirmado**
5. Salve

✅ O servidor principal faz proxy automático para o bot de vendas!

---

## ⏰ PASSO 4: MANTER ACORDADO 24/7

O plano **Free** dorme após 15 minutos sem acesso. Use o **UptimeRobot**:

1. Acesse https://uptimerobot.com
2. Crie uma conta grátis
3. **Add New Monitor**
4. Tipo: **HTTP(s)**
5. Nome: `DEJA FORN`
6. URL: `https://deja-forn-completo.onrender.com`
7. Intervalo: **Every 5 minutes**

✅ Com isso, o serviço nunca dorme!

---

## ✅ VERIFICAR SE DEU CERTO

### 1. Verifique o status
Acesse sua URL no navegador:
```
https://deja-forn-completo.onrender.com
```

Você verá algo como:
```json
{
  "status": "online",
  "service": "DEJA FORN - 4 Bots em 1",
  "timestamp": "...",
  "bots": {
    "bot-vendas": { "nome": "🤖 Bot de Vendas", "status": "online" },
    "bot-boasvindas": { "nome": "👋 Bot de Boas Vindas", "status": "online" },
    "bot-tickets": { "nome": "🎫 Bot de Tickets", "status": "online" },
    "bot-clonagem": { "nome": "📋 Bot de Clonagem", "status": "online" }
  }
}
```

### 2. Verifique os logs
No painel do Render → aba **Logs**
Você verá cada bot conectando um após o outro.

### 3. Teste no Discord
Adicione os bots no seu servidor e use os comandos:
- 🤖 `/painel vendas`
- 👋 `/config boasvindas`
- 🎫 `/tickets config`
- 📋 `/clonar servidor`

---

## 🔄 ATUALIZAR OS BOTS

Quando modificar o código:

```bash
git add .
git commit -m "Descrição da atualização"
git push
```

O Render detecta automaticamente e faz o deploy da nova versão!

---

## 🛡️ RECURSOS DO SERVIÇO ÚNICO

✅ **4 bots em 1 serviço** - Mais barato e simples
✅ **Reinício automático** - Se um bot cair, ele reinicia sozinho em 5 segundos
✅ **Health check unificado** - Um ping mantém todos acordados
✅ **Proxy de webhook** - Webhook da Asaas funciona normalmente
✅ **Status em tempo real** - Acesse `/` para ver status de todos os bots

---

## ❌ SOLUÇÃO DE PROBLEMAS

### Algum bot não conecta
- Verifique se o token está correto
- Verifique os logs no painel do Render
- Verifique se ativou os **Privileged Gateway Intents** no Discord Developers

### Status mostra "parcial"
- Um dos bots não conectou ainda. Aguarde 30 segundos e recarregue.
- Verifique os logs para ver qual bot está com problema.

### Webhook não funciona
- Verifique se a URL está correta: termina com `/webhook/asaas`
- Verifique se `VENDAS_ASAAS_API_KEY` está configurada
- Verifique os logs do bot de vendas

### Serviço dorme
- Certifique-se que o UptimeRobot está configurado corretamente
- O intervalo deve ser de **5 minutos ou menos**

---

## 💡 DICAS

1. **Segurança:** Nunca compartilhe seus tokens
2. **Discord Developers:** Ative todos os "Privileged Gateway Intents" para cada bot
3. **Permissões:** Dê permissão de Administrador aos bots para testar
4. **Economia:** No plano Free, 4 bots em 1 serviço = mesmo preço que 1 bot sozinho!

---

## 📞 SUPORTE

Se precisar de ajuda:
1. Verifique os logs no painel do Render
2. Confira se todas as variáveis de ambiente estão preenchidas
3. Teste localmente primeiro: `node index.js`
