#!/bin/bash
set -e

REPO_DIR="/srv/homelab/repos/imperialis-tech-site"
cd "$REPO_DIR"

# Pull latest changes
git pull origin main || true

# Generate posts using Claude Code
# Claude Code is assumed to be available as `claude` CLI.
unset CLAUDECODE
cd "$REPO_DIR"
echo "🚀 Iniciando geração de posts do blog..." >> /srv/homelab/scripts/blog-run.log
echo "📂 Diretório: $(pwd)" >> /srv/homelab/scripts/blog-run.log
echo "📅 Data: $(date)" >> /srv/homelab/scripts/blog-run.log

claude -p --output-format text --permission-mode bypassPermissions "Você é um especialista em conteúdo tech e SEO. Seu objetivo é pesquisar 3 a 5 novidades ou temas muito interessantes sobre o mundo do desenvolvimento de software de hoje e escrever um post para cada um no blog da Imperialis Tech.
Regras:
1. Escreva cada post em dois idiomas: Português e Inglês (crie arquivos separados ou siga o padrão do repositório).
2. Analise os posts existentes nesta pasta para entender a estrutura de frontmatter, tags, categorias e estilo de leitura. Siga esse padrão técnico mas não se limite à mesma estrutura de texto sempre. Seja profundo e engajador.
3. Foque em SEO.
4. Inclua sempre um call-to-action (CTA) inteligente e contextualizado no final do post convidando o leitor a entrar em contato com a Imperialis Tech para contratação de nossos serviços.
5. Salve os arquivos gerados nos locais corretos dentro do repositório.
Não peça confirmação. Apenas gere e salve os arquivos."

# Commit and push
git add .
git commit -m "chore: auto-generate daily blog posts [skip ci]" || echo "No changes to commit"
git push origin main || echo "Failed to push"
