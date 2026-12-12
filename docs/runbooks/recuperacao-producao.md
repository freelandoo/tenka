# Recuperação de produção — Tenka

Alvos exclusivos: Railway projeto `3872927d-00ba-4577-9770-17a39768d3f9`, ambiente `production` (`c4f49c1f-83f2-4d82-9b4b-9fd1a83ec171`), API `153615b5-102e-43ac-be86-37c3efe63afb`, Postgres `abfbd47d-58cd-4b25-8f45-a10235a179d5`. Innovation `68f9c46e-8fa6-49d0-a12d-b7c996c71868` é separado. Não operar outros projetos Railway.

## Diagnóstico

1. Conferir estado atual dos serviços e deployment ativo antes de agir.
2. Ler logs com timestamps e erro estruturado, filtrando dados sensíveis; correlacionar banco e API. `SUCCESS` não substitui `/ready` ou teste de funcionalidade.
3. `GET https://tenka-production.up.railway.app/ready`: exigir 200 e `db:true`. `/health` sozinho é insuficiente para comprovar banco.
4. Distinguir interrupção transitória, esgotamento de tentativas, configuração inválida, migration SQL inválida e erro de provedor. Não concluir perda de dados por log de WAL/recovery isolado.

Exemplo de leitura de erro sem despejar objetos de conexão no terminal:

```powershell
railway logs --project 3872927d-00ba-4577-9770-17a39768d3f9 --service tenka --environment production --lines 30 --filter 'Falha ao iniciar o servidor' --json |
  ForEach-Object {
    $entry = $_ | ConvertFrom-Json
    [pscustomobject]@{ timestamp=$entry.timestamp; message=$entry.message; code=$entry.err.code }
  }
```

## Recuperação autorizada

Somente com incidente confirmado e autorização aplicável: se banco está pronto e API parada, reiniciar apenas o deployment atual, sem rebuild ou rollback de schema.

```powershell
railway restart --project 3872927d-00ba-4577-9770-17a39768d3f9 --service 153615b5-102e-43ac-be86-37c3efe63afb --environment c4f49c1f-83f2-4d82-9b4b-9fd1a83ec171 --yes --json
curl.exe -sS --max-time 12 -w '\nHTTP %{http_code}\n' https://tenka-production.up.railway.app/ready
```

Reiniciar a API também retoma seus jobs de produção. Não disparar manualmente conciliação, cobranças, reminders ou reenvios durante o smoke. Se persistir erro de rede, verificar rede privada/referências de variável sem imprimir valores; não trocar host, senha ou TLS por tentativa. Erro de migration/configuração não deve ser resolvido repetindo restart.

## Verificação

- Readiness 200 e db true; logs de boot/migrations e estado Railway compatíveis.
- Catálogo público retorna dados e UI carrega; `/auth/me` sem credencial deve rejeitar acesso, não retornar dados.
- Login/painel exigem sessão autorizada; registrar quando não foi possível validar internamente. Não criar conta ou recuperar token real para smoke.
- Anotar deployment, commit, hora Brasília, comandos e limitação. Verificar novamente após janela de observação; não tomar um único sucesso por homologação de todas as integrações.

## Retorno e escalonamento

Se código novo falha e a versão anterior é compatível, rollback explícito para deployment conhecido, seguido de mesmas verificações. Não restaurar backup, apagar fila, reemitir cobrança ou voltar schema automaticamente. Suspeita de duplicação/resultado externo incerto exige preservar registro e usar conciliação existente com revisão humana. O operador decide restauração, comunicação a clientes e mudança de credenciais.

Monitoramento contínuo é uma entrega da etapa 4; o healthcheck de deploy Railway não o substitui. O incidente de 12/12 e recuperação estão documentados na [ADR](../architecture/0001-resiliencia.md).
