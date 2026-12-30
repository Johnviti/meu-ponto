# API

NestJS + PostgreSQL. O protocolo de sincronização e assinatura está em [architecture.md](architecture.md); aqui fica
o que é preciso para subir, administrar e integrar.

## Subir em desenvolvimento

```bash
pnpm install
pnpm build:shared
pnpm --filter @meuponto/api build
pnpm --filter @meuponto/api admin seed:demo   # opcional, com a API parada
pnpm --filter @meuponto/api start             # http://127.0.0.1:3333
```

Sem `DATABASE_URL`, os dados ficam em `apps/api/.pglite` (PostgreSQL embutido). As migrations de
`database/remote/migrations` são aplicadas na partida, em uma transação. Para recomeçar do zero, pare a API e apague
`apps/api/.pglite`.

**Equipe de demonstração** (dados fictícios), todos com a senha `demo-ponto-2026`:

| Usuário         | Papéis       | Responde a |
| --------------- | ------------ | ---------- |
| `demo`          | colaboradora | gestor     |
| `gestor`        | gestor       | RH         |
| `rh`            | gestora e RH | ninguém    |
| `caio`, `livia` | colaborador  | gestor     |

O `seed:demo` pode ser
repetido: completa os dias úteis sem marcação até ontem e não altera o que já existe. Como a senha é pública, só roda no
banco embutido: com `DATABASE_URL` definido ou `NODE_ENV=production`, é recusado.

## Variáveis de ambiente

Lidas do ambiente ou do `.env` da raiz (o ambiente tem prioridade).

