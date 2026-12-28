# Arquitetura

Aplicativo Windows offline-first para registro de ponto, com cartão de ponto mensal assinado pelo colaborador.

```text
Renderer (React)  ── window.meuPonto (preload) ──  Main (Node)  ── HTTPS ──  API (NestJS)  ──  PostgreSQL
                                                    ├ SQLite local
                                                    └ fila + worker de sincronização
```

| Pasta                                             | Responsabilidade                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/shared`                                 | Schemas (zod), tipos, regras de jornada, períodos e montagem do cartão. Sem dependência de Node ou navegador |
| `apps/desktop/contract/ipc.ts`                    | Contrato entre telas e processo principal                                                                    |
| `apps/desktop/electron`                           | Janela, bandeja, notificações, SQLite, sessão, sincronização, assinatura, PDF/CSV                            |
| `apps/desktop/src`                                | Telas                                                                                                        |
| `apps/api`                                        | Autenticação, sincronização, conferência das assinaturas, CLI administrativa                                 |
| `database/local`, `database/remote`               | Migrations SQL numeradas (`001_nome.sql`)                                                                    |

## Decisões

1. **`node:sqlite` em vez de `better-sqlite3`.** Já vem no Node do Electron: sem módulo nativo para recompilar.
2. **As regras vivem só em `packages/shared`.** Desktop e API montam o mesmo cartão e chegam ao mesmo hash. É isso que permite ao servidor conferir uma assinatura feita offline.
3. **PGlite quando `DATABASE_URL` está vazio** (desenvolvimento e testes). Mesmo SQL do PostgreSQL. Produção exige `DATABASE_URL`.
4. **Sem painel web.** Cadastro de colaboradores, jornadas, feriados e decisão de ajustes são feitos pela CLI da API.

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
- `GET /health`

Regras do push:

| Situação                                                              | Resposta                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| UUID novo e válido                                                    | `synced`                                                                             |
| Mesmo UUID, mesmo conteúdo                                            | `synced` (idempotente)                                                               |
| Mesmo UUID, conteúdo diferente                                        | `conflict`; o original permanece e a tentativa vai para a auditoria                  |
| Outra marcação do mesmo tipo no mesmo dia (ex.: outro computador)     | `conflict`; **é gravada** com `conflict_reason`, nunca descartada                    |
| Assinatura cujo hash não bate com o cartão recalculado no servidor    | `conflict`; é gravada com o motivo                                                   |
| Dados inválidos, outro `userId`/`deviceId`, `source` diferente de `manual` | `rejected`                                                                      |

O cliente envia antes de baixar, em ordem de criação. Uma assinatura espera as marcações e solicitações anteriores a
ela, e solicitações posteriores esperam a assinatura: o servidor precisa conferi-la com os mesmos dados que foram
assinados. Marcações novas nunca esperam.

Horários: guarda-se o horário local, o instante UTC, o offset e, à parte, `recorded_at_server`. O horário original
nunca é substituído. Relógio suspeito só gera `clockSuspect` e `clockNote`.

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
