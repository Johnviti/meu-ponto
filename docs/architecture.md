# Arquitetura

Aplicativo Windows offline-first para registro de ponto, com cartão de ponto mensal assinado pelo colaborador.

```text
Renderer (React)  ── window.meuPonto (preload) ──  Main (Node)  ── HTTPS ──  API (NestJS)  ──  PostgreSQL
                                                    ├ SQLite local
                                                    └ fila + worker de sincronização
```

| Pasta                               | Responsabilidade                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/shared`                   | Schemas (zod), tipos, regras de jornada, períodos e montagem do cartão. Sem dependência de Node ou navegador |
| `apps/desktop/contract/ipc.ts`      | Contrato entre telas e processo principal                                                                    |
| `apps/desktop/electron`             | Janela, bandeja, notificações, SQLite, sessão, sincronização, assinatura, PDF/CSV                            |
| `apps/desktop/src`                  | Telas                                                                                                        |
| `apps/api`                          | Autenticação, sincronização, conferência das assinaturas, CLI administrativa                                 |
| `database/local`, `database/remote` | Migrations SQL numeradas (`001_nome.sql`)                                                                    |

## Decisões

1. **`node:sqlite` em vez de `better-sqlite3`.** Já vem no Node do Electron: sem módulo nativo para recompilar.
2. **As regras vivem só em `packages/shared`.** Desktop e API montam o mesmo cartão e chegam ao mesmo hash. É isso que permite ao servidor conferir uma assinatura feita offline.
3. **PGlite quando `DATABASE_URL` está vazio** (desenvolvimento e testes). Mesmo SQL do PostgreSQL. Produção exige `DATABASE_URL`.
4. **Sem painel web.** Gestor e RH trabalham no mesmo aplicativo (ver [Papéis e visões](#papéis-e-visões)). Empresa,
   pessoas, jornadas, feriados e ausências são cadastrados pelo RH ali mesmo; computadores, só pela CLI da API.

## Marcação

1. O main valida a sequência com `availableActions`, gera o UUID e resolve o dia com `resolveWorkDate`.
2. Marcação e item da fila são gravados na **mesma transação**. Só depois a interface confirma.
3. O worker envia em segundo plano. Nada na marcação espera a rede.

Marcações nunca são alteradas ou apagadas. Um ajuste aprovado é outra marcação (`source: adjustment`,
`adjustsEntryId`), criada no servidor, que substitui a original só no cálculo. Com `isVoid: true` o ajuste
anula a marcação (ex.: entrada duplicada em dois computadores); ela continua guardada e visível. Vale sempre o ajuste
aprovado mais recente de cada marcação original.

## Sincronização

- `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /sync/push`: até 50 operações, processadas na ordem, com resultado individual.
- `GET /sync/pull?cursor=`: configuração atual e tudo que mudou para o colaborador desde o cursor, de qualquer dispositivo.
- `GET /health` e `GET /health/database`
- Uma marcação é enviada na hora. Sem nada na fila, o aplicativo busca novidades a cada 15 minutos, só com alguém usando
  o computador.

Regras do push:

| Situação                                                                   | Resposta                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| UUID novo e válido                                                         | `synced`                                                            |
| Mesmo UUID, mesmo conteúdo                                                 | `synced` (idempotente)                                              |
| Mesmo UUID, conteúdo diferente                                             | `conflict`; o original permanece e a tentativa vai para a auditoria |
| Outra marcação do mesmo tipo no mesmo dia (ex.: outro computador)          | `conflict`; **é gravada** com `conflict_reason`, nunca descartada   |
| Assinatura cujo hash não bate com o cartão recalculado no servidor         | `conflict`; é gravada com o motivo                                  |
| Dados inválidos, outro `userId`/`deviceId`, `source` diferente de `manual` | `rejected`                                                          |

O cliente envia antes de baixar, em ordem de criação. Uma assinatura espera as marcações e solicitações anteriores a
ela, e solicitações posteriores esperam a assinatura: o servidor precisa conferi-la com os mesmos dados que foram
assinados. Marcações novas nunca esperam.

Horários: guarda-se o horário local, o instante UTC, o offset e, à parte, `recorded_at_server`. O horário original
nunca é substituído. Relógio suspeito só gera `clockSuspect` e `clockNote`.

## Papéis e visões

Quase todos são colaboradores e marcam o próprio ponto. Os papéis `manager` (gestor) e `hr` (RH) se somam a isso, e uma
pessoa pode ter os dois. Quem só gerencia pode ter uma conta sem ponto (`users.tracks_time = false`): vê apenas as visões
dos seus papéis e não aparece nas listas de ponto. O menu mostra só as visões que ela tem:

| Visão        | Quem            | O que faz                                                                                                 |
| ------------ | --------------- | --------------------------------------------------------------------------------------------------------- |
| Meu ponto    | todos           | Marca, confere, pede ajuste e assina. Funciona sem internet                                               |
| Minha equipe | papel `manager` | Situação de agora, pedidos e cartões de quem responde a ele (`users.manager_id`), direta ou indiretamente |
| RH           | papel `hr`      | O mesmo para todos, mais empresa, cadastro de pessoas, jornadas, papéis e conferência de marcações        |

- **Quem decide é a API.** O papel é lido do banco a cada chamada e conferido de novo dentro da transação que grava;
  retirar um papel vale na hora. O aplicativo recebe os papéis no pull só para montar o menu.
- Pessoa de fora da equipe responde 404, igual a um id que não existe.
- Ninguém decide o próprio pedido, anula a própria marcação ou muda o próprio acesso, nem no RH. O primeiro RH é
  criado pela CLI (`setup:hr`), e convém ter pelo menos dois.
- O RH cadastra empresa, pessoas, jornadas e papéis pelo aplicativo. O próprio cadastro e a própria jornada só podem ser
  mudados por ele **até o primeiro registro**: depois disso, mexeriam no próprio cartão.
- A senha inicial de uma conta, ou a de quem esqueceu, é gerada no servidor e mostrada uma vez a quem pediu. Não vai para a
  auditoria nem fica no computador.
- Um pedido é decidido uma vez só, pelo gestor ou pelo RH, o que vier primeiro. Recusar exige explicação. A decisão
  chega à pessoa com o nome de quem decidiu e fica em `audit_logs` com `actor_id`.
- Não dá para tirar o papel de gestor de quem ainda tem equipe, nem para o cadastro fechar um ciclo de gestores.
- A equipe desce pela hierarquia: o gestor de um gestor vê e decide também o que é da equipe dele.
- As visões de gestor e RH **precisam de internet** e nada delas é gravado no computador, que pode ser compartilhado.
  Só sai um arquivo se a pessoa salvar um PDF: o cartão de alguém, ou o relatório do período com o resumo da equipe e o
  cartão de cada um.
- Quem está sem internet aparece com a última situação sincronizada.

## Cartão mensal e assinatura

O período fecha em `closingDay` (15: de 16 a 15). Encerrado o período, o colaborador abre o cartão, confere e assina
com a senha.

1. A tela mostra o cartão e o hash (SHA-256 de `canonicalReportJson`).
2. `reports.sign` confere a senha localmente (verificador scrypt gravado no login, funciona offline), remonta o cartão
   e recusa se o hash mudou desde a visualização (`REPORT_CHANGED`).
3. Grava a assinatura com o texto assinado completo (`reportSnapshot`) e enfileira na mesma transação.
4. O servidor recalcula o cartão com os próprios dados e compara o hash.

O id da assinatura, em maiúsculas, é o código de verificação impresso. Se algo do período mudar depois, a assinatura
continua guardada, o cartão passa a `outdated` e pede nova assinatura.

É uma assinatura eletrônica simples (senha + hash), não ICP-Brasil. A validade como registro oficial (Portaria MTP
671/2021) precisa de avaliação jurídica.

## Tour do aplicativo

Cada visão (Meu ponto, Minha equipe, RH) tem um tour que abre na primeira vez em que a pessoa entra nela e pode ser revisto
em Preferências. Os passos ficam em `apps/desktop/src/features/tour/steps.ts` e apontam para atributos `data-tour` das
telas; o teste `tour.test.ts` falha se uma página do menu ficar sem passo ou se um destaque deixar de existir. O tour é um
`<dialog>` modal: enquanto está aberto, o aplicativo por baixo fica inerte e nada pode ser registrado sem querer. Quais tours
cada pessoa já viu fica só no `localStorage` do computador.
