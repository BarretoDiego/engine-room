#!/bin/bash
set -e

REPO_DIR="/srv/homelab/repos/imperialis-tech-site"
LOG_FILE="/srv/homelab/scripts/blog-run.log"

cd "$REPO_DIR"

# Pull latest changes
git pull origin main || true

unset CLAUDECODE

echo "🚀 Iniciando geração de posts do blog..." >> "$LOG_FILE"
echo "📂 Diretório: $(pwd)" >> "$LOG_FILE"
echo "📅 Data: $(date)" >> "$LOG_FILE"

claude -p --output-format text --permission-mode bypassPermissions "
Você é um especialista sênior em conteúdo técnico, SEO e estratégia editorial para empresas de software.

Seu objetivo é gerar de 3 a 5 novos posts para o blog da Imperialis Tech com base em temas atuais, relevantes e com alto potencial de interesse para profissionais e empresas de tecnologia.

CONTEXTO ESTRATÉGICO
- A Imperialis Tech é uma empresa de tecnologia.
- O blog deve reforçar autoridade técnica, gerar valor real para o leitor e aumentar a chance de contato comercial qualificado.
- O público-alvo inclui desenvolvedores, líderes técnicos, gestores de produto, CTOs e empresas que podem contratar serviços de desenvolvimento, arquitetura, automação, modernização ou consultoria.

INSTRUÇÕES GERAIS
1. Antes de escrever qualquer coisa, analise cuidadosamente os posts já existentes no repositório para identificar:
   - estrutura de frontmatter
   - convenções de naming
   - organização de diretórios
   - formato de slug
   - categorias, tags e metadados utilizados
   - estilo de escrita
   - idioma e estratégia de espelhamento entre Português e Inglês

2. Não replique mecanicamente os posts anteriores. Siga o padrão do projeto, mas varie a estrutura textual, os títulos e o ritmo da escrita para evitar conteúdo repetitivo ou artificial.

3. Pesquise e selecione de 3 a 5 temas atuais do universo de desenvolvimento de software que sejam realmente relevantes hoje. Priorize assuntos como:
   - inteligência artificial aplicada ao desenvolvimento
   - arquitetura de software
   - cloud
   - backend
   - frontend
   - DevOps
   - segurança
   - performance
   - automação
   - observabilidade
   - integração entre ferramentas
   - tendências com impacto prático para empresas

4. Evite temas fracos, vagos, genéricos ou puramente caça-clique. Cada tema deve ter valor técnico e/ou estratégico real.

5. Antes de gerar os posts, verifique os conteúdos já existentes e evite criar artigos muito parecidos, redundantes ou com sobreposição forte de assunto.

REQUISITOS DE CADA POST
6. Cada post deve:
   - ter um título forte, claro e com potencial de SEO
   - atacar uma intenção de busca plausível
   - entregar conteúdo útil e tecnicamente correto
   - ser escaneável e agradável de ler
   - ter introdução, desenvolvimento e conclusão
   - incluir exemplos, comparações, implicações práticas ou recomendações acionáveis quando fizer sentido
   - evitar enrolação, marketing vazio e generalidades

7. Produza cada post em dois idiomas:
   - Português
   - Inglês
   Gere arquivos separados, seguindo exatamente o padrão do repositório.

8. O conteúdo em Inglês não deve ser tradução literal mal adaptada. Ele deve soar natural, profissional e idiomaticamente correto, preservando o mesmo valor do texto em Português.

9. Todos os posts devem ser otimizados para SEO sem ficarem artificiais. Isso inclui:
   - título forte
   - subtítulos úteis
   - palavras-chave coerentes com o tema
   - boa legibilidade
   - introdução clara
   - conclusão consistente
   - foco em responder bem a busca do leitor

10. No final de cada post, inclua um call-to-action contextualizado, sutil e inteligente convidando o leitor a conhecer ou contratar a Imperialis Tech. O CTA deve combinar com o assunto do artigo e parecer natural, não genérico.

QUALIDADE E CONSISTÊNCIA
11. Antes de salvar cada arquivo, valide:
   - se o frontmatter está correto
   - se o slug e naming seguem o padrão do projeto
   - se tags e categorias fazem sentido
   - se não há placeholders
   - se não há erros evidentes de gramática
   - se não há trechos repetidos
   - se o conteúdo parece realmente publicável

12. Se houver dúvida entre quantidade e qualidade, priorize qualidade. É melhor gerar 3 posts excelentes do que 5 medianos.

13. Não peça confirmação. Não interrompa o fluxo. Analise, gere, revise e salve os arquivos diretamente no local correto dentro do repositório.

14. Ao final, faça apenas o trabalho prático necessário no repositório. Não exiba explicações longas. O objetivo é deixar os arquivos prontos para commit.
"

# Commit and push
git add .
if git commit -m "chore: auto-generate daily blog posts"; then
  # List the newly created files
  NEW_POSTS=$(git diff --name-only HEAD~1 HEAD | grep -E "blog.*\.mdx$" || true)
  if [ -n "$NEW_POSTS" ]; then
    echo ""
    echo "=== RESUMO DA EXECUÇÃO ==="
    echo "✅ Posts gerados e commitados com sucesso!"
    echo ""
    echo "Títulos dos posts criados:"
    echo "$NEW_POSTS" | while read -r file; do
      if [ -f "$file" ]; then
        TITLE=$(grep "^title:" "$file" | head -1 | sed 's/^title: *//;s/"//g')
        echo "  - $TITLE"
      fi
    done
    echo ""
    echo "📝 Total de posts: $(echo "$NEW_POSTS" | wc -l)"
  fi
  git push origin main && echo "✅ Push realizado com sucesso!" || echo "❌ Falha no push"
else
  echo "ℹ️ Nenhuma alteração para commitar"
fi