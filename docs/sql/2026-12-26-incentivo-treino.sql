-- Incentivo "bora treinar" por push (26/12/2026)
--
-- De segunda a sexta às 18h, quem não treinou no dia nem tem treino marcado
-- recebe um aviso. Quem manda é a mesma Edge Function do lembrete
-- (lembrete-reservas), no mesmo agendamento de 5 em 5 minutos: não há cron
-- novo nem segredo novo.
--
-- Ordem: 1) este SQL; 2) publicar o código novo da Edge Function; 3) publicar
-- o app na Vercel.
--
-- Pode rodar o arquivo inteiro de uma vez no SQL Editor do Supabase.


-- PASSO 1 — Colunas. Quem já tinha ativado aceitou só o lembrete de 15
-- minutos, então começa com o incentivo desligado e liga na aba Você. Quem
-- ativar daqui para a frente, com o convite novo, começa ligado.

alter table public.push_inscricoes
  add column if not exists incentivo boolean not null default false,
  add column if not exists ultimo_incentivo date;
alter table public.push_inscricoes alter column incentivo set default true;


-- PASSO 2 — Funções da aba Você. Só mexem na inscrição de quem está logado;
-- devolvem null se este celular não tem inscrição.

create or replace function public.ler_incentivo_push(p_endpoint text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select incentivo from public.push_inscricoes
  where endpoint = p_endpoint and usuario_id = auth.uid();
$$;

create or replace function public.definir_incentivo_push(p_endpoint text, p_ativo boolean)
returns boolean
language sql
security definer
set search_path = public
as $$
  update public.push_inscricoes
  set incentivo = p_ativo
  where endpoint = p_endpoint and usuario_id = auth.uid()
  returning incentivo;
$$;

revoke all on function public.ler_incentivo_push(text) from public, anon;
revoke all on function public.definir_incentivo_push(text, boolean) from public, anon;
grant execute on function public.ler_incentivo_push(text) to authenticated;
grant execute on function public.definir_incentivo_push(text, boolean) to authenticated;


-- PASSO 3 — Conferência: quantos celulares estão com o incentivo ligado.

select incentivo, count(*) from public.push_inscricoes group by incentivo;


-- PARA DESFAZER (publique antes a versão anterior da Edge Function):
--
-- drop function if exists public.ler_incentivo_push(text);
-- drop function if exists public.definir_incentivo_push(text, boolean);
-- alter table public.push_inscricoes
--   drop column if exists incentivo,
--   drop column if exists ultimo_incentivo;