| Variável            | Padrão             | Uso                                                                                                                   |
| ------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`          |                    | `production` exige `DATABASE_URL`                                                                                     |
| `PORT`              | `3333`             | Porta HTTP                                                                                                            |
| `HOST`              | `127.0.0.1`        | Endereço em que a API escuta, também em produção. Ver [Rede](#rede)                                                   |
| `DATABASE_URL`      | PGlite             | PostgreSQL 14 ou mais novo                                                                                            |
| `JWT_SECRET`        | gerado             | Obrigatório, com 32+ caracteres, sempre que houver `DATABASE_URL`. Com PGlite é gerado e guardado em `.pglite`        |
| `DEVICE_POLICY`     | `warn`             | `block` recusa o login em um segundo computador                                                                       |
| `TRUST_PROXY`       | `0`                | Quantos proxies há na frente da API. Ver [Rede](#rede)                                                                |
| `UPDATES_URL`       | Releases do GitHub | Pasta `https` com a última versão do aplicativo. Ver [Atualização](hospedagem.md#5-publicar-uma-versão-do-aplicativo) |
| `MEUPONTO_DATA_DIR` | `apps/api/.pglite` | Outra pasta para o PGlite                                                                                             |

A pasta `database/remote/migrations` precisa ir
junto com `apps/api/dist`, na mesma estrutura do repositório.

### Rede

A API fala só HTTP e, por padrão, escuta só em `127.0.0.1`, inclusive em produção. Senhas e tokens passam por ela, então o
caminho até o cliente precisa de HTTPS:

- **Proxy na mesma máquina** (Nginx, Caddy, IIS): mantenha `HOST=127.0.0.1`, encaminhe para a porta da API e use
  `TRUST_PROXY=1`.
- **Proxy em outra máquina ou contêiner:** use `HOST=0.0.0.0` (ou o IP da rede interna) e feche a porta da API no
  firewall para todos, menos o proxy.
- `TRUST_PROXY` é o número exato de proxies. Com `0` atrás de um proxy, o limite de login vê todos com o mesmo IP. Com um
  número maior que o real, ou com a porta aberta para a internet, o cliente forja o próprio IP e escapa do limite.
- `CLIENT_IP_HEADER` substitui o `TRUST_PROXY` onde a hospedagem não documenta quantos proxies usa, mas grava o IP do
  cliente em um cabeçalho que não aceita de fora. No Render: `cf-connecting-ip`.

## Rotas

Erros vêm sempre como `{ "code", "message" }`, com a mensagem em português. Os formatos estão em
`packages/shared/src/schemas`.

| Rota                     | Corpo / resposta                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `GET /health`            | `{ "status": "ok" }` se o processo está de pé; não consulta o banco                                                 |
| `GET /health/database`   | O mesmo, consultando o banco; 503 se ele não responder                                                              |
| `GET /updates/:file`     | Sem login; 302 para `UPDATES_URL`. Só `latest.yml`, `Meu-Ponto-Setup-X.Y.Z.exe` e o `.blockmap` dele; o resto é 404 |
| `POST /auth/login`       | `loginRequestSchema` → `loginResponseSchema`                                                                        |
| `POST /auth/password`    | `passwordChangeSchema` → `loginResponseSchema`: troca a senha e já entra                                            |
| `POST /auth/refresh`     | `refreshRequestSchema` → `tokensSchema`                                                                             |
| `POST /auth/logout`      | `{ refreshToken }` → 204, mesmo com token desconhecido                                                              |
| `POST /sync/push`        | `Bearer`; `pushRequestSchema` → `pushResponseSchema`                                                                |
| `GET /sync/pull?cursor=` | `Bearer`; → `pullResponseSchema`. Repita com o novo cursor enquanto `hasMore`                                       |

Gestor e RH, sempre com `Bearer`. `:scope` é `team` (exige o papel `manager`; só quem responde a ele, direta ou indiretamente) ou `hr` (exige
`hr`; todos). Os formatos estão em `packages/shared/src/schemas/management.ts`.

| Rota                                                | Corpo / resposta                                        |
| --------------------------------------------------- | ------------------------------------------------------- |
| `GET /management/pending`                           | Pedidos que esperam decisão em cada visão               |
| `GET /management/:scope/overview`                   | Situação de agora e totais do período em curso          |
| `GET /management/:scope/cards?reference=`           | Situação das assinaturas do período                     |
| `GET /management/:scope/people/:id/card?reference=` | O cartão de uma pessoa; sem `reference`, o atual        |
| `GET /management/:scope/adjustments?list=`          | `pending` ou `decided`                                  |
| `POST /management/:scope/adjustments/:id/decision`  | `{ decision, note }`; `note` obrigatória na recusa      |
| `GET /management/hr/suspicious?reference=`          | Marcações para conferir                                 |
| `POST /management/hr/people/:id/adjustments`        | `newAdjustmentSchema`: ajuste já aprovado, com motivo   |
| `POST /management/hr/entries/:id/void`              | `{ reason }`                                            |
| `GET /management/hr/staff`                          | Cadastro, papéis, gestor e jornada de cada um           |
| `POST /management/hr/staff/:id/access`              | `{ roles, managerId }`                                  |
| `GET /management/hr/setup`                          | O que falta cadastrar para começar a usar               |
| `GET /management/hr/company`                        | Empresa, e quantos cartões já foram assinados           |
| `POST /management/hr/company`                       | `companyInputSchema`                                    |
| `POST /management/hr/staff`                         | `newPersonSchema` → `initialPasswordSchema`             |
| `POST /management/hr/staff/:id/profile`             | `profileInputSchema`                                    |
| `POST /management/hr/staff/:id/schedule`            | `scheduleInputSchema`                                   |
| `POST /management/hr/staff/:id/password`            | Outra senha inicial; encerra as sessões da pessoa       |
| `POST /management/hr/staff/:id/status`              | `{ status }`: `active` ou `inactive`                    |
| `GET /management/hr/calendar?year=`                 | `calendarSchema`: feriados e ausências do ano           |
| `POST /management/hr/calendar`                      | `newAbsenceSchema`; 409 se algum dia já estiver ocupado |
| `POST /management/hr/calendar/remove`               | `absenceDaysSchema`: `{ userId, from, to }`             |
| `POST /management/hr/calendar/national`             | `{ year }`: inclui os feriados nacionais que faltam     |

O RH ajusta o dia de qualquer pessoa e o próprio, decide os próprios pedidos e anula as próprias marcações; tudo fica na
auditoria. Já quem só é gestor não decide o próprio pedido. O ajuste direto exige que a pessoa já tenha entrado no
aplicativo alguma vez e que o dia não tenha pedido em aberto.

O RH não muda o próprio acesso, senha, situação nem ausências. O próprio perfil e a própria jornada ele só
completa enquanto não tem nenhum registro de ponto; depois, outra pessoa do RH precisa mudar. A senha inicial aparece só
na resposta: não fica no banco nem na auditoria.

No calendário, `userId` nulo vale para todos. Feriado é sempre para todos; férias e afastamentos, para uma pessoa; folga,
para um ou para todos. A folga abonada (`day_off`) não desconta; a folga compensada (`compensation`) desconta do banco;
o abono de horas (`partial`, um dia e uma pessoa, com `minutes`) cobre até aquele total do débito. O intervalo vai até um ano. Feriados estaduais, municipais e pontos facultativos são incluídos à
mão. Mudar dias já assinados altera o cartão e pede nova assinatura.

Ao aprovar uma justificativa, `excused: true` abona o débito do dia e `excused: false` o mantém (na CLI,
`adjustments:approve --abonar`). Justificativas aprovadas antes dessa escolha continuam descontando.

As horas do banco precisam ser compensadas em 180 dias (`BANK_DEADLINE_DAYS`, acordo individual: CLT, art. 59, § 5º),
começando pelas mais antigas; o saldo trazido na implantação conta a partir dela. Gestor e RH veem o aviso nos 60 dias
anteriores ao prazo.

O `overview` recalcula o banco de horas de cada pessoa. Com 200 pessoas e um ano de marcações, levou 4 s no banco
embutido; por isso a tela do RH só se atualiza sozinha a cada 5 minutos.

| Status | Códigos                                                   | O que fazer                            |
| ------ | --------------------------------------------------------- | -------------------------------------- |
| 400    | `VALIDATION`, `BAD_REQUEST`, `INVALID_CURSOR`             | Corrigir a requisição                  |
| 401    | `INVALID_CREDENTIALS`, `UNAUTHENTICATED`, `INVALID_TOKEN` | Renovar o token ou entrar de novo      |
| 403    | `USER_INACTIVE`, `DEVICE_BLOCKED`, `DEVICE_NOT_ALLOWED`   | Procurar o administrador               |
| 403    | `PASSWORD_CHANGE_REQUIRED`                                | Criar a senha em `/auth/password`      |
| 403    | `FORBIDDEN`, `OWN_RECORD`                                 | Falta o papel, ou é o próprio registro |
| 404    | `NOT_FOUND`                                               | Não existe ou é de outra equipe        |
| 409    | `NOT_POSSIBLE`                                            | Mostrar a mensagem e recarregar        |
| 413    | `PAYLOAD_TOO_LARGE`                                       | Enviar um lote menor                   |
| 429    | `TOO_MANY_ATTEMPTS`                                       | Esperar um minuto                      |
| 5xx    | `INTERNAL`, `UNAVAILABLE`                                 | Tentar de novo mais tarde              |

O corpo tem limite de **5 MB**. Um cartão assinado costuma ter de 10 a 30 KB, então um lote de 50 cabe com folga. Só um
lote com vários textos perto do máximo de 500 KB passaria do limite; nesse caso, envie menos itens.

## Sessão e dispositivos

- A entrada é por usuário (`nome.sobrenome`: letras sem acento, números, ponto, hífen e sublinhado).
- A CLI gera uma **senha inicial** para cada conta e a mostra uma vez só. Ela não abre sessão: serve apenas para a pessoa
  criar a própria senha no primeiro acesso. A senha também assina o cartão, então ninguém mais deve conhecê-la.
- Senhas com scrypt. O login leva o mesmo tempo quando o usuário não existe. Limite por minuto: 5 tentativas por
  conta e IP, 30 por IP. O contador fica na memória do processo.
- Token de acesso de 15 minutos, ligado à sessão (a família do token de renovação). Sessão, usuário e dispositivo são
  conferidos no banco a cada chamada: sair, trocar a senha, desativar ou bloquear vale na hora. Entrar de novo no mesmo
  computador encerra a sessão anterior dele.
- Token de renovação de 60 dias, trocado a cada uso; no banco fica só o hash. Quem perdeu a resposta na rede pode repetir
  o token anterior por até 24 horas, desde que o novo ainda não tenha sido usado, nem para renovar nem para chamar a API.
  O token da resposta perdida é revogado, então só existe um válido por vez. Qualquer outro uso de um token antigo ou
  revogado é tratado como cópia, e a sessão inteira cai. O cliente deve fazer uma renovação por vez.
- O id do dispositivo identifica a instalação, e o registro é por **usuário + dispositivo**. Dois colaboradores podem usar
  o mesmo computador: a situação (principal, secundário, bloqueado) de um não afeta o outro.
- O primeiro computador de cada usuário é o principal. Para trocar de computador com `DEVICE_POLICY=block`, bloqueie o
  antigo (`device:block`); o próximo a entrar passa a ser o principal. `device:set-primary` desfaz o bloqueio.

## Detalhes da sincronização

- Cada operação tem a própria transação. Se o banco cair no meio, a resposta é 5xx e o lote pode ser reenviado inteiro.
- Reenviar algo gravado como conflito devolve o mesmo conflito, e não `synced`: o cliente que perdeu a primeira resposta
  recebe a mesma informação.
- Mesmo UUID com outro conteúdo devolve `recordedAtServer` nulo, porque o conteúdo enviado não foi gravado.
- Marcação `manual` com `adjustsEntryId` ou `isVoid` é rejeitada: ela substituiria ou anularia outra sem aprovação.
- O conflito por tipo repetido no dia só considera marcações que ainda valem; uma anulada não conta.
- Marcação suspeita é aceita sem mudar horário nem resposta, e o motivo vai para `audit_logs`
  (`time_entry.clock_warning`): recebida 24 h ou mais depois do horário marcado, mais de 5 minutos no futuro, horário
  local, UTC e offset que não conferem, fuso desconhecido ou diferente do da jornada, dia da jornada incompatível.
- Assinatura: `rejected` se o período não encerrou, se o hash não é do texto enviado ou se a declaração não é
  exatamente `SIGNATURE_STATEMENT`; `conflict` (gravada) se o período não bate com o fechamento atual ou se o cartão
  recalculado é diferente. Mudar `SIGNATURE_STATEMENT` exige atualizar API e aplicativos juntos.
- O cursor é o último `change_seq` recebido. As gravações de um mesmo usuário são serializadas para que nenhuma linha
  apareça atrás do cursor. Se o cursor estiver à frente do banco (banco recriado), o envio recomeça do início.
- `time_entries`, `report_signatures` e `audit_logs` são imutáveis por trigger, inclusive contra `DELETE` e `TRUNCATE`.

## CLI administrativa

```bash
pnpm --filter @meuponto/api admin help
```

Usa o `dist` (rode o build antes) e o mesmo `.env` da API. Com PGlite, a API precisa estar parada; com PostgreSQL, as duas
podem rodar juntas. As senhas iniciais são geradas pelo comando; `user:reset-password` gera outra e encerra as sessões.

Para começar, crie só a primeira pessoa do RH. No primeiro acesso ela cadastra, pelo aplicativo, a empresa, o próprio
perfil e jornada e as outras pessoas:

```bash
admin setup:hr --name "Nome Sobrenome" --username nome.sobrenome --password-file "C:/pasta/acesso.txt"
```

A senha inicial vai para o arquivo, que precisa ser novo; sem `--password-file`, aparece no terminal. O comando é recusado
se já houver alguém do RH ativo.

Tudo também pode ser feito por comandos:

```bash
admin company:set --name "Empresa" --document "CNPJ" --address "Endereço" --closing-day 15
admin user:create --name "Nome" --username nome.sobrenome --registration 001 --admission 2024-02-01 \
  --tracking-start 2027-01-16 --opening-bank=07:34
