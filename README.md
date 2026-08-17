# 🚀 DEJA FORN - Pacote Completo de Bots Discord

Pacote completo com 4 bots Discord profissionais:

1. **🤖 Bot de Vendas** - Sistema completo de vendas com Pix via Asaas, painel administrativo, produtos, cupons, logs
2. **👋 Bot de Boas Vindas + Invites** - Sistema de boas vindas personalizável e contagem de invites
3. **🎫 Bot de Tickets Premium V3** - Sistema de atendimento por tickets com select menu, transcript, painéis personalizáveis
4. **📋 Bot de Clonagem** - Clona servidores de destino para o servidor alvo

---

## 📋 Pré-requisitos

- Node.js 18+
- npm ou yarn
- Token do Discord (crie em https://discord.com/developers)
- Para o Bot de Vendas: Conta Asaas (https://www.asaas.com) com API Key

---

## 📦 Instalação no Termux

```bash
# Atualize pacotes
pkg update && pkg upgrade -y

# Instale Node.js e Git
pkg install nodejs git -y

# Clone o repositório
git clone https://github.com/kassio980/DEJA-FORN1.git
cd DEJA-FORN1

# Execute o instalador
bash install.sh
```

---

## ⚙️ Configuração

Cada bot possui um arquivo `config.json` onde você deve colocar:

- `token`: Token do seu bot Discord
- Outras configurações específicas de cada bot

Exemplo:
```json
{
  "token": "SEU_TOKEN_AQUI",
  "prefix": "/"
}
```

---

## ▶️ Iniciar os Bots

```bash
# Iniciar todos os bots
bash start-all.sh

# Ou iniciar individualmente
cd bot-vendas && node index.js
cd bot-boasvindas && node index.js
cd bot-tickets && node index.js
cd bot-clonagem && node index.js
```

---

## 📤 Subir para o GitHub

```bash
# Já vem preparado. Basta:
git add .
git commit -m "Primeiro commit"
git branch -M main
git remote add origin https://github.com/kassio980/DEJA-FORN1.git
git push -u origin main
```

---

## 🛠️ Funcionalidades

### Bot de Vendas
- `/painel vendas` - Abre painel administrativo
- Criar produtos com estoque, entrega automática
- Pagamento Pix real via Asaas API
- QR Code e código Pix copiável
- Sistema de cupons de desconto
- Logs de vendas com imagem
- Notificação de produto reabastecido
- Carteira administrativa com saque
- Conexão em canal de voz permanente
- Cargos: Cliente e Administrador

### Bot de Boas Vindas + Invites
- Mensagem de boas vindas personalizável
- Banner/imagem de boas vindas
- Sistema de invites com contagem
- `/invites @pessoa` - Ver invites
- `/reseta @pessoa` - Resetar invites
- Detecção de invites falsos/inválidos
- Canal de saída personalizável
- Painel de configurações

### Bot de Tickets Premium V3
- Único painel com Select Menu obrigatório
- Opções totalmente editáveis (adicionar, editar, excluir, ordenar)
- Destino individual por categoria
- Sem formulários na abertura
- Cargo de equipe único global
- Painéis totalmente personalizáveis (banner, GIF, cores)
- Botões: Fechar, Assumir, Adicionar/Remover usuário, Renomear, Notificar equipe
- Transcript automático enviado por DM
- Limite de tickets por usuário
- Fechamento automático por inatividade

### Bot de Clonagem
- Clona canais, categorias, cargos, permissões
- Funciona apenas no servidor de destino
- Preserva estrutura organizacional
