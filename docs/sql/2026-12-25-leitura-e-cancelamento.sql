-- Regras de leitura e de cancelamento das reservas (25/12/2026)
--
-- O que muda:
--   1. Reservas passadas de outros moradores só a administração lê
--      (o histórico da aba "Histórico"). Cada morador continua lendo as
--      próprias reservas de qualquer data (aba "Você") e as reservas de
--      todos de hoje em diante (tela de Horários, "Quem vai").
--   2. Depois que o horário começa, a reserva não pode mais ser apagada
--      (cancelada), nem pela API. A administração continua podendo, para
--      corrigir algum engano.
--
-- As políticas são RESTRICTIVE: elas se somam (com E) às que já existem,
-- sem precisar saber o nome delas nem apagá-las. Só estreitam o acesso.
--
-- "Hoje" e "agora" são calculados no horário de Brasília. O banco do
-- Supabase roda em UTC; sem isso, das 21h à meia-noite o banco já acharia
-- que é amanhã e esconderia as reservas do dia.
--
-- Rode no SQL Editor do Supabase, um passo de cada vez.


-- PASSO 1 — Diagnóstico. Rode e confira antes de seguir.
-- rls_ligado precisa ser true nas duas tabelas. Se aparecer false, PARE e
-- não rode o resto: ligar o RLS sem as políticas de inserir e apagar
-- trava o app inteiro.

select relname as tabela, relrowsecurity as rls_ligado
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('reservas', 'esteira_reservas');

select tablename, policyname, permissive, cmd, roles
from pg_policies
where schemaname = 'public'
  and tablename in ('reservas', 'esteira_reservas');


-- PASSO 2 — Função que diz se quem está logado é da administração.
-- SECURITY DEFINER para ler a tabela usuarios sem depender das regras
-- dela (e sem cair em laço de política chamando política).

create or replace function public.usuario_eh_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select is_admin from public.usuarios where id::text = auth.uid()::text),
    false
  );
$$;


-- PASSO 3 — Leitura: passado dos outros só para a administração.

drop policy if exists "leitura_passado_so_admin" on public.reservas;
create policy "leitura_passado_so_admin"
  on public.reservas
  as restrictive
  for select
  using (
    data::date >= (now() at time zone 'America/Sao_Paulo')::date
    or usuario_id::text = auth.uid()::text
    or public.usuario_eh_admin()
  );

drop policy if exists "leitura_passado_so_admin" on public.esteira_reservas;
create policy "leitura_passado_so_admin"
  on public.esteira_reservas
  as restrictive
  for select
  using (
    data::date >= (now() at time zone 'America/Sao_Paulo')::date
    or usuario_id::text = auth.uid()::text
    or public.usuario_eh_admin()
  );


-- PASSO 4 — Cancelamento: só antes de o horário começar.
-- data + hora_inicio dá a data e hora do início, no horário local. Os
-- ::date e ::time deixam a regra certa mesmo que as colunas sejam texto.

drop policy if exists "cancelar_so_antes_do_inicio" on public.reservas;
create policy "cancelar_so_antes_do_inicio"
  on public.reservas
  as restrictive
  for delete
  using (
    (data::date + hora_inicio::time) > (now() at time zone 'America/Sao_Paulo')
    or public.usuario_eh_admin()
  );


-- PASSO 5 — Conferência: as três políticas novas devem aparecer.

select tablename, policyname, permissive, cmd
from pg_policies
where schemaname = 'public'
  and policyname in ('leitura_passado_so_admin', 'cancelar_so_antes_do_inicio');


-- PARA DESFAZER (se algo parar de funcionar no app):
--
-- drop policy if exists "leitura_passado_so_admin" on public.reservas;
-- drop policy if exists "leitura_passado_so_admin" on public.esteira_reservas;
-- drop policy if exists "cancelar_so_antes_do_inicio" on public.reservas;
-- drop function if exists public.usuario_eh_admin();
