-- Lembrete por push 15 minutos antes da reserva (25/12/2026)
--
-- Peças:
--   push_inscricoes      cada celular que ativou o lembrete (um morador pode
--                        ter mais de um). O app grava pelas funções do passo
--                        2; ninguém lê direto, só a Edge Function.
--   lembretes_enviados   marca o que já foi avisado, para não repetir.
--   Edge Function        supabase/functions/lembrete-reservas/index.ts
--   pg_cron              chama a função a cada 5 minutos (passo 4).
--
-- Ordem: rode este SQL e publique a Edge Function ANTES de publicar o app
-- na Vercel. Sem isso, quem tocar em "Ativar" recebe erro.
--
-- Rode no SQL Editor do Supabase, um passo de cada vez.


-- PASSO 1 — Tabelas. Sem políticas de acesso de propósito: com RLS ligado e
-- nenhuma política, só a chave de serviço (a Edge Function) e as funções
-- SECURITY DEFINER do passo 2 mexem nelas.

create table if not exists public.push_inscricoes (
  id bigint generated always as identity primary key,
  usuario_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now()
);
create index if not exists push_inscricoes_usuario_idx
  on public.push_inscricoes (usuario_id);
alter table public.push_inscricoes enable row level security;

create table if not exists public.lembretes_enviados (
  usuario_id uuid not null,
  data date not null,
  hora_inicio time not null,
  enviado_em timestamptz not null default now(),
  primary key (usuario_id, data, hora_inicio)
);
alter table public.lembretes_enviados enable row level security;

-- Neste projeto, tabela nova não ganha permissão automática: sem isto a
-- Edge Function recebe "permission denied for table lembretes_enviados".
grant select, insert, update, delete on public.push_inscricoes to service_role;
grant select, insert, update, delete on public.lembretes_enviados to service_role;


-- PASSO 2 — Funções que o app chama ao ligar e desligar o lembrete.
-- O dono é sempre quem está logado (auth.uid()), nunca um id vindo do app.

create or replace function public.salvar_inscricao_push(
  p_endpoint text,
  p_p256dh text,
  p_auth text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Faça login para ativar os lembretes.';
  end if;

  -- Mesmo celular com outra conta: a inscrição passa para quem entrou agora
  insert into public.push_inscricoes (usuario_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set usuario_id = excluded.usuario_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth;
end;
$$;

create or replace function public.remover_inscricao_push(p_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_inscricoes
  where endpoint = p_endpoint and usuario_id = auth.uid();
$$;

revoke all on function public.salvar_inscricao_push(text, text, text) from public, anon;
revoke all on function public.remover_inscricao_push(text) from public, anon;
grant execute on function public.salvar_inscricao_push(text, text, text) to authenticated;
grant execute on function public.remover_inscricao_push(text) to authenticated;


-- PASSO 3 — Extensões e segredos do agendamento.
-- Troque os três textos COLE_AQUI antes de rodar:
--   URL do projeto: a mesma de VITE_SUPABASE_URL, no arquivo .env.local
--   chave pública: a mesma de VITE_SUPABASE_ANON_KEY, no arquivo .env.local
--     (já vai no app de todo morador; serve só para o Supabase deixar a
--     chamada chegar na função, mesmo com "Verify JWT" ligado)
--   segredo: o valor de CRON_SECRET, no arquivo supabase/segredos-push.local

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select vault.create_secret('COLE_AQUI_A_URL_DO_PROJETO', 'url_projeto');
select vault.create_secret('COLE_AQUI_A_CHAVE_PUBLICA', 'chave_publica_app');
select vault.create_secret('COLE_AQUI_O_CRON_SECRET', 'segredo_cron_lembrete');


-- PASSO 4 — Agendamento: a cada 5 minutos chama a Edge Function.

select cron.schedule(
  'lembrete-reservas',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'url_projeto') || '/functions/v1/lembrete-reservas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                                     where name = 'chave_publica_app'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets
                        where name = 'segredo_cron_lembrete')
    ),
    body := '{}'::jsonb
  );
  $$
);


-- PASSO 5 — Conferência, uns 10 minutos depois do passo 4.
-- O esperado é status_code 200 e conteúdo como {"enviados":0} (ou mais,
-- se havia reserva na janela). 401 com {"erro":"Não autorizado."} = segredo
-- diferente entre o Vault e a Edge Function; 401 com "Missing authorization
-- header" = chave pública errada; 404 = a função não tem esse nome.

select jobname, schedule, active from cron.job where jobname = 'lembrete-reservas';

select created, status_code, content
from net._http_response
order by created desc
limit 5;


-- PARA DESFAZER:
--
-- select cron.unschedule('lembrete-reservas');
-- drop function if exists public.salvar_inscricao_push(text, text, text);
-- drop function if exists public.remover_inscricao_push(text);
-- drop table if exists public.lembretes_enviados;
-- drop table if exists public.push_inscricoes;
