# Release Build (Tauri) — job macOS cancelado aos ~15 min

## Sintoma (28-dez-2026)

- Job `build-tauri (windows-latest)`: sucesso em ~3,5 min (exe NSIS publicado no draft release `app-v1.0.0`).
- Job `build-tauri (macos-latest)`: `cancelled` aos ~15 min, **sem runner atribuído** (`runner_name` vazio, `steps` vazio, `runner_id: 0`).
- Anotações do run: `The job was not acquired by Runner of type hosted even after multiple attempts` e `Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.`

## Causa

Externa ao repositório: escassez de runners macOS arm64 do GitHub (desde nov-2026). O job fica em fila e o GitHub desiste ao fim de ~15 min. Não é timeout do workflow, nem falta de dependências, nem assinatura (não há secrets de assinatura e o macOS compila em ~4 min quando apanha runner — runs 52315887721, 52300957688, etc.).

## Correção mínima no workflow

- `macos-latest` → `macos-15` (label fixo, mesma arquitetura arm64; `macos-latest` aponta hoje para `macos-26`, mais afetado pela fila).
- `concurrency` por ref com `cancel-in-progress: true`: pushes seguidos cancelam runs antigos em fila em vez de competir pelos mesmos runners.
- `timeout-minutes: 45` no job: limita só o build (não conta para a fila).
- Cache Rust (`Swatinem/rust-cache@v2`, `src-tauri -> target`): builds mais curtos.
- Matrix com `include` (platform + args) em vez de expressão ternária no `args`.

Sem secrets novos. Sem mudança de assinatura (não existe).

## Como validar no próximo push para main (ou `workflow_dispatch`)

```powershell
gh run list --workflow=tauri-build.yml -L 3
gh run view <run-id> --json jobs --jq '.jobs[] | {name, conclusion, runner_name, startedAt, completedAt}'
```

- Windows: `success` em ~3-4 min, asset `.exe` no draft release.
- macOS: se `runner_name` não estiver vazio → está a correr; sucesso esperado em ~4-8 min. Se vier `cancelled` com `runner_name` vazio → continua a ser falta de capacidade do GitHub. Voltar a tentar só o job macOS:

```powershell
gh run view <run-id> --json jobs --jq '.jobs[] | select(.name | contains("macos")) | .databaseId'
gh run rerun --job <job-id>
```

(espaçar as tentativas; GitHub permite até 50 reruns por run). GitHub disse que reforça capacidade macOS em jan-fev 2027; até lá a fila pode continuar intermitente. Alternativa se for urgente: `macos-15-intel` (pool Intel x86_64, dmg via Rosetta) ou runner macOS self-hosted.
