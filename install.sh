#!/bin/bash

echo "========================================"
echo "  🚀 INSTALADOR DEJA FORN - BOTS DISCORD"
echo "========================================"
echo ""

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

echo -e "${YELLOW}📦 Instalando dependências de todos os bots...${NC}"
echo ""

npm install

echo ""
echo -e "${GREEN}✅ Instalação concluída!${NC}"
echo ""
echo -e "${YELLOW}Como iniciar:${NC}"
echo -e "   ${GREEN}Todos juntos:${NC} node index.js"
echo -e "   ${GREEN}Individual:${NC} cd bot-pasta && node index.js"
echo ""
echo -e "${YELLOW}Configuração:${NC}"
echo -e "   ${GREEN}Local:${NC} Crie config.json em cada pasta de bot"
echo -e "   ${GREEN}Render:${NC} Configure as variáveis no painel"
