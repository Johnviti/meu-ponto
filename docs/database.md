# Banco de dados

O banco do servidor (PostgreSQL) está em `database/remote/migrations`. Este documento trata do banco local, em cada
computador.

## Onde fica

| Situação                      | Pasta                            |
| ----------------------------- | -------------------------------- |
| App instalado                 | `%APPDATA%\Meu Ponto\data`       |
| Desenvolvimento               | `%APPDATA%\Meu Ponto (dev)\data` |
| Testes (só fora do instalado) | `$MEUPONTO_USER_DATA\data`       |

`meu-ponto.db` é um SQLite (`node:sqlite`) em WAL, com `synchronous = FULL`: quando a tela confirma a marcação, ela já
está no disco. Desinstalar o app não apaga esta pasta.

## Tabelas

| Tabela                | Conteúdo                                                                            |
| --------------------- | ----------------------------------------------------------------------------------- |
| `time_entries`        | Marcações, próprias e baixadas do servidor                                          |
| `adjustment_requests` | Solicitações e a decisão                                                            |
| `report_signatures`   | Assinaturas com o texto assinado completo                                           |
| `sync_queue`          | Situação de envio de cada registro criado aqui; `seq` é a ordem de criação          |
| `accounts`            | Por colaborador: configuração em cache, cursor do pull, verificador scrypt da senha |
| `session`             | Sessão aberta (no máximo uma), com os tokens cifrados pelo Windows (`safeStorage`)  |
| `preferences`         | Preferências deste computador                                                       |
| `meta`                | Id do dispositivo e avisos já mostrados                                             |
| `notifications_sent`  | Notificações do dia, para não repetir após reiniciar                                |

Tudo que pertence a alguém tem `user_id`, e toda leitura filtra por ele.

## Garantias

- Registro e item da fila entram no mesmo COMMIT.
- Gatilhos recusam DELETE, UPDATE do conteúdo e INSERT OR REPLACE em `time_entries` e `report_signatures`. Só
  `recorded_at_server` e `conflict_reason` mudam, e vêm do servidor.
- `is_void` marca o ajuste que anula uma marcação; a anulada continua gravada.
- A assinatura vigente é a última gravada no servidor (`recorded_at_server`), com as não enviadas por último. O
  horário do computador não decide.
- Itens não sincronizados não podem sair da fila.
- Cada página do pull e o cursor dela entram no mesmo COMMIT.

## Migrations

Arquivos `database/local/migrations/NNN_nome.sql`, embutidos no app no build. A versão aplicada fica em
`PRAGMA user_version`. Ao abrir, o app copia o banco (`antes-da-migracao-*.db`, guarda 3) e aplica as pendentes em uma
única transação. Se uma falhar, nada muda e o app avisa sem abrir. Um banco de versão mais nova que o app não é aberto.

Nunca edite uma migration já distribuída; crie a próxima. Para reconstruir uma tabela, copie os dados para a nova antes
do `DROP TABLE` e recrie índices e gatilhos. `PRAGMA foreign_keys` não tem efeito dentro da transação; use
`PRAGMA defer_foreign_keys = ON`.

## Cópias de segurança

São duas, em `data\backups`:

| Cópia                                | Quando                                                                       | Contém                        |
| ------------------------------------ | ---------------------------------------------------------------------------- | ----------------------------- |
| `meu-ponto-AAAA-MM-DD.db`            | Uma por dia, 7 guardadas                                                     | O banco inteiro do computador |
| `pessoas\<id>\ponto-AAAA-MM-DD.json` | Regravada a cada marcação, pedido, assinatura e resposta do servidor; 7 dias | Só o que é daquela pessoa     |

A cópia pessoal guarda as marcações, pedidos e assinaturas com a situação de envio de cada um, sem senha nem tokens. Só
troca de nome quando está inteira no disco e leva um SHA-256, que denuncia arquivo truncado. Se a gravação falhar, a
marcação continua valendo (ela já está no banco), a tela **Sincronização** avisa e a próxima mudança tenta de novo.

Na abertura o app roda `PRAGMA quick_check`. Se o banco estiver corrompido ou tiver sumido:

1. o arquivo danificado é renomeado para `meu-ponto-danificado-*.db` e nunca apagado;
2. a cópia diária íntegra mais recente é restaurada (sem nenhuma, começa um banco novo);
3. o que falta nela volta das cópias pessoais, e o que não tinha sido enviado volta para a fila. O computador mantém a
   identidade, porque o servidor recusa registros feitos em outro;
4. o colaborador é avisado, e o próximo pull traz o que já estava no servidor.

As cópias ficam no mesmo disco: não protegem contra perda do computador antes do envio. Por isso o aviso grande enquanto
houver registro só nele, e a notificação do Windows depois de uma hora.

## Limites conhecidos

- O banco não é cifrado. Os tokens são; as marcações ficam protegidas pela conta do Windows. Quem copiar o arquivo pode
  tentar descobrir a senha contra o verificador scrypt.
- Senha trocada no servidor só vale para assinar aqui depois de um novo login.
- Os gatilhos evitam erro do app, não adulteração por quem edita o arquivo com outra ferramenta. A referência é a cópia
  do servidor.

## Atualização do app

Não há atualização automática: ela depende de um endereço para hospedar as versões. Por ora, instale a versão nova por
cima; os dados são preservados. Quando houver hospedagem, adicione `electron-updater` e `publish` em
`apps/desktop/electron-builder.yml`.
