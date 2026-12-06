# My TV

TV linear com canais do YouTube. Cada canal mistura vídeos de vários criadores e passa 24 horas por dia, com guia de programação, zapping e favoritos. Dá pra assistir sem conta. Quem entra com a conta tem a grade personalizada e os favoritos salvos em qualquer aparelho.

## 1. Publicar no GitHub Pages

1. Crie um repositório (por exemplo, `my-tv`) e envie todos os arquivos desta pasta, incluindo a pasta `icons`.
2. No repositório: **Settings → Pages → Branch: `main` / `(root)` → Save**.
3. Em cerca de 1 minuto o site fica no ar em `https://SEU-USUARIO.github.io/my-tv/`.

## 2. Chave da API do YouTube (grátis, uns 5 min)

1. Entre em <https://console.cloud.google.com/>. Pode usar o mesmo projeto do Firebase, porque todo projeto Firebase também é um projeto do Google Cloud.
2. Vá em **APIs e serviços → Biblioteca**, procure **YouTube Data API v3** e clique em **Ativar**.
3. Vá em **APIs e serviços → Credenciais → Criar credenciais → Chave de API**.
4. Restrinja a chave:
   - **Restrições de aplicativo → Sites**: `https://SEU-USUARIO.github.io/*`
   - **Restrições de API**: só **YouTube Data API v3**
5. Cole a chave em `chaveApi`, no `config.js`. Assim qualquer pessoa assiste sem configurar nada.

A cota grátis é de 10.000 unidades por dia, e uma carga completa da grade gasta umas 200. Os vídeos ficam guardados no aparelho durante a semana.

## 3. Login com a mesma conta da Oficina e do Ateliê

O `config.js` já vem com o Firebase da Oficina e do Ateliê (projeto `atelier-cebcb`), com Google e e-mail/senha.

- **Regras do Firestore:** não precisa mexer. Os dados de cada pessoa ficam em `usuarios/{uid}/mytv/dados`, e as regras da Oficina já deixam cada pessoa ler e escrever só o que está em `usuarios/{uid}/…`.
- **Endereço autorizado:** se a My TV ficar em `vitoriablopes.github.io/my-tv`, já está autorizado, porque é o mesmo domínio da Oficina. Se publicar em outro endereço, adicione-o em Firebase → Authentication → Settings → Authorized domains.
- Como os apps ficam no mesmo endereço, se você já estiver logada na Oficina, provavelmente já abre logada na My TV.

**O que fica onde:**

| | Sem conta | Com conta |
|---|---|---|
| Assistir, guia, zapping | ✓ | ✓ |
| Grade personalizada (canais e criadores) | neste aparelho | na conta, em qualquer aparelho |
| Favoritos e ponto em que parou | neste aparelho | na conta, em qualquer aparelho |
| Chave da API colada no app | neste aparelho | na conta |

Ao entrar pela primeira vez, o que estava no aparelho se junta ao que estava na conta. Nos favoritos vale a mudança mais recente de cada vídeo. Na grade de canais vale a versão salva por último. Ao sair, uma cópia continua no aparelho.

## 4. Backup manual

Em ⚙ **Configurações → Backup**:

- **Exportar backup** baixa um arquivo `mytv-backup-AAAA-MM-DD.json` com a grade personalizada e os favoritos.
- **Importar backup** lê esse arquivo. Você escolhe se quer substituir a grade de canais e/ou juntar os favoritos.

Funciona com ou sem conta.

## 5. Instalar como app

- **Android / Chrome / Edge:** botão **Instalar** no topo, ou menu ⋮ → **Instalar My TV** / **Adicionar à tela inicial**.
- **iPhone / iPad:** abra no Safari → **Compartilhar** → **Adicionar à Tela de Início**.
- **Computador:** no Chrome ou Edge, o ícone de instalar aparece na barra de endereço.

O app abre em tela cheia, com o ícone da TV.

## Editar canais

Em **Canais** você pode:

- colar o `@`, o link ou o nome de um canal do YouTube, ou o link de uma **playlist** (por exemplo, só os episódios de um podcast) e escolher se ele entra **na próxima atualização da grade** (segunda-feira) ou **agora**;
- remover criadores;
- criar, renomear, mudar a cor e o número dos canais, ou excluir um canal;
- usar **Restaurar grade padrão** para voltar ao `canais.json` do site.

Editar a grade padrão (o `canais.json`) muda o que todo mundo vê antes de personalizar.

## Favoritos

- A **estrela** (ou a tecla **S**) salva o vídeo que está passando e o ponto em que você estava.
- Em **Favoritos** (tecla **L**) você pode:
  - assistir sob demanda na própria My TV, continuando de onde parou, ou abrir no YouTube;
  - marcar como visto, remover, buscar e filtrar por canal.
- **Voltar ao vivo** retorna para a grade.

## Como funciona a grade

- Toda segunda-feira, às 00:00 (Brasília), a grade é refeita. Entram os vídeos mais recentes de cada criador publicados antes daquela segunda, embaralhados com uma "semente" baseada na data. Assim todos os aparelhos montam a mesma grade.
- Ficam de fora:
  - Shorts (menos de 3 min);
  - lives longas;
  - vídeos com restrição de idade;
  - vídeos bloqueados no Brasil;
  - vídeos que não podem ser incorporados.
- Se um vídeo der erro, ele é pulado.

## Atalhos (teclado ou controle da TV)

| Tecla | Ação |
|---|---|
| ↑ / ↓ | canal anterior / próximo |
| números | vai direto ao canal |
| Enter / OK | liga a TV / mostra o que está passando |
| espaço | pausa |
| M | som |
| F | tela cheia |
| S | favoritar o vídeo atual |
| L | abrir os favoritos |
| E | editar canais |

## Arquivos

- `config.js`: chave da API, Firebase (já preenchido), fuso e filtros
- `canais.json`: grade padrão
- `index.html`, `styles.css`, `app.js`: o app
- `sw.js`, `manifest.webmanifest`, `icon.svg`, `icons/`: o que faz o site virar app