admin schedule:set --username nome.sobrenome --from 2024-02-01 --start 08:00 --end 17:00
admin holiday:add 2027-01-01 "Confraternização Universal"
admin leave:add --username nome.sobrenome --from 2027-02-01 --to 2027-02-15 --label "Férias"
```

Quem só gerencia, sem controle de jornada, é criado com `--no-clock`: não marca ponto, não assina cartão, não aparece nas
listas de ponto e vê só as visões dos papéis que tiver. `user:set-clock` muda isso depois, desde que não haja registros.

Papéis e equipes (depois do primeiro RH, dá para fazer pelo aplicativo, em RH > Pessoas):

```bash
admin user:set-roles --username rh.sobrenome --roles hr            # hr, manager, os dois ou none
admin user:set-roles --username gestor.sobrenome --roles manager
admin user:set-manager --username nome.sobrenome --manager gestor.sobrenome   # ou none
```

O fechamento pode ser feito pelo RH no aplicativo (Solicitações, Conferência e Cartões) ou pela CLI:

1. `adjustments:list` e `adjustments:approve <id> --by "Nome"`. A aprovação mostra o que está gravado (a marcação
   original, o novo horário e as outras marcações do dia) e pede confirmação. Compare com o motivo, que é texto livre do
   colaborador. `--yes` pula a pergunta e é obrigatório sem terminal interativo.
   Pedidos de anulação aprovados criam um ajuste que tira a marcação do cálculo; ela continua guardada.
2. `entries:suspicious 2027-01` lista as marcações com aviso de relógio, envio atrasado ou conflito. Sem o mês, lista
   todas. Envio atrasado é normal para quem ficou sem internet; o aviso serve para conferir com a pessoa.
3. `entries:void <id> --by "Nome" --reason "..."` anula uma marcação indevida sem precisar de pedido (os ids aparecem em
   `entries:suspicious`). Pede confirmação e fica na auditoria. O motivo chega ao aplicativo como
   uma solicitação de anulação já aprovada; se o colaborador já tinha pedido, é o pedido dele que fica aprovado.
4. `report:status 2027-01` mostra quem assinou, quem falta, quais dias mudaram depois da assinatura e quantas marcações
   suspeitas cada um tem.

Mudar empresa, fechamento, jornada ou feriado de um período já assinado também altera o cartão e pede nova assinatura.
O `company:set` altera só as opções informadas e, se nome, CNPJ ou fechamento mudarem, avisa quantos cartões assinados
serão afetados e pede confirmação.

A CLI troca por espaço quebras de linha, escapes de terminal e caracteres invisíveis de tudo que imprime.

## Backup e restauração

Restaurar um backup do PostgreSQL faz o banco voltar no tempo, mas os aplicativos não voltam. É uma limitação conhecida:

- **Itens confirmados depois do backup se perdem no servidor.** Para o aplicativo eles já estão `synced`, então não são
  reenviados. Continuam no SQLite de cada computador (ver [database.md](database.md)), de onde só saem manualmente.
- **Cursores ficam adiantados.** A API recomeça o pull quando o cursor é maior que a sequência, mas, assim que a sequência
  restaurada passa do cursor de um computador, as linhas gravadas nesse intervalo são puladas por ele.
- **Sessões voltam ao estado antigo.** Parte dos colaboradores terá de entrar de novo, e sessões encerradas depois do
  backup voltam a valer.

Por isso, prefira recuperação até o instante da falha (arquivamento de WAL) a uma cópia diária. Se precisar restaurar uma
cópia antiga, antes de religar a API:

```sql
-- Põe as próximas gravações à frente de qualquer cursor já entregue.
select setval('sync_change_seq', (select last_value from sync_change_seq) + 1000000);
-- Obriga todos a entrar de novo.
update refresh_tokens set revoked_at = now() where revoked_at is null;
```

Depois, compare com cada colaborador as marcações entre a data do backup e a da falha.

## Testes

```bash
pnpm --filter @meuponto/api test
```

Rodam em PGlite na memória. Para usar um PostgreSQL de verdade, aponte `TEST_DATABASE_URL` para um banco **vazio** e
acrescente `--no-file-parallelism`.
